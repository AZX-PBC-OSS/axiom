import { copyRestricted } from '../../canonical/jcs.js';
import { setOwn } from '../../canonical/restricted.js';
import { AxiomError } from '../../model/errors.js';
import { isRecord } from '../../model/guards.js';
import { isWireValueArray, wireMembers } from '../../model/values.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { CompiledField, FieldRef, WireRecord, WireValue } from '../../model/types.js';
import { rowKeyToken, rowKeyValue } from '../../model/wire.js';
import { mayRead, resolveProjectedAccess } from '../access/projection.js';
import type { AccessWindow } from '../access/window.js';
import { permitsUserWrite, writeRefusalRepair } from '../access/write.js';
import { arrayDeclarations, assignedRowKeyOf, declarationOf, rowKeyOfItem } from '../addressing.js';
import { bindingOf, writeCause } from './refusals.js';
import type { SubmissionRefusal } from './refusals.js';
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
 * 2. `mergeSubmissionValues` recursively merges `heldValues` beneath `bodyValues`, enforcing
 *    `ops.ts`-aligned container-clear and row-deletion protection, and computes `resolvedIdentity`
 *    and `rowManifest` for the merged record.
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

/** Whether a reference is protected from user modification or destruction (`ops.ts` parity). */
function isProtectedMember(
  field: CompiledField,
  ref: FieldRef,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): boolean {
  if (field.primitive === 'signature_ref') return true;
  if (accessWindow.isRedacted(ref)) return true;
  const access = resolveProjectedAccess(
    writeAuthority.projection,
    ref,
    writeAuthority.sessionWrites,
  );
  return !permitsUserWrite(access);
}

/**
 * Whether a held row is non-writable or withheld from the principal's `writableOnly` body.
 *
 * A `read_only`, `masked`, `hidden`, redacted, or un-written `write_only` row is omitted from
 * `exportSubmission({ writableOnly: true })` and must be preserved rather than deleted when
 * omitted from the body.
 */
function isLockedHeldRow(
  fieldId: string,
  rowKey: string | number,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
): boolean {
  const ref: FieldRef = { fieldId, rowKey };
  if (accessWindow.isRedacted(ref)) return true;
  const access = resolveProjectedAccess(
    writeAuthority.projection,
    ref,
    writeAuthority.sessionWrites,
  );
  if (!permitsUserWrite(access)) return true;
  return !mayRead(writeAuthority.projection, ref, writeAuthority.sessionWrites);
}

/** Builds a structured `ACCESS_DENIED` submission refusal matching `writes.ts`. */
function accessDeniedRefusal(
  ref: FieldRef,
  path: string,
  writeAuthority: WriteAuthority,
): SubmissionRefusal {
  const access = resolveProjectedAccess(
    writeAuthority.projection,
    ref,
    writeAuthority.sessionWrites,
  );
  const repair = writeRefusalRepair('ACCESS_DENIED');
  return {
    code: 'ACCESS_DENIED',
    path,
    detail: `a user write to ${bindingOf(ref)} was refused with ACCESS_DENIED: access is ${access}, enabled is true; ${repair}`,
    cause: writeCause({
      write: {
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        origin: 'user',
        fieldId: ref.fieldId,
        ...(ref.rowKey === undefined ? {} : { rowKey: ref.rowKey }),
      },
      access,
      enabled: true,
      repair,
    }),
  };
}

/**
 * Checks whether clearing or deleting a held record/row would destroy any populated protected
 * (non-writable, redacted, or `signature_ref`) descendant at any depth.
 */
function findProtectedDescendant(
  members: readonly CompiledField[],
  record: Readonly<Record<string, WireValue>>,
  rowKey: string | number | undefined,
  path: string,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
  heldIdentity: ReadonlyMap<string, readonly string[]> | undefined,
  insideArray: boolean,
): SubmissionRefusal | undefined {
  for (const member of members) {
    if (!Object.hasOwn(record, member.fieldId)) continue;
    const heldValue = record[member.fieldId];
    if (heldValue === undefined) continue;
    const memberRef = refFor(member.fieldId, rowKey);
    const memberPath = `${path}.${member.fieldId}`;
    if (isProtectedMember(member, memberRef, accessWindow, writeAuthority)) {
      return accessDeniedRefusal(memberRef, memberPath, writeAuthority);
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
          insideArray,
        );
        if (deeper !== undefined) return deeper;
      }
    } else if (member.primitive === 'array' && isWireValueArray(heldValue)) {
      const deeper = findProtectedArrayClear(
        member,
        heldValue,
        insideArray ? undefined : heldIdentity?.get(member.fieldId),
        memberPath,
        accessWindow,
        writeAuthority,
        heldIdentity,
        true,
      );
      if (deeper !== undefined) return deeper;
    }
  }
  return undefined;
}

