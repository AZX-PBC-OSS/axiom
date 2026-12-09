import { digestsMatch, signatureBinding } from '../canonical/signature.js';
import { diagnosticDoc } from '../expr/diagnostics.js';
import type { SchemaCatalogue, StoredSignature } from '../model/evolution.js';
import { AxiomError } from '../model/errors.js';
import type { CompiledField, Diagnostic, FieldRef, WireValue } from '../model/types.js';
import type { EvaluationInput } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import { SHA256_HEX_PATTERN, isUndetermined } from '../model/types.js';
import { isSafeInteger } from '../model/values.js';
import { toFieldRef } from '../model/wire.js';
import { fieldKey, stillRedacted } from './access/projection.js';
import { createAccessWindow } from './access/window.js';
import { diagnosticOfEngineError } from './error-diagnostic.js';
import type { Evaluated } from './expression.js';
import { indexContextRoots, indexFields, NO_VISIBLE_RULES, RecordReader } from './reader.js';
import { matchesCoverage } from './signature-coverage.js';

/**
 * Signature verification, `spec/semantics/canonical-v1.md`.
 *
 * A stored `signature_ref` carries the binding digest it was signed over. Verifying is
 * recomputing that digest from the values the record holds *now* and comparing the two; a
 * covered value that changed makes the recomputation differ, which invalidates the
 * signature. The same digest is what `digest(coveredTargets, schemaVersion)` returns, so a
 * rule that recomputes a signature's binding and this function agree on every record.
 * The comparison reads every digit so its duration says nothing about how much of a forged
 * digest was right.
 *
 * The digest binds the covered values, their target list and the schema version — nothing
 * else. `status`, `signerRole`, `signedAt`, `id` and `mediaRefId` are the blob's and the
 * record's claims about the signer, not bytes the signature covers, so a `verified` outcome
 * answers "do the covered values still match this digest" and never "may this signature be
 * relied on". A host that requires a live, unrevoked or role-appropriate signature applies
 * that policy to those members itself; reading them here would make one answer stand for two
 * different questions.
 *
 * Verification resolves the signature's *recorded* version through the catalogue and reads the
 * values through that version's declarations (`[CANON-4.1.3]`). The bytes a seven-year-old
 * signature signed are the bytes that version admitted, so upcasting the record first and
 * verifying the upcast values would report a faithful signature as tampered. A version the
 * catalogue does not retain is `unverifiable`, never `tampered`: the verifier cannot tell
 * whether the values changed when it cannot read the declarations they were recorded under.
 */

/**
 * A tagged outcome rather than a boolean: a signature that is `unverifiable` or `uncovered`
 * is not a valid signature, and a caller that only tested truthiness would
 * treat a withheld value or a partial coverage as a pass.
 */
/** The row identity a verification payload cannot derive from assigned rows' values. */
export interface SignatureVerificationOptions {
  /** The session's committed manifest for one assigned array, in array order. */
  readonly assignedRowKeys?:
    | ((fieldId: string) => readonly (string | number)[] | undefined)
    | undefined;
}

export type SignatureVerification =
  | { readonly kind: 'verified'; readonly dataHash: string }
  | {
      readonly kind: 'tampered';
      readonly expectedDataHash: string;
      readonly actualDataHash: string;
    }
  | {
      /** The stored targets are not the coverage the artifact declares. */
      readonly kind: 'uncovered';
      readonly declaredTargets: readonly string[];
      readonly actualTargets: readonly string[];
    }
  | { readonly kind: 'unverifiable'; readonly diagnostic: Diagnostic };

/**
 * One refusal's diagnostic, carrying the occurrence it refused at.
 *
 * A stored blob that does not parse reports `ENGINE_ERROR`, so `params` is what distinguishes
 * one malformed member from another. A recorded schema version the catalogue does not retain is
 * `UNKNOWN_SCHEMA_VERSION`: the blob parsed, and the failure is a missing retained artifact with
 * its own owner and repair. Both report the place the engine refused, the way the evaluator's
 * refusals already do.
 */
