import { AxiomError } from './errors.js';
import { isSafeInteger } from './integer.js';
import { DEFAULT_EVALUATION_TIER } from './types.js';
import type { FieldAccess, FieldRef, LookupPort, Tier } from './types.js';

/**
 * The host-supplied access vocabulary, `spec/semantics/access-v1.md` section 2.
 *
 * RBAC stays outside the schema: the host owns roles and hands the engine an overlay, and
 * the engine resolves it. This module is the only home of the overlay's shape and its only
 * boundary parser, so a malformed overlay is refused before it can decide a read, reach a
 * report or move a report hash.
 */

/** The four specificity levels of one overlay rule, `[ACCESS-2.1.1]`. */
export type AccessOverlayKind = 'exact' | 'template' | 'container' | 'section';

/**
 * One overlay rule: a specificity level, the immutable identifier it matches and the state
 * it grants. Matches are never display paths (`[ACCESS-2.1.4]`): an `exact` rule names a
 * `fieldId` or `fieldId@rowKey`, a `template` names `fieldId@*`, a `container` names a
 * record `fieldId` (the `fieldId.*` spelling `[ACCESS-2.1.3]` states names the same record)
 * and a `section` names the `sectionId` a field's annotations carry.
 */
export interface AccessOverlayRule {
  readonly kind: AccessOverlayKind;
  readonly match: string;
  readonly access: FieldAccess;
}

/**
 * The 5-state 4-level overlay a host resolves its roles into.
 *
 * The overlay is the authority for `accessVersion`: the report derives its version from the
 * resolved overlay, and the environment may only assert the same version. An absent
 * `defaultAccess` resolves to the fail-closed `read_only` (`[ACCESS-2.1.2]`).
 *
 * The overlay is presentation and consistency, never authorisation: the client is untrusted,
 * so the host API redacts on read and authorises on write (`[ACCESS-7.1.1]`).
 */
export interface AccessOverlay {
  readonly accessVersion: number;
  readonly defaultAccess: FieldAccess;
  /**
   * Fields whose `masked` or `hidden` state is lifted for expression reads only. A
   * `write_only` value is never lifted, and delivery to a device is never widened
   * (`[ACCESS-1.3.2]`, `[ACCESS-1.3.3]`).
   */
  readonly allowMaskedRead?: readonly string[] | undefined;
  readonly rules: readonly AccessOverlayRule[];
}

/** One reference in a host-resolved access projection. */
export interface AccessEntry extends FieldRef {
  readonly access: FieldAccess;
}

/**
 * The one access source an evaluation may state.
 *
 * A host resolves access once, either into the runtime's 4-level `overlay` or into the flattened
 * per-reference `access` projection, and both answer the same question. Stating both leaves two
 * answers that cannot be reconciled, so this is a union rather than two optional members: a
 * TypeScript host that supplies both is refused by the compiler, and the readers
 * (`toEvaluationInput`, `toSubmissionInput`) refuse the same call from JavaScript. A host that
 * states neither keeps the fail-closed default in which every field resolves to `read_only`.
 *
 * The absent member is spelled `?: undefined`, not `?: never`: an explicitly-undefined member is
 * the same absence to every reader, and JavaScript callers write it (a spread of an optional
 * prop, a rebuilt literal). `undefined` still refuses the other source's value, so the pair a
 * caller cannot mean remains unrepresentable.
 *
 * One declaration serves both doors — `EvaluationInput` and `SubmissionAuthority` — and
 * `FormProviderAccess` in `@azx-pbc/axiom-react` is the same shape for the provider's props, so
 * the rule cannot be spelled three ways.
 */
export type AccessSource =
  | { readonly overlay: AccessOverlay; readonly access?: undefined }
  | { readonly access: readonly AccessEntry[]; readonly overlay?: undefined }
  | { readonly overlay?: undefined; readonly access?: undefined };

/**
 * What a caller supplies for one evaluation, per `spec/semantics/context-v1.md`.
 *
 * `values` is the record; `context` is the roots the caller hydrated; `redacted` and
 * `sessionWrites` are the references the host handled. The access answer is `AccessSource`, so
 * the overlay model and the flattened-projection model are alternatives rather than two
 * independent members — the pair a caller cannot mean is not a value TypeScript admits.
 */
export type EvaluationInput = {
  /** Submitted values keyed by `fieldId`. Canonical wire values only. */
  readonly values: Readonly<Record<string, unknown>>;
  /** Declared context roots keyed without the `context.` prefix. */
  readonly context?: Readonly<Record<string, unknown>> | undefined;
  /** Values the server withheld from this device. */
  readonly redacted?: readonly FieldRef[] | undefined;
  /**
   * Values written in the current session.
   *
   * A reference this session wrote holds the device's own value: a `write_only` value reads back
   * through it, and a reference the host also listed in `redacted` is no longer the server's to
   * withhold. The match is per reference, so a write to one row or one field never unlocks a
   * sibling the server still holds.
   */
  readonly sessionWrites?: readonly FieldRef[] | undefined;
} & AccessSource;

