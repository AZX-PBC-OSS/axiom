import {
  assertNever,
  isRecord,
  isWireValue,
  rowKeyToken,
  rowKeyValue,
} from '@azx-pbc/axiom-runtime';
import type { EngineOperation, FieldRef, WireValue } from '@azx-pbc/axiom-runtime';
import type { FieldFacts } from './fields.js';
import { bindingKey, bindingRef } from './bindings.js';
import { userWriteRefs } from './proposals.js';
import { isWireArray } from './wire-value.js';

/**
 * Where one array's value lives, so a whole-record write can tell which arrays it owns.
 *
 * `path` is the record path the array itself sits at — a container write replaces everything
 * below the path it names, and every array under it is sealed by that write.
 */
export interface ArrayDeclaration {
  readonly fieldId: string;
  readonly path: readonly string[];
}

/** One committed row whose session identity moved with its key. */
export interface RowRename {
  readonly arrayFieldId: string;
  readonly fromRowKey: string | number;
  readonly toRowKey: string | number;
}

/** One row a committed batch removed, or sealed across a boundary it cannot be carried over. */
interface RetiredRow {
  readonly arrayFieldId: string;
  readonly rowKey: string | number;
}

/** What one committed batch did to the session-owned identity of its rows. */
export interface RowTransitions {
  /** Rows that left: an explicit removal, or a row a container boundary dropped or sealed. */
  readonly retired: readonly RetiredRow[];
  /** Rows that kept their identity at a new address, keyed by where they were before the batch. */
  readonly renames: readonly RowRename[];
  /** The committed binding each user write landed on, or `undefined` when its row left. */
  readonly userWrites: readonly (FieldRef | undefined)[];
  /**
   * The pre-batch binding each user write reads as its before value, or `undefined` for a row the
   * batch itself created. Aligned with the caller's writes, like `userWrites`.
   */
  readonly priorUserWrites: readonly (FieldRef | undefined)[];
}

/** Everything one fold reads: the declaration, the batch, and the rows either side of it. */
export interface RowTransitionInput {
  /** Every array the artifact declares. */
  readonly arrays: readonly ArrayDeclaration[];
  readonly facts: ReadonlyMap<string, FieldFacts>;
  /** The keys each affected array addressed before the batch committed. */
  readonly priorRows: ReadonlyMap<string, readonly (string | number)[]>;
  /** The keys each affected array addresses now that it has committed. */
  readonly committedRows: ReadonlyMap<string, readonly (string | number)[]>;
  readonly operations: readonly EngineOperation[];
  /**
   * The user writes to carry into committed state. These are normally the operation writes in
   * issue order, and can also include a high-level container write that structural operations
   * stand in for. Each entry is matched to its own operation lineage, so extra provenance cannot
   * disconnect a later row write from the row it renamed.
   */
  readonly userWrites: readonly FieldRef[];
}

/**
 * One row's identity across a batch: where it started, where it is now, and whether this batch
 * created it.
 *
 * The object survives a rename, so a write recorded before its row moved still names the same
 * row afterwards. `fresh` is what keeps a row this batch created from being retired as though a
 * mounted control held it: nothing outside the batch ever saw its first key.
 */
interface Lineage {
  readonly originKey: string | number;
  currentKey: string | number;
  readonly fresh: boolean;
  alive: boolean;
}

/**
 * The identity a committed batch moved, in session terms.
 *
 * The engine reports an outcome, not a history: after a keystroke it states the rows the record
 * now holds, and nothing about the row that used to be under `r0` now being under `r1`. The
 * session's per-binding state — what was touched, what was typed, which writers a mounted control
 * captured — is keyed by binding, so moving it needs the history. This fold reconstructs exactly
 * that from the operations the session committed.
 *
 * A row's identity is a `Lineage`, keyed strictly by `rowKeyToken` so the integer `1` and the
 * text `'1'` are never one row, and moved by the four operations that can change a key: a natural
 * key member write, a value-identified element write, a whole-row natural record write (a fresh
 * boundary rather than a rename), and a `replace()`/enclosing record write (a seal).
 *
 * Pure: it reads declarations and operations and states what moved. Committing that answer to the
 * session's caches is the store's job.
 */
