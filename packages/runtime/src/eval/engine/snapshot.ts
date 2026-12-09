import type {
  Control,
  FieldAccess,
  FieldOption,
  FieldRef,
  OptionSource,
  Primitive,
  WireValue,
} from '../../model/types.js';
import type {
  ArrayCardinality,
  FieldComputation,
  FieldMessage,
  FormFieldState,
  FormRowState,
  RequiredStatus,
  RowAddressing,
} from '../state/field-state.js';
import type { UnavailableOption } from '../state/unavailable-options.js';
import type { ValueState } from '../state/value-state.js';
import type { FormState } from '../state/derive.js';
import { fieldKey } from '../access/projection.js';
import { rowKeyToken } from '../../model/wire.js';
import { freezeTree } from '../seal.js';
import { noteBindingSnapshotBuild } from '../state/measurement.js';
import { noteBindingDiffExamination } from './measurement.js';

/**
 * The facts one binding delivers, `[ENGINE-7.1.2]`.
 *
 * A binding is one field, or one row of it. The snapshot selects the derived entry's facts for
 * that binding and adds nothing: a field binding states the field's own answer, and a row
 * binding states the row's value and its per-row facts beside the field's delivery, with
 * `visible` conjuncting field visibility and the row's own resolved access not being `hidden`.
 * It is frozen, and the engine hands back the same object while its facts hold, so a control can
 * use it as an identity and a sibling's write leaves it alone.
 */
export interface EngineFieldState {
  readonly fieldId: string;
  readonly bindingKey: string;
  readonly rowKey?: string | number;
  readonly primitive: Primitive;
  readonly control?: Control;
  readonly labelKey?: string;
  readonly descriptionKey?: string;
  readonly visible: boolean;
  readonly access: FieldAccess;
  readonly value: ValueState;
  readonly enabled: boolean;
  readonly fillable: boolean;
  /**
   * Whether a `compute`/`defaultCompute` writer owns the value, so the record does not hold a
   * value a user entered there and an edit is never the reason it changed.
   */
  readonly systemComputed: boolean;
  readonly required: boolean;
  readonly missingRequired: RequiredStatus;
  /** The sentence the deciding `required` rule declared, when it declared one. */
  readonly requiredMessageKey?: string;
  readonly requiredParams?: Readonly<Record<string, WireValue>>;
  readonly requiredParamsWithheld?: true;
  readonly computation: FieldComputation;
  readonly messages: readonly FieldMessage[];
  readonly invalidValue?: WireValue;
  /**
   * Every declared or host-loaded option code this binding may not offer now, `ENGINE-7.1.7`.
   *
   * A row binding states its own row's answer: a member of an array holds one domain per row, so
   * a sibling's availability is not this row's fact. The engine never clears a held code; the
   * blocker readiness states is the answer about it.
   */
  readonly unavailableOptions?: readonly UnavailableOption[];
  readonly options?: readonly FieldOption[];
  readonly optionSource?: OptionSource;
  readonly members?: readonly string[];
  /** The row identities a container binding addresses; a row binding states its own row only. */
  readonly addressableRows?: readonly (string | number)[];
  readonly rowAddressing?: RowAddressing;
  /**
   * The declared entry count of an array, `MODEL-2.1.17`. A row binding omits it: a row is not
   * the list, and a container's count is not one row's fact.
   */
  readonly cardinality?: ArrayCardinality;
  /** Every row of the container. A row binding omits it, so a sibling's change cannot move it. */
  readonly rows?: readonly FormRowState[];
}
/** Structural equality over plain data, with object key order irrelevant. */
export function sameData(
  left: unknown,
  right: unknown,
  seen: WeakMap<object, object> = new WeakMap(),
): boolean {
  if (left === right) return true;
  if (typeof left !== typeof right) return false;
  if (left === null || right === null) return false;
  if (typeof left !== 'object' || typeof right !== 'object') return false;
  const known = seen.get(left);
  if (known === right) return true;
  seen.set(left, right);
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    return left.every((item, index) => sameData(item, right[index], seen));
  }
  const leftRecord = left as Readonly<Record<string, unknown>>;
  const rightRecord = right as Readonly<Record<string, unknown>>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) => Object.hasOwn(rightRecord, key) && sameData(leftRecord[key], rightRecord[key], seen),
  );
}

/**
 * One row index per frozen field entry.
 *
 * A binding's snapshot is asked whether it still addresses a row on every emit, once per mounted
 * binding, so a `find` over the rows is the quadratic-in-bindings term the engine pays per
 * keystroke. `FormFieldState` is frozen before it is cached, so the map cannot go stale; it dies
 * with the entry.
 */