/**
 * Checks whether clearing a held array (`array: null`) would destroy any non-writable/redacted
 * row or any row containing a populated protected descendant.
 */
function findProtectedArrayClear(
  field: CompiledField,
  heldRows: readonly WireValue[],
  heldIds: readonly string[] | undefined,
  path: string,
  accessWindow: AccessWindow,
  writeAuthority: WriteAuthority,
  heldIdentity: ReadonlyMap<string, readonly string[]> | undefined,
  insideArray: boolean,
): SubmissionRefusal | undefined {
  for (let index = 0; index < heldRows.length; index += 1) {
    const item = heldRows[index];
    const rowKey = insideArray ? undefined : rowKeyOfItem(field, heldRows, index, heldIds);
    const rowPath = `${path}[${String(index)}]`;
    if (
      rowKey !== undefined &&
      isLockedHeldRow(field.fieldId, rowKey, accessWindow, writeAuthority)
    ) {
      return accessDeniedRefusal({ fieldId: field.fieldId, rowKey }, rowPath, writeAuthority);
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
          true,
        );
        if (deeper !== undefined) return deeper;
      }
    }
  }
  return undefined;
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
    if (!decl.topLevel) continue;
    const fieldId = decl.field.fieldId;
    const heldVal = readAtPath(heldValues, decl.path);
    const bodyVal = readAtPath(bodyValues, decl.path);

    if (decl.mode === 'natural') {
      if (Array.isArray(heldVal)) {
        const tokens = new Set<string>();
        for (let index = 0; index < heldVal.length; index += 1) {
          const key = rowKeyOfItem(decl.field, heldVal, index, undefined);
          if (key !== undefined) tokens.add(rowKeyToken(key));
        }
        existingHeldRows.set(fieldId, tokens);
      }
      continue;
    }

    if (decl.mode !== 'assigned') continue;

    const rawHeldIds = optionsIdentity?.get(fieldId);
    const explicitBodyIds = bodyManifest?.get(fieldId);

    if (Array.isArray(heldVal)) {
      let heldIds: readonly string[] | undefined;
      if (rawHeldIds !== undefined) {
        heldIds = validateAssignedIds(
          rawHeldIds,
          heldVal.length,
          `options.identity.${fieldId}`,
          'options.identity',
        );
        heldIdentity.set(fieldId, heldIds);
        existingHeldRows.set(fieldId, new Set(heldIds.map((id) => rowKeyToken(id))));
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
            false,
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
        const writableHeldIds = heldIds.filter(
          (id) => !isLockedHeldRow(fieldId, id, accessWindow, writeAuthority),
        );
        if (bodyVal.length === 0) {
          bodyIdentity.set(fieldId, []);
        } else if (bodyVal.length === heldIds.length) {
          // Same length as full held manifest: align 1:1 with held ids so included locked rows are
          // audited and refused rather than reinterpreted as new rows.
          bodyIdentity.set(fieldId, heldIds);
        } else if (bodyVal.length === writableHeldIds.length) {
          // Narrow legacy sparse-overlay rule for `exportSubmission({ writableOnly: true })`
          // bodies sent without `body.rowManifest`.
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
            false,
          ) !== undefined
        ) {
          throw new AxiomError(
            'ENGINE_ERROR',
            `body array ${JSON.stringify(fieldId)} has ${String(bodyVal.length)} rows against ${String(heldVal.length)} held rows (${String(writableHeldIds.length)} writable); supply body.rowManifest to identify assigned rows`,
            `$.values.${decl.path.join('.')}`,
          );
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
          false,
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

/** Preserves held assigned-array identities when an enclosing container was omitted in body. */
function preserveHeldIdentities(
  field: CompiledField,
  heldValue: WireValue,
  heldIdentity: ReadonlyMap<string, readonly string[]> | undefined,
  resolvedIdentity: Map<string, readonly (string | number)[]>,
  insideArray: boolean,
): void {
  if (insideArray) return;
  if (field.primitive === 'array') {
    if (Array.isArray(heldValue) && field.rowKey?.mode === 'assigned') {
      const ids = heldIdentity?.get(field.fieldId);
      if (ids !== undefined && ids.length === heldValue.length) {
        resolvedIdentity.set(field.fieldId, ids);
      }
    }
    return;
  }
  if (field.primitive === 'record') {
    const members = wireMembers(heldValue);
    if (members !== undefined) {
      for (const member of field.fields ?? []) {
        if (!Object.hasOwn(members, member.fieldId)) continue;
        const child = members[member.fieldId];
        if (child !== undefined) {
          preserveHeldIdentities(member, child, heldIdentity, resolvedIdentity, false);
        }
      }
    }
  }
}

/** Preserves explicit body assigned-array identities when a container had no held counterpart. */
function preserveBodyIdentities(
  field: CompiledField,
  bodyValue: WireValue,
  bodyIdentity: ReadonlyMap<string, readonly (string | number)[]> | undefined,
  resolvedIdentity: Map<string, readonly (string | number)[]>,
  insideArray: boolean,
): void {
  if (insideArray) return;
  if (field.primitive === 'array') {
    if (Array.isArray(bodyValue) && field.rowKey?.mode === 'assigned') {
      const ids = bodyIdentity?.get(field.fieldId);
      if (ids !== undefined && ids.length === bodyValue.length) {
        resolvedIdentity.set(field.fieldId, ids);
      }
    }
    return;
  }
  if (field.primitive === 'record') {
    const members = wireMembers(bodyValue);
    if (members !== undefined) {
      for (const member of field.fields ?? []) {
        if (!Object.hasOwn(members, member.fieldId)) continue;
        const child = members[member.fieldId];
        if (child !== undefined) {
          preserveBodyIdentities(member, child, bodyIdentity, resolvedIdentity, false);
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
    insideArray: boolean,
  ):
    | { readonly ok: true; readonly value: WireRecord }
    | { readonly ok: false; readonly refusal: SubmissionRefusal } => {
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
          preserveHeldIdentities(member, heldVal, plan.heldIdentity, resolvedIdentity, insideArray);
        }
        continue;
      }
      if (!hasHeld || heldVal === undefined || heldVal === null) {
        if (bodyVal !== undefined) {
          setOwn(merged, member.fieldId, bodyVal);
          preserveBodyIdentities(member, bodyVal, plan.bodyIdentity, resolvedIdentity, insideArray);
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
              insideArray,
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
            insideArray,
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
            insideArray,
          );
          if (!nested.ok) return nested;
          setOwn(merged, member.fieldId, nested.value);
          continue;
        }
      }

      if (member.primitive === 'array' && isWireValueArray(heldVal) && isWireValueArray(bodyVal)) {
        const nested = mergeArrayField(member, heldVal, bodyVal, childPath, insideArray);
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
    insideArray: boolean,
  ):
    | { readonly ok: true; readonly value: readonly WireValue[] }
    | { readonly ok: false; readonly refusal: SubmissionRefusal } => {
    const itemFields = field.fields;
    // Scalar/value arrays remain atomic; preserve assigned ids if top-level and aligned.
    if (itemFields === undefined || itemFields.length === 0) {
      if (!insideArray && field.rowKey?.mode === 'assigned') {
        const nextIds = plan.bodyIdentity?.get(field.fieldId);
        if (nextIds !== undefined && nextIds.length === bodyRows.length) {
          resolvedIdentity.set(field.fieldId, nextIds);
        }
      }
      return { ok: true, value: bodyRows };
    }

    // Nested arrays inside another array row do not acquire v1 composite identity.
    if (insideArray) {
      return { ok: true, value: bodyRows };
    }

    if (field.rowKey?.mode === 'assigned') {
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
      if (heldKeys === undefined) {
        const protectedRefusal = findProtectedArrayClear(
          field,
          heldRows,
          undefined,
          path,
          accessWindow,
          writeAuthority,
          plan.heldIdentity,
          false,
        );
        if (protectedRefusal !== undefined) return { ok: false, refusal: protectedRefusal };
        return { ok: true, value: bodyRows };
      }
      if (bodyKeys === undefined) {
        const protectedRefusal = findProtectedArrayClear(
          field,
          heldRows,
          undefined,
          path,
          accessWindow,
          writeAuthority,
          plan.heldIdentity,
          false,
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

    return { ok: true, value: bodyRows };
  };

  /**
   * Reconciles keyed record-array rows (assigned or natural) with member-wise row merge,
   * deletion protection, and predecessor-anchored deterministic ordering for preserved locked rows.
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

    // Predecessor-anchored buckets for preserved non-writable held rows: each preserved row
    // attaches to its nearest preceding surviving held row, or HEAD if none survives before it.
    const headPreserved: KeyedRow[] = [];
    const afterAnchor = new Map<string, KeyedRow[]>();
    let lastSurvivingToken: string | undefined;

    for (const entry of heldEntries) {
      if (bodyTokens.has(entry.token)) {
        lastSurvivingToken = entry.token;
        continue;
      }
      if (isLockedHeldRow(field.fieldId, entry.key, accessWindow, writeAuthority)) {
        if (lastSurvivingToken === undefined) {
          headPreserved.push(entry);
        } else {
          const chain = afterAnchor.get(lastSurvivingToken);
          if (chain === undefined) afterAnchor.set(lastSurvivingToken, [entry]);
          else chain.push(entry);
        }
        continue;
      }
      // Omitting a writable held row deletes it; match `Engine.removeRow` (`ops.ts`) by refusing
      // whenever the dropped row holds a populated protected (non-writable or redacted) member.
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
          true,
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
          true,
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
    false,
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