function diagnostic(
  code: Diagnostic['code'],
  fieldRef?: FieldRef,
  params?: Readonly<Record<string, WireValue>>,
): Diagnostic {
  const doc = diagnosticDoc(code);
  return {
    code,
    severity: doc.severity,
    messageKey: doc.messageKey,
    ...(params === undefined ? {} : { params }),
    ...(fieldRef === undefined
      ? {}
      : {
          fieldId: fieldRef.fieldId,
          ...(fieldRef.rowKey === undefined ? {} : { rowKey: fieldRef.rowKey }),
        }),
  };
}

/**
 * Reads the stored signature through its contract. A signature that does not parse is not a
 * valid one, so it fails closed here rather than reaching the comparison with a value no
 * `signature_ref` shape admits. Each refusal names the member that failed to parse.
 */
function readSignature(signature: StoredSignature): StoredSignature | Diagnostic {
  if (!SHA256_HEX_PATTERN.test(signature.dataHash)) {
    return diagnostic('ENGINE_ERROR', undefined, { path: '$.signature.dataHash' });
  }
  if (!isSafeInteger(signature.schemaVersion) || signature.schemaVersion < 1) {
    return diagnostic('ENGINE_ERROR', undefined, { path: '$.signature.schemaVersion' });
  }
  if (!Array.isArray(signature.coveredTargets) || signature.coveredTargets.length === 0) {
    return diagnostic('ENGINE_ERROR', undefined, { path: '$.signature.coveredTargets' });
  }
  const coveredTargets: FieldRef[] = [];
  try {
    signature.coveredTargets.forEach((target, index) => {
      coveredTargets.push(toFieldRef(target, `$.signature.coveredTargets[${String(index)}]`));
    });
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return diagnostic(
      'ENGINE_ERROR',
      undefined,
      error.path === '' ? undefined : { path: error.path },
    );
  }
  return {
    coveredTargets,
    schemaVersion: signature.schemaVersion,
    dataHash: signature.dataHash,
  };
}

/**
 * The declaration a `fieldId` names. `fieldId`s are unique across nesting, so
 * one identifier names one declaration; the reader's index is keyed by path, and its values
 * are every declaration in the document.
 */
function declarationOf(
  fieldsByPath: ReadonlyMap<string, CompiledField>,
  fieldId: string,
): CompiledField | undefined {
  for (const field of fieldsByPath.values()) {
    if (field.fieldId === fieldId) return field;
  }
  return undefined;
}

/**
 * Whether a stored signature still binds the values the record holds, verified against the
 * `signature_capture` field at the version the signature names.
 *
 * `catalogue` is the host's retained published artifacts. The signature's recorded version is
 * resolved through it before anything is read, so a stored signature is compared against the
 * values its own version admitted. Reads go through the record reader of that version, so a
 * covered target this device may not read is `unverifiable` rather than compared against a
 * guess. An assigned row also needs `options.assignedRowKeys` from its session manifest; without
 * it the target is unverifiable, never matched by position. `input.values` is the current value
 * tree — the stored values, plus any computed value the host has applied from a previous report —
 * so a computed covered target is verified once the host made it current.
 *
 * Only the covered values, their declaration order and the recorded schema version take part;
 * the signature's own metadata does not, as the module comment states.
 *
 * Verification proves integrity of the covered values against the digest the blob carries: the
 * digest is recomputed from the record's own declarations and compared. It proves nothing about
 * who signed, and grants no permission. Issuer authenticity, key custody, signer role and
 * revocation are the host's, with its own trust material (`[ACCESS-7.1.5]`).
 */