const ROW_INDEXES: WeakMap<FormFieldState, ReadonlyMap<string, FormRowState>> = new WeakMap();

function rowIndex(field: FormFieldState): ReadonlyMap<string, FormRowState> {
  const cached = ROW_INDEXES.get(field);
  if (cached !== undefined) return cached;
  const index = new Map<string, FormRowState>();
  for (const row of field.rows ?? []) index.set(rowKeyToken(row.rowKey), row);
  ROW_INDEXES.set(field, index);
  return index;
}

export function rowStateOf(
  field: FormFieldState,
  rowKey: string | number,
): FormRowState | undefined {
  return rowIndex(field).get(rowKeyToken(rowKey));
}

/** The binding key one reference is registered under. */
export function bindingKeyOf(ref: FieldRef): string {
  return fieldKey(ref);
}

/** The reference one binding key names, so an eviction can ask the access answer about it. */
export function refOfBindingKey(key: string): FieldRef {
  const at = key.indexOf('@');
  if (at < 0) return { fieldId: key };
  const fieldId = key.slice(0, at);
  const token = key.slice(at + 1);
  const value = token.slice(token.indexOf(':') + 1);
  return { fieldId, rowKey: token.startsWith('number:') ? Number(value) : value };
}

/**
 * The state one binding delivers when the field no longer addresses its row.
 *
 * A control can outlive its row: a list removes a row and the host re-renders before the control
 * unmounts, a natural key is renamed, or a host mounts a detail control beside the list it reads
 * from. None of that is an error at a binding — there is simply no row to state. The binding is
 * invisible, empty and unfillable and carries no message; the declaration stays the field's, so a
 * control keeps the label and the accessible name it was given while it states nothing.
 *
 * A field id the artifact does not declare is still an error: that is a host bug, not a record
 * that moved, and the two must not share an answer.
 */
export function absentRowSnapshot(
  field: FormFieldState,
  rowKey: string | number,
): EngineFieldState {
  const base = snapshotOf(field, undefined);
  // A field-level snapshot is built from the declaration alone, so it cannot be absent; the
  // guard states that to the type system rather than asserting it.
  if (base === undefined) {
    throw new Error(`@azx-pbc/axiom-runtime: field ${field.fieldId} has no field-level snapshot`);
  }
  return freezeTree({
    fieldId: base.fieldId,
    bindingKey: fieldKey({ fieldId: base.fieldId, rowKey }),
    rowKey,
    primitive: base.primitive,
    ...(base.control === undefined ? {} : { control: base.control }),
    ...(base.labelKey === undefined ? {} : { labelKey: base.labelKey }),
    ...(base.descriptionKey === undefined ? {} : { descriptionKey: base.descriptionKey }),
    visible: false,
    access: base.access,
    value: { kind: 'absent' },
    enabled: false,
    fillable: false,
    systemComputed: false,
    required: false,
    // No row is not an answered requirement: the question cannot be asked of a binding that
    // addresses nothing, and `undetermined` is the state the engine already uses for that.
    missingRequired: 'undetermined',
    computation: base.computation,
    messages: [],
    ...(base.options === undefined ? {} : { options: base.options }),
    ...(base.optionSource === undefined ? {} : { optionSource: base.optionSource }),
    ...(base.members === undefined ? {} : { members: base.members }),
  });
}

/**
 * Whether one binding is visible on screen.
 *
 * A row binding inherits its field's visibility and hides when that row's own resolved access is
 * `hidden`, keeping `visible` consistent with `access` on per-row snapshots.
 */
export function isBindingVisible(field: FormFieldState, row: FormRowState | undefined): boolean {
  return field.visible && (row === undefined || row.access !== 'hidden');
}

/**
 * The snapshot one binding delivers, or `undefined` when the field declares no such row.
 *
 * A row binding takes its value and per-row facts from the row entry and its delivery facts
 * from the field, so the two can never disagree about a row the field itself refused. It does
 * not carry the field's row list: that list states every row, so a sibling's change would
 * replace this binding's snapshot and make a control re-render for a fact it does not read.
 */
