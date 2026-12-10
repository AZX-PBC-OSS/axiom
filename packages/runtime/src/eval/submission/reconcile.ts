import { copyRestricted } from '../../canonical/jcs.js';
import { setOwn } from '../../canonical/restricted.js';
import { AxiomError, assertNever } from '../../model/errors.js';
import { isRecord } from '../../model/guards.js';
import { isWireArray, isWireValueArray, wireMembers } from '../../model/values.js';
import type { CompiledSchema } from '../../model/schema.js';
import type {
  CompiledField,
  FieldAccess,
  FieldRef,
  WireRecord,
  WireValue,
} from '../../model/types.js';
import { rowKeyToken, rowKeyValue } from '../../model/wire.js';
import { fieldKey, permitsReadOf, resolveProjectedAccess } from '../access/projection.js';
import type { AccessWindow } from '../access/window.js';
import { permitsUserWrite, writeRefusalRepair } from '../access/write.js';
import { arrayDeclarations, assignedRowKeyOf, declarationOf, rowKeyOfItem } from '../addressing.js';
import { bindingOf, statedRowRef, writeCause } from './refusals.js';
import type { SubmissionRefusal } from './refusals.js';
import { heldRowEntryScope, heldRowFieldScope } from './writes.js';
import type { WriteAuthority } from './writes.js';

/**
 * Declaration-aware submission reconciliation (`heldValues` beneath `body.values`), optional
 * untrusted `body.rowManifest` validation, and predecessor-anchored row ordering.
 *
 * `admitSubmission` calls this in two phases around `auditClaims`:
 * 1. `prepareSubmissionReconciliation` validates `body.rowManifest` and held `options.identity`,
 *    computes `bodyIdentity` (explicit manifest or narrow legacy sparse-overlay fallback), and
 *    collects `existingHeldRows` so `auditClaims` audits `bodyValues + bodyIdentity` before any
 *    merge or rule runs.
 * 2. `mergeSubmissionValues` recursively merges `heldValues` beneath `bodyValues`, refusing a
 *    container clear, a row deletion, or a nested-list replacement that would destroy a binding
 *    this session cannot deliver, and computes `resolvedIdentity` and `rowManifest` for the
 *    merged record.
 */

/** Pre-audit identity plan produced before `auditClaims` runs. */
export interface ReconciliationPlan {
  readonly bodyIdentity: ReadonlyMap<string, readonly (string | number)[]> | undefined;
  readonly heldIdentity: ReadonlyMap<string, readonly string[]> | undefined;
  readonly existingHeldRows: ReadonlyMap<string, ReadonlySet<string>>;
  readonly bodyManifest: ReadonlyMap<string, readonly string[]> | undefined;
}

/** Post-merge reconciled record and resolved row identity for evaluation and reporting. */
export type MergeOutcome =
  | {
      readonly ok: true;
      readonly mergedValues: Readonly<Record<string, WireValue>>;
      readonly resolvedIdentity: ReadonlyMap<string, readonly (string | number)[]> | undefined;
      readonly rowManifest: Readonly<Record<string, readonly string[]>>;
    }
  | { readonly ok: false; readonly refusal: SubmissionRefusal };

function refFor(fieldId: string, rowKey: string | number | undefined): FieldRef {
  return rowKey === undefined ? { fieldId } : { fieldId, rowKey };
}

/** Reads a value along a record-container declaration path (`['f_section', 'f_rows']`). */
function readAtPath(
  values: Readonly<Record<string, WireValue>>,
  segments: readonly string[],
): WireValue | undefined {
  let current: WireValue | undefined = values;
  for (const segment of segments) {
    const members: WireRecord | undefined =
      current === undefined ? undefined : wireMembers(current);
    if (members === undefined || !Object.hasOwn(members, segment)) return undefined;
    current = members[segment];
  }
  return current;
}

