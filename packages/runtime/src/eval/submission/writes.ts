import { fieldKey, projectAccess, resolveProjectedAccess } from '../access/projection.js';
import type { AccessProjection } from '../access/projection.js';
import type { AccessWindow } from '../access/window.js';
import { checkWrite, permitsUserWrite, writeRefusalRepair } from '../access/write.js';
import type { WriteRefusal } from '../access/write.js';
import { isRecord } from '../../model/guards.js';
import { ruleTargets } from '../../model/types.js';
import type {
  CompiledField,
  CompiledRule,
  EvaluationReport,
  FieldAccess,
  FieldRef,
  RuleResult,
} from '../../model/types.js';
import { rowKeyOfItem } from '../addressing.js';
import { rowKeyToken } from '../../model/wire.js';
import type { AccessEntry } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import { bindingOf, statedRowRef, writeCause } from './refusals.js';
import type { SubmissionRefusal } from './refusals.js';

/**
 * Write authority at the submission door.
 *
 * The door's body is closed to the host's access answer, so the caller states the projection it
 * resolved (`trust: { kind: 'access', entries }`) and every value the body carries is judged by
 * the same `checkWrite` the interactive session uses. A `read_only`, `masked` or `hidden` binding
 * is `ACCESS_DENIED`; an `enabled` rule that is not passing is `DISABLED`; a `signature_ref` is
 * never a user write and is audited by the signature check instead.
 *
 * The projection defaults to `read_only` for a reference it does not mention, so an access
 * stance that omits a field the body carries refuses that value rather than assuming a grant.
 * The refusal names the binding (`fieldId` or `fieldId@rowKey`) and the access it resolved, and
 * its `cause` carries the predicate's own `WriteRefusal` so a host branches on one vocabulary.
 *
 * The door audits in two passes because the two answers need different facts. `auditClaims`
 * decides access before any rule runs: an unauthorised value needs no report, and refusing it
 * first keeps the server's held record from being overridden by a claim it never authorised.
 * `auditWrites` decides `enabled` after the report exists, and repeats the access answer so it
 * is safe to call on its own.
 */

/** The access answer one call stated, resolved once at the boundary. */
export interface WriteAuthority {
  readonly projection: AccessProjection;
  readonly sessionWrites: ReadonlySet<string>;
}

/**
 * Resolves the caller's entries into the projection the audit reads.
 *
 * `toSubmissionTrust` has already validated each entry at the caller's path, so the only refusal
 * left is the resolver's duplicate check; it is run at the boundary so a duplicate cannot throw
 * out of the door after the evaluation.
 */
export function writeAuthorityOf(
  entries: readonly AccessEntry[],
  sessionWrites: ReadonlySet<string>,
): WriteAuthority {
  return { projection: projectAccess(entries), sessionWrites };
}

/** Canonical enclosing-scope key for a declared field or array under an optional parent scope. */
export function heldRowFieldScope(parentScope: string, fieldId: string): string {
  return `${parentScope}/${JSON.stringify(fieldId)}`;
}

/** Canonical enclosing-scope key for one addressed row inside `arrayScope`. */
export function heldRowEntryScope(arrayScope: string, rowKey: string | number): string {
  return `${arrayScope}[${JSON.stringify(rowKeyToken(rowKey))}]`;
}

/** One value the body carries, as the write audit addresses it. */
interface Claim {
  readonly field: CompiledField;
  /** The row key the value sits under, from a natural key, a value item or the host manifest. */
  readonly rowKey: string | number | undefined;
  /** The array declaration whose row the value is a member of, when it is one. */
  readonly rowOf: CompiledField | undefined;
  /** Enclosing scope key of `rowOf` matching `existingHeldRows`, or `undefined` if unaddressable. */
  readonly rowArrayScope: string | undefined;
  readonly path: string;
}

/** Context carrying held row identities and the access window for narrow natural-key addressing. */
export interface WriteAuditContext {
  readonly existingHeldRows?: ReadonlyMap<string, ReadonlySet<string>> | undefined;
  readonly accessWindow?: AccessWindow | undefined;
}

/**
 * Whether `claim` is an unchanged, deliverable `read_only` natural key naming an existing held
 * row, which is addressing evidence rather than a mutation of the key value.
 *
 * The row-level claim `{ fieldId: arrayId, rowKey }` runs first, so a locked row is already
 * refused before this predicate can be consulted. A new row is not in `existingHeldRows`, and a
 * `masked`, `hidden`, or redacted natural key is never deliverable, so none of them qualify.
 */