/**
 * What only the host may state about one untrusted submission.
 *
 * A submission body is the record and nothing else. The access overlay, the context the host
 * hydrated, the fields it withheld and the values this session wrote are the host's answers
 * about the request — reading them from the body would let the client decide the question it
 * is being judged by — so `toSubmissionInput` takes them here instead, as the typed value the
 * host already holds. `lookup` is the same seam one level out: a resolution port is a
 * behaviour, not JSON, and `toEvaluationEnv` carries it into the environment untouched.
 */
export type SubmissionAuthority = {
  /** Declared context roots the host hydrated, keyed without the `context.` prefix. */
  readonly context?: Readonly<Record<string, unknown>> | undefined;
  /** Values the host withheld from the device that sent the body. */
  readonly redacted?: readonly FieldRef[] | undefined;
  /** Values written in the session that sent the body. */
  readonly sessionWrites?: readonly FieldRef[] | undefined;
  /**
   * The record the server already holds, keyed by declared `fieldId`.
   *
   * A submission body carries the principal's answers only; a binding the principal may not
   * write is the server's record, not the client's claim. The door evaluates the merged record
   * (`heldValues` beneath the body's writable answers), so a rule that reads a `read_only`
   * binding reads the server's value and a forged body cannot flip a verdict. It is read only
   * under a `kind: 'access'` stance, which is what names the bindings the principal may write;
   * the body's value for a binding that stance refuses is a refusal, never an override.
   */
  readonly heldValues?: Readonly<Record<string, unknown>> | undefined;
  /** The table store the host resolves declared datasets from. */
  readonly lookup?: LookupPort | undefined;
  /**
   * The authority is what only the host states, and the record is not part of it: `toSubmissionInput`
   * reads `values` from the body alone, so a `values` admitted here would be inert. The type
   * refuses it because it is the member a value that merges the two (a stored projection, a
   * request the host folded its authority into) carries — and admitting it would claim this door
   * reads a record it never reads. `toSubmissionInput` refuses the same member at
   * `authority.values` for a JavaScript caller, rather than silently answering from the body's
   * record.
   */
  readonly values?: never;
} & AccessSource;

/** Everything about the call that is not the record: tier, overlay version and capabilities. */
export interface EvaluationEnv {
  /**
   * The tier being evaluated. Absent means `DEFAULT_EVALUATION_TIER` (`client`), the fail-closed
   * local door: a server rule defers rather than running on a host that never claimed server
   * authority. A server host that decides those rules names `server` explicitly.
   */
  readonly tier?: Tier | undefined;
  /**
   * The access version the caller believes it is evaluating under. It is not an authority:
   * a call that also supplies an overlay is refused when the two disagree, so a report
   * cannot state a version its overlay never had (`[ACCESS-5.1.1]`).
   */
  readonly accessVersion?: number | undefined;
  /**
   * The local record date the host supplies: what `context.record_date` reads
   * and the date an `in_set` call resolves a `data`-bound set against when
   * the call names no `asOf` of its own. Absent, such a call stays stale
   * (`missing_as_of`) rather than falling back to a clock.
   */
  readonly recordDate?: string | undefined;
  /**
   * Non-authorisation capability flags the host environment supplies.
   * `has_cap` reports membership only: nothing in Expr infers access from a capability.
   */
  readonly capabilities?: readonly string[] | undefined;
  /**
   * The lookup store this evaluation resolves declared datasets from.
   * Storage is a host decision, so the engine holds only this port; a store that keeps no
   * table for a name an expression requires leaves that table missing.
   */
  readonly lookup?: LookupPort | undefined;
}

/**
 * The data-only evaluation environment carried by a submission door: every member of
 * `EvaluationEnv` except `lookup`, which is a host port rather than JSON data and belongs on
 * `SubmissionAuthority.lookup`.
 */
export type EvaluationEnvDocument = Omit<EvaluationEnv, 'lookup'> & {
  readonly lookup?: never;
};

/** The tier a local evaluation runs at: the caller's explicit value, or the fail-closed default. */
export function effectiveTier(env: Pick<EvaluationEnv, 'tier'>): Tier {
  return env.tier ?? DEFAULT_EVALUATION_TIER;
}

const ACCESS_STATES: ReadonlySet<string> = new Set([
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
]);

const OVERLAY_KINDS: ReadonlySet<string> = new Set(['exact', 'template', 'container', 'section']);

function refuse(path: string, message: string): never {
  throw new AxiomError('ENGINE_ERROR', message, path);
}

function expectRecord(value: unknown, path: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse(path, 'must be an object');
  }
  return value as Readonly<Record<string, unknown>>;
}

