import type {
  AccessEntry,
  AccessOverlay,
  EvaluationEnv,
  CancellationPort,
  EvaluationInput,
  FieldRef,
  IdFactory,
  OptionDomains,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { OptionLoader, QueryDefer } from './option-pages.js';
import type { SessionMount } from '../session-source.js';

/**
 * The evaluation inputs a mounted provider owns, resolved once from its props.
 *
 * The artifact and the starting record are read at mount; everything here is a live prop the
 * provider may replace, so a host that revokes access re-evaluates the session with the new
 * answer and keeps the values entered so far.
 */
export interface SessionInputs {
  readonly context: Readonly<Record<string, unknown>> | undefined;
  readonly overlay: AccessOverlay | undefined;
  readonly access: readonly AccessEntry[] | undefined;
  readonly redacted: readonly FieldRef[] | undefined;
  readonly sessionWrites: readonly FieldRef[];
  readonly env: EvaluationEnv;
  /** The option domain each loaded binding offers, which one derivation reads for eligibility. */
  readonly optionDomains: OptionDomains | undefined;
}

/**
 * The inputs a mounted provider may replace without losing the entered values: everything a
 * session was opened with except the artifact and the starting record.
 */
export interface FormStoreOverrides {
  readonly context?: Readonly<Record<string, unknown>> | undefined;
  /** The host's 4-level overlay; a session that supplies it must not also supply `access`. */
  readonly overlay?: AccessOverlay | undefined;
  readonly access?: readonly AccessEntry[] | undefined;
  readonly redacted?: readonly FieldRef[] | undefined;
  readonly sessionWrites?: readonly FieldRef[] | undefined;
  readonly env?: EvaluationEnv | undefined;
}

/**
 * The inputs a session reads once, when it opens; the store owns the values afterwards.
 *
 * The option loaders, cancellation factory and query timer are mount-time too: a page list
 * belongs to the session that started it, and a loader set the host swaps under a live session
 * would leave half its pages answered by one authority and half by another.
 */
export interface SessionMountInputs {
  readonly initialValues: Readonly<Record<string, WireValue>>;
  /**
   * The host's source of assigned row ids, `[IDENT-2.1.2]`.
   *
   * Required when the artifact declares an `assigned` array: the store mints no id of its own,
   * because a constant prefix would make two independent sessions collide and a process counter
   * would make two renders of one record disagree. Every call must return an id that has not
   * named a row before; the engine refuses a session whose rows share one.
   */
  readonly idFactory?: IdFactory | undefined;
  /**
   * The identity manifest a resumed record carries, keyed by array `fieldId`.
   *
   * Replaying it restores the row keys the record was written with, so a draft saved elsewhere
   * addresses the same rows here — and seals the same `reportHash` — instead of acquiring fresh
   * ones. Read once at mount, with `initialValues`, and checked against them: the engine refuses
   * a manifest that names an id twice or a count the record does not hold, `[IDENT-2.1.7]`.
   */
  readonly rowManifest?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly optionSources?: Readonly<Record<string, OptionLoader>> | undefined;
  /** Creates one cancellation port per option page list; a host may supply its own. */
  readonly cancellation?: (() => CancellationPort) | undefined;
  /**
   * The host's timer for a search that waits for the reader to stop typing, `[MODEL-3.1.8]`.
   * A search attempted without one is refused before a loader is called.
   */
  readonly defer?: QueryDefer | undefined;
}

/**
 * What the provider hands the store at mount: the overrides, the mount-time inputs and the one
 * thing the session opens over. The store owns the values afterwards.
 */
export type FormStoreConfig = FormStoreOverrides & SessionMountInputs & SessionMount;

/** Stable stand-ins for an omitted input, so a resolved set can be compared by identity. */
const NO_SESSION_WRITES: readonly FieldRef[] = [];
const NO_ENV: EvaluationEnv = {};

/** Resolves the host's props to the concrete inputs one evaluation runs with. */
export function resolveSessionInputs(inputs: FormStoreOverrides): SessionInputs {
  return {
    context: inputs.context,
    overlay: inputs.overlay,
    access: inputs.access,
    redacted: inputs.redacted,
    sessionWrites: inputs.sessionWrites ?? NO_SESSION_WRITES,
    env: inputs.env ?? NO_ENV,
    optionDomains: undefined,
  };
}

/**
 * The evaluation input one session runs with: the record, the context and the access answer.
 *
 * One builder, so the engine's pass and the presentation channel resolve the same record and
 * neither can read an input the other was not given. The access answer is one arm of the
 * runtime's `AccessSource` union — `FormProviderProps` already refuses both at the props, and
 * this switch writes the arm the compiler can prove rather than spreading two optionals into a
 * union that states them as alternatives.
 */
export function evaluationInputOf(
  inputs: SessionInputs,
  values: Readonly<Record<string, WireValue>>,
  sessionWrites: readonly FieldRef[],
): EvaluationInput {
  const base = {
    values,
    ...(inputs.context === undefined ? {} : { context: inputs.context }),
    ...(inputs.redacted === undefined ? {} : { redacted: inputs.redacted }),
    ...(sessionWrites.length === 0 ? {} : { sessionWrites }),
  };
  if (inputs.overlay !== undefined) return { ...base, overlay: inputs.overlay };
  if (inputs.access !== undefined) return { ...base, access: inputs.access };
  return { ...base };
}

/**
 * Whether two resolved input sets state the same evaluation inputs, so a render does no work.
 *
 * The declarative members — the access projection, the redaction list, the session writes, the
 * overlay, the context and the environment — are compared by value. A host that computes
 * `access={resolveAccess(state)}` or `env={{ recordDate }}` inline hands over a fresh object on
 * every render that states the same answer, and identity comparison would open a new engine over
 * the whole record for each of them. The snapshot caches are what then keep equal inputs from
 * re-rendering a control, because the candidate a render derives keeps its identity.
 *
 * `optionDomains` stays by identity: it is the page machine's own map, rebuilt only when a page
 * moves, and a value comparison of it would read every loaded page on every render.
 */
export function sameInputs(left: SessionInputs, right: SessionInputs): boolean {
  if (left === right) return true;
  return (
    sameContext(left.context, right.context) &&
    sameOverlay(left.overlay, right.overlay) &&
    sameAccess(left.access, right.access) &&
    sameRefs(left.redacted, right.redacted) &&
    sameRefs(left.sessionWrites, right.sessionWrites) &&
    sameEnv(left.env, right.env) &&
    left.optionDomains === right.optionDomains
  );
}

/**
 * Whether two raw prop sets state the same inputs.
 *
 * Presence is the fact the provider owns — an input the host states is the authority for it, and
 * one it stops stating is retired — so a member stated on one side only makes the sets different.
 * Whether the stated *value* also moved decides whether the session has to re-derive.
 */
export function sameOverrides(left: FormStoreOverrides, right: FormStoreOverrides): boolean {
  if (left === right) return true;
  return (
    sameContext(left.context, right.context) &&
    sameOverlay(left.overlay, right.overlay) &&
    sameAccess(left.access, right.access) &&
    sameRefs(left.redacted, right.redacted) &&
    sameRefs(left.sessionWrites, right.sessionWrites) &&
    sameOptionalEnv(left.env, right.env)
  );
}

/** Whether two host context records state the same roots. */
function sameContext(
  left: Readonly<Record<string, unknown>> | undefined,
  right: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  return sameValue(left, right, 0);
}

/** How deep a host value is walked before it is compared by identity instead. */
const MAX_VALUE_DEPTH = 8;

/**
 * Whether two host-supplied values state the same value.
 *
 * Context roots are host data that never crossed the wire reader, so this narrows as it walks:
 * arrays by position, plain records by member, everything else by identity. A tree deeper than
 * the cap falls back to `false` rather than being walked without bound; a host nesting a context
 * root that deeply has handed over something no memo boundary could keep stable either.
 */
function sameValue(left: unknown, right: unknown, depth: number): boolean {
  if (left === right) return true;
  if (depth >= MAX_VALUE_DEPTH) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => sameValue(item, right[index], depth + 1));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(
    (key) => Object.hasOwn(right, key) && sameValue(left[key], right[key], depth + 1),
  );
}