function isAddressingNaturalKey(
  claim: Claim,
  ref: FieldRef,
  access: FieldAccess,
  context: WriteAuditContext | undefined,
): boolean {
  if (context === undefined) return false;
  if (
    claim.rowOf === undefined ||
    claim.rowKey === undefined ||
    claim.rowArrayScope === undefined
  ) {
    return false;
  }
  // Row-level claims (`claim.field === claim.rowOf`) are never exempt.
  if (claim.field === claim.rowOf) return false;
  if (
    claim.rowOf.rowKey?.mode !== 'natural' ||
    claim.rowOf.rowKey.fieldId !== claim.field.fieldId
  ) {
    return false;
  }
  if (context.existingHeldRows?.get(claim.rowArrayScope)?.has(rowKeyToken(claim.rowKey)) !== true) {
    return false;
  }
  if (context.accessWindow?.isRedacted(ref) === true) return false;
  return access === 'read_only';
}

/**
 * Every present value the body carries that is not a signature, in declaration order.
 *
 * A body is the principal's answers, so one walk serves both passes: access before the
 * evaluation and `enabled` after it. The row key is the declaration's own answer for the
 * position: a natural key member, a value item, or the body's assigned-row manifest, so one
 * row's claim is never judged against a sibling's key. For every addressed row, the row-level
 * claim `{ fieldId: arrayId, rowKey }` is visited before its member claims so a row-level lock
 * cannot be bypassed by writable member entries.
 */
function walkClaims(
  compiled: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  identity: ReadonlyMap<string, readonly (string | number)[]> | undefined,
  visit: (claim: Claim) => SubmissionRefusal | undefined,
): SubmissionRefusal | undefined {
  const walk = (
    members: readonly CompiledField[],
    record: Readonly<Record<string, unknown>>,
    path: string,
    rowKey: string | number | undefined,
    rowOf: CompiledField | undefined,
    parentScope: string | undefined,
    rowArrayScope: string | undefined,
  ): SubmissionRefusal | undefined => {
    for (const field of members) {
      // The walk reads the record's own members. An omitted field whose id is an
      // `Object.prototype` name (`constructor`, `toString`) would otherwise be found on the
      // prototype and audited as a value the body does not carry.
      const value = Object.hasOwn(record, field.fieldId) ? record[field.fieldId] : undefined;
      if (value === undefined) continue;
      // A signature is a system-origin capture, never a user write: `auditSignatures` owns it.
      if (field.primitive === 'signature_ref') continue;
      const refusal = visit({
        field,
        rowKey,
        rowOf,
        rowArrayScope,
        path: `${path}.${field.fieldId}`,
      });
      if (refusal !== undefined) return refusal;
      const fieldScope =
        parentScope === undefined ? undefined : heldRowFieldScope(parentScope, field.fieldId);
      if (field.primitive === 'record' && isRecord(value)) {
        const nested = walk(
          field.fields ?? [],
          value,
          `${path}.${field.fieldId}`,
          rowKey,
          rowOf,
          fieldScope,
          rowArrayScope,
        );
        if (nested !== undefined) return nested;
        continue;
      }
      if (field.primitive !== 'array' || !Array.isArray(value)) continue;
      const manifest = rowOf === undefined ? identity?.get(field.fieldId) : undefined;
      const hasMembers = field.fields !== undefined && field.fields.length > 0;
      for (const [index, row] of value.entries()) {
        const key = rowKeyOfItem(field, value, index, manifest);
        const rowPath = `${path}.${field.fieldId}[${String(index)}]`;
        if (key !== undefined) {
          const rowRefusal = visit({
            field,
            rowKey: key,
            rowOf: field,
            rowArrayScope: fieldScope,
            path: rowPath,
          });
          if (rowRefusal !== undefined) return rowRefusal;
        }
        if (!hasMembers || !isRecord(row)) continue;
        const childScope =
          fieldScope === undefined || key === undefined
            ? undefined
            : heldRowEntryScope(fieldScope, key);
        const nested = walk(field.fields, row, rowPath, key, field, childScope, fieldScope);
        if (nested !== undefined) return nested;
      }
    }
    return undefined;
  };
  return walk(compiled.fields, values, '$.values', undefined, undefined, '', undefined);
}

/** The reference one claim names. */
function refOf(claim: Claim): FieldRef {
  return claim.rowKey === undefined
    ? { fieldId: claim.field.fieldId }
    : { fieldId: claim.field.fieldId, rowKey: claim.rowKey };
}

/** One present `write_only` claim missing from `sessionWrites`, collected by `findUnattestedWriteOnly`. */
export interface UnattestedWriteOnlyRefusal {
  readonly code: 'WRITE_UNRECORDED';
  readonly path: string;
  readonly detail: string;
  readonly ref: FieldRef;
  readonly access: 'write_only';
}

