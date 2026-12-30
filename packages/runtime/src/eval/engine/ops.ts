import { assertNever, AxiomError } from '../../model/errors.js';
import { freezeTree } from '../seal.js';
import { parsePlainDate } from '../../expr/plain-date.js';
import type { CompiledField, FieldAccess, FieldRef, WireValue } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { AccessOverlay, EvaluationEnv, EvaluationInput } from '../../model/access.js';
import { isReservedContextRoot, isTier, toContextRootKey } from '../../model/types.js';
import {
  isRecord,
  isWireArray,
  isWireValue,
  sameWireValue,
  wireMembers,
} from '../../model/values.js';
import {
  rowKeyToken,
  rowKeyValue,
  toLookupPort,
  toSessionWireValue,
  toHostWireValue,
  toWireValue,
  wireDeclarationOf,
} from '../../model/wire.js';
import type { WireDeclaration } from '../../model/wire.js';
import { checkWrite } from '../access/write.js';
import type { WriteOrigin, WriteRefusal } from '../access/write.js';
import { fieldKey } from '../access/projection.js';
import type { AccessWindow } from '../access/window.js';
import { indexContextRoots } from '../reader.js';
import type { FormFieldState, FormRowState } from '../state/field-state.js';
import type { FormState } from '../state/derive.js';
import { asAccessVersion, toAccessOverlay } from '../../model/access.js';
import { prepareSchema } from '../rule/prepare.js';
import { declarationOf } from '../addressing.js';
import type { IdentityRefusal, SessionIdentity, StructuralChange } from './identity.js';
import { applyStructural, rowIndexOf, rowKeysOf, validateArrayIdentity } from './identity.js';
import type { IdFactory } from './ports.js';
import { fieldIndex, rowStateOf as rowStateIn, sameData } from './snapshot.js';

/**
 * The operations a session accepts and the guard each one passes before it mutates anything,
 * `[ENGINE-2.1.1]`–`[ENGINE-2.1.7]`.
 *
 * One write predicate answers every write — the runtime's `checkWrite` — so a control's own
 * guard and the session's cannot disagree. An operation is computed whole against the state it
 * was issued on and returns either the next state or a refusal naming the code, the field or
 * row and the raising operation; nothing is assigned on the refusal path.
 */

/** Who issued a write, `[ACCESS-1.1.2]`, re-exported so a session host names it once. */
export type { WriteOrigin } from '../access/write.js';

/** Every refusal a session operation can return, named by the tuple a host branches on. */
export const SESSION_REFUSAL_CODES = [
  'ACCESS_DENIED',
  'DISABLED',
  'ROW_UNADDRESSABLE',
  'INVALID_VALUE',
  'ROW_KEY_DUPLICATE',
  'ROW_KEY_NOT_FOUND',
  'IDENTITY_UNSUPPORTED',
  'ID_FACTORY_REQUIRED',
  'ROW_INDEX_OUT_OF_RANGE',
  'UNKNOWN_CONTEXT_ROOT',
  'STALE_BASIS',
  'DRAIN_BUDGET_EXCEEDED',
  'EMISSION_IN_PROGRESS',
] as const;

/** The closed set of codes a session refusal carries. */
export type SessionRefusalCode = (typeof SESSION_REFUSAL_CODES)[number];

/**
 * The repair a refused session operation names, keyed by the closed code union.
 *
 * A queue can refuse an operation a control issued, so the sentence has to tell the host what
 * to change rather than only that the session declined. It never names a written value.
 */
export const SESSION_REFUSAL_REPAIRS: Readonly<Record<SessionRefusalCode, string>> = {
  ACCESS_DENIED:
    'Grant the reference access, or change the operation origin; a user write cannot target a `signature_ref`, a writer-owned value, or a binding the document does not declare, and a structural operation needs a declared array.',
  DISABLED: 'Enable the control first; one of its `enabled` rules currently fails.',
  ROW_UNADDRESSABLE: 'Name the row with `rowKey`; the value exists once per row.',
  INVALID_VALUE:
    "Write a value the field's declaration admits, or send ingestion that confirms the value already held.",
  ROW_KEY_DUPLICATE: 'Give each row a unique key; two rows state the same `rowKey`.',
  ROW_KEY_NOT_FOUND: "Address a row that exists; the key is not in the array's current manifest.",
  IDENTITY_UNSUPPORTED:
    'Declare an addressing mode the array supports (`natural` or `assigned`), or supply the manifest the session owns.',
  ID_FACTORY_REQUIRED: "Pass an `idFactory` in the engine's `ports` so assigned rows receive ids.",
  ROW_INDEX_OUT_OF_RANGE: "Name an index inside the array's current rows.",
  UNKNOWN_CONTEXT_ROOT: 'Name a root the document declares in `context.roots`, or set it first.',
  STALE_BASIS:
    'Re-read the committed state and re-issue the operation; the preview basis is no longer current.',
  DRAIN_BUDGET_EXCEEDED:
    'Break the listener write cycle or shorten the cascade; queued writes exceeded the commit drain bound.',
  EMISSION_IN_PROGRESS:
    'Move the `hydrate` call outside the listener callback and re-issue it after the emission completes.',
};

/** The repair row for one session refusal, total over the closed union. */
export function sessionRefusalRepair(code: SessionRefusalCode): string {
  return SESSION_REFUSAL_REPAIRS[code];
}

/** Every refusal a session operation can return. It never carries a written value. */
export interface SessionRefusal {
  readonly outcome: 'refused';
  readonly code: SessionRefusalCode;
  readonly fieldId?: string;
  readonly rowKey?: string | number;
  readonly origin?: WriteOrigin;
  readonly root?: string;
  readonly path?: string;
  readonly index?: number;
  /** The basis a preview was derived from, when it is no longer committed state. */
  readonly basis?: number;
  /**
   * The position of the refused operation in the batch the door was handed.
   *
   * It is the operation's place in issue order, not a row position: `index` names a row a
   * positional operation targets, and the two must not be read as one fact. A single-operation
   * door states `0`.
   */
  readonly operationIndex?: number;
  /** Set when a queued operation was refused or dropped before commit. */
  readonly queued?: true;
}

/** One committed-state change, staged in issue order and committed once. */
export type EngineOperation =
  | {
      readonly kind: 'value';
      readonly ref: FieldRef;
      readonly value: WireValue;
      readonly origin: WriteOrigin;
    }
  | { readonly kind: 'null'; readonly ref: FieldRef; readonly origin: WriteOrigin }
  | { readonly kind: 'remove'; readonly ref: FieldRef; readonly origin: WriteOrigin }
  | { readonly kind: 'context'; readonly root: string; readonly value: WireValue }
  | { readonly kind: 'env'; readonly env: EvaluationEnv }
  | { readonly kind: 'access'; readonly overlay: AccessOverlay }
  | {
      readonly kind: 'append';
      readonly fieldId: string;
      readonly value: WireValue;
      readonly origin: WriteOrigin;
    }
  | {
      readonly kind: 'insert';
      readonly fieldId: string;
      readonly index: number;
      readonly value: WireValue;
      readonly origin: WriteOrigin;
    }
  | {
      readonly kind: 'removeRow';
      readonly fieldId: string;
      readonly rowKey: string | number;
      readonly origin: WriteOrigin;
    }
  | {
      readonly kind: 'move';
      readonly fieldId: string;
      readonly rowKey: string | number;
      readonly toIndex: number;
      readonly origin: WriteOrigin;
    };

/** Validates and copies `env.capabilities`, refusing non-arrays and non-string entries. */
function copyCapabilities(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value)) {
    throw new AxiomError('ENGINE_ERROR', 'capabilities must be an array of strings', path);
  }
  const copied: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry: unknown = value[index];
    if (typeof entry !== 'string') {
      throw new AxiomError(
        'ENGINE_ERROR',
        'each capability must be a string',
        `${path}[${String(index)}]`,
      );
    }
    copied.push(entry);
  }
  return copied;
}

/**
 * Validates and takes ownership of an environment once, copying `capabilities` so later caller
 * mutations or getter re-reads cannot drift from the derived session state.
 */
export function copyEnvironment(env: EvaluationEnv): EvaluationEnv {
  const raw: unknown = env;
  if (!isRecord(raw)) {
    throw new AxiomError('ENGINE_ERROR', 'environment must be an object', '$.env');
  }
  const tier = raw['tier'];
  if (tier !== undefined && !isTier(tier)) {
    throw new AxiomError('ENGINE_ERROR', 'tier must be "client" or "server"', '$.env.tier');
  }
  const accessVersion = raw['accessVersion'];
  const checkedAccessVersion =
    accessVersion === undefined ? undefined : asAccessVersion(accessVersion, '$.env.accessVersion');
  const recordDate = raw['recordDate'];
  if (recordDate !== undefined) {
    if (typeof recordDate !== 'string') {
      throw new AxiomError('ENGINE_ERROR', 'recordDate must be a string', '$.env.recordDate');
    }
    parsePlainDate(recordDate, '$.env.recordDate');
  }
  const capabilities = raw['capabilities'];
  const checkedCapabilities =
    capabilities === undefined ? undefined : copyCapabilities(capabilities, '$.env.capabilities');
  const lookup = raw['lookup'];
  const checkedLookup = lookup === undefined ? undefined : toLookupPort(lookup, '$.env.lookup');
  return {
    ...(tier === undefined ? {} : { tier }),
    ...(checkedAccessVersion === undefined ? {} : { accessVersion: checkedAccessVersion }),
    ...(recordDate === undefined ? {} : { recordDate }),
    ...(checkedCapabilities === undefined ? {} : { capabilities: checkedCapabilities }),
    ...(checkedLookup === undefined ? {} : { lookup: checkedLookup }),
  };
}

