import { AxiomError } from '../../model/errors.js';
import {
  readSubmissionInput,
  refusalOf,
  toEvaluationContext,
  toEvaluationEnv,
  toEvaluationInput,
  toEvaluationRecord,
  toSubmissionInput,
} from '../../model/wire.js';
import type { EvaluationEnv, EvaluationInput, SubmissionAuthority } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { WireValue } from '../../model/types.js';
import { createAccessWindow } from '../access/window.js';
import type { AccessWindow } from '../access/window.js';
import { stillRedacted } from '../access/projection.js';
import type { FormStateOptions } from '../state/options.js';
import { auditClaims, writeAuthorityOf } from './writes.js';
import { toSubmissionTrust } from './authority.js';
import type { SubmissionTrust } from './authority.js';
import type { WriteAuthority } from './writes.js';
import type { SubmissionRefusal } from './refusals.js';
import {
  mergeSubmissionValues,
  parseBodyRowManifest,
  prepareSubmissionReconciliation,
} from './reconcile.js';

/**
 * One admission shared by both submission doors.
 *
 * `evaluateSubmission` and `submissionVerdict` differ in what they answer, not in what they
 * trust. This module reads the body, the authority and the stance exactly once, resolves the
 * access window, reconciles the server's held record beneath the body's answers, and refuses
 * claims the stance does not permit before any rule runs. The two doors then build their own
 * answer from the admitted input and resolved row identity, so a body cannot be admissible at
 * one door and refused at the other.
 */

/** What the submission boundary admitted: the evaluated input, or the reason it refused. */
interface AdmittedSubmission {
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly trust: SubmissionTrust;
  readonly writeAuthority?: WriteAuthority;
  readonly accessWindow: AccessWindow;
  /** The record the *body* stated, before the server's held values were merged beneath it. */
  readonly bodyValues: Readonly<Record<string, WireValue>>;
  /** The assigned-row manifest aligned with `bodyValues`, for `auditWrites`. */
  readonly bodyIdentity?: ReadonlyMap<string, readonly (string | number)[]>;
  /** The assigned-row manifest aligned with the merged `input.values`. */
  readonly resolvedIdentity?: ReadonlyMap<string, readonly (string | number)[]>;
  /** Public assigned-row manifest aligned 1:1 with the merged record's assigned arrays. */
  readonly rowManifest: Readonly<Record<string, readonly string[]>>;
  /** Wire-typed row key tokens already present in `heldValues`, for natural-key addressing. */
  readonly existingHeldRows: ReadonlyMap<string, ReadonlySet<string>>;
}

/** The boundary's answer: an admitted document, or one refusal envelope for every cause. */
export type Admission =
  | { readonly ok: true; readonly value: AdmittedSubmission }
  | { readonly ok: false; readonly refusal: SubmissionRefusal };

/**
 * Reads and validates one submission.
 *
 * `bodyAuthorsHostFacts` is false for an untrusted body (the host-only members are refused at
 * `$.<member>`) and true for a `trusted-host` document the caller constructed (its host-only
 * members are then its own, and the authority may not repeat them).
 *
 * The boundary is the only throw either door turns into data. The evaluation after it runs
 * outside the catch, so an artifact whose invariants are broken still throws: that is a
 * programmer error, and reporting it as a refusal of the caller's body would send a host
 * looking for a fault in the record.
 */
