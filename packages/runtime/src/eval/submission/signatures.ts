import { fieldKey } from '../access/projection.js';
import { rowKeyOfItem } from '../addressing.js';
import { verifySignature } from '../verify-signature.js';
import type { SignatureVerification } from '../verify-signature.js';
import { isRecord } from '../../model/guards.js';
import { isSafeInteger } from '../../model/integer.js';
import { SHA256_HEX_PATTERN } from '../../model/types.js';
import type { CompiledField, FieldRef } from '../../model/types.js';
import type { StoredSignature } from '../../model/evolution.js';
import type { EvaluationInput } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { CapturedSignature, SubmissionTrust } from './authority.js';
import type { SignatureRefusal, SubmissionRefusal } from './refusals.js';

/**
 * Signature verification at the submission door.
 *
 * `verifySignature` answers one question — "do the covered values still match this digest" — and
 * a client can compute that digest itself, because it is public and deterministic. So a
 * self-consistent blob from the body proves nothing about who produced it: the door needs the
 * host's capture to answer that. What this module adds is the binding between the two:
 *
 * 1. every `signature_ref` the body carries is located, at any nesting depth;
 * 2. its `coveredTargets` must equal the coverage the field declares (a blob that binds less, or
 *    something else, is not the signature this record declares);
 * 3. its `schemaVersion` must be the record's, so the declarations that read the covered values
 *    cannot be chosen by the blob;
 * 4. it must be the signature this process captured — same digest, version and target list — or
 *    the caller stated no capture at all, in which case no body signature is accepted;
 * 5. `verifySignature` must recompute the same digest from the record the body carries.
 *
 * A `trusted-host` stance skips the audit: the caller has stated, at its own call site, that it
 * authorised the body before this call. Every other stance runs it.
 */

/** One signature the body carries, located in the record's declarations. */
interface LocatedSignature {
  readonly ref: FieldRef;
  /** The value path the refusal names, `$.values.<field>…`. */
  readonly path: string;
  readonly value: unknown;
}

/** The captures a stance states, or `undefined` when the stance skips the audit. */
function capturesOf(trust: SubmissionTrust): readonly CapturedSignature[] | undefined {
  switch (trust.kind) {
    case 'trusted-host':
      return undefined;
    case 'unstated':
      // No capture was stated, and a `signature_ref` is never a user write: the empty capture
      // list is what refuses a body signature below.
      return [];
    case 'access':
      return trust.signatures ?? [];
    case 'verified':
      return trust.signatures;
  }
}