export function verifySignature(
  catalogue: SchemaCatalogue,
  input: EvaluationInput,
  signatureFieldId: string,
  signature: StoredSignature,
  options: SignatureVerificationOptions = {},
): SignatureVerification {
  const read = readSignature(signature);
  if ('code' in read) return { kind: 'unverifiable', diagnostic: read };
  // The binding hashes the schema version, so the declarations that locate the covered values
  // are the recorded version's, not whatever artifact the host evaluates today.
  const compiled: CompiledSchema | undefined = catalogue.get(read.schemaVersion);
  if (compiled === undefined) {
    // The version is the occurrence: a host that did not retain a published artifact
    // (`[EVOL-1.1.3]`) has a different failure, and a different fix, than a corrupt blob.
    return {
      kind: 'unverifiable',
      diagnostic: diagnostic('UNKNOWN_SCHEMA_VERSION', undefined, {
        schemaVersion: read.schemaVersion,
      }),
    };
  }

  const fieldsByPath = indexFields(compiled.fields);
  const declaration = declarationOf(fieldsByPath, signatureFieldId);
  if (declaration === undefined || declaration.primitive !== 'signature_ref') {
    return {
      kind: 'unverifiable',
      diagnostic: diagnostic('ENGINE_ERROR', { fieldId: signatureFieldId }),
    };
  }
  // A coverage declaration is what the artifact says the signature binds, so a stored
  // signature that binds anything else is not the signature this record declares.
  if (
    declaration.covers !== undefined &&
    !matchesCoverage(declaration.covers, read.coveredTargets)
  ) {
    return {
      kind: 'uncovered',
      declaredTargets: declaration.covers,
      // `fieldKey` is the only reference serialiser: the integer row `1` and the text row `"1"`
      // are two rows, and a refusal that spelled both `f_qty@1` could not name the one it
      // refused, nor be compared against a reference the host keyed the same way.
      actualTargets: read.coveredTargets.map((target) => fieldKey(target)),
    };
  }

  // Verification reads the same session value evaluation and projection do: a covered reference
  // this session wrote is no longer redacted, while every sibling and container stays withheld.
  // Any boundary refusal from malformed input, overlay, access entries or session writes folds
  // into `unverifiable` so callers handle one tagged union rather than catching beside it.
  let reader: RecordReader;
  try {
    const resolvedInput: EvaluationInput = {
      ...input,
      ...(input.redacted === undefined
        ? {}
        : {
            redacted: stillRedacted(compiled.fields, input.redacted, input.sessionWrites),
          }),
    };
    reader = new RecordReader(
      {
        fieldsByPath,
        contextRoots: indexContextRoots(compiled.context?.roots),
        ...(options.assignedRowKeys === undefined
          ? {}
          : { assignedRowKeys: options.assignedRowKeys }),
      },
      resolvedInput,
      createAccessWindow(compiled.fields, resolvedInput, {}),
      new Set(),
      () => {
        // Per-target denials are read through `reader.readMark()` / `deniedSince()` so each
        // refusal carries the exact `target` (including `rowKey`) and never leaks across targets.
      },
      // Verification answers what the covered targets hold, never whether a rule hides them.
      NO_VISIBLE_RULES,
    );
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return { kind: 'unverifiable', diagnostic: diagnosticOfEngineError(error) };
  }
  const covered: { readonly target: FieldRef; readonly value: WireValue }[] = [];
  for (const target of read.coveredTargets) {
    const readMark = reader.readMark();
    let value: Evaluated;
    try {
      value = reader.readCoveredTarget(target);
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      return {
        kind: 'unverifiable',
        diagnostic: diagnosticOfEngineError(error, {
          fieldId: target.fieldId,
          ...(target.rowKey === undefined ? {} : { rowKey: target.rowKey }),
        }),
      };
    }
    if (value.kind === 'absent' || isUndetermined(value.value)) {
      const deniedFields = reader.deniedSince(readMark, undefined);
      const accessDenied =
        value.kind === 'absent' && target.rowKey !== undefined
          ? deniedFields.includes(target.fieldId)
          : deniedFields.length > 0;
      return {
        kind: 'unverifiable',
        diagnostic: diagnostic(accessDenied ? 'ACCESS_DENIED' : 'ENGINE_ERROR', target),
      };
    }
    covered.push({ target, value: value.value });
  }

  let digest: string;
  try {
    digest = signatureBinding(covered, read.schemaVersion);
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return { kind: 'unverifiable', diagnostic: diagnosticOfEngineError(error) };
  }
  return digestsMatch(read.dataHash, digest)
    ? { kind: 'verified', dataHash: digest }
    : {
        kind: 'tampered',
        expectedDataHash: read.dataHash,
        actualDataHash: digest,
      };
}