/**
 * Seals the validated operation snapshots produced during staging, so a caller that edits a
 * candidate after a preview cannot make `commit` apply an operation the previewed view never
 * showed.
 *
 * One member is borrowed rather than copied: an environment's `lookup` port, which is a behaviour
 * the engine cannot hold a copy of. Sealing it would make the host's own store immutable in the
 * host's hands — a later write to a field of it fails at a site that never saw the preview — so
 * the walk freezes the environment *around* the port. The port still cannot be swapped for
 * another after the preview, and every member the engine did copy is sealed.
 */
export function freezeOperations(
  operations: readonly EngineOperation[],
): readonly EngineOperation[] {
  for (const operation of operations) {
    if (operation.kind !== 'env') {
      freezeTree(operation);
      continue;
    }
    const { lookup: _borrowed, ...owned } = operation.env;
    freezeTree(owned);
    Object.freeze(operation.env);
    Object.freeze(operation);
  }
  return Object.freeze(operations);
}

/** Whether a candidate value matches a validated wire value canonically. */
function sameOperationValue(left: WireValue, right: unknown): boolean {
  if (left === right) return true;
  return isWireValue(right) && sameWireValue(left, right);
}

/** Whether a candidate field reference matches a derived operation's reference. */
function sameRef(left: FieldRef, right: unknown): boolean {
  if (!isRecord(right)) return false;
  return left.fieldId === right['fieldId'] && Object.is(left.rowKey, right['rowKey']);
}

/** Whether a candidate environment matches a derived operation's environment, lookup port included. */
function sameEnv(left: EvaluationEnv, right: unknown): boolean {
  if (!isRecord(right)) return false;
  if (left.tier !== right['tier']) return false;
  if (!Object.is(left.accessVersion, right['accessVersion'])) return false;
  if (left.recordDate !== right['recordDate']) return false;
  if (left.lookup !== right['lookup']) return false;
  return sameData(left.capabilities, right['capabilities']);
}

/** Whether a candidate overlay matches a derived operation's overlay. */
function sameOverlay(left: AccessOverlay, right: unknown): boolean {
  if (!isRecord(right)) return false;
  if (!Object.is(left.accessVersion, right['accessVersion'])) return false;
  if (left.defaultAccess !== right['defaultAccess']) return false;
  if (!sameData(left.allowMaskedRead, right['allowMaskedRead'])) return false;
  return sameData(left.rules, right['rules']);
}

/** Whether an incoming operation matches one derived operation canonically. */
function sameOperation(left: EngineOperation, right: unknown): boolean {
  if (left === right) return true;
  if (!isRecord(right) || left.kind !== right['kind']) return false;
  switch (left.kind) {
    case 'value':
      return (
        left.origin === right['origin'] &&
        sameRef(left.ref, right['ref']) &&
        sameOperationValue(left.value, right['value'])
      );
    case 'null':
    case 'remove':
      return left.origin === right['origin'] && sameRef(left.ref, right['ref']);
    case 'context':
      return left.root === right['root'] && sameOperationValue(left.value, right['value']);
    case 'env':
      return sameEnv(left.env, right['env']);
    case 'access':
      return sameOverlay(left.overlay, right['overlay']);
    case 'append':
      return (
        left.fieldId === right['fieldId'] &&
        left.origin === right['origin'] &&
        sameOperationValue(left.value, right['value'])
      );
    case 'insert':
      return (
        left.fieldId === right['fieldId'] &&
        Object.is(left.index, right['index']) &&
        left.origin === right['origin'] &&
        sameOperationValue(left.value, right['value'])
      );
    case 'removeRow':
      return (
        left.fieldId === right['fieldId'] &&
        Object.is(left.rowKey, right['rowKey']) &&
        left.origin === right['origin']
      );
    case 'move':
      return (
        left.fieldId === right['fieldId'] &&
        Object.is(left.rowKey, right['rowKey']) &&
        Object.is(left.toIndex, right['toIndex']) &&
        left.origin === right['origin']
      );
    default:
      return assertNever(left);
  }
}

/** Whether an incoming operation list matches a derived candidate's canonical operations. */
export function sameOperations(left: readonly EngineOperation[], right: unknown): boolean {
  if (left === right) return true;
  if (!Array.isArray(right) || left.length !== right.length) return false;
  return left.every((operation, index) => sameOperation(operation, right[index]));
}

export interface WorkingState {
  readonly values: Readonly<Record<string, WireValue>>;
  readonly context: Readonly<Record<string, WireValue>>;
  readonly overlay: AccessOverlay | undefined;
  /** A host-resolved flattened projection, the alternative to `overlay` the runtime accepts. */
  readonly access: EvaluationInput['access'];
  readonly redacted: EvaluationInput['redacted'];
  readonly env: EvaluationEnv;
  readonly identity: SessionIdentity;
  /** The host's only source of assigned ids, absent when the artifact declares no such array. */
  readonly idFactory: IdFactory | undefined;
  /** The references this session wrote, which a `write_only` value may be read through. */
  readonly sessionWrites: ReadonlyMap<string, FieldRef>;
}

/** Where one declared field's value lives in the record. */
interface Declaration {
  readonly field: CompiledField;
  /** The nearest array the field's value lives inside, when it is one row's member. */
  readonly arrayFieldId: string | undefined;
  /** For a field outside an array: the path of record containers ending at the field. */
  readonly containerPath: readonly string[];
  /** For a row member: the record-container path to its array, including the array field. */
  readonly arrayPath: readonly string[];
  /** For a row member: the path inside one row, starting at the member. */
  readonly rowSegments: readonly string[];
}

const DECLARATIONS: WeakMap<CompiledSchema, ReadonlyMap<string, Declaration>> = new WeakMap();

/** Indexes every declared field by where its value lives, once per artifact. */
function declarationsOf(compiled: CompiledSchema): ReadonlyMap<string, Declaration> {
  const cached = DECLARATIONS.get(compiled);
  if (cached !== undefined) return cached;
  const declarations = new Map<string, Declaration>();
  const visit = (
    members: readonly CompiledField[],
    containerPath: readonly string[],
    row:
      | {
          readonly arrayFieldId: string;
          readonly path: readonly string[];
          readonly segments: readonly string[];
        }
      | undefined,
  ): void => {
    for (const field of members) {
      if (row !== undefined) {
        declarations.set(field.fieldId, {
          field,
          arrayFieldId: row.arrayFieldId,
          arrayPath: row.path,
          containerPath: [],
          rowSegments: [...row.segments, field.fieldId],
        });
      } else {
        declarations.set(field.fieldId, {
          field,
          arrayFieldId: undefined,
          arrayPath: [],
          containerPath: [...containerPath, field.fieldId],
          rowSegments: [],
        });
      }
      const nextContainer = row === undefined ? [...containerPath, field.fieldId] : containerPath;
      const nextRow =
        field.primitive === 'array'
          ? {
              arrayFieldId: field.fieldId,
              path: row === undefined ? [...containerPath, field.fieldId] : [],
              segments: [] as readonly string[],
            }
          : row === undefined
            ? undefined
            : {
                arrayFieldId: row.arrayFieldId,
                path: row.path,
                segments: [...row.segments, field.fieldId],
              };
      visit(field.fields ?? [], nextContainer, nextRow);
    }
  };
  visit(compiled.fields, [], undefined);
  DECLARATIONS.set(compiled, declarations);
  return declarations;
}

/** One field's declaration, refusing an identifier the artifact does not declare. */
export function declarationFor(compiled: CompiledSchema, fieldId: string): Declaration {
  const declaration = declarationsOf(compiled).get(fieldId);
  if (declaration === undefined) {
    throw new AxiomError('ENGINE_ERROR', `no field is named ${fieldId}`, fieldId);
  }
  return declaration;
}

/** Reads an array through its record containers, never through a root namesake. */
function readArrayAtPath(
  values: Readonly<Record<string, WireValue>>,
  path: readonly string[],
): readonly WireValue[] | undefined {
  let current: WireValue = values;
  for (const segment of path) {
    const members = wireMembers(current);
    if (members === undefined) return undefined;
    current = members[segment] ?? null;
  }
  return isWireArray(current) ? current : undefined;
}