export function foldRowTransitions(input: RowTransitionInput): RowTransitions {
  const { facts, priorRows, committedRows, operations, userWrites } = input;
  /** The lineage each array currently holds, by row-key token. */
  const tables = new Map<string, Map<string, Lineage>>();
  const retired: RetiredRow[] = [];
  /**
   * Arrays that received an unkeyed row introduction (such as an assigned-row append, insert, or
   * positional container write), so any unseen row key referenced later in the same batch is
   * treated as newly created rather than pre-existing.
   */
  const unkeyedIntroduced = new Set<string>();
  /**
   * The lineage each user write was issued against, in issue order.
   *
   * Resolved here rather than at the end, because a write recorded against `a` before the same
   * batch renamed that row to `b` still belongs to the row that became `b` — and `a` may since
   * have been handed to another row. A write that names no row (`undefined`) is a top-level
   * field or the container itself, which no rename can move.
   */
  const wrote: { readonly ref: FieldRef; readonly lineage: Lineage | undefined }[] = [];

  const containerOf = (fieldId: string): string => facts.get(fieldId)?.arrayContainerId ?? fieldId;

  const tableOf = (arrayFieldId: string): Map<string, Lineage> => {
    const existing = tables.get(arrayFieldId);
    if (existing !== undefined) return existing;
    const table = new Map<string, Lineage>();
    for (const rowKey of priorRows.get(arrayFieldId) ?? []) {
      const lineage: Lineage = {
        originKey: rowKey,
        currentKey: rowKey,
        fresh: false,
        alive: true,
      };
      table.set(rowKeyToken(rowKey), lineage);
    }
    tables.set(arrayFieldId, table);
    return table;
  };

  /** The lineage at one token, materialised on first mention so a later move carries it. */
  const lineageAt = (arrayFieldId: string, rowKey: string | number, fresh = false): Lineage => {
    const table = tableOf(arrayFieldId);
    const token = rowKeyToken(rowKey);
    const existing = table.get(token);
    if (existing !== undefined) return existing;
    const lineage: Lineage = {
      originKey: rowKey,
      currentKey: rowKey,
      fresh,
      alive: true,
    };
    table.set(token, lineage);
    return lineage;
  };

  const move = (arrayFieldId: string, from: string | number, to: string | number): void => {
    const table = tableOf(arrayFieldId);
    const origin = rowKeyToken(from);
    const lineage = lineageAt(arrayFieldId, from, unkeyedIntroduced.has(arrayFieldId));
    if (origin !== rowKeyToken(to)) {
      table.delete(origin);
      lineage.currentKey = to;
      table.set(rowKeyToken(to), lineage);
    }
  };

  /** Takes one row out of the session's hands, retiring the address a mounted control may hold. */
  const kill = (arrayFieldId: string, rowKey: string | number): void => {
    const lineage = lineageAt(arrayFieldId, rowKey);
    lineage.alive = false;
    tableOf(arrayFieldId).delete(rowKeyToken(lineage.currentKey));
    if (!lineage.fresh) retired.push({ arrayFieldId, rowKey: lineage.originKey });
  };

  /** Seals rows a container write dropped, keeping lineages whose current key survives the write. */
  const seal = (writtenPath: readonly string[], value: WireValue | undefined): void => {
    for (const array of input.arrays) {
      if (!isUnder(array.path, writtenPath)) continue;
      const arrayFieldId = array.fieldId;
      const surviving = rowKeysIn(array, writtenPath, value, facts);
      const table = tableOf(arrayFieldId);
      for (const [token, lineage] of [...table]) {
        // Survival depends on the lineage's current key at this boundary, regardless of whether
        // it moved earlier in the batch. A row absent here is retired even when a later operation
        // re-appends the same key.
        if (surviving === undefined || surviving.has(token)) continue;
        lineage.alive = false;
        table.delete(token);
        if (!lineage.fresh) retired.push({ arrayFieldId, rowKey: lineage.originKey });
      }
      // The boundary can introduce a row without an append/insert operation. Register that row as
      // fresh now so a later write in the batch neither reads a prior occupant's before value nor
      // retires the new row as though it had been mounted before the batch.
      if (surviving !== undefined) {
        for (const rowKey of surviving.values()) lineageAt(arrayFieldId, rowKey, true);
      } else {
        unkeyedIntroduced.add(arrayFieldId);
      }
    }
  };

  for (const operation of operations) {
    for (const ref of userWriteRefs(operation)) {
      // Materialise the lineage now if this write is the row's first mention, so a rename later in
      // the same batch carries the row this write was issued against.
      if (ref.rowKey === undefined) {
        wrote.push({ ref, lineage: undefined });
      } else {
        const arrayFieldId = containerOf(ref.fieldId);
        wrote.push({
          ref,
          lineage: lineageAt(arrayFieldId, ref.rowKey, unkeyedIntroduced.has(arrayFieldId)),
        });
      }
    }
    switch (operation.kind) {
      case 'value': {
        const ref = operation.ref;
        if (ref.rowKey === undefined) {
          seal(pathOf(facts, ref.fieldId), operation.value);
          continue;
        }
        const arrayFieldId = containerOf(ref.fieldId);
        // The write names this row, so its identity has to exist even when no earlier operation
        // did: a later rename in the same batch moves the row the user just typed in.
        lineageAt(arrayFieldId, ref.rowKey, unkeyedIntroduced.has(arrayFieldId));
        const renamed = renamedBy(facts, ref.fieldId, ref.rowKey, operation.value);
        if (renamed === undefined) continue;
        if (isWholeNaturalRecord(facts, ref.fieldId)) {
          // The runtime keeps a whole-row write's provenance at the key it was issued for, so a
          // migrated identity here would contradict it. A fresh row is the honest answer.
          kill(arrayFieldId, ref.rowKey);
          lineageAt(arrayFieldId, renamed, true);
          continue;
        }
        move(arrayFieldId, ref.rowKey, renamed);
        continue;
      }
      case 'null':
      case 'remove': {
        const ref = operation.ref;
        if (ref.rowKey === undefined) {
          seal(pathOf(facts, ref.fieldId), undefined);
        } else {
          const arrayFieldId = containerOf(ref.fieldId);
          lineageAt(arrayFieldId, ref.rowKey, unkeyedIntroduced.has(arrayFieldId));
        }
        continue;
      }
      case 'append':
      case 'insert': {
        const appended = appendedRowKey(facts, operation.fieldId, operation.value);
        if (appended !== undefined) lineageAt(operation.fieldId, appended, true);
        else unkeyedIntroduced.add(operation.fieldId);
        continue;
      }
      case 'removeRow':
        kill(operation.fieldId, operation.rowKey);
        continue;
      case 'move':
        // A reorder changes no row's address, so every identity and every mount survives it.
        continue;
      case 'context':
      case 'env':
      case 'access':
        // A session input names no row.
        continue;
      default:
        assertNever(operation);
    }
  }

  const addressed = addressedIn(committedRows);
  // A rename whose new address is withheld still happened in the record. It cannot migrate a
  // mounted control to an address the projection does not carry, but its old address must be
  // retired: otherwise a later row appended under that key inherits the renamed row's identity.
  for (const [arrayFieldId, table] of tables) {
    const addresses = addressed(arrayFieldId);
    for (const lineage of table.values()) {
      if (!lineage.alive || lineage.fresh) continue;
      if (rowKeyToken(lineage.originKey) === rowKeyToken(lineage.currentKey)) continue;
      if (!addresses.has(rowKeyToken(lineage.currentKey))) {
        retired.push({ arrayFieldId, rowKey: lineage.originKey });
      }
    }
  }
  // Match each requested write to the operation that stated it. A combined proposal can prepend
  // inherited provenance to the candidate's own writes, so one extra reference must not disable
  // lineage for every row write that follows it. Per-key cursors preserve repeated writes without
  // scanning earlier entries again.
  const writePools = new Map<
    string,
    { readonly lineages: (Lineage | undefined)[]; next: number }
  >();
  for (const entry of wrote) {
    const key = bindingKey(entry.ref.fieldId, entry.ref.rowKey);
    const pool = writePools.get(key);
    if (pool === undefined) writePools.set(key, { lineages: [entry.lineage], next: 0 });
    else pool.lineages.push(entry.lineage);
  }
  const writeLineages = userWrites.map((ref) => {
    const pool = writePools.get(bindingKey(ref.fieldId, ref.rowKey));
    if (pool === undefined || pool.next >= pool.lineages.length) return undefined;
    const lineage = pool.lineages[pool.next];
    pool.next += 1;
    return lineage;
  });
  return {
    retired,
    renames: renamesOf(tables, addressed),
    userWrites: userWrites.map((ref, index) =>
      committedRefOf(ref, writeLineages[index], addressed, containerOf),
    ),
    priorUserWrites: userWrites.map((ref, index) => {
      const lineage = writeLineages[index];
      if (lineage === undefined) return ref;
      // A row this batch appended, or one a whole-row write re-created, has no before value at the
      // key it now holds. Looking up its first key could read the row that key belonged to earlier.
      if (lineage.fresh) return undefined;
      return { fieldId: ref.fieldId, rowKey: lineage.originKey };
    }),
  };
}

