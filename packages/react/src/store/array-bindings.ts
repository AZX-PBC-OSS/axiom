import { permitsUserWrite } from '@azx-pbc/axiom-runtime';
import type { FieldAccess, RowAddressing, WireValue } from '@azx-pbc/axiom-runtime';
import type { SessionEngine } from '../session-engine.js';
import { bindingKey } from './bindings.js';

/**
 * One row of an array binding, addressed by the identity the engine holds for it.
 *
 * The object is reused for as long as the row exists at any position, so a reorder changes the
 * order of the list and the identities of its entries, not the entries themselves. A React
 * `key`, a memo boundary and the engine's own row baseline therefore all agree across a move.
 */
export interface RowRef {
  readonly rowKey: string | number;
  /** `fieldId@<wire-typed row key>`: the key a row control binds under. */
  readonly bindingKey: string;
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

function sameRowOrder(left: readonly RowRef[], right: readonly RowRef[]): boolean {
  return (
    left.length === right.length &&
    left.every((row, index) => {
      const other = right[index];
      return other !== undefined && other.bindingKey === row.bindingKey;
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

/** The five structural operations one array binding is handed, with stable identities. */
export interface FieldArrayControls {
  readonly append: (value: WireValue) => void;
  readonly insert: (index: number, value: WireValue) => void;
  readonly remove: (rowKey: string | number) => void;
  readonly move: (fromIndex: number, toIndex: number) => void;
  readonly moveRow: (rowKey: string | number, toIndex: number) => void;
  /** React Hook Form's `replace`: the whole list in one write. */
  readonly replace: (values: readonly WireValue[]) => void;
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
 * The committed array views, and the per-row identities behind them.
 *
 * A candidate read keeps its own map until the commit boundary adopts it, so a render React
 * discards cannot replace the view a committed subscriber last read.
 */
export class ArrayBindings {
  private readonly committed = new Map<string, FieldArrayView>();
  private readonly rows = new Map<string, RowRef>();
  private candidate:
    | { readonly owner: object; readonly views: Map<string, FieldArrayView> }
    | undefined;

  /** The view of one array field, reusing every row object the ordered identity still holds. */
  read(owner: object, committed: boolean, engine: SessionEngine, fieldId: string): FieldArrayView {
    const keys = engine
      .getFormState()
      .fields.find((field) => field.fieldId === fieldId)?.addressableRows;
    const state = engine.getField(fieldId);
    const mutations = mutationsOf(state.access, state.enabled, keys?.length ?? 0);
    const views = committed ? this.committed : this.candidateViews(owner);
    const previous = views.get(fieldId) ?? this.committed.get(fieldId);
    const rows = committed
      ? this.committedRowsOf(fieldId, keys ?? [], state.rowAddressing)
      : this.rowObjectsOf(fieldId, keys ?? [], state.rowAddressing);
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
   * Drops one row's identity object. A row that left the array is never rendered again, and the
   * object it was given holds its key; a row that returns is handed a fresh one.
   */
  retireRow(fieldId: string, rowKey: string | number | undefined): void {
    if (rowKey === undefined) return;
    this.rows.delete(bindingKey(fieldId, rowKey));
  }

  /** How many row identities are retained, so a churned list can be counted. */
  retainedRows(): number {
    return this.rows.size;
  }

  /** Drops every row identity and view; a reset starts from the new record's rows. */
  clear(): void {
    this.committed.clear();
    this.rows.clear();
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

  private row(
    fieldId: string,
    rowKey: string | number,
    addressing: RowAddressing | undefined,
  ): RowRef {
    const key = bindingKey(fieldId, rowKey);
    const cached = this.rows.get(key);
    if (cached !== undefined) return cached;
    const rowName = addressing === 'natural' || addressing === 'value' ? String(rowKey) : undefined;
    const row: RowRef = Object.freeze({
      rowKey,
      bindingKey: key,
      ...(rowName === undefined ? {} : { rowName }),
    });
    this.rows.set(key, row);
    return row;
  }

  /**
   * The row objects one field's committed keys name, with the identities of rows it no longer
   * holds dropped first. A list that appends and removes rows must not keep one `RowRef` per row
   * it has ever shown.
   *
   * Only a committed read prunes: a candidate render may be discarded, and the row it dropped
   * from its own tree was never actually removed from the list a committed subscriber shows.
   */
  private committedRowsOf(
    fieldId: string,
    keys: readonly (string | number)[],
    addressing: RowAddressing | undefined,
  ): readonly RowRef[] {
    const live = new Set(keys.map((rowKey) => bindingKey(fieldId, rowKey)));
    const prefix = `${fieldId}@`;
    for (const key of this.rows.keys()) {
      if (key.startsWith(prefix) && !live.has(key)) this.rows.delete(key);
    }
    return this.rowObjectsOf(fieldId, keys, addressing);
  }

  private rowObjectsOf(
    fieldId: string,
    keys: readonly (string | number)[],
    addressing: RowAddressing | undefined,
  ): readonly RowRef[] {
    return Object.freeze(keys.map((rowKey) => this.row(fieldId, rowKey, addressing)));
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