function unattestedWriteOnlyDetail(
  ref: FieldRef,
  sessionWritesPath: string,
  rowKeyCollapsed: boolean,
): string {
  if (rowKeyCollapsed) {
    return `a user write to a row of ${bindingOf(ref)} carries a \`write_only\` value the session did not record; list each row reference written ({ fieldId, rowKey }) in \`${sessionWritesPath}\` so the door can tell this session's write from a client's claim`;
  }
  return `a user write to ${bindingOf(ref)} carries a \`write_only\` value the session did not record; list it in \`${sessionWritesPath}\` so the door can tell this session's write from a client's claim`;
}

/**
 * Collects every present `write_only` claim in `values` that is not recorded in
 * `accessWindow.sessionWriteKeys`, in a single declaration-order walk reusing `walkClaims`.
 * Unquotable natural or withheld row keys are collapsed per `[ACCESS-1.3.4]`.
 */
export function collectUnattestedWriteOnly(
  compiled: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  accessWindow: AccessWindow,
  identity?: ReadonlyMap<string, readonly (string | number)[]>,
): readonly UnattestedWriteOnlyRefusal[] {
  const refusals: UnattestedWriteOnlyRefusal[] = [];
  walkClaims(compiled, values, identity, (claim) => {
    const ref = refOf(claim);
    const access = accessWindow.accessFor(ref);
    if (access === 'write_only' && !accessWindow.sessionWriteKeys.has(fieldKey(ref))) {
      const stated = statedRowRef(ref, claim.rowOf, accessWindow);
      const rowKeyCollapsed = ref.rowKey !== undefined && stated.rowKey === undefined;
      refusals.push({
        code: 'WRITE_UNRECORDED',
        path: claim.path,
        detail: unattestedWriteOnlyDetail(stated, 'sessionWrites', rowKeyCollapsed),
        ref: stated,
        access: 'write_only',
      });
    }
    return undefined;
  });
  return refusals;
}

/**
 * Refuses the first body value the access answer does not permit the user to write.
 *
 * This is the pre-evaluation half of the audit. It also refuses a `write_only` value the
 * session did not record, because access permits that write (`[ACCESS-1.2.1]`) and the
 * projection would otherwise drop the value silently: the host would store a record with the
 * one field class it cannot read back missing, and could not tell "the client typed nothing"
 * from "the door discarded what it typed".
 */
export function auditClaims(
  compiled: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  authority: WriteAuthority,
  identity?: ReadonlyMap<string, readonly (string | number)[]>,
  context?: WriteAuditContext,
): SubmissionRefusal | undefined {
  return walkClaims(compiled, values, identity, (claim) => {
    const ref = refOf(claim);
    const access = resolveProjectedAccess(authority.projection, ref, authority.sessionWrites);
    if (isAddressingNaturalKey(claim, ref, access, context)) {
      return undefined;
    }
    if (!permitsUserWrite(access)) {
      const stated = statedRowRef(ref, claim.rowOf, context?.accessWindow);
      return writeRefusal(
        {
          outcome: 'refused',
          code: 'ACCESS_DENIED',
          origin: 'user',
          fieldId: stated.fieldId,
          ...(stated.rowKey === undefined ? {} : { rowKey: stated.rowKey }),
        },
        access,
        true,
        claim.path,
      );
    }
    if (access === 'write_only' && !authority.sessionWrites.has(fieldKey(ref))) {
      const stated = statedRowRef(ref, claim.rowOf, context?.accessWindow);
      const rowKeyCollapsed = ref.rowKey !== undefined && stated.rowKey === undefined;
      return {
        code: 'WRITE_UNRECORDED',
        path: claim.path,
        detail: unattestedWriteOnlyDetail(stated, 'authority.sessionWrites', rowKeyCollapsed),
        cause: { kind: 'session-write', ref: stated, access: 'write_only' },
      };
    }
    return undefined;
  });
}

/** Refuses the first body value the access answer does not permit or an `enabled` rule shuts. */
export function auditWrites(
  compiled: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  report: Pick<EvaluationReport, 'rules'>,
  authority: WriteAuthority,
  identity?: ReadonlyMap<string, readonly (string | number)[]>,
  context?: WriteAuditContext,
): SubmissionRefusal | undefined {
  const enabled = enabledIndex(compiled, report);
  return walkClaims(compiled, values, identity, (claim) => {
    const ref = refOf(claim);
    const access = resolveProjectedAccess(authority.projection, ref, authority.sessionWrites);
    if (isAddressingNaturalKey(claim, ref, access, context)) {
      return undefined;
    }
    const refusal = judge(
      claim.field,
      claim.rowOf,
      claim.rowKey,
      enabled.enabledFor(claim.field.fieldId, claim.rowOf, claim.rowKey),
      claim.path,
      authority,
      context?.accessWindow,
    );
    return refusal;
  });
}