/** Every array the artifact declares, with the record path its value lives at. */
export function arrayDeclarationsOf(
  facts: ReadonlyMap<string, FieldFacts>,
): readonly ArrayDeclaration[] {
  const declarations: ArrayDeclaration[] = [];
  for (const [fieldId, entry] of facts) {
    if (entry.field.primitive === 'array' && entry.arrayContainerId === undefined) {
      declarations.push({ fieldId, path: entry.path });
    }
  }
  return Object.freeze(declarations);
}

/** Each array's member fields, indexed once so one moved row's bindings need no artifact walk. */
export function membersByArrayOf(
  facts: ReadonlyMap<string, FieldFacts>,
): ReadonlyMap<string, readonly string[]> {
  const members = new Map<string, string[]>();
  for (const [fieldId, entry] of facts) {
    const containerId = entry.arrayContainerId;
    if (containerId === undefined) continue;
    const list = members.get(containerId);
    if (list === undefined) members.set(containerId, [fieldId]);
    else list.push(fieldId);
  }
  return new Map([...members].map(([fieldId, list]) => [fieldId, Object.freeze(list)] as const));
}

/** One binding moving to the address its row now holds, as its two keys and its two references. */
export interface RenameMove {
  readonly fromKey: string;
  readonly toKey: string;
  readonly from: FieldRef;
  readonly to: FieldRef;
  readonly toRowKey: string | number;
}

