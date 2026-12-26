import { permitsUserWrite } from '@azx-pbc/axiom-runtime';
import type { EngineOutcome, FieldAccess, RowAddressing, WireValue } from '@azx-pbc/axiom-runtime';
import type { SessionEngine } from '../session-engine.js';
import { bindingKey } from './bindings.js';

/**
 * One row of an array binding, addressed by the identity the engine holds for it.
 *
 * The object is reused while the row's committed address holds, so a reorder changes only the
 * order of the list, not its entries. An in-place key edit publishes a fresh object at the new
 * address. A React `key`, a memo boundary and the engine's own row baseline therefore all agree
 * across a move.
 *
 * `renderKey` is the object's whole reason to exist: editing a natural key in place changes
 * `rowKey` and `bindingKey` on every keystroke, while `renderKey` stays put, so the row and the
 * controls inside it stay mounted. A fresh `RowRef` is published when the committed address
 * moves, because `rowKey`, `bindingKey`, `rowName` and `a11y.controlId` must track it.
 */
export interface RowRef {
  readonly rowKey: string | number;
  /** `fieldId@<wire-typed row key>`: the key a row control binds under. */
  readonly bindingKey: string;
  /**
   * The row's mounted lifetime, for a React `key` and a memo boundary.
   *
   * Session-owned and never a key a host may read or store: it stays identical across reorders and
   * across an in-place edit of the row's own key, and it is fresh for a row that arrives (an
   * append, a re-appended key, a replaced-in row) or after a `reset()`. The one exception to its
   * opacity is a row a preview derived that committed state has not minted — a row a staged
   * structural change would add — which states the address it was shown at until the commit mints
   * its identity.
   */
  readonly renderKey: string;
  /**
   * The row's own name, when its key is authored text rather than an id the host minted.
   *
   * A renderer paints this name or falls back to the row's position. It never inspects the key's
   * spelling, because the declaration's addressing is the one place that answer is known.
   */
  readonly rowName?: string;
}

/** Which structural operations the container's committed state permits. */
export interface FieldArrayMutations {
  readonly append: boolean;
  readonly insert: boolean;
  readonly remove: boolean;
  readonly move: boolean;
  /** Replace every row at once; a whole-container write, gated like `append`. */
  readonly replace: boolean;
}

/**
 * One array binding's committed structure: its rows in order and what may be done to them.
 *
 * The view is what `useFieldArray` publishes. Its identity changes only when the ordered row
 * identities or the mutation permissions change, never when one row's value changes — which is
 * what keeps an edit to row three from re-rendering the list that holds it.
 */
export interface FieldArrayView {
  readonly fieldId: string;
  readonly rows: readonly RowRef[];
  readonly mutations: FieldArrayMutations;
}

const NO_MUTATIONS: FieldArrayMutations = Object.freeze({
  append: false,
  insert: false,
  remove: false,
  move: false,
  replace: false,
});

/**
 * Whether two ordered row lists state the same structure.
 *
 * Both halves are compared: a move keeps every `renderKey` and reorders the `bindingKey`s, while
 * an in-place rename keeps every `renderKey` and replaces one `bindingKey`. Either way the list
 * holds something new to paint, and an edit that moved neither leaves it alone.
 */
function sameRowOrder(left: readonly RowRef[], right: readonly RowRef[]): boolean {
  return (
    left.length === right.length &&
    left.every((row, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        other.renderKey === row.renderKey &&
        other.bindingKey === row.bindingKey
      );
    })
  );
}

function sameMutations(left: FieldArrayMutations, right: FieldArrayMutations): boolean {
  return (
    left.append === right.append &&
    left.insert === right.insert &&
    left.remove === right.remove &&
    left.move === right.move &&
    left.replace === right.replace
  );
}

/**
 * The structural operations one array binding is handed, with stable identities.
 *
 * Each operation has a throwing method and a non-throwing `try` sibling that returns the engine's
 * outcome as data; both doors share the same guard, boundary parse and mutation path.
 */
