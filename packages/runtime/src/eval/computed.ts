import { asDecimalString } from '../expr/decimal.js';
import { isSafeInteger } from '../model/integer.js';
import type { CompiledField, ComputedValue, Undetermined, WireValue } from '../model/types.js';
import { isUndetermined, UNKNOWN } from '../model/types.js';
import { rowKeyToken, toWireValue, wireDeclarationOf } from '../model/wire.js';
import type { Evaluated } from './expression.js';

/**
 * The computed-value overlay, `spec/semantics/rules-v1.md`.
 *
 * One evaluation owns one overlay. A writer's semantic result is recorded under the field it
 * owns, and every read of that field yields the entry rather than the submitted value: the
 * writer is the sole authority for a `compute` target, so there is no `overlay.get(id) ??
 * input.values[id]` fallback to leak a stale or tampered submission through an undetermined
 * computation. A `defaultCompute` is the exception the language states: while an override
 * record is active the stored value is the field's value, so no entry is recorded and the
 * reader resolves the submission as usual.
 *
 * The overlay is a plain mutable map rather than a class because its lifetime is one
 * evaluation and its identity is the map, not a type the contract exposes.
 */

/** One row-scoped entry, kept with the key it was stored under so a fork copies it whole. */
interface RowEntry {
  readonly rowKey: string | number;
  readonly value: ComputedValue;
}

/** The writable overlay one evaluation fills in dependency order. */
export interface ComputedOverlay {
  /** The entry a writer produced for a declared field, or `undefined` when none applies. */
  get(fieldId: string): ComputedValue | undefined;
  /** Records a writer's result. The writer owns the field from now on. */
  set(fieldId: string, value: ComputedValue): void;
  /**
   * The entry a row-scoped writer produced for one row's member, keyed by the array's
   * natural or assigned row key rather than an array position.
   */
  getRow(fieldId: string, rowKey: string | number): ComputedValue | undefined;
  /** Records one row's written member. The writer owns `(fieldId, rowKey)` from now on. */
  setRow(fieldId: string, rowKey: string | number, value: ComputedValue): void;
  /**
   * Drops every entry one writer owns, so a writer that no longer produces a value (a
   * `defaultCompute` whose override became active) does not leave a stale one shadowing the
   * submitted value. A stateless evaluation gets this for free from a fresh overlay; a session
   * that retains one must state it.
   */
  clear(fieldId: string): void;
  /** Every field a writer owns, whether or not it has produced an entry yet. */
  readonly writers: ReadonlySet<string>;
  /**
   * A copy of this overlay with its own maps.
   *
   * A session keeps the computed values of one committed state and derives the next state
   * from them; forking is what lets a preview or a batch's staged operation read and write
   * entries without touching the values the committed state still answers from.
   */
  fork(): ComputedOverlay;
}

/** An empty overlay that knows which fields writers own. */
export function computedOverlay(writers: ReadonlySet<string>): ComputedOverlay {
  const entries = new Map<string, ComputedValue>();
  const rows = new Map<string, Map<string, RowEntry>>();
  return {
    get: (fieldId) => entries.get(fieldId),
    set: (fieldId, value) => {
      entries.set(fieldId, value);
    },
    getRow: (fieldId, rowKey) => rows.get(fieldId)?.get(rowKeyToken(rowKey))?.value,
    setRow: (fieldId, rowKey, value) => {
      // The token carries the wire type, so the integer `7` and the text `"7"` never name
      // one row.
      const token = rowKeyToken(rowKey);
      const entriesForField = rows.get(fieldId);
      if (entriesForField === undefined) rows.set(fieldId, new Map([[token, { rowKey, value }]]));
      else entriesForField.set(token, { rowKey, value });
    },
    clear: (fieldId) => {
      entries.delete(fieldId);
      rows.delete(fieldId);
    },
    writers,
    fork: () => {
      const copy = computedOverlay(writers);
      for (const [fieldId, value] of entries) copy.set(fieldId, value);
      for (const [fieldId, rowsForField] of rows) {
        for (const entry of rowsForField.values()) copy.setRow(fieldId, entry.rowKey, entry.value);
      }
      return copy;
    },
  };
}