/** Writes an array through its record containers, copying each container on the path. */
function writeArrayAtPath(
  values: Readonly<Record<string, WireValue>>,
  path: readonly string[],
  array: readonly WireValue[],
): Readonly<Record<string, WireValue>> {
  const write = (
    record: Readonly<Record<string, WireValue>>,
    depth: number,
  ): Readonly<Record<string, WireValue>> => {
    const segment = path[depth];
    if (segment === undefined) return record;
    const value =
      depth === path.length - 1
        ? array
        : write(wireMembers(record[segment] ?? null) ?? {}, depth + 1);
    return withMember(record, segment, value);
  };
  return write(values, 0);
}

/** The value one declaration holds, for a row member or a record field. */
function readDeclared(
  declaration: Declaration,
  values: Readonly<Record<string, WireValue>>,
  index: number | undefined,
): WireValue | undefined {
  if (declaration.arrayFieldId !== undefined) {
    if (index === undefined) return undefined;
    const array = readArrayAtPath(values, declaration.arrayPath);
    if (array === undefined) return undefined;
    let cursor: WireValue | undefined = array[index];
    for (const segment of declaration.rowSegments) {
      cursor = wireMembers(cursor ?? null)?.[segment] ?? undefined;
    }
    return cursor;
  }
  let cursor: WireValue | undefined = undefined;
  let container: Readonly<Record<string, WireValue>> = values;
  for (const [position, segment] of declaration.containerPath.entries()) {
    const next = container[segment];
    if (position === declaration.containerPath.length - 1) cursor = next;
    else {
      const members = wireMembers(next ?? null);
      if (members === undefined) return undefined;
      container = members;
    }
  }
  return cursor;
}

/** Sets one member of a record, copying every object on the path. */
function withMember(
  record: Readonly<Record<string, WireValue>>,
  segment: string,
  value: WireValue | undefined,
): Readonly<Record<string, WireValue>> {
  if (value === undefined) {
    const { [segment]: _removed, ...rest } = record;
    return rest;
  }
  return { ...record, [segment]: value };
}

/** Writes one declared value, returning the next record. */
function writeDeclared(
  declaration: Declaration,
  values: Readonly<Record<string, WireValue>>,
  index: number | undefined,
  value: WireValue | undefined,
): Readonly<Record<string, WireValue>> {
  if (declaration.arrayFieldId === undefined) {
    const path = declaration.containerPath;
    const write = (
      container: Readonly<Record<string, WireValue>>,
      depth: number,
    ): Readonly<Record<string, WireValue>> => {
      const segment = path[depth];
      if (segment === undefined) return container;
      if (depth === path.length - 1) return withMember(container, segment, value);
      const child = wireMembers(container[segment] ?? null) ?? {};
      return withMember(container, segment, write(child, depth + 1));
    };
    return write(values, 0);
  }
  const array = readArrayAtPath(values, declaration.arrayPath);
  if (array === undefined || index === undefined) return values;
  const nextArray = [...array];
  const row = nextArray[index];
  let nextRow: WireValue | undefined = row;
  const segments = declaration.rowSegments;
  if (segments.length === 1) {
    const member = segments[0] ?? '';
    nextRow = withMember(wireMembers(row ?? null) ?? {}, member, value);
  } else {
    const write = (
      container: Readonly<Record<string, WireValue>>,
      depth: number,
    ): Readonly<Record<string, WireValue>> => {
      const segment = segments[depth];
      if (segment === undefined) return container;
      if (depth === segments.length - 1) return withMember(container, segment, value);
      const child = wireMembers(container[segment] ?? null) ?? {};
      return withMember(container, segment, write(child, depth + 1));
    };
    nextRow = write(wireMembers(row ?? null) ?? {}, 0);
  }
  nextArray[index] = nextRow;
  return writeArrayAtPath(values, declaration.arrayPath, nextArray);
}

/**
 * The row state one row binding names, when the derivation addressed it.
 *
 * The guard asks this for the binding a control was rendered from, and the engine already keeps
 * one row index per frozen entry for the same question (`rowStateOf` in `snapshot.ts`). Reading
 * that index means a write's two lookups share one pass over the rows with every binding read
 * before it, instead of walking the list again for each question.
 */
function rowStateOf(
  field: FormFieldState | undefined,
  rowKey: string | number,
): FormRowState | undefined {
  return field === undefined ? undefined : rowStateIn(field, rowKey);
}

/**
 * The derived field entry the guard reads for one reference.
 *
 * A `FormState` is frozen before it is committed, so the one field index the engine keeps per
 * form is a sound and shared answer to "which entry names this field".
 */
function fieldStateFor(form: FormState, fieldId: string): FormFieldState | undefined {
  return fieldIndex(form).get(fieldId);
}

/** The `enabled` answer the control was rendered with, for one binding. */
function enabledOf(form: FormState, ref: FieldRef): boolean {
  const field = fieldStateFor(form, ref.fieldId);
  if (field === undefined) return false;
  if (ref.rowKey === undefined) return field.enabled;
  return rowStateOf(field, ref.rowKey)?.enabled ?? false;
}

/**
 * The access answer the control was rendered with, for one binding.
 *
 * A row's access is the derivation's own: a container's row rule and, for a member, the
 * member's answer met with it. The window answers a field reference, so asking it about a
 * member's row would state the field's level and report an overlay refusal as `DISABLED`.
 */
function accessOf(form: FormState, access: AccessWindow, ref: FieldRef): FieldAccess {
  if (ref.rowKey === undefined) return access.accessFor(ref);
  const row = rowStateOf(fieldStateFor(form, ref.fieldId), ref.rowKey);
  return row?.access ?? access.accessFor(ref);
}

/** The first `signature_ref` a value of one field's shape holds, at any depth. */
function signatureMemberOf(
  field: CompiledField,
  value: WireValue | undefined,
): CompiledField | undefined {
  if (value === undefined) return undefined;
  // An array's own value is its rows; a record's is the one value its members are read from.
  for (const held of isWireArray(value) ? value : [value]) {
    const members = wireMembers(held);
    if (members === undefined) continue;
    for (const member of field.fields ?? []) {
      if (!Object.hasOwn(members, member.fieldId)) continue;
      const memberValue = members[member.fieldId];
      if (memberValue === undefined) continue;
      if (member.primitive === 'signature_ref') return member;
      const deeper = signatureMemberOf(member, memberValue);
      if (deeper !== undefined) return deeper;
    }
  }
  return undefined;
}

/**
 * The refusal a user write carries when it would set or drop a nested `signature_ref`.
 *
 * No overlay may make a user write to a signature succeed (`[ACCESS-1.2.4]`): only the host's
 * `system`-origin capture ceremony writes one. A signature is a *member* of the record or array
 * row that holds it, so a container's value is the only way a write reaches it — and a writable
 * container must not be the way around the denial. Both directions count: a value that carries a
 * signature would set one, and a value that omits a signature the record already holds would
 * drop it, the shape a control that never rendered the signature produces. The decision stays
 * `checkWrite`'s, asked about the signature member, so a container write and the signature's own
 * setter cannot disagree; the refusal names the field the caller wrote, because
 * `[ACCESS-1.2.4]` has a refusal name the reference it judged.
 */
function signatureRefusal(
  form: FormState,
  access: AccessWindow,
  field: CompiledField,
  held: WireValue | undefined,
  next: WireValue | undefined,
  ref: FieldRef,
  origin: WriteOrigin,
): SessionRefusal | undefined {
  if (origin !== 'user') return undefined;
  const signature = signatureMemberOf(field, held) ?? signatureMemberOf(field, next);
  if (signature === undefined) return undefined;
  const memberRef: FieldRef =
    ref.rowKey === undefined
      ? { fieldId: signature.fieldId }
      : { fieldId: signature.fieldId, rowKey: ref.rowKey };
  // The same predicate the signature field's own setter asks, so one rule decides both.
  const refusal = checkWrite({
    ref: memberRef,
    origin,
    access: accessOf(form, access, memberRef),
    enabled: enabledOf(form, memberRef),
    primitive: 'signature_ref',
    item: false,
    changed: true,
  });
  return refusal === undefined ? undefined : { ...refusalOf(refusal), fieldId: ref.fieldId };
}

/**
 * The rows a list-valued operand holds, or none when it is absent or not a list.
 *
 * A whole-array write compares the held rows with the incoming ones, so both sides are read as
 * the wire lists they are rather than as the `any[]` a bare `Array.isArray` narrows to.
 */
function wireRowsOf(value: WireValue | undefined): readonly WireValue[] {
  return value !== undefined && isWireArray(value) ? value : [];
}

/**
 * Checks a whole-array write (or an array inside a record) against every row member's access.
 *
 * Natural-keyed rows are paired by key so reordering or editing a writable sibling while echoing a
 * `read_only` member stays permitted. Unpaired held rows check deletion of restricted members;
 * unpaired incoming rows check writes to restricted members.
 */