/** One array's renames, in the order the fold stated them. */
export function groupRenames(
  renames: readonly RowRename[],
): ReadonlyMap<string, readonly RowRename[]> {
  const byArray = new Map<string, RowRename[]>();
  for (const rename of renames) {
    const list = byArray.get(rename.arrayFieldId);
    if (list === undefined) byArray.set(rename.arrayFieldId, [rename]);
    else list.push(rename);
  }
  return byArray;
}

/** Every binding one array's renames move: the array itself and each member field it holds. */
export function bindingMoves(
  fieldIds: readonly string[],
  renames: readonly RowRename[],
): readonly RenameMove[] {
  const moves: RenameMove[] = [];
  for (const rename of renames) {
    for (const fieldId of fieldIds) {
      moves.push({
        fromKey: bindingKey(fieldId, rename.fromRowKey),
        toKey: bindingKey(fieldId, rename.toRowKey),
        from: bindingRef(fieldId, rename.fromRowKey),
        to: bindingRef(fieldId, rename.toRowKey),
        toRowKey: rename.toRowKey,
      });
    }
  }
  return moves;
}

/**
 * Moves the keys one batch of renames carried, in two phases so a swap is safe.
 *
 * Every key is removed before any is added: two rows that exchanged addresses would otherwise end
 * with one entry, the second removal taking the key the first rename had just written.
 */