export interface FieldArrayControls {
  readonly append: (value: WireValue) => void;
  readonly insert: (index: number, value: WireValue) => void;
  readonly remove: (rowKey: string | number) => void;
  readonly move: (fromIndex: number, toIndex: number) => void;
  readonly moveRow: (rowKey: string | number, toIndex: number) => void;
  /** React Hook Form's `replace`: the whole list in one write. */
  readonly replace: (values: readonly WireValue[]) => void;
  readonly tryAppend: (value: WireValue) => EngineOutcome;
  readonly tryInsert: (index: number, value: WireValue) => EngineOutcome;
  readonly tryRemove: (rowKey: string | number) => EngineOutcome;
  readonly tryMove: (fromIndex: number, toIndex: number) => EngineOutcome;
  readonly tryMoveRow: (rowKey: string | number, toIndex: number) => EngineOutcome;
  readonly tryReplace: (values: readonly WireValue[]) => EngineOutcome;
}

/**
 * The object one `useFieldArray` consumer renders: the view plus the callbacks.
 *
 * The composite is memoised by the view identity, so the snapshot `useSyncExternalStore`
 * compares is the same object until the structure or a permission actually moved.
 */
export interface FieldArray extends FieldArrayView, FieldArrayControls {}

const COMPOSITE = new WeakMap<FieldArrayView, FieldArray>();

export function fieldArrayOf(view: FieldArrayView, controls: FieldArrayControls): FieldArray {
  const cached = COMPOSITE.get(view);
  if (cached !== undefined) return cached;
  const array: FieldArray = Object.freeze({ ...view, ...controls });
  COMPOSITE.set(view, array);
  return array;
}

/** The controls of each array field, built once so a memoised row sees a stable callback. */
export class ArrayWriters {
  private readonly controls = new Map<string, FieldArrayControls>();

  for(fieldId: string, build: () => FieldArrayControls): FieldArrayControls {
    const cached = this.controls.get(fieldId);
    if (cached !== undefined) return cached;
    const controls = build();
    this.controls.set(fieldId, controls);
    return controls;
  }
}

/**
 * One live row's session identity, and the committed `RowRef` derived from it.
 *
 * A handle is the single fact behind both identities a row publishes: its own `RowRef` and the
 * `renderKey` every control inside it carries. `rowKey` is retargeted by an in-place rename, and
 * `cachedRef` is invalidated with it, so a handle and the object derived from it cannot drift.
 */
interface RowHandle {
  /** The monotonic ordinal this session minted for the row; the only part `renderKey` spells. */
  readonly id: number;
  /** The key committed state addresses now, which an in-place rename moves. */
  rowKey: string | number;
  /** The frozen object this handle published, dropped when the address moves. */
  cachedRef: RowRef | undefined;
}

/** The committed array views, and the per-row handles behind them. */
export class ArrayBindings {
  private readonly committed = new Map<string, FieldArrayView>();
  /** One table: the handles and the objects they publish cannot describe different rows. */
  private readonly handles = new Map<string, RowHandle>();
  private candidate:
    | { readonly owner: object; readonly views: Map<string, FieldArrayView> }
    | undefined;
  /**
   * The ordinal the next fresh row is handed.
   *
   * Monotonic for the life of the session and never rewound, not even by `clear()`: a `reset()`
   * or a re-appended key must mint an identity no earlier row published, or React would reuse the
   * mounted state of a row that is gone.
   */
  private nextHandleId = 0;

