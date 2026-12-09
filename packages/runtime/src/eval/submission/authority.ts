import { fieldKey } from '../access/projection.js';
import { AxiomError } from '../../model/errors.js';
import { isRecord } from '../../model/guards.js';
import { SHA256_HEX_PATTERN } from '../../model/types.js';
import type { AccessEntry } from '../../model/access.js';
import type { StoredSignature } from '../../model/evolution.js';
import type { FieldRef } from '../../model/types.js';
import { toAccessEntry, toFieldRef } from '../../model/wire.js';

/**
 * What a process states it trusts about an untrusted submission body.
 *
 * The wire boundary can close the *shape* of a body; it cannot answer the three questions the
 * body's claims depend on:
 *
 * - **Who may write this field.** The access answer is the host's, so the caller states the
 *   projection it resolved (`kind: 'access'`), and every value in the body is judged by
 *   `checkWrite` against it.
 * - **Who produced this signature.** A `signature_ref` is a system-origin capture, never a user
 *   write (`[ACCESS-1.2.4]`). A caller that captured signatures states them
 *   (`kind: 'verified'`, or `signatures` beside an access answer) and the door requires every
 *   body signature to be one of those captures; a caller that has not captured any cannot get a
 *   body signature accepted.
 * - **Whether the body was authorised before this call.** A caller that authorised it elsewhere
 *   says so (`kind: 'trusted-host'`), with a reason, so the decision is visible at the call site
 *   and in the log rather than implied by an omission.
 *
 * ## The unstated stance
 *
 * `{ kind: 'unstated' }` is the default when the caller supplies no stance. It does not claim
 * the body is authorised: the door still refuses every `signature_ref` the body carries (no
 * capture was stated), and still refuses every table the artifact did not declare. It performs
 * no per-field write check, because it holds no access answer, and it says so in the answer it
 * returns (`SubmissionEvaluation.trust`). A server that stores the record — the caller this
 * parameter exists for — must state `kind: 'access'` (with the projection it resolved) or
 * `kind: 'trusted-host'` (with the reason it authorised the body). An omission is never read as
 * "trusted": it is read as "this process did not claim to have authorised the writes", and the
 * report is a proposal (`[ACCESS-7.1.1]`).
 */

/** A signature the host captured on the server, before it read the body. */
export interface CapturedSignature {
  /** The signature field the capture binds; the row key names one row of an array. */
  readonly ref: FieldRef;
  /** The members verification reads; `id`, `signedAt` and `signerRole` are the capture's own. */
  readonly signature: StoredSignature;
}

/** The stance one call states over the body it submits. */
export type SubmissionTrust =
  | {
      readonly kind: 'access';
      /** The host's resolved per-reference access. Every body value is write-checked. */
      readonly entries: readonly AccessEntry[];
      /** Signatures this process captured; a body signature must be one of them. */
      readonly signatures?: readonly CapturedSignature[] | undefined;
    }
  | {
      readonly kind: 'verified';
      /** Signatures this process captured; a body signature must be one of them. */
      readonly signatures: readonly CapturedSignature[];
    }
  | {
      readonly kind: 'trusted-host';
      /** Why this process may treat the body as already authorised. Required, and logged. */
      readonly reason: string;
    }
  | { readonly kind: 'unstated' };

/** The stance's name, carried in the answer so a log states what the call trusted. */
export type SubmissionTrustKind = SubmissionTrust['kind'];

/** The stance a call that supplies none is judged under. */
export const UNSTATED_TRUST: SubmissionTrust = Object.freeze({ kind: 'unstated' });

function refuse(path: string, message: string): never {
  throw new AxiomError('ENGINE_ERROR', message, path);
}

/** The members one stance admits, refusing a member the contract does not state. */
function members(
  value: Readonly<Record<string, unknown>>,
  path: string,
  admitted: readonly string[],
  optional: readonly string[] = [],
): void {
  const known = new Set([...admitted, ...optional]);
  for (const key of Object.keys(value)) {
    if (!known.has(key)) refuse(path, `unknown member ${JSON.stringify(key)}`);
  }
}