function checkArrayRows(
  form: FormState,
  access: AccessWindow,
  field: CompiledField,
  held: WireValue | undefined,
  next: WireValue | undefined,
): WriteRefusal | undefined {
  const members = field.fields;
  if (members === undefined || members.length === 0) return undefined;
  const heldRows = wireRowsOf(held);
  const nextRows = wireRowsOf(next);
  if (heldRows.length === 0 && nextRows.length === 0) return undefined;
  if (field.rowKey?.mode === 'natural' && field.rowKey.fieldId !== undefined) {
    const keyField = field.rowKey.fieldId;
    const heldByToken = new Map<
      string,
      { readonly key: string | number; readonly row: WireValue }
    >();
    const unmatchedHeld: WireValue[] = [];
    for (const row of heldRows) {
      const key = rowKeyValue(wireMembers(row)?.[keyField]);
      if (key === undefined) {
        unmatchedHeld.push(row);
        continue;
      }
      const token = rowKeyToken(key);
      if (heldByToken.has(token)) {
        unmatchedHeld.push(row);
        continue;
      }
      heldByToken.set(token, { key, row });
    }
    for (const row of nextRows) {
      const key = rowKeyValue(wireMembers(row)?.[keyField]);
      const token = key === undefined ? undefined : rowKeyToken(key);
      const paired = token === undefined ? undefined : heldByToken.get(token);
      if (paired !== undefined && token !== undefined) {
        heldByToken.delete(token);
        const refusal = checkRecordMembers(form, access, members, paired.row, row, paired.key);
        if (refusal !== undefined) return refusal;
      } else {
        const refusal = checkRecordMembers(form, access, members, undefined, row, key);
        if (refusal !== undefined) return refusal;
      }
    }
    for (const { key, row } of heldByToken.values()) {
      const refusal = checkRecordMembers(form, access, members, row, undefined, key);
      if (refusal !== undefined) return refusal;
    }
    for (const row of unmatchedHeld) {
      const refusal = checkRecordMembers(form, access, members, row, undefined, undefined);
      if (refusal !== undefined) return refusal;
    }
    return undefined;
  }
  const length = Math.max(heldRows.length, nextRows.length);
  for (let index = 0; index < length; index += 1) {
    const refusal = checkRecordMembers(
      form,
      access,
      members,
      heldRows[index],
      nextRows[index],
      undefined,
    );
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** Checks every declared member of one record or one array row against its resolved access. */
function checkRecordMembers(
  form: FormState,
  access: AccessWindow,
  members: readonly CompiledField[],
  held: WireValue | undefined,
  next: WireValue | undefined,
  rowKey: string | number | undefined,
): WriteRefusal | undefined {
  const heldMembers = held === undefined ? undefined : wireMembers(held);
  const nextMembers = next === undefined ? undefined : wireMembers(next);
  if (heldMembers === undefined && nextMembers === undefined) return undefined;
  for (const member of members) {
    const heldValue =
      heldMembers !== undefined && Object.hasOwn(heldMembers, member.fieldId)
        ? heldMembers[member.fieldId]
        : undefined;
    const nextValue =
      nextMembers !== undefined && Object.hasOwn(nextMembers, member.fieldId)
        ? nextMembers[member.fieldId]
        : undefined;
    if (heldValue === undefined && nextValue === undefined) continue;
    const memberRef: FieldRef =
      rowKey === undefined ? { fieldId: member.fieldId } : { fieldId: member.fieldId, rowKey };
    const refusal = checkWrite({
      ref: memberRef,
      origin: 'user',
      access: accessOf(form, access, memberRef),
      // Container enabled state is judged on the container itself; a newly appended row has no
      // derived row state in `form` yet, so member access is what this guard enforces.
      enabled: true,
      primitive: member.primitive,
      item: false,
      changed: true,
    });
    if (refusal !== undefined) {
      const sameEcho =
        heldValue !== undefined &&
        nextValue !== undefined &&
        sameWireValue(heldValue, nextValue) &&
        access.enclosingDelivers(memberRef);
      if (!sameEcho) return refusal;
    }
    if (member.fields !== undefined && member.fields.length > 0) {
      const deeper = checkContainerMembers(
        form,
        access,
        member,
        heldValue,
        nextValue,
        member.primitive === 'array' ? undefined : rowKey,
        false,
      );
      if (deeper !== undefined) return deeper;
    }
  }
  return undefined;
}

/** Whether a container's write reaches a member whose resolved access refuses a user write. */
function checkContainerMembers(
  form: FormState,
  access: AccessWindow,
  field: CompiledField,
  held: WireValue | undefined,
  next: WireValue | undefined,
  rowKey: string | number | undefined,
  elementOfArray: boolean,
): WriteRefusal | undefined {
  const members = field.fields;
  if (members === undefined || members.length === 0) return undefined;
  if (field.primitive === 'array' && !elementOfArray) {
    return checkArrayRows(form, access, field, held, next);
  }
  return checkRecordMembers(form, access, members, held, next, rowKey);
}

/**
 * The refusal a user write carries when it would write, modify, or delete a declared member
 * whose resolved access denies user writes (`[ACCESS-1.2.1]`).
 *
 * A member is reachable through the record or array row that holds it, so a writable container
 * must not bypass a member's `read_only`, `masked`, or `hidden` answer. Leaving a restricted
 * member untouched does not refuse: a member absent before and after is unchanged, and a
 * deliverable member echoed with the same wire value is unchanged. A withheld member (`masked`,
 * `hidden`, or redacted) is never delivered to the caller, so supplying any value for it is
 * refused even when the value happens to match what the record holds, preventing a container
 * write from probing withheld values.
 */
function memberAccessRefusal(
  form: FormState,
  access: AccessWindow,
  field: CompiledField,
  held: WireValue | undefined,
  next: WireValue | undefined,
  ref: FieldRef,
  origin: WriteOrigin,
  elementOfArray: boolean,
  rowKey: string | number | undefined = ref.rowKey,
): SessionRefusal | undefined {
  if (origin !== 'user') return undefined;
  const denied = checkContainerMembers(form, access, field, held, next, rowKey, elementOfArray);
  if (denied === undefined) return undefined;
  return {
    outcome: 'refused',
    code: denied.code,
    origin,
    fieldId: ref.fieldId,
    ...(ref.rowKey === undefined ? {} : { rowKey: ref.rowKey }),
  };
}

/** The domain one element of an array takes: its item domain, or the row record it holds. */
function elementDeclarationOf(field: CompiledField): WireDeclaration {
  if (field.items !== undefined) {
    return {
      primitive: field.items.primitive,
      ...(field.items.currency === undefined ? {} : { currency: field.items.currency }),
      ...(field.items.scale === undefined ? {} : { scale: field.items.scale }),
    };
  }
  return { primitive: 'record', fields: field.fields ?? [] };
}

/** One element of a scalar or attachment array, by committed position. */
function arrayElementOf(
  values: Readonly<Record<string, WireValue>>,
  declaration: Declaration,
  index: number | undefined,
): WireValue | undefined {
  if (index === undefined) return undefined;
  return readArrayAtPath(values, declaration.containerPath)?.[index];
}

/**
 * The value one reference holds in a working state, or `undefined` when it holds none.
 *
 * It is the read the write guard performs before deciding whether an operation changes anything,
 * stated as its own answer so a caller that reports a change set can say which of the user's
 * values a write replaces without staging the batch a second time. A row the array does not
 * address holds nothing: the write that names it is refused elsewhere, and this answer is only
 * ever asked about a batch that committed.
 */
export function heldValueOf(
  compiled: CompiledSchema,
  working: WorkingState,
  ref: FieldRef,
): WireValue | undefined {
  const declaration = declarationFor(compiled, ref.fieldId);
  const field = declaration.field;
  const elementOfArray =
    declaration.arrayFieldId === undefined &&
    field.primitive === 'array' &&
    ref.rowKey !== undefined;
  const arrayFieldId = declaration.arrayFieldId ?? (elementOfArray ? field.fieldId : undefined);
  const index =
    arrayFieldId === undefined || ref.rowKey === undefined
      ? undefined
      : rowIndexOf(compiled, working.identity, working.values, arrayFieldId, ref.rowKey);
  if (arrayFieldId !== undefined && ref.rowKey !== undefined && index === undefined) {
    return undefined;
  }
  return elementOfArray
    ? arrayElementOf(working.values, declaration, index)
    : readDeclared(declaration, working.values, index);
}

/** Replaces one element of an array, leaving every sibling alone. */
function writeArrayElement(
  values: Readonly<Record<string, WireValue>>,
  declaration: Declaration,
  index: number | undefined,
  value: WireValue | undefined,
): Readonly<Record<string, WireValue>> {
  const array = readArrayAtPath(values, declaration.containerPath);
  if (array === undefined || index === undefined) return values;
  const next = [...array];
  if (value === undefined) next.splice(index, 1);
  else next[index] = value;
  return writeArrayAtPath(values, declaration.containerPath, next);
}

/**
 * The `INVALID_VALUE` refusal for a value the declaration refused.
 *
 * It names the path it failed at and, when the operation named a field or a context root, that
 * name too: a caller branches on the code and shows the field, and neither the value nor its
 * length is ever spelled.
 */
function invalid(
  error: unknown,
  named: { readonly fieldId?: string; readonly root?: string } = {},
): SessionRefusal {
  return {
    outcome: 'refused',
    code: 'INVALID_VALUE',
    ...named,
    ...(error instanceof AxiomError ? { path: error.path } : {}),
  };
}

/**
 * The `write_only` bindings one written value carries, at any depth.
 *
 * A member the written value omits was not written, so its stored value stays withheld rather
 * than being unlocked by a partial record write. Each member is named by the reference its read
 * uses — a record's members by field id, a row's members by the row the write addressed — because
 * an unlock is matched against the binding key it names, and a member unlocked under a wider key
 * than its read is a member the container delivers while the binding withholds it.
 *
 * A value that is a list of rows carries nothing here: its rows are addressed by keys the
 * identity manifest holds, not by the value, so this walk cannot name one and must not fall back
 * to the field-wide key — that would unlock every row of the member, delivering the stored value
 * of the rows the write never carried.
 */
function carriedWriteOnly(
  access: AccessWindow,
  field: CompiledField,
  value: WireValue,
  rowKey: string | number | undefined,
): readonly FieldRef[] {
  const refs: FieldRef[] = [];
  const refOf = (member: CompiledField): FieldRef =>
    rowKey === undefined ? { fieldId: member.fieldId } : { fieldId: member.fieldId, rowKey };
  const visit = (fields: readonly CompiledField[], held: WireValue): void => {
    const members = wireMembers(held);
    if (members === undefined) return;
    for (const member of fields) {
      if (!Object.hasOwn(members, member.fieldId)) continue;
      const memberValue = members[member.fieldId];
      if (memberValue === undefined) continue;
      if (access.accessFor(refOf(member)) === 'write_only') {
        refs.push(refOf(member));
      }
      if (member.fields !== undefined) visit(member.fields, memberValue);
    }
  };
  visit(field.fields ?? [], value);
  return refs;
}

/** One array field's declaration, refusing an identifier that names no array. */
function arrayDeclaration(compiled: CompiledSchema, fieldId: string): CompiledField {
  const declaration = declarationsOf(compiled).get(fieldId);
  if (declaration === undefined || declaration.field.primitive !== 'array') {
    throw new AxiomError('ENGINE_ERROR', `no array field is named ${fieldId}`, fieldId);
  }
  return declaration.field;
}

/** The container-access guard one structural operation passes, `[ACCESS-2.1.6]`. */
function guardStructure(
  compiled: CompiledSchema,
  access: AccessWindow,
  form: FormState,
  fieldId: string,
  origin: WriteOrigin,
): SessionRefusal | undefined {
  const field = arrayDeclaration(compiled, fieldId);
  const refusal = checkWrite({
    ref: { fieldId },
    origin,
    access: access.accessFor({ fieldId }),
    enabled: enabledOf(form, { fieldId }),
    primitive: field.primitive,
    item: false,
    changed: true,
  });
  return refusal === undefined ? undefined : refusalOf(refusal);
}

/** The runtime write refusal as the session's own refusal shape, row key type preserved. */
function refusalOf(refusal: {
  readonly code: SessionRefusal['code'];
  readonly origin: WriteOrigin;
  readonly fieldId: string;
  readonly rowKey?: string | number | undefined;
}): SessionRefusal {
  return {
    outcome: 'refused',
    code: refusal.code,
    origin: refusal.origin,
    fieldId: refusal.fieldId,
    // The key names one row, and an integer `7` and a text `"7"` are two rows, so the type
    // travels with the refusal exactly as it does in a patch or a binding key.
    ...(refusal.rowKey === undefined ? {} : { rowKey: refusal.rowKey }),
  };
}

/**
 * The row a structural write added or removed, as a change set reports it.
 *
 * The append's key is the one identity minted or derived for the row it added, so a caller that
 * shows the change set can name the row the committed state will address. The fixed delta shape
 * names append and removeRow; an insert is outside that shape, and a move only reorders rows.
 */
export type StructuralWrite =
  | { readonly kind: 'append'; readonly fieldId: string; readonly rowKey?: string | number }
  | { readonly kind: 'removeRow'; readonly fieldId: string; readonly rowKey: string | number };

/** What one operation produced: the next working state and the change it made. */
interface OperationEffect {
  readonly working: WorkingState;
  /** The validated, owned snapshot of the operation that was staged. */
  readonly operation: EngineOperation;
  /** The fields whose committed value or row membership changed. */
  readonly fields: readonly string[];
  /**
   * The arrays whose row set the operation may have moved: a row added, removed, reordered or
   * re-keyed, or the whole list replaced. An item rule answers once per row, so this reaches
   * every item rule over the array even when its expression names no member.
   */
  readonly membership: readonly string[];
  /** The context roots whose value changed. */
  readonly contextRoots: readonly string[];
  /** Whether the access answer or the environment changed. */
  readonly everything: boolean;
  /** The row this operation added or removed, when it was one of those two. */
  readonly structuralWrite?: StructuralWrite;
}

/** What one applied operation produced: its effect, or the refusal that stopped it. */
export type OperationOutcome = ({ readonly outcome: 'ok' } & OperationEffect) | SessionRefusal;

/** The session-write reference map with one reference unlocked. */
function withSessionWrite(
  writes: ReadonlyMap<string, FieldRef>,
  ref: FieldRef,
  origin: WriteOrigin,
): ReadonlyMap<string, FieldRef> {
  if (origin !== 'user' && origin !== 'system') return writes;
  const key = fieldKey(ref);
  if (writes.has(key)) return writes;
  const next = new Map(writes);
  next.set(key, Object.freeze({ ...ref }));
  return next;
}

/** Whether one reference names a binding inside the array row whose identity moved. */
function isRowReference(
  compiled: CompiledSchema,
  ref: FieldRef,
  arrayFieldId: string,
  rowKey: string | number,
): boolean {
  if (ref.rowKey === undefined || rowKeyToken(ref.rowKey) !== rowKeyToken(rowKey)) return false;
  return (
    ref.fieldId === arrayFieldId ||
    declarationsOf(compiled).get(ref.fieldId)?.arrayFieldId === arrayFieldId
  );
}

/** Moves every session-write unlock with the row identity it belongs to. */
function rekeySessionWrites(
  compiled: CompiledSchema,
  writes: ReadonlyMap<string, FieldRef>,
  arrayFieldId: string,
  previousKey: string | number,
  nextKey: string | number,
): ReadonlyMap<string, FieldRef> {
  if (rowKeyToken(previousKey) === rowKeyToken(nextKey)) return writes;
  const next = new Map<string, FieldRef>();
  for (const ref of writes.values()) {
    const moved = isRowReference(compiled, ref, arrayFieldId, previousKey)
      ? { ...ref, rowKey: nextKey }
      : ref;
    next.set(fieldKey(moved), moved);
  }
  return next;
}

/** A removed row's unlocks must not unlock a different row that later reuses its key. */
function withoutSessionRow(
  compiled: CompiledSchema,
  writes: ReadonlyMap<string, FieldRef>,
  arrayFieldId: string,
  rowKey: string | number,
): ReadonlyMap<string, FieldRef> {
  const retained = [...writes.values()].filter(
    (ref) => !isRowReference(compiled, ref, arrayFieldId, rowKey),
  );
  if (retained.length === writes.size) return writes;
  return new Map(retained.map((ref) => [fieldKey(ref), ref] as const));
}

/** Unlocks the row and member bindings an append or insert wrote in this session. */
function withSessionRow(
  compiled: CompiledSchema,
  writes: ReadonlyMap<string, FieldRef>,
  arrayFieldId: string,
  rowKey: string | number,
  origin: WriteOrigin,
): ReadonlyMap<string, FieldRef> {
  let next = withSessionWrite(writes, { fieldId: arrayFieldId, rowKey }, origin);
  for (const declaration of declarationsOf(compiled).values()) {
    if (declaration.arrayFieldId !== arrayFieldId) continue;
    next = withSessionWrite(next, { fieldId: declaration.field.fieldId, rowKey }, origin);
  }
  return next;
}

/**
 * A structural write that fills a list the record held nothing in makes that list the session's own.
 *
 * A `write_only` container is delivered only once this session wrote it, and `withSessionRow` names
 * one row: an append into a container the record held nothing in therefore leaves the container
 * withheld, and the reader's first attachment would vanish from the control that made it.
 * `classifyValue` already calls absent and authored-`null` `write_only` bindings the control's to
 * fill; this is the same arm one level out, and it does not matter which of the three empty
 * spellings the record arrived in (absent, `null`, `[]`). A list that held rows keeps its
 * withholding, because what is there is not this write's to show. The one fact unlocking an empty
 * list states is that it held no other row, and a blind list a reader is invited to fill cannot
 * hide that: showing the reader the row they just attached is showing them the first one. A redacted
 * reference is different even when its raw value is absent: redaction says the server holds a value,
 * so the append cannot prove the list was empty or unlock the container.
 */
function unlockFilledArray(
  access: AccessWindow,
  writes: ReadonlyMap<string, FieldRef>,
  fieldId: string,
  held: WireValue | undefined,
  origin: WriteOrigin,
): ReadonlyMap<string, FieldRef> {
  const ref: FieldRef = { fieldId };
  if (access.isRedacted(ref) || access.field(ref).readable) return writes;
  const empty = held === undefined || held === null || (Array.isArray(held) && held.length === 0);
  if (!empty) return writes;
  return withSessionWrite(writes, ref, origin);
}

/** Every addressable array whose identity a value write can change. */
function arraysWrittenBy(compiled: CompiledSchema, declaration: Declaration): readonly string[] {
  if (declaration.arrayFieldId !== undefined) return [declaration.arrayFieldId];
  if (declaration.field.primitive === 'array') return [declaration.field.fieldId];
  if (declaration.field.primitive !== 'record') return [];
  const prefix = declaration.containerPath;
  const arrays: string[] = [];
  for (const candidate of declarationsOf(compiled).values()) {
    if (candidate.field.primitive !== 'array' || candidate.arrayFieldId !== undefined) continue;
    const path = candidate.containerPath;
    if (path.length >= prefix.length && prefix.every((segment, index) => path[index] === segment)) {
      arrays.push(candidate.field.fieldId);
    }
  }
  return arrays;
}

/**
 * The arrays whose row *set* one value write may move.
 *
 * A write to one member of a row changes that row's value, not which rows exist, so it states
 * no membership change and cannot re-evaluate every item rule over the array. Two writes do
 * move it: the member that *is* a row's identity — the natural key, which re-keys the row and
 * therefore every result reported against it — and a write that replaces a container, which
 * may add, remove or reorder rows beneath it.
 */
function membershipWritten(compiled: CompiledSchema, declaration: Declaration): readonly string[] {
  if (declaration.arrayFieldId !== undefined) {
    const array = declarationsOf(compiled).get(declaration.arrayFieldId)?.field;
    const rekeysRow =
      array?.rowKey?.mode === 'natural' && array.rowKey.fieldId === declaration.field.fieldId;
    return rekeysRow ? [declaration.arrayFieldId] : [];
  }
  return arraysWrittenBy(compiled, declaration);
}

/** A container replacement retires every old row unlock; new rows need their own session writes. */
function withoutSessionArray(
  compiled: CompiledSchema,
  writes: ReadonlyMap<string, FieldRef>,
  arrayFieldId: string,
): ReadonlyMap<string, FieldRef> {
  const retained = [...writes.values()].filter((ref) => {
    if (ref.rowKey === undefined) return true;
    return !(
      ref.fieldId === arrayFieldId ||
      declarationsOf(compiled).get(ref.fieldId)?.arrayFieldId === arrayFieldId
    );
  });
  if (retained.length === writes.size) return writes;
  return new Map(retained.map((ref) => [fieldKey(ref), ref] as const));
}

/** Re-keys the write unlocks when a row's identity changes, and retires them when it is lost. */
function sessionWritesAfterValue(
  compiled: CompiledSchema,
  writes: ReadonlyMap<string, FieldRef>,
  declaration: Declaration,
  ref: FieldRef,
  nextValue: WireValue | undefined,
): ReadonlyMap<string, FieldRef> {
  if (ref.rowKey === undefined) return writes;
  const elementOfArray =
    declaration.arrayFieldId === undefined && declaration.field.primitive === 'array';
  const arrayFieldId =
    declaration.arrayFieldId ?? (elementOfArray ? declaration.field.fieldId : undefined);
  if (arrayFieldId === undefined) return writes;
  const array = declarationsOf(compiled).get(arrayFieldId)?.field;
  const naturalKeyFieldId = array?.rowKey?.mode === 'natural' ? array.rowKey.fieldId : undefined;
  const changesNaturalKey =
    naturalKeyFieldId !== undefined && naturalKeyFieldId === declaration.field.fieldId;
  const replacesNaturalRow = elementOfArray && naturalKeyFieldId !== undefined;
  const changesValueIdentity = elementOfArray && array?.rowKey === undefined;
  if (!changesNaturalKey && !replacesNaturalRow && !changesValueIdentity) return writes;
  const candidate =
    replacesNaturalRow && naturalKeyFieldId !== undefined && nextValue !== undefined
      ? wireMembers(nextValue)?.[naturalKeyFieldId]
      : nextValue;
  const nextKey = rowKeyValue(candidate);
  // Identity validation has already refused a write whose new value is not a row key. Losing a
  // valid key on any re-keying path still retires the old row's unlocks instead of leaving stale
  // references that could unlock whatever row later takes the vacated key.
  if (nextKey === undefined) {
    return withoutSessionRow(compiled, writes, arrayFieldId, ref.rowKey);
  }
  return rekeySessionWrites(compiled, writes, arrayFieldId, ref.rowKey, nextKey);
}

/**
 * Applies one operation to a working state, refusing before it mutates anything.
 *
 * The guard reads the derived state the control was rendered from — the same `enabled` and
 * access answers `getField` reports — so a write the control would not have offered is the
 * write the session refuses. Only the session's own write unlocks a stored `write_only` value.
 */
export function applyOperation(
  compiled: CompiledSchema,
  working: WorkingState,
  form: FormState,
  access: AccessWindow,
  operation: EngineOperation,
): OperationOutcome {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove': {
      const rawRef = operation.ref;
      const ref: FieldRef =
        rawRef.rowKey === undefined
          ? { fieldId: rawRef.fieldId }
          : { fieldId: rawRef.fieldId, rowKey: rawRef.rowKey };
      const declaration = declarationsOf(compiled).get(ref.fieldId);
      if (declaration === undefined) {
        // An operation may be handed to a session whose artifact does not declare its target.
        // That is a caller's refusal to branch on, not a programmer error: no host can address
        // the binding, and no access answer could permit the write.
        return {
          outcome: 'refused',
          code: 'ACCESS_DENIED',
          origin: operation.origin,
          fieldId: ref.fieldId,
          ...(ref.rowKey === undefined ? {} : { rowKey: ref.rowKey }),
        };
      }
      const field = declaration.field;
      // Three places a value can live: a record field, one row's member of a record array, and
      // one element of a scalar or attachment array. Each has its own domain to validate against
      // and its own identity to resolve, and none is written as if it were another.
      // A row reference to an array addresses one element; a field-level reference replaces the
      // container, which is how a control that edits a multiselect or a list writes it.
      const elementOfArray =
        declaration.arrayFieldId === undefined &&
        field.primitive === 'array' &&
        ref.rowKey !== undefined;
      const arrayFieldId = declaration.arrayFieldId ?? (elementOfArray ? field.fieldId : undefined);
      const index =
        arrayFieldId === undefined || ref.rowKey === undefined
          ? undefined
          : rowIndexOf(compiled, working.identity, working.values, arrayFieldId, ref.rowKey);
      if (arrayFieldId !== undefined && ref.rowKey !== undefined && index === undefined) {
        // An array whose identity does not reconcile has no row to address; refusing it as a
        // missing key would suggest the row exists under another name.
        const keys = rowKeysOf(compiled, working.identity, working.values, arrayFieldId);
        return keys === undefined
          ? { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId: arrayFieldId }
          : {
              outcome: 'refused',
              code: 'ROW_KEY_NOT_FOUND',
              fieldId: arrayFieldId,
              rowKey: ref.rowKey,
            };
      }
      if (elementOfArray && operation.kind === 'remove') {
        // An array element is a row, and a row is removed by the structural operation that
        // moves the manifest with it, never by a value write that would shift its siblings.
        return {
          outcome: 'refused',
          code: 'ROW_UNADDRESSABLE',
          origin: operation.origin,
          fieldId: ref.fieldId,
        };
      }
      const domain = elementOfArray ? elementDeclarationOf(field) : wireDeclarationOf(field);
      let nextValue: WireValue | undefined;
      let normalizedOperation: EngineOperation;
      if (operation.kind === 'value') {
        try {
          const validated = toSessionWireValue(operation.value, `$.values.${ref.fieldId}`, domain);
          nextValue = validated;
          normalizedOperation = {
            kind: 'value',
            ref,
            value: validated,
            origin: operation.origin,
          };
        } catch (error) {
          return invalid(error, { fieldId: ref.fieldId });
        }
      } else if (operation.kind === 'null') {
        try {
          nextValue = toSessionWireValue(null, `$.values.${ref.fieldId}`, domain);
          normalizedOperation = { kind: 'null', ref, origin: operation.origin };
        } catch (error) {
          return invalid(error, { fieldId: ref.fieldId });
        }
      } else {
        normalizedOperation = { kind: 'remove', ref, origin: operation.origin };
      }
      const held = elementOfArray
        ? arrayElementOf(working.values, declaration, index)
        : readDeclared(declaration, working.values, index);
      const changed =
        nextValue === undefined
          ? held !== undefined
          : held === undefined || !sameWireValue(held, nextValue);
      // A writer owns its target: a user write there would be silently replaced by the next
      // pass, so the session refuses it as a write access does not permit. The runtime's
      // predicate judges origin, access and `enabled`; value ownership is the session's fact.
      if (operation.origin === 'user' && prepareSchema(compiled).writerIds.has(ref.fieldId)) {
        return {
          outcome: 'refused',
          code: 'ACCESS_DENIED',
          origin: operation.origin,
          fieldId: ref.fieldId,
          ...(ref.rowKey === undefined ? {} : { rowKey: ref.rowKey }),
        };
      }
      const refusal = checkWrite({
        ref,
        origin: operation.origin,
        access: accessOf(form, access, ref),
        enabled: enabledOf(form, ref),
        primitive: elementOfArray ? (field.items?.primitive ?? field.primitive) : field.primitive,
        // A member of an array, or an element of one, exists once per row: only a row-keyed
        // reference can address it.
        item: declaration.arrayFieldId !== undefined || elementOfArray,
        changed,
      });
      if (refusal !== undefined) return refusalOf(refusal);
      const signature = signatureRefusal(
        form,
        access,
        field,
        held,
        nextValue,
        ref,
        operation.origin,
      );
      if (signature !== undefined) return signature;
      const memberAccess = memberAccessRefusal(
        form,
        access,
        field,
        held,
        nextValue,
        ref,
        operation.origin,
        elementOfArray,
      );
      if (memberAccess !== undefined) return memberAccess;
      // A container's value carries the members that hold it, so a record control that writes
      // its members wrote them in this session too: a `write_only` member the written value
      // holds must be readable and rule-visible from now on (`[ACCESS-1.3.1]`). A write that
      // replaces a whole list names no row, so it carries no member of it.
      let sessionWrites = withSessionWrite(working.sessionWrites, ref, operation.origin);
      const carriesMembers = field.primitive !== 'array' || ref.rowKey !== undefined;
      // Whether this write recorded a member it carried. Only a *newly* recorded member makes a
      // no-op write worth a pass: the rules reading it could not see it before. A container the
      // device could already read and that carried nothing new changes no fact at all.
      let carriedUnlock = false;
      if (nextValue !== undefined && carriesMembers) {
        for (const carried of carriedWriteOnly(access, field, nextValue, ref.rowKey)) {
          const next = withSessionWrite(sessionWrites, carried, operation.origin);
          if (next !== sessionWrites) carriedUnlock = true;
          sessionWrites = next;
        }
      }
      // A no-op write to a value this device may already read changes nothing; one to a value
      // the overlay withheld unlocks it for this session, and the rules that read it must see
      // the newly readable value. A redacted reference this session wrote is unlocked by
      // `inputOf`, so it also needs the pass a stored `write_only` value gets.
      const unlocked =
        sessionWrites !== working.sessionWrites &&
        (!access.field(ref).readable || carriedUnlock || access.isRedacted(ref));
      // Writing what committed state already holds evaluates, emits and notifies nothing
      // (`[ENGINE-4.1.2]`), but the guard above still ran: a user write to a signature is
      // refused even when it would spell the value already stored. It is still a session
      // write, so a `write_only` value it names is unlocked from now on, and the rules that
      // read it must see that.
      if (!changed) {
        return {
          outcome: 'ok',
          working: { ...working, sessionWrites },
          operation: normalizedOperation,
          fields: unlocked ? [ref.fieldId] : [],
          membership: [],
          contextRoots: [],
          everything: false,
        };
      }
      const values = elementOfArray
        ? writeArrayElement(working.values, declaration, index, nextValue)
        : writeDeclared(declaration, working.values, index, nextValue);
      const writtenArrays = arraysWrittenBy(compiled, declaration);
      // A write that cannot move a row's identity cannot break an array's identity: the row set,
      // its order and every key member are the ones committed state already reconciled. Only a
      // re-keying write — the natural key member, or the element that *is* a value-identified
      // row — or a container replacement, which may add, remove or reorder rows beneath it, makes
      // the array's addressing a question again. `membershipWritten` is that predicate, so the
      // write validates exactly the arrays whose identity it can have moved.
      for (const arrayFieldId of membershipWritten(compiled, declaration)) {
        // The write is complete on a copy, so every array inside it is re-derived before anything
        // is assigned. A record container is not a way around duplicate keys or manifest alignment.
        const identityRefusal = validateArrayIdentity(
          compiled,
          working.identity,
          values,
          arrayFieldId,
        );
        if (identityRefusal !== undefined) {
          return identityRefusalOf(compiled, identityRefusal, (fieldId, rowKey) =>
            identityFieldReadable(access, fieldId, rowKey),
          );
        }
      }
      let rekeyedWrites = sessionWritesAfterValue(
        compiled,
        sessionWrites,
        declaration,
        ref,
        nextValue,
      );
      if (declaration.arrayFieldId === undefined && ref.rowKey === undefined) {
        // A whole container has no positional reconciliation: a record replacement or a whole-array
        // write may drop, reorder or re-key rows. Retire the old rows' unlocks rather than letting
        // a removed row's key unlock the value now occupying that key. A row-keyed element write
        // names one element, so it keeps its siblings' unlocks.
        for (const arrayFieldId of writtenArrays) {
          rekeyedWrites = withoutSessionArray(compiled, rekeyedWrites, arrayFieldId);
        }
      }
      return {
        outcome: 'ok',
        working: {
          ...working,
          values,
          sessionWrites: rekeyedWrites,
        },
        operation: normalizedOperation,
        fields: [ref.fieldId],
        membership: membershipWritten(compiled, declaration),
        contextRoots: [],
        everything: false,
      };
    }
    case 'context': {
      const roots = indexContextRoots(compiled.context?.roots);
      const root = toContextRootKey(operation.root);
      if (isReservedContextRoot(root)) {
        return { outcome: 'refused', code: 'UNKNOWN_CONTEXT_ROOT', root };
      }
      const declared = roots.get(root);
      if (declared === undefined) {
        return { outcome: 'refused', code: 'UNKNOWN_CONTEXT_ROOT', root };
      }
      let value: WireValue;
      try {
        value = toHostWireValue(operation.value, `$.context.${root}`, {
          primitive: declared.primitive,
          ...(declared.items === undefined ? {} : { items: declared.items }),
        });
      } catch (error) {
        return invalid(error, { root });
      }
      const normalizedOperation: EngineOperation = {
        kind: 'context',
        root: operation.root,
        value,
      };
      if (
        Object.hasOwn(working.context, root) &&
        sameWireValue(working.context[root] ?? null, value)
      ) {
        return {
          outcome: 'ok',
          working,
          operation: normalizedOperation,
          fields: [],
          membership: [],
          contextRoots: [],
          everything: false,
        };
      }
      return {
        outcome: 'ok',
        working: {
          ...working,
          context: { ...working.context, [root]: value },
        },
        operation: normalizedOperation,
        fields: [],
        membership: [],
        contextRoots: [root],
        everything: false,
      };
    }
    case 'env': {
      let env: EvaluationEnv;
      try {
        env = copyEnvironment(operation.env);
      } catch (error) {
        return invalid(error);
      }
      const normalizedOperation: EngineOperation = { kind: 'env', env };
      // An environment equal to the committed one (including `lookup` port identity) changes no
      // fact any rule reads, so it invalidates nothing (`[ENGINE-4.1.2]`).
      if (sameEnv(env, working.env)) {
        return {
          outcome: 'ok',
          working,
          operation: normalizedOperation,
          fields: [],
          membership: [],
          contextRoots: [],
          everything: false,
        };
      }
      return {
        outcome: 'ok',
        working: { ...working, env },
        operation: normalizedOperation,
        fields: [],
        membership: [],
        contextRoots: [],
        everything: true,
      };
    }
    case 'access': {
      // A session resolves one access source. Replacing a flattened projection with an overlay
      // would leave two answers for one reference, so the later source is refused rather than
      // resolved by precedence (`[ACCESS-2.1.1]`).
      if (working.access !== undefined) {
        return { outcome: 'refused', code: 'INVALID_VALUE', path: '$.overlay' };
      }
      let parsed: AccessOverlay;
      try {
        parsed = toAccessOverlay(operation.overlay, '$.overlay');
      } catch (error) {
        return invalid(error);
      }
      // The session owns the version: an overlay the host resolved is a new access answer, so
      // it advances by exactly one and a report can never state a version twice. Two access
      // operations in one batch advance twice, because each is one new answer.
      const prior = working.overlay?.accessVersion ?? access.version;
      if (!Number.isSafeInteger(prior + 1)) {
        return {
          outcome: 'refused',
          code: 'INVALID_VALUE',
          path: '$.overlay.accessVersion',
        };
      }
      const next: AccessOverlay = { ...parsed, accessVersion: prior + 1 };
      return {
        outcome: 'ok',
        working: { ...working, overlay: next },
        operation: { kind: 'access', overlay: parsed },
        fields: [],
        membership: [],
        contextRoots: [],
        everything: true,
      };
    }
    case 'append':
    case 'insert':
    case 'removeRow':
    case 'move': {
      const declaredArray = declarationsOf(compiled).get(operation.fieldId);
      if (declaredArray === undefined || declaredArray.field.primitive !== 'array') {
        return {
          outcome: 'refused',
          code: 'ACCESS_DENIED',
          origin: operation.origin,
          fieldId: operation.fieldId,
        };
      }
      const refusal = guardStructure(compiled, access, form, operation.fieldId, operation.origin);
      if (refusal !== undefined) return refusal;
      if (
        (operation.kind === 'removeRow' || operation.kind === 'move') &&
        operation.origin === 'user' &&
        rowStateOf(fieldStateFor(form, operation.fieldId), operation.rowKey) === undefined &&
        rowIndexOf(
          compiled,
          working.identity,
          working.values,
          operation.fieldId,
          operation.rowKey,
        ) !== undefined
      ) {
        // The private record may reconcile rows the access answer does not deliver. A user write
        // may name only the derived view's rows, never resolve a withheld row through that record.
        return {
          outcome: 'refused',
          code: 'ROW_KEY_NOT_FOUND',
          fieldId: operation.fieldId,
          rowKey: operation.rowKey,
        };
      }
      const array = declaredArray.field;
      let checkedChange: StructuralChange;
      // The item an append or insert would carry, and the row a remove would drop. Both are
      // container writes that can reach a nested `signature_ref`, so the structural path asks
      // the same guard the value path does before it mutates anything.
      let carried: WireValue | undefined;
      let dropped: WireValue | undefined;
      let normalizedOperation: EngineOperation;
      if (operation.kind === 'append') {
        try {
          carried = toWireValue(
            operation.value,
            `$.values.${operation.fieldId}`,
            elementDeclarationOf(array),
          );
          checkedChange = { kind: 'append', fieldId: operation.fieldId, value: carried };
          normalizedOperation = {
            kind: 'append',
            fieldId: operation.fieldId,
            value: carried,
            origin: operation.origin,
          };
        } catch (error) {
          return invalid(error, { fieldId: operation.fieldId });
        }
      } else if (operation.kind === 'insert') {
        try {
          carried = toWireValue(
            operation.value,
            `$.values.${operation.fieldId}`,
            elementDeclarationOf(array),
          );
          checkedChange = {
            kind: 'insert',
            fieldId: operation.fieldId,
            index: operation.index,
            value: carried,
          };
          normalizedOperation = {
            kind: 'insert',
            fieldId: operation.fieldId,
            index: operation.index,
            value: carried,
            origin: operation.origin,
          };
        } catch (error) {
          return invalid(error, { fieldId: operation.fieldId });
        }
      } else if (operation.kind === 'removeRow') {
        checkedChange = { kind: 'remove', fieldId: operation.fieldId, rowKey: operation.rowKey };
        dropped = arrayElementOf(
          working.values,
          declarationFor(compiled, operation.fieldId),
          rowIndexOf(
            compiled,
            working.identity,
            working.values,
            operation.fieldId,
            operation.rowKey,
          ),
        );
        normalizedOperation = {
          kind: 'removeRow',
          fieldId: operation.fieldId,
          rowKey: operation.rowKey,
          origin: operation.origin,
        };
      } else {
        checkedChange = {
          kind: 'move',
          fieldId: operation.fieldId,
          rowKey: operation.rowKey,
          toIndex: operation.toIndex,
        };
        normalizedOperation = {
          kind: 'move',
          fieldId: operation.fieldId,
          rowKey: operation.rowKey,
          toIndex: operation.toIndex,
          origin: operation.origin,
        };
      }
      // A user structural operation is a write to every member the row carries, in both
      // directions: a signature or restricted member on the way in would set one, and a signed or
      // restricted row on the way out would drop one. `move` changes neither, so it asks nothing.
      if (checkedChange.kind !== 'move') {
        const signature = signatureRefusal(
          form,
          access,
          array,
          dropped,
          carried,
          { fieldId: operation.fieldId },
          operation.origin,
        );
        if (signature !== undefined) return signature;
        const rowKey =
          checkedChange.kind === 'remove'
            ? checkedChange.rowKey
            : array.rowKey?.mode === 'natural' &&
                array.rowKey.fieldId !== undefined &&
                carried !== undefined
              ? rowKeyValue(wireMembers(carried)?.[array.rowKey.fieldId])
              : undefined;
        const memberAccess = memberAccessRefusal(
          form,
          access,
          array,
          dropped,
          carried,
          { fieldId: operation.fieldId },
          operation.origin,
          true,
          rowKey,
        );
        if (memberAccess !== undefined) return memberAccess;
      }
      const stepped = applyStructural(
        compiled,
        working.identity,
        working.values,
        checkedChange,
        // Structural operations mint ids for the new row; open and hydrate refused a session
        // that declares an assigned array without a factory, so one reaching here has it.
        working.idFactory ??
          (() => {
            throw new AxiomError(
              'ENGINE_ERROR',
              `a session with an assigned array has no id factory`,
              'idFactory',
            );
          }),
      );
      if ('outcome' in stepped) {
        return identityRefusalOf(compiled, stepped, (fieldId, rowKey) =>
          identityFieldReadable(access, fieldId, rowKey),
        );
      }
      if (stepped.values === working.values && stepped.identity === working.identity) {
        return {
          outcome: 'ok',
          working,
          operation: normalizedOperation,
          fields: [],
          membership: [],
          contextRoots: [],
          everything: false,
        };
      }
      let sessionWrites = working.sessionWrites;
      let addedRowKey: string | number | undefined;
      if (checkedChange.kind === 'remove') {
        sessionWrites = withoutSessionRow(
          compiled,
          sessionWrites,
          operation.fieldId,
          checkedChange.rowKey,
        );
      } else if (checkedChange.kind === 'append' || checkedChange.kind === 'insert') {
        const keys = rowKeysOf(compiled, stepped.identity, stepped.values, operation.fieldId);
        addedRowKey =
          keys?.[checkedChange.kind === 'append' ? keys.length - 1 : checkedChange.index];
        if (addedRowKey !== undefined) {
          sessionWrites = withSessionRow(
            compiled,
            sessionWrites,
            operation.fieldId,
            addedRowKey,
            operation.origin,
          );
        }
        sessionWrites = unlockFilledArray(
          access,
          sessionWrites,
          operation.fieldId,
          readDeclared(declaredArray, working.values, undefined),
          operation.origin,
        );
      }
      // The row this operation gave the array, or the one it took away, with the identity the
      // array resolves it by. A caller reporting a change set names the row the committed state
      // will address rather than a position the next structural write can move.
      const structuralWrite: StructuralWrite | undefined =
        checkedChange.kind === 'append'
          ? {
              kind: 'append',
              fieldId: checkedChange.fieldId,
              ...(addedRowKey === undefined ? {} : { rowKey: addedRowKey }),
            }
          : checkedChange.kind === 'remove'
            ? { kind: 'removeRow', fieldId: checkedChange.fieldId, rowKey: checkedChange.rowKey }
            : undefined;
      return {
        outcome: 'ok',
        working: {
          ...working,
          values: stepped.values,
          identity: stepped.identity,
          sessionWrites,
        },
        operation: normalizedOperation,
        fields: [operation.fieldId],
        // The rows of this array are exactly what the operation moved, so every item rule over
        // it re-evaluates: append, insert, remove and move all redefine the row set or its
        // order, and `$i` is a supported binder.
        membership: [operation.fieldId],
        contextRoots: [],
        everything: false,
        ...(structuralWrite === undefined ? {} : { structuralWrite }),
      };
    }
  }
}

