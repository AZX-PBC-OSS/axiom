import type { HostActions, SignatureCaptureRequest } from '@azx-pbc/axiom-native';
import type { FormHandle, RenderTranslate } from '@azx-pbc/axiom-react';
import {
  CODE_PATTERN,
  IDENTIFIER_PATTERN,
  assertNever,
  isRecord,
  sameWireValue,
  signatureBinding,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  CapturedSignature,
  CompiledField,
  CompiledSchema,
  CoveredValue,
  FieldRef,
  StoredSignature,
  WireRecord,
} from '@azx-pbc/axiom-runtime';

/**
 * Reference React Native signature capture signer for `@azx-pbc/axiom-native`'s `HostActions` port.
 *
 * A `signature_ref` field cannot be written with `origin: 'user'` (`[ACCESS-1.2.4]`), and a
 * capture that drops a hidden, unreadable, or missing covered target produces a narrowed signature
 * that verifies as `uncovered` forever. This signer checks every declared covered target in
 * declaration order before opening any capture ceremony or mutating the session, computes the
 * runtime's `signatureBinding` digest over those exact values, validates the resulting closed
 * `signature_ref` record through the wire contract, and commits it exclusively with
 * `origin: 'system'`.
 */

/** The narrow session surface the signer needs: satisfied by both `FormHandle` and `Engine`. */
export interface SignatureSessionPort {
  readonly getField: FormHandle['getField'];
  readonly batch: FormHandle['batch'];
}

/** Structured cause when a signature capture attempt is refused without mutating the record. */
export type SignatureRefusalReason =
  | 'undeclared_field'
  | 'not_signature_field'
  | 'no_declared_covers'
  | 'target_hidden'
  | 'target_unreadable'
  | 'target_absent'
  | 'answers_changed'
  | 'invalid_media_ref'
  | 'media_capture_failed'
  | 'invalid_signer_role'
  | 'invalid_signature'
  | 'write_refused';

/** Tagged result of one signature capture attempt. */
export type SignatureCaptureOutcome =
  | {
      readonly kind: 'captured';
      readonly fieldId: string;
      readonly signature: WireRecord;
      readonly capture: CapturedSignature;
    }
  | {
      readonly kind: 'cancelled';
      readonly fieldId: string;
    }
  | {
      readonly kind: 'refused';
      readonly reason: SignatureRefusalReason;
      readonly fieldId: string;
      readonly targetFieldId?: string;
      readonly message: string;
    };

/** Configuration for the reference React Native signature capture signer. */
export interface ReferenceSignerOptions {
  /** Mounted form handle or runtime engine holding the record being signed. */
  readonly form: SignatureSessionPort;
  /** Compiled artifact declaring the signature field, its `covers`, and its `schemaVersion`. */
  readonly artifact: CompiledSchema;
  /**
   * Role code stored in `signature_ref.signerRole`. Must match `CODE_PATTERN`
   * (defaults to `'RESPONDENT'`).
   */
  readonly signerRole?: string;
  /**
   * ISO 8601 UTC instant stored in `signature_ref.signedAt`, either as a fixed instant string or a
   * clock callback. Defaults to `() => new Date().toISOString()`.
   */
  readonly signedAt?: string | (() => string);
  /**
   * Optional async capture step (for example a signature pad sheet or media upload) returning the
   * stored `media_ref.id` to link on `signature_ref.mediaRefId`, or `undefined` when the signer
   * dismissed the sheet without signing. When omitted, a deterministic local id is minted.
   */
  readonly captureMediaRef?: (
    fieldId: string,
    request?: SignatureCaptureRequest,
  ) => Promise<string | undefined>;
  /** Optional message translator used to include field labels alongside field ids in refusals. */
  readonly translate?: RenderTranslate;
  /** Optional observer invoked after every capture attempt settles. */
  readonly onOutcome?: (outcome: SignatureCaptureOutcome) => void;
}