export function migrateSet(keys: Set<string>, moves: readonly RenameMove[]): void {
  const moved: string[] = [];
  for (const move of moves) {
    if (!keys.delete(move.fromKey)) continue;
    moved.push(move.toKey);
  }
  for (const key of moved) keys.add(key);
}

/**
 * The arrays a whole-value write replaces the rows of.
 *
 * A container write names a field, not a row: the value at that record path is replaced whole, so
 * every array living at or below the path is sealed by it. The session's snapshot of the batch and
 * the fold both need the same answer, so it is stated once here.
 */
export function sealedArrayIds(
  arrays: readonly ArrayDeclaration[],
  writtenPath: readonly string[],
): readonly string[] {
  return arrays.filter((array) => isUnder(array.path, writtenPath)).map((array) => array.fieldId);
}

/**
 * The row keys one array holds in a value, indexed by wire-typed token.
 *
 * Natural and value keys are carried by the written elements. Assigned ids are not: a positional
 * assigned-row write keeps the engine's manifest, so `undefined` says its surviving ids cannot be
 * read from the value and its unchanged lineages must be left alone. A missing or non-array value
 * is a known empty container for every addressing mode. An empty `writtenPath` reads the array
 * from a whole record, which also gives the transition fold the pre-commit rows access withholds.
 */
export function rowKeysIn(
  array: ArrayDeclaration,
  writtenPath: readonly string[],
  value: WireValue | undefined,
  facts: ReadonlyMap<string, FieldFacts>,
): ReadonlyMap<string, string | number> | undefined {
  let current: unknown = value;
  for (const segment of array.path.slice(writtenPath.length)) {
    if (!isRecord(current)) return new Map();
    current = current[segment];
  }
  // Validate only the array reached by the path, not every enclosing subtree again at each step.
  if (!isWireValue(current) || !isWireArray(current)) return new Map();
  if (facts.get(array.fieldId)?.field.rowKey?.mode === 'assigned') return undefined;
  const rows = new Map<string, string | number>();
  for (const element of current) {
    const key = appendedRowKey(facts, array.fieldId, element);
    if (key !== undefined) rows.set(rowKeyToken(key), key);
  }
  return rows;
}

/** The rows a committed batch moved, in the order their arrays are ordered. */
function renamesOf(
  tables: ReadonlyMap<string, Map<string, Lineage>>,
  addressed: (arrayFieldId: string) => ReadonlySet<string>,
): readonly RowRename[] {
  const renames: RowRename[] = [];
  for (const [arrayFieldId, table] of tables) {
    const addresses = addressed(arrayFieldId);
    for (const lineage of table.values()) {
      if (!lineage.alive || lineage.fresh) continue;
      if (rowKeyToken(lineage.originKey) === rowKeyToken(lineage.currentKey)) continue;
      if (!addresses.has(rowKeyToken(lineage.currentKey))) continue;
      renames.push({
        arrayFieldId,
        fromRowKey: lineage.originKey,
        toRowKey: lineage.currentKey,
      });
    }
  }
  return renames;
}

