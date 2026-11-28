import type { WireValue } from '../../model/types.js';
import { sameWireValue } from '../../model/values.js';
import { rowKeyToken } from '../../model/wire.js';
import type { FormState } from '../state/derive.js';
import type { FieldComputation, FormFieldState, FormRowState } from '../state/field-state.js';
import type { ValueState } from '../state/value-state.js';
import { noteBindingDiffExamination } from './measurement.js';

/**
 * What a commit changed, in the terms a host's store applies: `[ENGINE-4.1.1]`, `[ENGINE-4.1.2]`.
 *
 * A patch names the binding it applies to and carries only a value the binding may receive. A
 * value that is withheld, masked or hidden produces no patch at all — a transition into
 * withholds is delivered by the notification that the binding's facts changed, never by a
 * patch that would spell or imply the value. There is no patch for an unchanged value, and the
 * patch of a commit that changed an array's ordered identity carries that identity beside the
 * values the binding may receive.
 */
export type EnginePatch =
  | {
      readonly kind: 'value';
      readonly fieldId: string;
      readonly rowKey?: string | number;
      readonly value: WireValue;
    }
  | {
      readonly kind: 'removed';
      readonly fieldId: string;
      readonly rowKey?: string | number;
    }
  | {
      readonly kind: 'structure';
      readonly fieldId: string;
      readonly rowIds: readonly (string | number)[];
      readonly values?: readonly WireValue[];
    };

/** The value a binding may be delivered, or `undefined` when a patch may not carry one. */
function delivered(
  state: ValueState | undefined,
  computation?: FieldComputation,
): { readonly kind: 'value'; readonly value: WireValue } | { readonly kind: 'absent' } | undefined {
  if (state === undefined) return undefined;
  if (state.kind === 'value') return { kind: 'value', value: state.value };
  // A writer owns its target's value: the field entry states the submitted value beside the
  // computed one, and the computed one is what a binding is delivered.
  if (state.kind === 'absent' && computation?.kind === 'value') {
    return { kind: 'value', value: computation.value };
  }
  if (state.kind === 'absent') return { kind: 'absent' };
  return undefined;
}

/** One binding's value patch, when the delivered value changed. */
function valuePatch(
  fieldId: string,
  rowKey: string | number | undefined,
  before: ValueState | undefined,
  after: ValueState | undefined,
  beforeComputation?: FieldComputation,
  afterComputation?: FieldComputation,
): EnginePatch | undefined {
  const from = delivered(before, beforeComputation);
  const to = delivered(after, afterComputation);
  if (to === undefined) return undefined;
  if (from !== undefined) {
    if (from.kind === 'value' && to.kind === 'value' && sameWireValue(from.value, to.value)) {
      return undefined;
    }
    if (from.kind === 'absent' && to.kind === 'absent') return undefined;
  }
  const named = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
  return to.kind === 'value'
    ? { kind: 'value', ...named, value: to.value }
    : { kind: 'removed', ...named };
}

/** The row states of one field, keyed by the row token so `1` and `"1"` never collide. */
function rowsByToken(field: FormFieldState | undefined): Map<string, FormRowState> {
  return new Map((field?.rows ?? []).map((row) => [rowKeyToken(row.rowKey), row] as const));
}

/**
 * The patches one commit emits.
 *
 * A field's own value and each addressed row's value are compared separately, so editing one
 * row of an array emits one row patch rather than rewriting the container. A commit that
 * changed an array's ordered identity contributes one patch naming the array and its new
 * identity, whatever changed it.
 *
 * An entry that is the very object the observed state holds moved nothing, so it is not
 * examined: an untouched container would otherwise walk every row of a form it did not change.
 */
export function patchesBetween(previous: FormState, next: FormState): readonly EnginePatch[] {
  const patches: EnginePatch[] = [];
  const previousFields = new Map(previous.fields.map((field) => [field.fieldId, field] as const));
  for (const field of next.fields) {
    const before = previousFields.get(field.fieldId);
    if (before === field) continue;
    noteBindingDiffExamination();
    const own = valuePatch(
      field.fieldId,
      undefined,
      before?.value,
      field.value,
      before?.computation,
      field.computation,
    );
    if (own !== undefined) patches.push(own);
    if (firstRowOf(field) === undefined) continue;
    const beforeRows = rowsByToken(before);
    for (const row of field.rows ?? []) {
      const changed = valuePatch(
        field.fieldId,
        row.rowKey,
        beforeRows.get(rowKeyToken(row.rowKey))?.value,
        row.value,
        beforeRows.get(rowKeyToken(row.rowKey))?.computation,
        row.computation,
      );
      if (changed !== undefined) patches.push(changed);
    }
  }
  // A subscriber applies an identity change to a store keyed by row, so the commit states it
  // whenever the ordered identity moved — whether a structural operation moved it or a write to
  // a natural-key or value-identified row re-keyed the row it addressed, `[ENGINE-4.1.1]`.
  // Only the container states it: a member's row keys are the container's, so one patch carries
  // the identity every row binding of the field follows. A batch states its net committed
  // structure once: an append removed by a later operation, or two moves that restore the order,
  // has no structural delta for a subscriber to apply.
  for (const field of next.fields) {
    if (field.addressableRows === undefined) continue;
    // An identity patch carries row keys and, in its length, the row count, so a container the
    // binding may not receive states neither: `[ENGINE-4.1.2]` has a withheld value produce no
    // patch at all, and its row count is a property derived from it.
    if (field.value.kind !== 'value' && field.value.kind !== 'absent') continue;
    const previousField = previousFields.get(field.fieldId);
    // The same object the observed state holds has the order it already observed.
    if (previousField === field) continue;
    if (sameRowOrder(previousField, field)) continue;
    patches.push(structurePatch(field));
  }
  return patches;
}

/** Whether the ordered identities a structural patch would carry actually changed. */
function sameRowOrder(
  previous: FormFieldState | undefined,
  next: FormFieldState | undefined,
): boolean {
  const before = previous?.rows?.map((row) => row.rowKey) ?? previous?.addressableRows ?? [];
  const after = next?.rows?.map((row) => row.rowKey) ?? next?.addressableRows ?? [];
  return (
    before.length === after.length &&
    before.every((key, index) => {
      const other = after[index];
      return other !== undefined && rowKeyToken(key) === rowKeyToken(other);
    })
  );
}

/** The first row of one field, so a field with no rows skips the row walk entirely. */
function firstRowOf(field: FormFieldState): FormRowState | undefined {
  return field.rows?.[0];
}

/** The identity patch for one array, with the values only when every row delivers one. */
function structurePatch(field: FormFieldState): EnginePatch {
  const rowIds = (field.rows ?? []).map((row) => row.rowKey);
  const values = (field.rows ?? []).map((row) => row.value);
  const deliverable = values.every((value) => value.kind === 'value');
  return {
    kind: 'structure',
    fieldId: field.fieldId,
    rowIds: rowIds.length > 0 ? rowIds : (field.addressableRows ?? []),
    ...(deliverable && values.length > 0
      ? { values: values.flatMap((value) => (value.kind === 'value' ? [value.value] : [])) }
      : {}),
  };
}