/** Whether the value supplying an identity may be delivered to this caller. */
function identityFieldReadable(
  access: AccessWindow,
  fieldId: string,
  rowKey: string | number,
): boolean {
  return access.enclosingDelivers({ fieldId, rowKey });
}

/**
 * The session refusal an identity refusal maps to. A duplicate record-derived key is named only
 * when its value may be delivered; a key the access answer withholds is unsupported instead,
 * because naming it would disclose the record value in the refusal itself (`ACCESS-7.1.6`).
 */
export function identityRefusalOf(
  compiled: CompiledSchema,
  refusal: IdentityRefusal,
  isIdentityReadable: (fieldId: string, rowKey: string | number) => boolean,
): SessionRefusal {
  const { code, fieldId } = refusal;
  if (code === 'ROW_INDEX_OUT_OF_RANGE') {
    return { outcome: 'refused', code, fieldId, index: refusal.index };
  }
  if (code === 'ROW_KEY_DUPLICATE') {
    const declaration = declarationOf(compiled, fieldId);
    const identityFieldId =
      declaration?.mode === 'natural'
        ? declaration.field.rowKey?.fieldId
        : declaration?.mode === 'value'
          ? declaration.field.fieldId
          : undefined;
    if (identityFieldId !== undefined && !isIdentityReadable(identityFieldId, refusal.rowKey)) {
      return { outcome: 'refused', code: 'IDENTITY_UNSUPPORTED', fieldId };
    }
    return { outcome: 'refused', code, fieldId, rowKey: refusal.rowKey };
  }
  if (code === 'ROW_KEY_NOT_FOUND') {
    return { outcome: 'refused', code, fieldId, rowKey: refusal.rowKey };
  }
  return { outcome: 'refused', code, fieldId };
}