  /**
   * The view of one array field, reusing every row object the ordered identity still holds.
   *
   * `addressableRows` is the row list the supplied engine's snapshot states for the container,
   * which the caller already holds: the store reads it from the declaration index a publish
   * shares rather than having this read scan the snapshot again for it. `committed` states whether
   * this read is
   * committed state, which decides the view map it may write and whether it may prune rows the
   * record dropped. `mints` states whether the session owns the rows this read names: a render of
   * the session's own engine does, even before its candidate commits, so a preview of what the
   * committed record already holds cannot hand the list a second set of identities to reconcile
   * against. A preview derived on a different engine mints nothing.
   */
  read(
    owner: object,
    committed: boolean,
    mints: boolean,
    engine: SessionEngine,
    fieldId: string,
    addressableRows: readonly (string | number)[] | undefined,
  ): FieldArrayView {
    const state = engine.getField(fieldId);
    const mutations = mutationsOf(state.access, state.enabled, addressableRows?.length ?? 0);
    const views = committed ? this.committed : this.candidateViews(owner);
    const previous = views.get(fieldId) ?? this.committed.get(fieldId);
    if (committed) this.pruneRows(fieldId, addressableRows ?? []);
    const rows = Object.freeze(
      (addressableRows ?? []).map((rowKey) =>
        this.rowRefOf(fieldId, rowKey, state.rowAddressing, mints),
      ),
    );
    if (
      previous !== undefined &&
      sameRowOrder(previous.rows, rows) &&
      sameMutations(previous.mutations, mutations)
    ) {
      return previous;
    }
    const view: FieldArrayView = Object.freeze({ fieldId, rows, mutations });
    views.set(fieldId, view);
    return view;
  }

  /**
   * The `renderKey` of one control bound to a row, from the same handle the row object uses.
   *
   * `mints` says whether this read may hand the row a new identity: a render of the session's own
   * engine may, a preview derived from a narrower record may reuse a handle or state the address.
   */
  renderKeyOf(
    arrayFieldId: string,
    fieldId: string,
    rowKey: string | number,
    idPrefix: string,
    mints: boolean,
  ): string {
    const handle = this.handleFor(arrayFieldId, rowKey, mints);
    return handle === undefined
      ? `${idPrefix}:${bindingKey(fieldId, rowKey)}`
      : `${idPrefix}:${fieldId}#${String(handle.id)}`;
  }

  /** Drops one row's identity. A row that left is never rendered again; one that returns is new. */
  retireRow(arrayFieldId: string, rowKey: string | number | undefined): void {
    if (rowKey === undefined) return;
    this.handles.delete(bindingKey(arrayFieldId, rowKey));
  }

  /**
   * Retargets every renamed row's handle in two phases, so a batch that swaps two keys is safe.
   *
   * The ordinal and the row object's identity are preserved — the row is the same row at a new
   * address — while the cached `RowRef` is dropped so the address it publishes is rebuilt.
   */
  renameRows(
    arrayFieldId: string,
    renames: readonly {
      readonly fromRowKey: string | number;
      readonly toRowKey: string | number;
    }[],
  ): void {
    const moved: { readonly handle: RowHandle; readonly toKey: string }[] = [];
    for (const rename of renames) {
      const fromKey = bindingKey(arrayFieldId, rename.fromRowKey);
      const handle = this.handles.get(fromKey);
      if (handle === undefined) continue;
      this.handles.delete(fromKey);
      handle.rowKey = rename.toRowKey;
      handle.cachedRef = undefined;
      moved.push({ handle, toKey: bindingKey(arrayFieldId, rename.toRowKey) });
    }
    for (const entry of moved) this.handles.set(entry.toKey, entry.handle);
  }

  /** How many row identities are retained, so a churned list can be counted. */
  retainedRows(): number {
    return this.handles.size;
  }

  /** Drops every row identity and view; a reset starts from the new record's rows. */
  clear(): void {
    this.committed.clear();
    this.handles.clear();
    this.candidate = undefined;
  }

  /** Adopts the views a committed render read; unread fields keep their committed view. */
  commit(owner: object): void {
    if (this.candidate?.owner !== owner) return;
    for (const [fieldId, view] of this.candidate.views) this.committed.set(fieldId, view);
    this.candidate = undefined;
  }