export function snapshotOf(
  field: FormFieldState,
  rowKey: string | number | undefined,
): EngineFieldState | undefined {
  noteBindingSnapshotBuild();
  const row = rowKey === undefined ? undefined : rowStateOf(field, rowKey);
  if (rowKey !== undefined && row === undefined) return undefined;
  const requiredSource = row?.requiredMessageKey !== undefined ? row : field;
  const requiredMessageKey = requiredSource.requiredMessageKey;
  const requiredParams = requiredSource.requiredParams;
  const requiredParamsWithheld = requiredSource.requiredParamsWithheld;
  const unavailableOptions =
    rowKey === undefined ? field.unavailableOptions : row?.unavailableOptions;
  const snapshot: EngineFieldState = {
    fieldId: field.fieldId,
    bindingKey: fieldKey(
      rowKey === undefined ? { fieldId: field.fieldId } : { fieldId: field.fieldId, rowKey },
    ),
    ...(rowKey === undefined ? {} : { rowKey }),
    primitive: field.primitive,
    ...(field.control === undefined ? {} : { control: field.control }),
    ...(field.labelKey === undefined ? {} : { labelKey: field.labelKey }),
    ...(field.descriptionKey === undefined ? {} : { descriptionKey: field.descriptionKey }),
    visible: isBindingVisible(field, row),
    // A row binding states the access of its own row, which a container's row rule or a
    // session write decides differently from the field's.
    access: row?.access ?? field.access,
    value: row?.value ?? field.value,
    enabled: row?.enabled ?? field.enabled,
    fillable: row?.fillable ?? field.fillable,
    // A writer owns a member in every row it decides, so the field's answer reaches its rows.
    systemComputed: field.systemComputed,
    required: row?.required ?? field.required,
    missingRequired: row?.missingRequired ?? field.missingRequired,
    ...(requiredMessageKey === undefined ? {} : { requiredMessageKey }),
    ...(requiredParams === undefined ? {} : { requiredParams }),
    ...(requiredParamsWithheld === true ? { requiredParamsWithheld } : {}),
    computation: row?.computation ?? field.computation,
    messages: row?.messages ?? field.messages,
    ...(rowKey === undefined
      ? field.invalidValue === undefined
        ? {}
        : { invalidValue: field.invalidValue }
      : row?.invalidValue === undefined
        ? {}
        : { invalidValue: row.invalidValue }),
    ...(unavailableOptions === undefined ? {} : { unavailableOptions }),
    ...(field.options === undefined ? {} : { options: field.options }),
    ...(field.optionSource === undefined ? {} : { optionSource: field.optionSource }),
    ...(field.members === undefined ? {} : { members: field.members }),
    ...(field.rowAddressing === undefined ? {} : { rowAddressing: field.rowAddressing }),
    ...(rowKey !== undefined
      ? {}
      : {
          ...(field.addressableRows === undefined
            ? {}
            : { addressableRows: field.addressableRows }),
          ...(field.cardinality === undefined ? {} : { cardinality: field.cardinality }),
          ...(field.rows === undefined ? {} : { rows: field.rows }),
        }),
  };
  // The snapshot shares row entries with the derived form; shallow freezing would let a caller
  // mutate committed facts through `rows` or a nested value despite the frozen-binding contract.
  return freezeTree(snapshot);
}

/** Whether committed form state still addresses one binding, so its snapshot is still a fact. */
/**
 * One field index per frozen form state.
 *
 * `pruneSnapshots` calls this once per cached binding on every emit, so scanning `form.fields`
 * made the keystroke cost O(fields × mounted bindings) — 204 000 comparisons at a 204-field form
 * with a thousand controls. `FormState` is frozen before it is cached, so the index is immutable.
 */
const FIELD_INDEXES: WeakMap<FormState, ReadonlyMap<string, FormFieldState>> = new WeakMap();

/** The declarations of one frozen form state, by `fieldId`. */
export function fieldIndex(form: FormState): ReadonlyMap<string, FormFieldState> {
  const cached = FIELD_INDEXES.get(form);
  if (cached !== undefined) return cached;
  const index = new Map<string, FormFieldState>();
  for (const field of form.fields) index.set(field.fieldId, field);
  FIELD_INDEXES.set(form, index);
  return index;
}

export function addresses(form: FormState, ref: FieldRef): boolean {
  const field = fieldIndex(form).get(ref.fieldId);
  if (field === undefined) return false;
  return ref.rowKey === undefined || rowStateOf(field, ref.rowKey) !== undefined;
}

/** The binding keys one field's two derivations differ in. */
export function differingBindings(
  previous: FormFieldState,
  next: FormFieldState,
): readonly FieldRef[] {
  noteBindingDiffExamination();
  const changed: FieldRef[] = [];
  if (!sameData(previous, next)) changed.push({ fieldId: next.fieldId });
  const previousRows = new Map(
    (previous.rows ?? []).map((row) => [rowKeyToken(row.rowKey), row] as const),
  );
  for (const row of next.rows ?? []) {
    const before = previousRows.get(rowKeyToken(row.rowKey));
    if (
      before === undefined ||
      isBindingVisible(previous, before) !== isBindingVisible(next, row) ||
      !sameData(before, row)
    ) {
      changed.push({ fieldId: next.fieldId, rowKey: row.rowKey });
    }
  }
  return changed;
}