/** Refuses any signature the body carries that this process cannot tie to a capture. */
export function auditSignatures(
  compiled: CompiledSchema,
  input: EvaluationInput,
  trust: SubmissionTrust,
  identity?: ReadonlyMap<string, readonly (string | number)[]>,
): SubmissionRefusal | undefined {
  const captures = capturesOf(trust);
  if (captures === undefined) return undefined;
  const declarations = declarationsById(compiled.fields);
  for (const located of collectSignatures(compiled.fields, input.values, identity)) {
    const refusal = auditOne(compiled, input, located, declarations, captures, trust, identity);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** One located signature, judged against its declaration, its capture and the record. */
function auditOne(
  compiled: CompiledSchema,
  input: EvaluationInput,
  located: LocatedSignature,
  declarations: ReadonlyMap<string, CompiledField>,
  captures: readonly CapturedSignature[],
  trust: SubmissionTrust,
  identity: ReadonlyMap<string, readonly (string | number)[]> | undefined,
): SubmissionRefusal | undefined {
  const stored = storedSignatureOf(located.value);
  if (stored === undefined) {
    return signatureRefusal(
      located,
      'ENGINE_ERROR',
      { kind: 'not-captured' },
      `signature ${located.ref.fieldId} is not a stored signature`,
    );
  }
  const declaration = declarations.get(located.ref.fieldId);
  if (declaration?.covers === undefined || declaration.covers.length === 0) {
    // A compiled artifact always declares coverage; a rehydrated one may omit it, and then the
    // verifier would trust whatever target list the blob carries.
    return signatureRefusal(
      located,
      'ENGINE_ERROR',
      { kind: 'no-declared-covers' },
      `signature ${located.ref.fieldId} declares no \`covers\`, so the record cannot say what it binds`,
    );
  }
  const key = fieldKey(located.ref);
  const capture = captures.find((candidate) => fieldKey(candidate.ref) === key);
  if (capture === undefined) {
    // Under `verified` the host claims it captured every signature, so a body blob with no
    // capture is an unverifiable reference. With no capture stated at all — the default and an
    // access-only stance — this is the user write `checkWrite` refuses for a `signature_ref`.
    const code = trust.kind === 'verified' ? 'ENGINE_ERROR' : 'ACCESS_DENIED';
    return signatureRefusal(
      located,
      code,
      { kind: 'not-captured' },
      code === 'ACCESS_DENIED'
        ? `a user write to ${key} was refused with ACCESS_DENIED; only the host's system-origin capture may record a signature`
        : `signature ${key} is not a signature this host captured`,
    );
  }
  if (!sameSignature(capture.signature, stored)) {
    return signatureRefusal(
      located,
      'ENGINE_ERROR',
      { kind: 'capture-mismatch' },
      `signature ${key} is not the blob this host captured for that binding`,
    );
  }
  if (stored.schemaVersion !== compiled.schemaVersion) {
    return signatureRefusal(
      located,
      'ENGINE_ERROR',
      { kind: 'schema-version', declared: stored.schemaVersion, record: compiled.schemaVersion },
      `signature ${key} names schema version ${String(stored.schemaVersion)}; this record is version ${String(compiled.schemaVersion)}`,
    );
  }
  const verification = verifySignature(
    new Map([[compiled.schemaVersion, compiled]]),
    input,
    located.ref.fieldId,
    stored,
    identity === undefined ? {} : { assignedRowKeys: (fieldId) => identity.get(fieldId) },
  );
  if (verification.kind === 'verified') return undefined;
  return signatureRefusal(
    located,
    'ENGINE_ERROR',
    { kind: 'verification' },
    describeVerification(key, verification),
    verification,
  );
}

/** The sentence a verification refusal states, naming targets and digests but never a value. */
function describeVerification(
  binding: string,
  verification: Exclude<SignatureVerification, { readonly kind: 'verified' }>,
): string {
  switch (verification.kind) {
    case 'tampered':
      // Both members are digests: the blob's claim and the recomputation, no covered value.
      return `signature ${binding} does not bind the record: declared ${verification.expectedDataHash}, recomputed ${verification.actualDataHash}`;
    case 'uncovered':
      return `signature ${binding} covers [${verification.actualTargets.join(', ')}], not the declared [${verification.declaredTargets.join(', ')}]`;
    case 'unverifiable':
      return `signature ${binding} cannot be verified: ${verification.diagnostic.messageKey}`;
  }
}

/** Builds one signature refusal, keeping the optional row key and verification off the shape. */
function signatureRefusal(
  located: LocatedSignature,
  code: SubmissionRefusal['code'],
  refusal: SignatureRefusal,
  detail: string,
  verification?: SignatureVerification,
): SubmissionRefusal {
  return {
    code,
    path: located.path,
    detail,
    cause: {
      kind: 'signature',
      fieldId: located.ref.fieldId,
      ...(located.ref.rowKey === undefined ? {} : { rowKey: located.ref.rowKey }),
      refusal,
      ...(verification === undefined ? {} : { verification }),
    },
  };
}

/** Whether two stored signatures bind the same bytes at the same version. */
function sameSignature(left: StoredSignature, right: StoredSignature): boolean {
  if (left.dataHash !== right.dataHash || left.schemaVersion !== right.schemaVersion) return false;
  if (left.coveredTargets.length !== right.coveredTargets.length) return false;
  return left.coveredTargets.every((target, index) => {
    const other = right.coveredTargets[index];
    return other !== undefined && fieldKey(target) === fieldKey(other);
  });
}

/**
 * The members of the blob verification reads, or `undefined` when the value is not one.
 *
 * The wire reader has already validated every body value against its declaration, so a value
 * that fails here is an artifact/value disagreement the door refuses rather than asserts away.
 */
function storedSignatureOf(value: unknown): StoredSignature | undefined {
  if (!isRecord(value)) return undefined;
  const covered = value['coveredTargets'];
  if (!Array.isArray(covered) || covered.length === 0) return undefined;
  const coveredTargets: FieldRef[] = [];
  for (const target of covered) {
    if (!isRecord(target)) return undefined;
    const fieldId = target['fieldId'];
    if (typeof fieldId !== 'string') return undefined;
    const rowKey = target['rowKey'];
    if (rowKey === undefined) {
      coveredTargets.push({ fieldId });
    } else if (typeof rowKey === 'string' || typeof rowKey === 'number') {
      coveredTargets.push({ fieldId, rowKey });
    } else {
      return undefined;
    }
  }
  const schemaVersion = value['schemaVersion'];
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    return undefined;
  }
  const dataHash = value['dataHash'];
  if (typeof dataHash !== 'string' || !SHA256_HEX_PATTERN.test(dataHash)) return undefined;
  return { coveredTargets, schemaVersion, dataHash };
}

/** Every declaration in the artifact, keyed by the unique `fieldId`. */
function declarationsById(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const byId = new Map<string, CompiledField>();
  const walk = (members: readonly CompiledField[]): void => {
    for (const field of members) {
      byId.set(field.fieldId, field);
      if (field.fields !== undefined && field.fields.length > 0) walk(field.fields);
    }
  };
  walk(fields);
  return byId;
}

/**
 * Every signature the record carries, at any nesting level.
 *
 * A natural-key array supplies the row key from the row's own key field; an assigned-key array
 * has no key in the values, so its signature is located without one and the capture must match
 * by field alone. A signature inside a record is located without a row key.
 */
function collectSignatures(
  fields: readonly CompiledField[],
  values: Readonly<Record<string, unknown>>,
  identity: ReadonlyMap<string, readonly (string | number)[]> | undefined,
): readonly LocatedSignature[] {
  const located: LocatedSignature[] = [];
  const visit = (
    members: readonly CompiledField[],
    record: Readonly<Record<string, unknown>>,
    path: string,
    rowKey: string | number | undefined,
  ): void => {
    for (const field of members) {
      // Only a member the record itself carries is a signature. An omitted field named like an
      // `Object.prototype` member is not the prototype's function.
      const value = Object.hasOwn(record, field.fieldId) ? record[field.fieldId] : undefined;
      if (value === undefined) continue;
      if (field.primitive === 'signature_ref') {
        located.push({
          ref:
            rowKey === undefined ? { fieldId: field.fieldId } : { fieldId: field.fieldId, rowKey },
          path: `${path}.${field.fieldId}`,
          value,
        });
        continue;
      }
      if (field.primitive === 'record' && isRecord(value)) {
        visit(field.fields ?? [], value, `${path}.${field.fieldId}`, rowKey);
        continue;
      }
      if (field.primitive === 'array' && Array.isArray(value) && field.fields !== undefined) {
        const manifest = identity?.get(field.fieldId);
        value.forEach((row: unknown, index: number) => {
          if (!isRecord(row)) return;
          const key =
            field.rowKey?.mode === 'assigned'
              ? rowKeyOfItem(field, value, index, manifest)
              : naturalRowKey(field, row);
          visit(field.fields ?? [], row, `${path}.${field.fieldId}[${String(index)}]`, key);
        });
      }
    }
  };
  visit(fields, values, '$.values', undefined);
  return located;
}

/** The row key a natural-key array states in the row itself; absent for an assigned row. */
function naturalRowKey(
  field: CompiledField,
  row: Readonly<Record<string, unknown>>,
): string | number | undefined {
  const declaration = field.rowKey;
  if (declaration === undefined || declaration.mode !== 'natural') return undefined;
  if (declaration.fieldId === undefined) return undefined;
  const key = row[declaration.fieldId];
  if (typeof key === 'string') return key;
  if (typeof key === 'number' && isSafeInteger(key)) return key;
  return undefined;
}