/** Validates a list of unique assigned string row ids against an expected array length. */
function validateAssignedIds(
  raw: readonly unknown[],
  expectedLength: number,
  path: string,
  what: string,
): readonly string[] {
  if (raw.length !== expectedLength) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${what} lists ${String(raw.length)} row ids for ${String(expectedLength)} rows`,
      path,
    );
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const id = assignedRowKeyOf(raw[index]);
    if (id === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `${what} row id must be a non-empty string other than "current"`,
        `${path}[${String(index)}]`,
      );
    }
    if (seen.has(id)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `${what} contains duplicate assigned row id ${JSON.stringify(id)}`,
        `${path}[${String(index)}]`,
      );
    }
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * Validates optional untrusted `body.rowManifest` at `$.rowManifest.<fieldId>`.
 *
 * Admits only a plain object keyed by declared top-level assigned arrays, where every value is a
 * list of unique valid assigned string ids (never `"current"`) matching `body.values` 1:1.
 */
export function parseBodyRowManifest(
  compiled: CompiledSchema,
  rawRowManifest: unknown,
  bodyValues: Readonly<Record<string, WireValue>>,
): ReadonlyMap<string, readonly string[]> | undefined {
  if (rawRowManifest === undefined) return undefined;
  const copied = copyRestricted(rawRowManifest, '$.rowManifest');
  if (!isRecord(copied)) {
    throw new AxiomError('ENGINE_ERROR', 'rowManifest must be an object', '$.rowManifest');
  }
  const manifest = new Map<string, readonly string[]>();
  for (const [fieldId, rawIds] of Object.entries(copied)) {
    const path = `$.rowManifest.${fieldId}`;
    const decl = declarationOf(compiled, fieldId);
    if (decl === undefined || !decl.topLevel || decl.mode !== 'assigned') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `rowManifest names ${JSON.stringify(fieldId)}, which is not a declared top-level assigned array`,
        path,
      );
    }
    if (!Array.isArray(rawIds)) {
      throw new AxiomError('ENGINE_ERROR', 'rowManifest entry must be an array of row ids', path);
    }
    const bodyArray = readAtPath(bodyValues, decl.path);
    if (!Array.isArray(bodyArray)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `rowManifest for ${JSON.stringify(fieldId)} requires a matching array in $.values`,
        path,
      );
    }
    manifest.set(fieldId, validateAssignedIds(rawIds, bodyArray.length, path, 'rowManifest'));
  }
  return manifest;
}

/** Why a held binding cannot be modified, cleared, or dropped by a user submission. */
type ProtectedLockReason = 'redacted' | 'signature' | 'write_only_held' | 'access';

/**
 * Why a held binding is locked against this session, or `undefined` when it is the session's to
 * read and write.
 *
 * Access is resolved once and read for both answers. A `write_only` binding permits a user write
 * (`[ACCESS-1.2.1]`) but delivers nothing until this session writes it, so clearing or replacing
 * it would destroy the server's value for a claim the client cannot see. The delivery read is the
 * projection's own answer, never the window's `mayRead`: `allowMaskedRead` lifts a mask for a rule
 * read and must not widen what a submission may destroy.
 */
function accessLockReason(
  ref: FieldRef,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): Exclude<ProtectedLockReason, 'signature'> | undefined {
  if (accessWindow.isRedacted(ref)) return 'redacted';
  const access = resolveProjectedAccess(
    writeAuthority.projection,
    ref,
    writeAuthority.sessionWrites,
  );
  if (!permitsUserWrite(access)) return 'access';
  return permitsReadOf(access, fieldKey(ref), writeAuthority.sessionWrites)
    ? undefined
    : 'write_only_held';
}

/** Why a held member is protected from user modification or destruction, or `undefined`. */
function protectedMemberReason(
  field: CompiledField,
  ref: FieldRef,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): ProtectedLockReason | undefined {
  if (field.primitive === 'signature_ref') return 'signature';
  return accessLockReason(ref, accessWindow, writeAuthority);
}

/**
 * Why a held row is non-writable or withheld from the principal's `writableOnly` body, or `undefined`.
 *
 * A `read_only`, `masked`, `hidden`, redacted, or un-written `write_only` row is omitted from
 * `exportSubmission({ writableOnly: true })` and must be preserved rather than deleted when
 * omitted from the body.
 */
function lockedHeldRowReason(
  fieldId: string,
  rowKey: string | number,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): ProtectedLockReason | undefined {
  return accessLockReason({ fieldId, rowKey }, accessWindow, writeAuthority);
}

/**
 * Whether the delivery answer withholds one binding from this session, resolved once.
 *
 * Redaction is the host's statement about the record it delivered, and a `write_only` binding
 * delivers nothing until this session writes its exact reference. Both make a value the client
 * never received, so a row whose every populated member is one of them is a row the client
 * cannot have proposed deleting.
 */
function isBindingNonReadable(
  ref: FieldRef,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): boolean {
  if (accessWindow.isRedacted(ref)) return true;
  const access = resolveProjectedAccess(
    writeAuthority.projection,
    ref,
    writeAuthority.sessionWrites,
  );
  return !permitsReadOf(access, fieldKey(ref), writeAuthority.sessionWrites);
}

/**
 * Whether an omitted held row is the client's deletion proposal or a row it never saw.
 *
 * Strict precedence, first match wins: a row-level lock, then a natural key this session cannot
 * read (the client cannot name the row even if another member is readable), then the row's own
 * direct members. A row the client never received is preserved rather than read as a proposal;
 * any present deliverable member makes it a row the client saw, so its omission stays a
 * deletion proposal for the caller's protected-descendant check. Empty and fully `undefined`
 * rows stay deletable. Cost is one access resolution per direct member, and the scan stops at
 * the first deliverable one.
 */
function shouldPreserveOmittedHeldRow(
  field: CompiledField,
  itemFields: readonly CompiledField[],
  heldRow: WireValue,
  rowKey: string | number,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): boolean {
  if (lockedHeldRowReason(field.fieldId, rowKey, accessWindow, writeAuthority) !== undefined) {
    return true;
  }
  if (
    field.rowKey?.mode === 'natural' &&
    field.rowKey.fieldId !== undefined &&
    isBindingNonReadable({ fieldId: field.rowKey.fieldId, rowKey }, accessWindow, writeAuthority)
  ) {
    return true;
  }
  const members = wireMembers(heldRow);
  if (members === undefined) return false;
  let hasWithheldMember = false;
  for (const member of itemFields) {
    if (!Object.hasOwn(members, member.fieldId)) continue;
    if (members[member.fieldId] === undefined) continue;
    if (!isBindingNonReadable({ fieldId: member.fieldId, rowKey }, accessWindow, writeAuthority)) {
      return false;
    }
    hasWithheldMember = true;
  }
  return hasWithheldMember;
}

/** Human-readable lock cause for each `ProtectedLockReason` variant. */
function protectedLockCauseText(reason: ProtectedLockReason, access: FieldAccess): string {
  switch (reason) {
    case 'redacted':
      return 'binding is redacted';
    case 'signature':
      return 'binding is a system-captured signature_ref';
    case 'write_only_held':
      return 'held write_only binding is withheld from this session';
    case 'access':
      return `access is ${access}, enabled is true`;
    default:
      return assertNever(reason);
  }
}

/**
 * Builds a structured `ACCESS_DENIED` submission refusal matching `writes.ts` while obeying
 * `[ACCESS-1.3.4]` (collapsing unstateable row keys) and stating the accurate lock cause.
 */
function accessDeniedRefusal(
  ref: FieldRef,
  arrayField: CompiledField | undefined,
  path: string,
  reason: ProtectedLockReason,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): SubmissionRefusal {
  const access = resolveProjectedAccess(
    writeAuthority.projection,
    ref,
    writeAuthority.sessionWrites,
  );
  const statedRef = statedRowRef(ref, arrayField, accessWindow);
  const repair = writeRefusalRepair('ACCESS_DENIED');
  const causeText = protectedLockCauseText(reason, access);
  return {
    code: 'ACCESS_DENIED',
    path,
    detail: `a user write to ${bindingOf(statedRef)} was refused with ACCESS_DENIED: ${causeText}; ${repair}`,
    cause: writeCause({
      write: {
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        origin: 'user',
        fieldId: statedRef.fieldId,
        ...(statedRef.rowKey === undefined ? {} : { rowKey: statedRef.rowKey }),
      },
      access,
      enabled: true,
      repair,
    }),
  };
}

/**
 * Checks whether clearing or deleting a held record/row would destroy any protected
 * (non-writable, un-written `write_only`, redacted, or `signature_ref`) descendant at any depth,
 * conservatively including explicit `null` values to match `ops.ts`.
 */
function findProtectedDescendant(
  members: readonly CompiledField[],
  record: Readonly<Record<string, WireValue>>,
  rowKey: string | number | undefined,
  path: string,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
  heldIdentity: ReadonlyMap<string, readonly string[]> | undefined,
  enclosingArray: CompiledField | undefined,
): SubmissionRefusal | undefined {
  for (const member of members) {
    if (!Object.hasOwn(record, member.fieldId)) continue;
    const heldValue = record[member.fieldId];
    if (heldValue === undefined) continue;
    const memberRef = refFor(member.fieldId, rowKey);
    const memberPath = `${path}.${member.fieldId}`;
    const lockReason = protectedMemberReason(member, memberRef, accessWindow, writeAuthority);
    if (lockReason !== undefined) {
      return accessDeniedRefusal(
        memberRef,
        enclosingArray,
        memberPath,
        lockReason,
        accessWindow,
        writeAuthority,
      );
    }
    if (member.primitive === 'record') {
      const nestedMembers = wireMembers(heldValue);
      if (nestedMembers !== undefined) {
        const deeper = findProtectedDescendant(
          member.fields ?? [],
          nestedMembers,
          rowKey,
          memberPath,
          accessWindow,
          writeAuthority,
          heldIdentity,
          enclosingArray,
        );
        if (deeper !== undefined) return deeper;
      }
    } else if (member.primitive === 'array' && isWireValueArray(heldValue)) {
      const deeper = findProtectedArrayClear(
        member,
        heldValue,
        enclosingArray !== undefined ? undefined : heldIdentity?.get(member.fieldId),
        memberPath,
        accessWindow,
        writeAuthority,
        heldIdentity,
        enclosingArray,
      );
      if (deeper !== undefined) return deeper;
    }
  }
  return undefined;
}

/**
 * Checks whether clearing or replacing a held array would destroy any non-writable, un-written
 * `write_only`, or redacted row, or any row containing a protected descendant (including explicit
 * `null` values).
 */
function findProtectedArrayClear(
  field: CompiledField,
  heldRows: readonly WireValue[],
  heldIds: readonly string[] | undefined,
  path: string,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
  heldIdentity: ReadonlyMap<string, readonly string[]> | undefined,
  enclosingArray: CompiledField | undefined,
): SubmissionRefusal | undefined {
  const insideArray = enclosingArray !== undefined;
  for (let index = 0; index < heldRows.length; index += 1) {
    const item = heldRows[index];
    const rowKey =
      insideArray && field.rowKey?.mode !== 'natural'
        ? undefined
        : rowKeyOfItem(field, heldRows, index, heldIds);
    const rowPath = `${path}[${String(index)}]`;
    if (rowKey !== undefined) {
      const rowLock = lockedHeldRowReason(field.fieldId, rowKey, accessWindow, writeAuthority);
      if (rowLock !== undefined) {
        return accessDeniedRefusal(
          { fieldId: field.fieldId, rowKey },
          field,
          rowPath,
          rowLock,
          accessWindow,
          writeAuthority,
        );
      }
    }
    if (field.fields !== undefined && item !== undefined) {
      const itemMembers = wireMembers(item);
      if (itemMembers !== undefined) {
        const deeper = findProtectedDescendant(
          field.fields,
          itemMembers,
          rowKey,
          rowPath,
          accessWindow,
          writeAuthority,
          heldIdentity,
          field,
        );
        if (deeper !== undefined) return deeper;
      }
    }
  }
  return undefined;
}

/**
 * Collects existing held row keys scoped by enclosing `(arrayFieldId, rowKey)` chain so a
 * `read_only` natural key held under one enclosing row only counts as addressing evidence under
 * that same enclosing row.
 */
function collectExistingHeldRows(
  members: readonly CompiledField[],
  record: Readonly<Record<string, WireValue>>,
  heldIdentity: ReadonlyMap<string, readonly string[]>,
  parentScope: string,
  into: Map<string, ReadonlySet<string>>,
  topLevel = true,
): void {
  for (const field of members) {
    if (!Object.hasOwn(record, field.fieldId)) continue;
    const value = record[field.fieldId];
    if (value === undefined || value === null) continue;
    const fieldScope = heldRowFieldScope(parentScope, field.fieldId);
    if (field.primitive === 'record') {
      const nested = wireMembers(value);
      if (nested !== undefined) {
        collectExistingHeldRows(
          field.fields ?? [],
          nested,
          heldIdentity,
          fieldScope,
          into,
          topLevel,
        );
      }
      continue;
    }
    if (field.primitive !== 'array' || !isWireValueArray(value)) continue;
    const mode = field.rowKey?.mode;
    if (mode === 'natural') {
      const keyFieldId = field.rowKey?.fieldId;
      if (keyFieldId === undefined) continue;
      const keys = extractUniqueNaturalKeys(value, keyFieldId);
      if (keys === undefined) continue;
      into.set(fieldScope, new Set(keys.map((key) => rowKeyToken(key))));
      if (field.fields === undefined || field.fields.length === 0) continue;
      for (let index = 0; index < value.length; index += 1) {
        const row = value[index];
        const key = keys[index];
        if (row === undefined || key === undefined) continue;
        const rowMembers = wireMembers(row);
        if (rowMembers === undefined) continue;
        collectExistingHeldRows(
          field.fields,
          rowMembers,
          heldIdentity,
          heldRowEntryScope(fieldScope, key),
          into,
          false,
        );
      }
      continue;
    }
    if (topLevel && mode === 'assigned') {
      const heldIds = heldIdentity.get(field.fieldId);
      if (heldIds === undefined || heldIds.length !== value.length) continue;
      into.set(fieldScope, new Set(heldIds.map((id) => rowKeyToken(id))));
      if (field.fields === undefined || field.fields.length === 0) continue;
      for (let index = 0; index < value.length; index += 1) {
        const row = value[index];
        const key = heldIds[index];
        if (row === undefined || key === undefined) continue;
        const rowMembers = wireMembers(row);
        if (rowMembers === undefined) continue;
        collectExistingHeldRows(
          field.fields,
          rowMembers,
          heldIdentity,
          heldRowEntryScope(fieldScope, key),
          into,
          false,
        );
      }
    }
  }
}

/**
 * Computes pre-audit `bodyIdentity`, validates held `options.identity`, and collects existing held
 * row keys so `auditClaims` audits `bodyValues + bodyIdentity` before merge or evaluation.
 */
export function prepareSubmissionReconciliation(
  compiled: CompiledSchema,
  bodyValues: Readonly<Record<string, WireValue>>,
  heldValues: Readonly<Record<string, WireValue>> | undefined,
  bodyManifest: ReadonlyMap<string, readonly string[]> | undefined,
  optionsIdentity: ReadonlyMap<string, readonly (string | number)[]> | undefined,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority | undefined,
): ReconciliationPlan {
  if (heldValues === undefined || writeAuthority === undefined) {
    let bodyIdentity: Map<string, readonly (string | number)[]> | undefined;
    if (optionsIdentity !== undefined || bodyManifest !== undefined) {
      bodyIdentity = new Map(optionsIdentity);
      for (const [fieldId, ids] of bodyManifest ?? []) {
        bodyIdentity.set(fieldId, ids);
      }
    }
    return {
      bodyIdentity,
      heldIdentity: undefined,
      existingHeldRows: new Map(),
      bodyManifest,
    };
  }

  const heldIdentity = new Map<string, readonly string[]>();
  const bodyIdentity = new Map<string, readonly (string | number)[]>();
  const existingHeldRows = new Map<string, ReadonlySet<string>>();

  for (const decl of arrayDeclarations(compiled)) {
    if (!decl.topLevel || decl.mode !== 'assigned') continue;
    const fieldId = decl.field.fieldId;
    const heldVal = readAtPath(heldValues, decl.path);
    const bodyVal = readAtPath(bodyValues, decl.path);

    const rawHeldIds = optionsIdentity?.get(fieldId);
    const explicitBodyIds = bodyManifest?.get(fieldId);

    // A held value is already wire data, so the list arm is exactly the element list: reading it
    // through `isWireArray` narrows without walking an array the boundary validated.
    if (heldVal !== undefined && isWireArray(heldVal)) {
      let heldIds: readonly string[] | undefined;
      if (rawHeldIds !== undefined) {
        heldIds = validateAssignedIds(
          rawHeldIds,
          heldVal.length,
          `options.identity.${fieldId}`,
          'options.identity',
        );
        heldIdentity.set(fieldId, heldIds);
      } else if (heldVal.length === 0) {
        heldIds = [];
        heldIdentity.set(fieldId, []);
      }

      if (explicitBodyIds !== undefined) {
        bodyIdentity.set(fieldId, explicitBodyIds);
        if (
          heldIds === undefined &&
          findProtectedArrayClear(
            decl.field,
            heldVal,
            undefined,
            `$.values.${decl.path.join('.')}`,
            accessWindow,
            writeAuthority,
            heldIdentity,
            undefined,
          ) !== undefined
        ) {
          throw new AxiomError(
            'ENGINE_ERROR',
            `held assigned array ${JSON.stringify(fieldId)} carries protected state and requires options.identity to reconcile`,
            `options.identity.${fieldId}`,
          );
        }
        continue;
      }

      if (bodyVal === undefined || bodyVal === null) continue;
      if (!Array.isArray(bodyVal)) continue;

      if (heldIds !== undefined) {
        if (bodyVal.length === 0) {
          bodyIdentity.set(fieldId, []);
        } else if (bodyVal.length === heldIds.length) {
          // Same length as full held manifest: align 1:1 with held ids so included locked rows are
          // audited and refused rather than reinterpreted as new rows.
          bodyIdentity.set(fieldId, heldIds);
        } else {
          // Only a length that matches neither the empty nor the full held list needs the writable
          // rows, so they are classified here and nowhere else.
          const writableHeldIds = heldIds.filter((id, index) => {
            const row = heldVal[index];
            return (
              row === undefined ||
              !shouldPreserveOmittedHeldRow(
                decl.field,
                decl.field.fields ?? [],
                row,
                id,
                accessWindow,
                writeAuthority,
              )
            );
          });
          if (bodyVal.length === writableHeldIds.length) {
            // Narrow legacy sparse-overlay rule for `exportSubmission({ writableOnly: true })`
            // bodies sent without `body.rowManifest`: preserved rows are not the body's to name.
            bodyIdentity.set(fieldId, writableHeldIds);
          } else if (
            findProtectedArrayClear(
              decl.field,
              heldVal,
              heldIds,
              `$.values.${decl.path.join('.')}`,
              accessWindow,
              writeAuthority,
              heldIdentity,
              undefined,
            ) !== undefined
          ) {
            throw new AxiomError(
              'ENGINE_ERROR',
              `body array ${JSON.stringify(fieldId)} cannot be reconciled by length alone; supply body.rowManifest to identify assigned rows`,
              `$.values.${decl.path.join('.')}`,
            );
          }
        }
      } else if (
        findProtectedArrayClear(
          decl.field,
          heldVal,
          undefined,
          `$.values.${decl.path.join('.')}`,
          accessWindow,
          writeAuthority,
          heldIdentity,
          undefined,
        ) !== undefined
      ) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `held assigned array ${JSON.stringify(fieldId)} carries protected state and requires options.identity to reconcile`,
          `options.identity.${fieldId}`,
        );
      }
      continue;
    }

    // Held array is absent or null: preserve explicit body manifest or aligned options.identity.
    if (explicitBodyIds !== undefined) {
      bodyIdentity.set(fieldId, explicitBodyIds);
    } else if (
      rawHeldIds !== undefined &&
      Array.isArray(bodyVal) &&
      rawHeldIds.length === bodyVal.length
    ) {
      bodyIdentity.set(fieldId, rawHeldIds);
    }
  }

  collectExistingHeldRows(compiled.fields, heldValues, heldIdentity, '', existingHeldRows);

  return {
    bodyIdentity: bodyIdentity.size > 0 ? bodyIdentity : undefined,
    heldIdentity: heldIdentity.size > 0 ? heldIdentity : undefined,
    existingHeldRows,
    bodyManifest,
  };
}

/** Builds the public `rowManifest` record from a resolved identity map over the merged values. */
function buildRowManifest(
  compiled: CompiledSchema,
  mergedValues: Readonly<Record<string, WireValue>>,
  resolvedIdentity: ReadonlyMap<string, readonly (string | number)[]> | undefined,
): Readonly<Record<string, readonly string[]>> {
  const manifest: Record<string, readonly string[]> = {};
  if (resolvedIdentity === undefined) return manifest;
  for (const decl of arrayDeclarations(compiled)) {
    if (!decl.topLevel || decl.mode !== 'assigned') continue;
    const value = readAtPath(mergedValues, decl.path);
    if (!Array.isArray(value)) continue;
    const raw = resolvedIdentity.get(decl.field.fieldId);
    if (raw === undefined || raw.length !== value.length) continue;
    const ids: string[] = [];
    const seen = new Set<string>();
    let valid = true;
    for (const entry of raw) {
      const id = assignedRowKeyOf(entry);
      if (id === undefined || seen.has(id)) {
        valid = false;
        break;
      }
      seen.add(id);
      ids.push(id);
    }
    if (valid) setOwn(manifest, decl.field.fieldId, ids);
  }
  return manifest;
}

/** Preserves top-level assigned-array identities when an enclosing container comes from one side alone. */
function preserveAssignedIdentities(
  field: CompiledField,
  value: WireValue,
  sourceIdentity: ReadonlyMap<string, readonly (string | number)[]> | undefined,
  resolvedIdentity: Map<string, readonly (string | number)[]>,
): void {
  if (field.primitive === 'array') {
    if (Array.isArray(value) && field.rowKey?.mode === 'assigned') {
      const ids = sourceIdentity?.get(field.fieldId);
      if (ids !== undefined && ids.length === value.length) {
        resolvedIdentity.set(field.fieldId, ids);
      }
    }
    return;
  }
  if (field.primitive === 'record') {
    const members = wireMembers(value);
    if (members !== undefined) {
      for (const member of field.fields ?? []) {
        if (!Object.hasOwn(members, member.fieldId)) continue;
        const child = members[member.fieldId];
        if (child !== undefined) {
          preserveAssignedIdentities(member, child, sourceIdentity, resolvedIdentity);
        }
      }
    }
  }
}

/**
 * Merges `heldValues` beneath `bodyValues` using the artifact's declarations and the pre-audit
 * reconciliation plan. Runs after `auditClaims` so every body claim has already been authorised.
 */
export function mergeSubmissionValues(
  compiled: CompiledSchema,
  bodyValues: Readonly<Record<string, WireValue>>,
  heldValues: Readonly<Record<string, WireValue>> | undefined,
  plan: ReconciliationPlan,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority | undefined,
): MergeOutcome {
  if (heldValues === undefined || writeAuthority === undefined) {
    return {
      ok: true,
      mergedValues: bodyValues,
      resolvedIdentity: plan.bodyIdentity,
      rowManifest: buildRowManifest(compiled, bodyValues, plan.bodyIdentity),
    };
  }

  const resolvedIdentity = new Map<string, readonly (string | number)[]>();

  const mergeRecordFields = (
    members: readonly CompiledField[],
    heldRecord: Readonly<Record<string, WireValue>>,
    bodyRecord: Readonly<Record<string, WireValue>>,
    rowKey: string | number | undefined,
    path: string,
    enclosingArray: CompiledField | undefined,
  ):
    | { readonly ok: true; readonly value: WireRecord }
    | { readonly ok: false; readonly refusal: SubmissionRefusal } => {
    const insideArray = enclosingArray !== undefined;
    const merged: Record<string, WireValue> = {};
    for (const member of members) {
      const hasHeld = Object.hasOwn(heldRecord, member.fieldId);
      const hasBody = Object.hasOwn(bodyRecord, member.fieldId);
      const heldVal = hasHeld ? heldRecord[member.fieldId] : undefined;
      const bodyVal = hasBody ? bodyRecord[member.fieldId] : undefined;
      if (!hasHeld && !hasBody) continue;
      if (!hasBody) {
        if (heldVal !== undefined) {
          setOwn(merged, member.fieldId, heldVal);
          if (!insideArray) {
            preserveAssignedIdentities(member, heldVal, plan.heldIdentity, resolvedIdentity);
          }
        }
        continue;
      }
      if (!hasHeld || heldVal === undefined || heldVal === null) {
        if (bodyVal !== undefined) {
          setOwn(merged, member.fieldId, bodyVal);
          if (!insideArray) {
            preserveAssignedIdentities(member, bodyVal, plan.bodyIdentity, resolvedIdentity);
          }
        }
        continue;
      }
      const childPath = `${path}.${member.fieldId}`;
      if (bodyVal === null) {
        if (member.primitive === 'record') {
          const heldMembers = wireMembers(heldVal);
          if (heldMembers !== undefined) {
            const refusal = findProtectedDescendant(
              member.fields ?? [],
              heldMembers,
              rowKey,
              childPath,
              accessWindow,
              writeAuthority,
              plan.heldIdentity,
              enclosingArray,
            );
            if (refusal !== undefined) return { ok: false, refusal };
          }
        } else if (member.primitive === 'array' && isWireValueArray(heldVal)) {
          const refusal = findProtectedArrayClear(
            member,
            heldVal,
            insideArray ? undefined : plan.heldIdentity?.get(member.fieldId),
            childPath,
            accessWindow,
            writeAuthority,
            plan.heldIdentity,
            enclosingArray,
          );
          if (refusal !== undefined) return { ok: false, refusal };
        }
        setOwn(merged, member.fieldId, null);
        continue;
      }
      if (bodyVal === undefined) continue;

      if (member.primitive === 'record') {
        const heldMembers = wireMembers(heldVal);
        const bodyMembers = wireMembers(bodyVal);
        if (heldMembers !== undefined && bodyMembers !== undefined) {
          const nested = mergeRecordFields(
            member.fields ?? [],
            heldMembers,
            bodyMembers,
            rowKey,
            childPath,
            enclosingArray,
          );
          if (!nested.ok) return nested;
          setOwn(merged, member.fieldId, nested.value);
          continue;
        }
      }

      if (member.primitive === 'array' && isWireValueArray(heldVal) && isWireValueArray(bodyVal)) {
        const nested = mergeArrayField(member, heldVal, bodyVal, childPath, enclosingArray);
        if (!nested.ok) return nested;
        setOwn(merged, member.fieldId, nested.value);
        continue;
      }

      setOwn(merged, member.fieldId, bodyVal);
    }
    return { ok: true, value: merged };
  };

  const mergeArrayField = (
    field: CompiledField,
    heldRows: readonly WireValue[],
    bodyRows: readonly WireValue[],
    path: string,
    enclosingArray: CompiledField | undefined,
  ):
    | { readonly ok: true; readonly value: readonly WireValue[] }
    | { readonly ok: false; readonly refusal: SubmissionRefusal } => {
    const insideArray = enclosingArray !== undefined;
    const itemFields = field.fields;
    // Scalar/value arrays remain atomic, but clearing or replacing them must still respect any
    // locked or unattested held element, keeping `[]` consistent with `null`.
    if (itemFields === undefined || itemFields.length === 0) {
      const protectedRefusal = findProtectedArrayClear(
        field,
        heldRows,
        insideArray ? undefined : plan.heldIdentity?.get(field.fieldId),
        path,
        accessWindow,
        writeAuthority,
        plan.heldIdentity,
        enclosingArray,
      );
      if (protectedRefusal !== undefined) return { ok: false, refusal: protectedRefusal };
      if (!insideArray && field.rowKey?.mode === 'assigned') {
        const nextIds = plan.bodyIdentity?.get(field.fieldId);
        if (nextIds !== undefined && nextIds.length === bodyRows.length) {
          resolvedIdentity.set(field.fieldId, nextIds);
        }
      }
      return { ok: true, value: bodyRows };
    }

    if (!insideArray && field.rowKey?.mode === 'assigned') {
      const heldIds = plan.heldIdentity?.get(field.fieldId);
      const bodyIds = plan.bodyIdentity?.get(field.fieldId);
      if (heldIds === undefined || bodyIds === undefined) {
        // Stateless replacement path (already proven to have no protected held state).
        if (bodyIds !== undefined && bodyIds.length === bodyRows.length) {
          resolvedIdentity.set(field.fieldId, bodyIds);
        }
        return { ok: true, value: bodyRows };
      }
      return reconcileKeyedRows(
        field,
        itemFields,
        heldRows,
        heldIds,
        bodyRows,
        bodyIds,
        path,
        true,
      );
    }

    if (field.rowKey?.mode === 'natural' && field.rowKey.fieldId !== undefined) {
      const keyFieldId = field.rowKey.fieldId;
      const heldKeys = extractUniqueNaturalKeys(heldRows, keyFieldId);
      const bodyKeys = extractUniqueNaturalKeys(bodyRows, keyFieldId);
      if (heldKeys === undefined || bodyKeys === undefined) {
        const protectedRefusal = findProtectedArrayClear(
          field,
          heldRows,
          undefined,
          path,
          accessWindow,
          writeAuthority,
          plan.heldIdentity,
          enclosingArray,
        );
        if (protectedRefusal !== undefined) return { ok: false, refusal: protectedRefusal };
        return { ok: true, value: bodyRows };
      }
      return reconcileKeyedRows(
        field,
        itemFields,
        heldRows,
        heldKeys,
        bodyRows,
        bodyKeys,
        path,
        false,
      );
    }

    // Nested assigned arrays and unkeyed record arrays have no v1 composite identity: fail closed
    // whenever held rows carry protected members or signatures rather than dropping them or
    // mis-pairing reordered rows by position.
    const protectedRefusal = findProtectedArrayClear(
      field,
      heldRows,
      undefined,
      path,
      accessWindow,
      writeAuthority,
      plan.heldIdentity,
      enclosingArray,
    );
    if (protectedRefusal !== undefined) return { ok: false, refusal: protectedRefusal };
    return { ok: true, value: bodyRows };
  };

  /**
   * Reconciles keyed record-array rows (assigned or natural) with member-wise row merge,
   * deletion protection, and predecessor-anchored deterministic ordering for the rows the client
   * never received.
   */
  const reconcileKeyedRows = (
    field: CompiledField,
    itemFields: readonly CompiledField[],
    heldRows: readonly WireValue[],
    heldKeys: readonly (string | number)[],
    bodyRows: readonly WireValue[],
    bodyKeys: readonly (string | number)[],
    path: string,
    recordResolvedIds: boolean,
  ):
    | { readonly ok: true; readonly value: readonly WireValue[] }
    | { readonly ok: false; readonly refusal: SubmissionRefusal } => {
    interface KeyedRow {
      readonly key: string | number;
      readonly token: string;
      readonly row: WireValue;
    }
    const heldEntries: KeyedRow[] = [];
    const heldByToken = new Map<string, KeyedRow>();
    for (let index = 0; index < heldRows.length; index += 1) {
      const key = heldKeys[index];
      const row = heldRows[index];
      if (key === undefined || row === undefined) continue;
      const token = rowKeyToken(key);
      const entry: KeyedRow = { key, token, row };
      heldEntries.push(entry);
      heldByToken.set(token, entry);
    }

    const bodyTokens = new Set<string>(bodyKeys.map((key) => rowKeyToken(key)));

    // Predecessor-anchored buckets for the held rows the client never received (`[ACCESS-1.3.4]`):
    // each preserved row attaches to its nearest preceding surviving held row, or HEAD if none
    // survives before it.
    const headPreserved: KeyedRow[] = [];
    const afterAnchor = new Map<string, KeyedRow[]>();
    let lastSurvivingToken: string | undefined;

    for (const entry of heldEntries) {
      if (bodyTokens.has(entry.token)) {
        lastSurvivingToken = entry.token;
        continue;
      }
      if (
        shouldPreserveOmittedHeldRow(
          field,
          itemFields,
          entry.row,
          entry.key,
          accessWindow,
          writeAuthority,
        )
      ) {
        if (lastSurvivingToken === undefined) {
          headPreserved.push(entry);
        } else {
          const chain = afterAnchor.get(lastSurvivingToken);
          if (chain === undefined) afterAnchor.set(lastSurvivingToken, [entry]);
          else chain.push(entry);
        }
        continue;
      }
      // Omitting a row the client did receive is a deletion proposal: refuse it whenever the
      // dropped row holds a protected (non-writable, un-written `write_only`, redacted, or
      // `signature_ref`) member, rather than silently destroying server state.
      const heldRowMembers = wireMembers(entry.row);
      if (heldRowMembers !== undefined) {
        const refusal = findProtectedDescendant(
          itemFields,
          heldRowMembers,
          entry.key,
          path,
          accessWindow,
          writeAuthority,
          plan.heldIdentity,
          field,
        );
        if (refusal !== undefined) return { ok: false, refusal };
      }
    }

    const mergedRows: WireValue[] = [];
    const mergedKeys: (string | number)[] = [];

    for (const preserved of headPreserved) {
      mergedRows.push(preserved.row);
      mergedKeys.push(preserved.key);
    }

    for (let index = 0; index < bodyRows.length; index += 1) {
      const bodyRow = bodyRows[index];
      const bodyKey = bodyKeys[index];
      if (bodyRow === undefined || bodyKey === undefined) continue;
      const token = rowKeyToken(bodyKey);
      const heldEntry = heldByToken.get(token);

      let nextRow: WireValue = bodyRow;
      const heldRowMembers = heldEntry === undefined ? undefined : wireMembers(heldEntry.row);
      const bodyRowMembers = wireMembers(bodyRow);
      if (heldRowMembers !== undefined && bodyRowMembers !== undefined) {
        const merged = mergeRecordFields(
          itemFields,
          heldRowMembers,
          bodyRowMembers,
          bodyKey,
          `${path}[${String(index)}]`,
          field,
        );
        if (!merged.ok) return merged;
        nextRow = merged.value;
      }
      mergedRows.push(nextRow);
      mergedKeys.push(bodyKey);

      const anchored = afterAnchor.get(token);
      if (anchored !== undefined) {
        for (const preserved of anchored) {
          mergedRows.push(preserved.row);
          mergedKeys.push(preserved.key);
        }
      }
    }

    if (recordResolvedIds) {
      resolvedIdentity.set(field.fieldId, mergedKeys);
    }
    return { ok: true, value: mergedRows };
  };

  const mergedRoot = mergeRecordFields(
    compiled.fields,
    heldValues,
    bodyValues,
    undefined,
    '$.values',
    undefined,
  );
  if (!mergedRoot.ok) return mergedRoot;

  const finalIdentity = resolvedIdentity.size > 0 ? resolvedIdentity : undefined;
  return {
    ok: true,
    mergedValues: mergedRoot.value,
    resolvedIdentity: finalIdentity,
    rowManifest: buildRowManifest(compiled, mergedRoot.value, finalIdentity),
  };
}

/** Extracts unique wire-typed natural row keys for a record array, or `undefined` if unkeyed/duplicate. */
function extractUniqueNaturalKeys(
  rows: readonly WireValue[],
  keyFieldId: string,
): readonly (string | number)[] | undefined {
  const keys: (string | number)[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row) || !Object.hasOwn(row, keyFieldId)) return undefined;
    const key = rowKeyValue(row[keyFieldId]);
    if (key === undefined) return undefined;
    const token = rowKeyToken(key);
    if (seen.has(token)) return undefined;
    seen.add(token);
    keys.push(key);
  }
  return keys;
}