/**
 * Reads the stance a JavaScript caller passed.
 *
 * The value is a host fact, but a host can still pass a stale shape: an `entries` list that is
 * not a list, an access state outside the five, a capture with no digest. Each is refused at the
 * path the caller used, before any of them can decide a write or a signature.
 */
export function toSubmissionTrust(value: unknown, path = 'trust'): SubmissionTrust {
  if (!isRecord(value)) refuse(path, 'a submission trust must be an object');
  const kind = value['kind'];
  switch (kind) {
    case 'unstated':
      members(value, path, ['kind']);
      return { kind };
    case 'trusted-host': {
      members(value, path, ['kind', 'reason']);
      const reason = value['reason'];
      if (typeof reason !== 'string' || reason.trim() === '') {
        refuse(`${path}.reason`, 'a trusted-host stance states why the body is already authorised');
      }
      return { kind, reason };
    }
    case 'access': {
      members(value, path, ['kind', 'entries'], ['signatures']);
      const entries = readEntries(value['entries'], `${path}.entries`);
      const signatures = readCaptures(value['signatures'], `${path}.signatures`);
      return { kind, entries, ...(signatures === undefined ? {} : { signatures }) };
    }
    case 'verified': {
      members(value, path, ['kind', 'signatures']);
      const signatures = readCaptures(value['signatures'], `${path}.signatures`);
      if (signatures === undefined) {
        refuse(`${path}.signatures`, 'a verified stance states its signatures');
      }
      return { kind, signatures };
    }
    default:
      return refuse(
        `${path}.kind`,
        'kind must be one of unstated, access, verified or trusted-host',
      );
  }
}

/** Reads the per-reference access a `kind: 'access'` stance states. */
function readEntries(value: unknown, path: string): readonly AccessEntry[] {
  if (!Array.isArray(value)) refuse(path, 'entries must be an array');
  const seen = new Set<string>();
  return value.map((entry, index) => {
    const at = `${path}[${String(index)}]`;
    const checked = toAccessEntry(entry, at);
    // `projectAccess` refuses a duplicate by position; refusing it here names the caller's own
    // path rather than the internal `$.access` one the resolver would otherwise report.
    const key = fieldKey(checked);
    if (seen.has(key)) refuse(at, `access is projected twice for ${key}`);
    seen.add(key);
    return checked;
  });
}

/** Reads the server-captured signatures a stance states, when it states any. */
function readCaptures(value: unknown, path: string): readonly CapturedSignature[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) refuse(path, 'signatures must be an array');
  return value.map((capture, index) => {
    const at = `${path}[${String(index)}]`;
    if (!isRecord(capture)) refuse(at, 'a captured signature states `ref` and `signature`');
    members(capture, at, ['ref', 'signature']);
    const ref = toFieldRef(capture['ref'], `${at}.ref`);
    return { ref, signature: readStoredSignature(capture['signature'], `${at}.signature`) };
  });
}

/**
 * The members of a `signature_ref` that verification reads.
 *
 * The host holds the whole blob (`id`, `mediaRefId`, `signerRole`, `signedAt`, `status` too),
 * and the narrow view is all this door compares, so extra members are admitted and ignored.
 */
function readStoredSignature(value: unknown, path: string): StoredSignature {
  if (!isRecord(value)) refuse(path, 'a captured signature must be an object');
  const coveredTargets = value['coveredTargets'];
  if (!Array.isArray(coveredTargets) || coveredTargets.length === 0) {
    refuse(`${path}.coveredTargets`, 'a captured signature covers at least one target');
  }
  const targets = coveredTargets.map((target, index) =>
    toFieldRef(target, `${path}.coveredTargets[${String(index)}]`),
  );
  const schemaVersion = value['schemaVersion'];
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    refuse(`${path}.schemaVersion`, 'schemaVersion must be a positive integer');
  }
  const dataHash = value['dataHash'];
  if (typeof dataHash !== 'string' || !SHA256_HEX_PATTERN.test(dataHash)) {
    refuse(`${path}.dataHash`, 'dataHash must be lower-case hex');
  }
  return { coveredTargets: targets, schemaVersion, dataHash };
}