export function admitSubmission(
  compiled: CompiledSchema,
  body: unknown,
  env: unknown,
  authority: SubmissionAuthority,
  trust: SubmissionTrust,
  options: FormStateOptions,
  bodyAuthorsHostFacts: boolean,
): Admission {
  try {
    // The stance is a host fact like the authority, so its own shape is a refusal a backend
    // logs rather than a throw after the door. It is read first: a caller that stated an access
    // answer is validated before the body it judges.
    const stated = toSubmissionTrust(trust);
    const { parsed, rawRowManifest, paths } = readSubmissionDocument(
      body,
      authority,
      stated.kind === 'trusted-host' && bodyAuthorsHostFacts,
    );
    // A `kind: 'access'` stance *is* the access answer: the evaluation reads through it and the
    // write check judges against it, so the report, the delivery answer and the refusal cannot
    // describe two different projections. A caller that also states one in `authority` is
    // refused rather than resolved by precedence — the pair the existing model already refuses.
    if (stated.kind === 'access' && (parsed.overlay !== undefined || parsed.access !== undefined)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        'a `kind: access` trust states the access answer; do not also state it in `authority`',
        'trust.entries',
      );
    }
    // Every host-supplied reference names a declaration. A typo is otherwise inert: the
    // redaction list silently protects nothing, and a per-row entry narrows nothing.
    const declared = declaredFieldIds(compiled);
    assertDeclaredRefs(parsed.redacted, paths.redacted, declared);
    assertDeclaredRefs(parsed.sessionWrites, paths.sessionWrites, declared);
    assertDeclaredRefs(parsed.access, paths.access, declared);
    if (stated.kind === 'access') assertDeclaredRefs(stated.entries, 'trust.entries', declared);
    // The authority's context crosses the same declaration boundary as the record, inside this
    // catch, so a key the artifact does not declare is a refusal a backend logs rather than a
    // throw after the door or — worse — a required root silently reading `UNKNOWN`.
    const context = toEvaluationContext(compiled, parsed.context, 'authority.context');
    const bodyValues = toEvaluationRecord(compiled, parsed.values);
    // The server's held record sits beneath the body's answers: a binding the principal may not
    // write is only ever the server's value, and a writable binding the body answered is the
    // principal's. The stance is what names the difference, so held values require `access`.
    const heldValues = readHeldValues(compiled, authority, stated);
    const bodyManifest = parseBodyRowManifest(compiled, rawRowManifest, bodyValues);
    const parsedEnv = toEvaluationEnv(env, authority.lookup, 'authority.lookup');
    const baseInput = (values: Readonly<Record<string, WireValue>>): EvaluationInput =>
      stated.kind === 'access'
        ? {
            values,
            ...(context === undefined ? {} : { context }),
            ...(parsed.redacted === undefined ? {} : { redacted: parsed.redacted }),
            ...(parsed.sessionWrites === undefined ? {} : { sessionWrites: parsed.sessionWrites }),
            access: stated.entries,
          }
        : {
            ...parsed,
            ...(context === undefined ? {} : { context }),
            values,
          };
    const provisionalInput = baseInput(bodyValues);
    // Resolve the session's own writes before the window is injected into evaluation. Building
    // the window over the unfiltered input would preserve a handoff the evaluation already lifted,
    // leaving readiness and the report with different answers for the same admitted record.
    const resolvedAccessInput: EvaluationInput = {
      ...provisionalInput,
      ...(provisionalInput.redacted === undefined
        ? {}
        : {
            redacted: stillRedacted(
              compiled.fields,
              provisionalInput.redacted,
              provisionalInput.sessionWrites,
            ),
          }),
    };
    const accessWindow = createAccessWindow(
      compiled.fields,
      resolvedAccessInput,
      parsedEnv,
      'authority.overlay',
    );
    // The projection is resolved here, inside the catch: the resolver's duplicate refusal must
    // not escape after the evaluation has run. `snapshotAccess` is the session-write set the
    // evaluation itself resolves, so the write check and the read answer read the same keys.
    const writeAuthority =
      stated.kind === 'access'
        ? writeAuthorityOf(stated.entries, accessWindow.snapshotAccess().sessionWrites)
        : undefined;
    const plan = prepareSubmissionReconciliation(
      compiled,
      bodyValues,
      heldValues,
      bodyManifest,
      options.identity,
      accessWindow,
      writeAuthority,
    );
    if (writeAuthority !== undefined) {
      // Access alone decides this half, so it runs before the merge and evaluation: an
      // unauthorised body costs no rule and no table resolution, and the held record it tried
      // to override is refused rather than read.
      const claimRefusal = auditClaims(compiled, bodyValues, writeAuthority, plan.bodyIdentity, {
        existingHeldRows: plan.existingHeldRows,
        accessWindow,
      });
      if (claimRefusal !== undefined) return { ok: false, refusal: claimRefusal };
    }
    const merged = mergeSubmissionValues(
      compiled,
      bodyValues,
      heldValues,
      plan,
      accessWindow,
      writeAuthority,
    );
    if (!merged.ok) return { ok: false, refusal: merged.refusal };
    const input = baseInput(merged.mergedValues);
    return {
      ok: true,
      value: {
        input,
        env: parsedEnv,
        trust: stated,
        accessWindow,
        bodyValues,
        rowManifest: merged.rowManifest,
        existingHeldRows: plan.existingHeldRows,
        ...(plan.bodyIdentity === undefined ? {} : { bodyIdentity: plan.bodyIdentity }),
        ...(merged.resolvedIdentity === undefined
          ? {}
          : { resolvedIdentity: merged.resolvedIdentity }),
        ...(writeAuthority === undefined ? {} : { writeAuthority }),
      },
    };
  } catch (error) {
    if (error instanceof AxiomError) return { ok: false, refusal: refusalOf(error) };
    throw error;
  }
}