/** The committed binding one user write landed on, or `undefined` when its row is gone. */
function committedRefOf(
  ref: FieldRef,
  lineage: Lineage | undefined,
  addressed: (arrayFieldId: string) => ReadonlySet<string>,
  containerOf: (fieldId: string) => string,
): FieldRef | undefined {
  if (ref.rowKey === undefined) return ref;
  // A dead lineage's original key may now name a fresh row. Its write belongs to neither that
  // row nor the address it left, so only a lineage still alive can carry the write forward.
  if (lineage !== undefined && !lineage.alive) return undefined;
  const rowKey = lineage?.currentKey ?? ref.rowKey;
  if (!addressed(containerOf(ref.fieldId)).has(rowKeyToken(rowKey))) return undefined;
  return { fieldId: ref.fieldId, rowKey };
}

/** The committed keys of each array, as the tokens the fold keys lineages by, built on first use. */
function addressedIn(
  committedRows: ReadonlyMap<string, readonly (string | number)[]>,
): (arrayFieldId: string) => ReadonlySet<string> {
  const sets = new Map<string, ReadonlySet<string>>();
  return (arrayFieldId) => {
    const cached = sets.get(arrayFieldId);
    if (cached !== undefined) return cached;
    const built = new Set(
      (committedRows.get(arrayFieldId) ?? []).map((rowKey) => rowKeyToken(rowKey)),
    );
    sets.set(arrayFieldId, built);
    return built;
  };
}

/** Whether the path a write names encloses an array's own path. */
function isUnder(path: readonly string[], writtenPath: readonly string[]): boolean {
  return (
    path.length >= writtenPath.length && writtenPath.every((step, index) => path[index] === step)
  );
}

/** Where one field's value lives, for the seal a whole-value write states. */
function pathOf(facts: ReadonlyMap<string, FieldFacts>, fieldId: string): readonly string[] {
  return facts.get(fieldId)?.path ?? [fieldId];
}

/**
 * The key a `value` write re-identifies its row to, or `undefined` when it moves nothing.
 *
 * Three shapes can change a row's address, and only these: the declared natural-key member of the
 * row, the element of a value-identified array, and a whole natural-key row written as a record.
 * An assigned row's key is an id the host's factory minted, so no value can move it.
 */
function renamedBy(
  facts: ReadonlyMap<string, FieldFacts>,
  fieldId: string,
  rowKey: string | number,
  value: unknown,
): string | number | undefined {
  const containerId = facts.get(fieldId)?.arrayContainerId;
  if (containerId !== undefined) {
    const keyFieldId = facts.get(containerId)?.field.rowKey?.fieldId;
    if (keyFieldId !== fieldId) return undefined;
    const renamed = rowKeyValue(value);
    return renamed === undefined || rowKeyToken(renamed) === rowKeyToken(rowKey)
      ? undefined
      : renamed;
  }
  const declaration = facts.get(fieldId)?.field;
  if (declaration?.primitive !== 'array') return undefined;
  const keyed = appendedRowKey(facts, fieldId, value);
  return keyed === undefined || rowKeyToken(keyed) === rowKeyToken(rowKey) ? undefined : keyed;
}

/** Whether a row-scoped value write replaces a whole natural-key record. */
function isWholeNaturalRecord(facts: ReadonlyMap<string, FieldFacts>, fieldId: string): boolean {
  const declaration = facts.get(fieldId)?.field;
  return declaration?.primitive === 'array' && declaration.rowKey?.mode === 'natural';
}

/** The key an appended, inserted or whole-written element states, when its value carries one. */
export function appendedRowKey(
  facts: ReadonlyMap<string, FieldFacts>,
  fieldId: string,
  value: unknown,
): string | number | undefined {
  const key = facts.get(fieldId)?.field.rowKey;
  if (key === undefined) return rowKeyValue(value);
  if (key.mode !== 'natural' || key.fieldId === undefined || !isRecord(value)) return undefined;
  const raw: unknown = value[key.fieldId];
  return rowKeyValue(raw);
}