/** Reference signer instance bound to one mounted form session. */
export interface ReferenceSigner {
  /**
   * `HostActions['captureSignature']` callback wired into `HostActionsContext.Provider`.
   * Returns `undefined` when captured or cancelled, or the refusal sentence naming the offending
   * covered target when capture is refused.
   */
  readonly captureSignature: NonNullable<HostActions['captureSignature']>;
  /** Runs one capture attempt and returns the full structured `SignatureCaptureOutcome`. */
  readonly capture: (
    fieldId: string,
    request?: SignatureCaptureRequest,
  ) => Promise<SignatureCaptureOutcome>;
  /** Every active capture recorded by this signer, ready for `evaluateSubmission` or verification. */
  readonly captures: () => readonly CapturedSignature[];
  /** Latest capture recorded for `fieldId`, or `undefined` if none has been captured. */
  readonly latestCapture: (fieldId: string) => CapturedSignature | undefined;
}

type CoveredReadResult =
  | { readonly ok: true; readonly covered: readonly CoveredValue[] }
  | {
      readonly ok: false;
      readonly reason: 'target_hidden' | 'target_unreadable' | 'target_absent';
      readonly targetFieldId: string;
      readonly message: string;
    };

/** Locates a declared field anywhere in the artifact's field tree (record members included). */
function findDeclaration(
  fields: readonly CompiledField[],
  fieldId: string,
): CompiledField | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    if (field.fields !== undefined) {
      const nested = findDeclaration(field.fields, fieldId);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

/** Formats a target reference so refusal text always names the field id clearly. */
function targetLabel(declaration: CompiledField, translate?: RenderTranslate): string {
  if (declaration.labelKey === undefined || translate === undefined) return declaration.fieldId;
  const label = translate(declaration.labelKey);
  if (label === '' || label === declaration.fieldId || label === declaration.labelKey) {
    return declaration.fieldId;
  }
  return `${label} (${declaration.fieldId})`;
}

/**
 * Reads every covered target declared on the signature field in exact declaration order.
 *
 * Refuses immediately on the first target that is undeclared, unreadable, hidden, or absent
 * (including `null`) rather than narrowing the covered list.
 */
function readCoveredTargets(
  form: SignatureSessionPort,
  artifact: CompiledSchema,
  covers: readonly string[],
  translate?: RenderTranslate,
): CoveredReadResult {
  const covered: CoveredValue[] = [];
  for (const targetFieldId of covers) {
    const declaration = findDeclaration(artifact.fields, targetFieldId);
    if (declaration === undefined) {
      return {
        ok: false,
        reason: 'target_absent',
        targetFieldId,
        message: `Cannot capture signature because covered target ${targetFieldId} is not declared.`,
      };
    }
    const named = targetLabel(declaration, translate);
    const state = form.getField(targetFieldId);
    switch (state.value.kind) {
      case 'withheld':
        if (state.value.reason === 'hidden') {
          return {
            ok: false,
            reason: 'target_hidden',
            targetFieldId,
            message: `Cannot capture signature because covered target ${named} is hidden.`,
          };
        }
        return {
          ok: false,
          reason: 'target_unreadable',
          targetFieldId,
          message: `Cannot capture signature because covered target ${named} is unreadable (${state.value.reason}).`,
        };
      case 'absent':
        if (!state.visible || state.access === 'hidden') {
          return {
            ok: false,
            reason: 'target_hidden',
            targetFieldId,
            message: `Cannot capture signature because covered target ${named} is hidden.`,
          };
        }
        return {
          ok: false,
          reason: 'target_absent',
          targetFieldId,
          message: `Cannot capture signature because covered target ${named} is missing.`,
        };
      case 'value':
        if (!state.visible || state.access === 'hidden') {
          return {
            ok: false,
            reason: 'target_hidden',
            targetFieldId,
            message: `Cannot capture signature because covered target ${named} is hidden.`,
          };
        }
        if (state.value.value === null) {
          return {
            ok: false,
            reason: 'target_absent',
            targetFieldId,
            message: `Cannot capture signature because covered target ${named} is missing.`,
          };
        }
        covered.push({ target: { fieldId: targetFieldId }, value: state.value.value });
        break;
      default:
        return assertNever(state.value);
    }
  }
  return { ok: true, covered };
}

/** First covered target whose value changed between pre-capture and post-capture reads. */
function firstChangedTarget(
  before: readonly CoveredValue[],
  after: readonly CoveredValue[],
): string | undefined {
  for (let index = 0; index < before.length; index += 1) {
    const previous = before[index];
    const current = after[index];
    if (previous === undefined || current === undefined) return previous?.target.fieldId;
    if (!sameWireValue(previous.value, current.value)) return current.target.fieldId;
  }
  return undefined;
}

/** Resolves the UTC signing instant from a fixed string, clock callback, or current UTC time. */
function resolveSignedAt(signedAt: string | (() => string) | undefined): string {
  if (typeof signedAt === 'function') return signedAt();
  if (typeof signedAt === 'string') return signedAt;
  return new Date().toISOString();
}

/**
 * Creates a reference React Native signature signer bound to a form session.
 *
 * The returned `captureSignature` plugs directly into `@azx-pbc/axiom-native`'s
 * `HostActionsContext`, while `capture` and `captures` expose the structured outcome and
 * recorded `CapturedSignature` entries for verification and submission auditing.
 */
export function createReferenceSigner(options: ReferenceSignerOptions): ReferenceSigner {
  const { form, artifact, captureMediaRef, translate, onOutcome } = options;
  const signerRole = options.signerRole ?? 'RESPONDENT';
  const recorded = new Map<string, CapturedSignature>();
  let sequence = 0;

  const finish = (outcome: SignatureCaptureOutcome): SignatureCaptureOutcome => {
    onOutcome?.(outcome);
    return outcome;
  };

  const capture = async (
    fieldId: string,
    request?: SignatureCaptureRequest,
  ): Promise<SignatureCaptureOutcome> => {
    if (request?.signal?.aborted) {
      return finish({ kind: 'cancelled', fieldId });
    }
    const declaration = findDeclaration(artifact.fields, fieldId);
    if (declaration === undefined) {
      return finish({
        kind: 'refused',
        reason: 'undeclared_field',
        fieldId,
        message: `Cannot capture signature because field ${fieldId} is not declared.`,
      });
    }
    if (declaration.primitive !== 'signature_ref') {
      return finish({
        kind: 'refused',
        reason: 'not_signature_field',
        fieldId,
        message: `Cannot capture signature because field ${fieldId} is not a signature_ref field.`,
      });
    }
    if (declaration.covers === undefined || declaration.covers.length === 0) {
      return finish({
        kind: 'refused',
        reason: 'no_declared_covers',
        fieldId,
        message: `Cannot capture signature because ${fieldId} declares no covered targets.`,
      });
    }
    if (!CODE_PATTERN.test(signerRole)) {
      return finish({
        kind: 'refused',
        reason: 'invalid_signer_role',
        fieldId,
        message: `Cannot capture signature because signerRole ${signerRole} is not a valid code.`,
      });
    }

    const signatureFieldState = form.getField(fieldId);
    if (!signatureFieldState.visible || signatureFieldState.access === 'hidden') {
      return finish({
        kind: 'refused',
        reason: 'target_hidden',
        fieldId,
        targetFieldId: fieldId,
        message: `Cannot capture signature because ${targetLabel(declaration, translate)} is hidden.`,
      });
    }

    const beforeCapture = readCoveredTargets(form, artifact, declaration.covers, translate);
    if (!beforeCapture.ok) {
      return finish({
        kind: 'refused',
        reason: beforeCapture.reason,
        fieldId,
        targetFieldId: beforeCapture.targetFieldId,
        message: beforeCapture.message,
      });
    }

    let mediaRefId: string;
    let covered = beforeCapture.covered;
    if (captureMediaRef !== undefined) {
      let capturedMediaId: string | undefined;
      try {
        capturedMediaId = await captureMediaRef(fieldId, request);
      } catch {
        if (request?.signal?.aborted) {
          return finish({ kind: 'cancelled', fieldId });
        }
        return finish({
          kind: 'refused',
          reason: 'media_capture_failed',
          fieldId,
          message: 'The signature could not be captured. Try again.',
        });
      }
      if (request?.signal?.aborted || capturedMediaId === undefined) {
        return finish({ kind: 'cancelled', fieldId });
      }
      if (!IDENTIFIER_PATTERN.test(capturedMediaId)) {
        return finish({
          kind: 'refused',
          reason: 'invalid_media_ref',
          fieldId,
          message: `Cannot capture signature because media reference ${capturedMediaId} is not a valid identifier.`,
        });
      }
      mediaRefId = capturedMediaId;

      const afterCapture = readCoveredTargets(form, artifact, declaration.covers, translate);
      if (!afterCapture.ok) {
        return finish({
          kind: 'refused',
          reason: afterCapture.reason,
          fieldId,
          targetFieldId: afterCapture.targetFieldId,
          message: afterCapture.message,
        });
      }
      const changedTarget = firstChangedTarget(beforeCapture.covered, afterCapture.covered);
      if (changedTarget !== undefined) {
        const changedDeclaration = findDeclaration(artifact.fields, changedTarget);
        const named =
          changedDeclaration === undefined
            ? changedTarget
            : targetLabel(changedDeclaration, translate);
        return finish({
          kind: 'refused',
          reason: 'answers_changed',
          fieldId,
          targetFieldId: changedTarget,
          message: `Cannot capture signature because covered target ${named} changed while signing. Try again.`,
        });
      }
      covered = afterCapture.covered;
    } else {
      mediaRefId = `m_native_${String(sequence + 1)}`;
    }

    const nextSequence = sequence + 1;
    const coveredTargets: readonly FieldRef[] = covered.map((entry) => entry.target);
    const dataHash = signatureBinding(covered, artifact.schemaVersion);
    const rawSignature = {
      id: `sig_native_${String(nextSequence)}`,
      mediaRefId,
      signerRole,
      signedAt: resolveSignedAt(options.signedAt),
      schemaVersion: artifact.schemaVersion,
      coveredTargets,
      dataHash,
      status: 'SIGNED',
    };

    let wireSignature: WireRecord;
    try {
      const validated = toWireValue(
        rawSignature,
        `$.values.${fieldId}`,
        wireDeclarationOf(declaration),
      );
      if (!isRecord(validated)) {
        return finish({
          kind: 'refused',
          reason: 'invalid_signature',
          fieldId,
          message: `Signature value for ${fieldId} did not produce a valid signature_ref record.`,
        });
      }
      wireSignature = validated;
    } catch (error) {
      return finish({
        kind: 'refused',
        reason: 'invalid_signature',
        fieldId,
        message:
          error instanceof Error
            ? error.message
            : `Signature value for ${fieldId} failed wire validation.`,
      });
    }

    if (request?.signal?.aborted) {
      return finish({ kind: 'cancelled', fieldId });
    }

    // `[ACCESS-1.2.4]`: a `signature_ref` is always written with `origin: 'system'`, never `user`.
    const writeOutcome = form.batch([
      {
        kind: 'value',
        ref: { fieldId },
        value: wireSignature,
        origin: 'system',
      },
    ]);
    if (writeOutcome.outcome === 'refused') {
      return finish({
        kind: 'refused',
        reason: 'write_refused',
        fieldId,
        message: `The session refused the system-origin signature write for ${fieldId} (${writeOutcome.code}).`,
      });
    }

    sequence = nextSequence;
    const stored: StoredSignature = {
      coveredTargets,
      schemaVersion: artifact.schemaVersion,
      dataHash,
    };
    const captured: CapturedSignature = {
      ref: { fieldId },
      signature: stored,
    };
    recorded.set(fieldId, captured);
    return finish({
      kind: 'captured',
      fieldId,
      signature: wireSignature,
      capture: captured,
    });
  };

  const captureSignature: NonNullable<HostActions['captureSignature']> = async (
    fieldId,
    request,
  ) => {
    const outcome = await capture(fieldId, request);
    switch (outcome.kind) {
      case 'captured':
      case 'cancelled':
        return undefined;
      case 'refused':
        return outcome.message;
      default:
        return assertNever(outcome);
    }
  };

  return {
    captureSignature,
    capture,
    captures: () => [...recorded.values()],
    latestCapture: (fieldId) => recorded.get(fieldId),
  };
}