/** Where a host-supplied reference list was read from, so a typo is refused at its own path. */
interface ReferencePaths {
  readonly redacted: string;
  readonly sessionWrites: string;
  readonly access: string;
}

/** A reference list's path for an untrusted body: the authority the host supplied. */
const AUTHORITY_REFERENCE_PATHS: ReferencePaths = {
  redacted: 'authority.redacted',
  sessionWrites: 'authority.sessionWrites',
  access: 'authority.access',
};

/** A reference list's path for a document the caller constructed: the body itself. */
const BODY_REFERENCE_PATHS: ReferencePaths = {
  redacted: '$.redacted',
  sessionWrites: '$.sessionWrites',
  access: '$.access',
};

/**
 * Reads the body and the host facts into one document.
 *
 * An untrusted body is `toSubmissionInput`: `values` only, every host-only member refused by
 * name. A `trusted-host` document is `toEvaluationInput`: its host-only members are the caller's
 * own construction, so they are read — and the authority may not repeat them, because two
 * answers to one question cannot be reconciled.
 */
function readSubmissionDocument(
  body: unknown,
  authority: SubmissionAuthority,
  bodyAuthorsHostFacts: boolean,
): {
  readonly parsed: EvaluationInput;
  readonly rawRowManifest: unknown;
  readonly paths: ReferencePaths;
} {
  if (!bodyAuthorsHostFacts) {
    const { input, rawRowManifest } = readSubmissionInput(body, authority);
    return { parsed: input, rawRowManifest, paths: AUTHORITY_REFERENCE_PATHS };
  }
  // Read the authority through its own boundary even when the body states the facts, so a
  // JavaScript caller's unknown member and an access pair are refused at the same paths.
  const host = toSubmissionInput({ values: {} }, authority);
  if (authority.heldValues !== undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      '`heldValues` is applied only under a `kind: access` stance, which names the bindings the principal may not write',
      'authority.heldValues',
    );
  }
  for (const member of ['context', 'overlay', 'access', 'redacted', 'sessionWrites'] as const) {
    if (host[member] !== undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `a \`trusted-host\` document states its own \`${member}\`; the authority cannot state it too`,
        `authority.${member}`,
      );
    }
  }
  return {
    parsed: toEvaluationInput(body),
    rawRowManifest: undefined,
    paths: BODY_REFERENCE_PATHS,
  };
}

/** Every field id the artifact declares, at any nesting depth. */
function declaredFieldIds(compiled: CompiledSchema): ReadonlySet<string> {
  const declared = new Set<string>();
  const walk = (fields: CompiledSchema['fields']): void => {
    for (const field of fields) {
      declared.add(field.fieldId);
      if (field.fields !== undefined) walk(field.fields);
    }
  };
  walk(compiled.fields);
  return declared;
}

/** Refuses a host-supplied reference that names no declaration, at the caller's own path. */
function assertDeclaredRefs(
  refs: readonly { readonly fieldId: string }[] | undefined,
  path: string,
  declared: ReadonlySet<string>,
): void {
  for (const [index, ref] of (refs ?? []).entries()) {
    if (declared.has(ref.fieldId)) continue;
    throw new AxiomError(
      'ENGINE_ERROR',
      `the artifact declares no field \`${ref.fieldId}\`; a host-supplied reference must name a declaration`,
      `${path}[${String(index)}].fieldId`,
    );
  }
}

/** The server's held record, validated and read only under the access stance that scopes it. */
function readHeldValues(
  compiled: CompiledSchema,
  authority: SubmissionAuthority,
  stated: SubmissionTrust,
): Readonly<Record<string, WireValue>> | undefined {
  if (authority.heldValues === undefined) return undefined;
  if (stated.kind !== 'access') {
    throw new AxiomError(
      'ENGINE_ERROR',
      '`heldValues` is applied only under a `kind: access` stance, which names the bindings the principal may not write',
      'authority.heldValues',
    );
  }
  return toEvaluationRecord(compiled, authority.heldValues, 'authority.heldValues');
}