/** Judges one present value against the access answer and the `enabled` rules. */
function judge(
  field: CompiledField,
  rowOf: CompiledField | undefined,
  rowKey: string | number | undefined,
  enabled: boolean,
  path: string,
  authority: WriteAuthority,
  accessWindow: AccessWindow | undefined,
): SubmissionRefusal | undefined {
  const ref =
    rowKey === undefined ? { fieldId: field.fieldId } : { fieldId: field.fieldId, rowKey };
  const access = resolveProjectedAccess(authority.projection, ref, authority.sessionWrites);
  const refusal = checkWrite({
    ref,
    origin: 'user',
    access,
    enabled,
    primitive: field.primitive,
    // A member of an array row is addressed by its row key; an assigned row states none in the
    // values, and the door judges the value it carries rather than refusing a key only the
    // host's manifest holds.
    item: rowKey !== undefined,
    changed: true,
  });
  if (refusal === undefined) return undefined;
  const stated = statedRowRef(ref, rowOf, accessWindow);
  const statedWrite: WriteRefusal = {
    outcome: 'refused',
    code: refusal.code,
    origin: refusal.origin,
    fieldId: stated.fieldId,
    ...(stated.rowKey === undefined ? {} : { rowKey: stated.rowKey }),
  };
  return writeRefusal(statedWrite, access, enabled, path);
}

/** One write refusal in the door's envelope, with the predicate's own answer as the cause. */
function writeRefusal(
  write: WriteRefusal,
  access: FieldAccess,
  enabled: boolean,
  path: string,
): SubmissionRefusal {
  const repair = writeRefusalRepair(write.code);
  return {
    code: write.code,
    path,
    detail: `a user write to ${bindingOf(write)} was refused with ${write.code}: access is ${access}, enabled is ${String(enabled)}; ${repair}`,
    cause: writeCause({ write, access, enabled, repair }),
  };
}

/** The `enabled` answer the derivation uses: every declared rule for the binding passes. */
interface EnabledIndex {
  enabledFor(
    fieldId: string,
    rowOf: CompiledField | undefined,
    rowKey: string | number | undefined,
  ): boolean;
}

/** Indexes the `enabled` rules by binding and the report's results by rule and row. */
function enabledIndex(
  compiled: CompiledSchema,
  report: Pick<EvaluationReport, 'rules'>,
): EnabledIndex {
  const byField = new Map<string, CompiledRule[]>();
  const itemByArray = new Map<string, CompiledRule[]>();
  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'enabled') continue;
    if (rule.scope === 'item') {
      if (rule.fieldId !== undefined) push(itemByArray, rule.fieldId, rule);
      continue;
    }
    for (const fieldId of ruleTargets(rule)) push(byField, fieldId, rule);
  }
  const first = new Map<string, RuleResult>();
  const rows = new Map<string, Map<string, RuleResult>>();
  const rowless = new Map<string, RuleResult>();
  for (const result of report.rules) {
    if (!first.has(result.ruleId)) first.set(result.ruleId, result);
    if (result.rowKey === undefined) {
      const current = rowless.get(result.ruleId);
      // An unquotable natural key collapses every row's result. Only an all-PASS fold may enable
      // a claim whose own row the report cannot name; one disabled or undecided row fails closed.
      if (current === undefined || (current.status === 'PASS' && result.status !== 'PASS')) {
        rowless.set(result.ruleId, result);
      }
      continue;
    }
    let byRow = rows.get(result.ruleId);
    if (byRow === undefined) {
      byRow = new Map();
      rows.set(result.ruleId, byRow);
    }
    const token = rowKeyToken(result.rowKey);
    if (!byRow.has(token)) byRow.set(token, result);
  }
  return {
    enabledFor(fieldId, rowOf, rowKey) {
      for (const rule of byField.get(fieldId) ?? []) {
        if (first.get(rule.ruleId)?.status !== 'PASS') return false;
      }
      if (rowOf === undefined || rowKey === undefined) return true;
      for (const rule of itemByArray.get(rowOf.fieldId) ?? []) {
        if (rule.targetFieldId !== undefined && rule.targetFieldId !== fieldId) continue;
        const result = rows.get(rule.ruleId)?.get(rowKeyToken(rowKey)) ?? rowless.get(rule.ruleId);
        if (result === undefined || result.status !== 'PASS') return false;
      }
      return true;
    },
  };
}

function push<T>(index: Map<string, T[]>, key: string, value: T): void {
  const list = index.get(key);
  if (list === undefined) index.set(key, [value]);
  else list.push(value);
}