/**
 * An overlay that reads through to `parent` and records any writes or clears in a local layer,
 * without copying or mutating `parent`.
 *
 * Pre-override evidence evaluation runs one isolated expression per overridden row at its writer
 * point; copying the whole parent overlay on every row scales quadratically once an earlier item
 * writer populates row entries. A layered view opens in O(1) while containing any write that a
 * nested `rule_ok` evaluation records.
 */
export function layeredOverlay(parent: ComputedOverlay): ComputedOverlay {
  let entries: Map<string, ComputedValue> | undefined;
  let rows: Map<string, Map<string, RowEntry>> | undefined;
  let cleared: Set<string> | undefined;
  return {
    get: (fieldId) => {
      const local = entries?.get(fieldId);
      if (local !== undefined) return local;
      if (cleared?.has(fieldId)) return undefined;
      return parent.get(fieldId);
    },
    set: (fieldId, value) => {
      entries ??= new Map();
      entries.set(fieldId, value);
    },
    getRow: (fieldId, rowKey) => {
      const local = rows?.get(fieldId)?.get(rowKeyToken(rowKey))?.value;
      if (local !== undefined) return local;
      if (cleared?.has(fieldId)) return undefined;
      return parent.getRow(fieldId, rowKey);
    },
    setRow: (fieldId, rowKey, value) => {
      const token = rowKeyToken(rowKey);
      rows ??= new Map();
      const entriesForField = rows.get(fieldId);
      if (entriesForField === undefined) rows.set(fieldId, new Map([[token, { rowKey, value }]]));
      else entriesForField.set(token, { rowKey, value });
    },
    clear: (fieldId) => {
      cleared ??= new Set();
      cleared.add(fieldId);
      entries?.delete(fieldId);
      rows?.delete(fieldId);
    },
    writers: parent.writers,
    fork: () => {
      const copy = parent.fork();
      if (cleared !== undefined) {
        for (const fieldId of cleared) copy.clear(fieldId);
      }
      if (entries !== undefined) {
        for (const [fieldId, value] of entries) copy.set(fieldId, value);
      }
      if (rows !== undefined) {
        for (const [fieldId, rowsForField] of rows) {
          for (const entry of rowsForField.values()) {
            copy.setRow(fieldId, entry.rowKey, entry.value);
          }
        }
      }
      return copy;
    },
  };
}

/** A computed value the writer could not produce, with the sentinel it reports. */
export function undeterminedValue(sentinel: Undetermined): ComputedValue {
  return { kind: 'undetermined', sentinel };
}

/**
 * The wire value a writer's decided result writes.
 *
 * The write boundary renders the target primitive canonically: `if` and `coalesce` unify an
 * integer branch with a decimal one, so a decimal target can receive an integer at run time,
 * and the wire contract spells a decimal as canonical text. A JSON number would be read as a
 * different value (and `7` would reach the host as a number the decimal declaration refuses).
 * Every result is validated through the target declaration; a value the declaration does not
 * admit throws, and the caller reports the writer `UNKNOWN` instead of writing a coerced
 * value.
 */
function writeValue(field: CompiledField | undefined, value: WireValue, path: string): WireValue {
  if (field === undefined) return value;
  const rendered =
    field.primitive === 'decimal' && typeof value === 'number' && isSafeInteger(value)
      ? asDecimalString(String(value), path)
      : value;
  return toWireValue(rendered, path, wireDeclarationOf(field));
}

/**
 * The semantic result of one writer's expression: an absent read is `UNKNOWN`, an
 * undetermined operand propagates, and a decided value is rendered against the target.
 *
 * `field` is the declaration the writer writes, or `undefined` for a writer that names no
 * target; such a writer still reports a value but contributes no overlay entry.
 */
export function renderComputedValue(
  field: CompiledField | undefined,
  evaluated: Evaluated,
  path: string,
): ComputedValue {
  if (evaluated.kind === 'absent') return undeterminedValue(UNKNOWN);
  if (isUndetermined(evaluated.value)) return undeterminedValue(evaluated.value);
  return {
    kind: 'decided',
    value: writeValue(field, evaluated.value, path),
    ...(evaluated.withheldMembers === undefined
      ? {}
      : { withheldMembers: evaluated.withheldMembers }),
    ...(evaluated.withheldRows === undefined ? {} : { withheldRows: evaluated.withheldRows }),
    ...(evaluated.undeterminedRows === undefined
      ? {}
      : { undeterminedRows: evaluated.undeterminedRows }),
  };
}