/** Whether two access projections answer the same state for the same references. */
function sameAccess(
  left: readonly AccessEntry[] | undefined,
  right: readonly AccessEntry[] | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  return left.every((entry, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      entry.fieldId === other.fieldId &&
      entry.rowKey === other.rowKey &&
      entry.access === other.access
    );
  });
}

/** Whether two reference lists name the same bindings in the same order. */
function sameRefs(
  left: readonly FieldRef[] | undefined,
  right: readonly FieldRef[] | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  return left.every((ref, index) => {
    const other = right[index];
    return other !== undefined && ref.fieldId === other.fieldId && ref.rowKey === other.rowKey;
  });
}

/** Whether two overlays declare the same levels, in the same order, at the same version. */
function sameOverlay(left: AccessOverlay | undefined, right: AccessOverlay | undefined): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  if (left.accessVersion !== right.accessVersion) return false;
  if (left.defaultAccess !== right.defaultAccess) return false;
  if (!sameStrings(left.allowMaskedRead, right.allowMaskedRead)) return false;
  if (left.rules.length !== right.rules.length) return false;
  return left.rules.every((rule, index) => {
    const other = right.rules[index];
    return (
      other !== undefined &&
      rule.kind === other.kind &&
      rule.match === other.match &&
      rule.access === other.access
    );
  });
}

/** Whether two environments state the same evaluation facts; the lookup port stays by identity. */
function sameEnv(left: EvaluationEnv, right: EvaluationEnv): boolean {
  if (left === right) return true;
  return (
    left.tier === right.tier &&
    left.accessVersion === right.accessVersion &&
    left.recordDate === right.recordDate &&
    sameStrings(left.capabilities, right.capabilities) &&
    left.lookup === right.lookup
  );
}

/** Whether one optional environment states the same facts, presence included. */
function sameOptionalEnv(
  left: EvaluationEnv | undefined,
  right: EvaluationEnv | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return sameEnv(left, right);
}

/** Whether two string lists state the same entries in the same order. */
function sameStrings(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  return left.every((entry, index) => entry === right[index]);
}

/**
 * Both access sources were supplied. One could be the stale answer, so the call is refused
 * rather than letting either win, `[ACCESS-2.1.5]`.
 */
export class AccessSourceError extends Error {
  readonly code = 'ACCESS_SOURCE_INVALID';

  constructor() {
    super(
      '@azx-pbc/axiom-react: FormProvider received both `overlay` and `access`; supply one access source, because either could be the stale one',
    );
    this.name = 'AccessSourceError';
  }
}

/** The access source a host supplied, refusing the pair that would make one answer stale. */
export function assertOneAccessSource(
  overlay: AccessOverlay | undefined,
  access: readonly AccessEntry[] | undefined,
): void {
  if (overlay !== undefined && access !== undefined) throw new AccessSourceError();
}