function memberRecord(
  source: Readonly<Record<string, unknown>>,
  path: string,
  admitted: readonly string[],
  optional: readonly string[] = [],
): Readonly<Record<string, unknown>> {
  const known = new Set([...admitted, ...optional]);
  for (const key of Object.keys(source)) {
    if (!known.has(key)) refuse(path, `unknown member ${JSON.stringify(key)}`);
  }
  return source;
}

function accessAt(value: unknown, path: string): FieldAccess {
  if (typeof value !== 'string' || !ACCESS_STATES.has(value)) {
    refuse(path, 'access must be one of read_write, read_only, write_only, masked, hidden');
  }
  return value as FieldAccess;
}

/**
 * The overlay version a report can carry: a non-negative safe integer, spelled canonically.
 *
 * `accessVersion` is the one host-supplied leaf of a report body. It is stated by the overlay,
 * by the environment of a call that supplies no overlay, and by the report the evaluator seals;
 * one function decides it for all three, so a version the report could not carry is refused at
 * its boundary rather than inside the hash that cannot represent it. `-0` is refused with the
 * other non-integers: it serialises as `0`, so accepting it would let two in-memory values
 * produce one report hash while a consumer sees two versions.
 */
export function asAccessVersion(value: unknown, path = '$.accessVersion'): number {
  if (typeof value !== 'number' || !isSafeInteger(value)) {
    refuse(path, 'accessVersion must be a safe integer');
  }
  if (value < 0) refuse(path, 'accessVersion must not be negative');
  return value;
}

/**
 * Reads an untrusted overlay into the closed overlay shape.
 *
 * Every member is checked before it can decide a read: the version is a non-negative safe
 * integer, the default is one of the five states, `allowMaskedRead` names declared fields,
 * and every rule states a known kind, a non-empty match and a known access. A member outside
 * the contract is refused with its path rather than ignored, because ignoring one would let
 * an overlay mean something other than what its host wrote.
 */
export function toAccessOverlay(value: unknown, path = '$.overlay'): AccessOverlay {
  const source = expectRecord(value, path);
  memberRecord(source, path, ['accessVersion', 'rules'], ['defaultAccess', 'allowMaskedRead']);
  const accessVersion = asAccessVersion(source['accessVersion'], `${path}.accessVersion`);
  // A host that does not state a default gets the fail-closed one, never an inferred grant.
  const defaultAccess =
    source['defaultAccess'] === undefined
      ? 'read_only'
      : accessAt(source['defaultAccess'], `${path}.defaultAccess`);
  const allowMaskedRead = readAllowMaskedRead(source['allowMaskedRead'], `${path}.allowMaskedRead`);
  const rules = source['rules'];
  if (!Array.isArray(rules)) refuse(`${path}.rules`, 'rules must be an array');
  const parsed = rules.map((rule, index) =>
    readOverlayRule(rule, `${path}.rules[${String(index)}]`),
  );
  return {
    accessVersion,
    defaultAccess,
    ...(allowMaskedRead === undefined ? {} : { allowMaskedRead }),
    rules: parsed,
  };
}

function readAllowMaskedRead(value: unknown, path: string): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) refuse(path, 'allowMaskedRead must be an array');
  return value.map((fieldId, index) => {
    if (typeof fieldId !== 'string' || fieldId === '') {
      refuse(`${path}[${String(index)}]`, 'allowMaskedRead names a fieldId');
    }
    return fieldId;
  });
}

function readOverlayRule(value: unknown, path: string): AccessOverlayRule {
  const source = expectRecord(value, path);
  memberRecord(source, path, ['kind', 'match', 'access']);
  const kind = source['kind'];
  if (typeof kind !== 'string' || !OVERLAY_KINDS.has(kind)) {
    refuse(`${path}.kind`, 'kind must be one of exact, template, container, section');
  }
  const match = source['match'];
  if (typeof match !== 'string' || match === '')
    refuse(`${path}.match`, 'match must name an identifier');
  // The level owns the spelling of its match: a template that is not `fieldId@*`, and an `@*`
  // on any other level, are refused here rather than resolved by a guess. An `exact` rule's
  // `fieldId@<rowKeyToken>` spelling is read by `parseRowMatch` in `eval/access/overlay.ts`,
  // which owns the row-token grammar.
  if (
    kind === 'template' &&
    (match.length < 3 || !match.endsWith('@*') || match.indexOf('@') !== match.length - 2)
  ) {
    refuse(`${path}.match`, 'a template match is `fieldId@*`');
  }
  if (kind !== 'template' && match.includes('@*')) {
    refuse(`${path}.match`, 'only a template match may use `@*`');
  }
  return {
    kind: kind as AccessOverlayKind,
    match,
    access: accessAt(source['access'], `${path}.access`),
  };
}