  /** The view committed state last read, or `undefined` before its first read. */
  current(fieldId: string): FieldArrayView | undefined {
    return this.committed.get(fieldId);
  }

  /**
   * Forgets one array's published view while keeping the identity of every row it still holds.
   *
   * A declined structural write moves no committed row, but its controlled list still repaints.
   */
  retireView(fieldId: string): void {
    this.committed.delete(fieldId);
    this.candidate?.views.delete(fieldId);
  }

  /** The handle of one row, minting it when the caller may, and never otherwise. */
  private handleFor(
    arrayFieldId: string,
    rowKey: string | number,
    mints: boolean,
  ): RowHandle | undefined {
    const key = bindingKey(arrayFieldId, rowKey);
    const existing = this.handles.get(key);
    if (existing !== undefined) return existing;
    if (!mints) return undefined;
    this.nextHandleId += 1;
    const handle: RowHandle = { id: this.nextHandleId, rowKey, cachedRef: undefined };
    this.handles.set(key, handle);
    return handle;
  }

  /** The `RowRef` one row publishes, rebuilt when the address it states moves. */
  private rowRefOf(
    fieldId: string,
    rowKey: string | number,
    addressing: RowAddressing | undefined,
    mints: boolean,
  ): RowRef {
    const key = bindingKey(fieldId, rowKey);
    const handle = this.handleFor(fieldId, rowKey, mints);
    if (handle?.cachedRef !== undefined) return handle.cachedRef;
    const rowName = addressing === 'natural' || addressing === 'value' ? String(rowKey) : undefined;
    const row: RowRef = Object.freeze({
      rowKey,
      bindingKey: key,
      renderKey: handle === undefined ? `${fieldId}:${key}` : `${fieldId}#${String(handle.id)}`,
      ...(rowName === undefined ? {} : { rowName }),
    });
    if (handle !== undefined) handle.cachedRef = row;
    return row;
  }

  /**
   * Drops the handles of rows this field no longer holds. A list that appends and removes rows
   * must not keep one handle per row it has ever shown.
   *
   * Only a committed read prunes: a candidate render may be discarded, and the row it dropped
   * from its own tree was never actually removed from the list a committed subscriber shows.
   */
  private pruneRows(fieldId: string, keys: readonly (string | number)[]): void {
    const live = new Set(keys.map((rowKey) => bindingKey(fieldId, rowKey)));
    const prefix = `${fieldId}@`;
    for (const key of this.handles.keys()) {
      if (key.startsWith(prefix) && !live.has(key)) this.handles.delete(key);
    }
  }

  private candidateViews(owner: object): Map<string, FieldArrayView> {
    if (this.candidate?.owner !== owner) this.candidate = { owner, views: new Map() };
    return this.candidate.views;
  }
}

/**
 * What the container's access and enabled answers permit.
 *
 * The predicate is the runtime's own `permitsUserWrite`, the one the engine's structural guard
 * calls, so the advertisement and the answer cannot diverge: `read_write` and the append-only
 * `write_only` both permit a structural write, and a failed `enabled` rule permits none. A
 * disabled container therefore offers nothing, while a `write_only` one offers exactly what a
 * `read_write` one does. Row count only narrows which of the four are meaningful.
 */
function mutationsOf(access: FieldAccess, enabled: boolean, rowCount: number): FieldArrayMutations {
  if (!permitsUserWrite(access) || !enabled) return NO_MUTATIONS;
  if (rowCount === 0) {
    // There is no row to remove or move yet; a row can still be added, or the whole list
    // replaced with one that has some.
    return Object.freeze({ append: true, insert: true, remove: false, move: false, replace: true });
  }
  return Object.freeze({
    append: true,
    insert: true,
    remove: true,
    move: rowCount > 1,
    replace: true,
  });
}
