import { AxiomError } from '../../model/errors.js';
import { canonicalHashOwned, copyRestricted } from '../../canonical/jcs.js';
import { objectShapeViolation } from '../../canonical/restricted.js';
import type {
  AccessOverlay,
  AccessOverlayKind,
  AccessOverlayRule,
  EvaluationEnv,
  EvaluationInput,
} from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import { evaluationInputOf, parsedAccessOf } from '../../model/input.js';
import { isSafeInteger } from '../../model/integer.js';
import { isTier } from '../../model/types.js';
import type {
  EvaluationReport,
  FieldAccess,
  FieldRef,
  LookupPort,
  WireRecord,
  WireValue,
} from '../../model/types.js';
import { isRecord, isWireValue } from '../../model/values.js';
import { toLookupPort } from '../../model/wire.js';
import type { FormBlocker } from '../state/readiness.js';
import { projectSubmission, projectSubmissionWalk, tryProjectSubmission } from '../submission.js';
import type {
  SubmissionExportResult,
  SubmissionProjectionOptions,
  SubmissionRowIdentity,
  SubmissionSnapshot,
} from '../submission.js';
import { freezeTree, sealReport } from '../seal.js';
import type { ExplainFieldOptions } from '../default-evidence.js';
import { fieldKey, permitsReadOf } from '../access/projection.js';
import { permitsUserWrite } from '../access/write.js';
import type { FormState } from '../state/derive.js';
import type { FormFieldState } from '../state/field-state.js';
import { engineGraph } from './deps.js';
import { contributionsWithPreOverrideDefaults } from './explain.js';
import { candidateDelta, identifyBlockers } from './delta.js';
import type { CandidateDelta } from './delta.js';
import { rowKeysOf } from './identity.js';
import { noteDeliveryIndexWalk } from './measurement.js';
import type { EngineOperation, SessionRefusal, WriteOrigin } from './ops.js';
import { declarationFor, freezeOperations, sameOperations } from './ops.js';
import type { EnginePatch } from './patches.js';
import type { EnginePorts } from './ports.js';
import { assertArtifactReceipt } from '../receipt.js';
import { deriveSession, hydrateSession, openSession } from './session.js';
import type { SessionState } from './session.js';
import {
  addresses,
  bindingKeyOf,
  fieldIndex,
  refOfBindingKey,
  sameData,
  snapshotOf,
  absentRowSnapshot,
} from './snapshot.js';
import type { EngineFieldState } from './snapshot.js';
import { EngineSubscriptions } from './subscriptions.js';
import { explainFieldOf, inspectFieldDepsOf } from './trace.js';
import type { EngineFieldDeps, EngineFieldExplanation, LastPass } from './trace.js';

export type { EngineFieldState } from './snapshot.js';
export type { EngineFieldDeps, EngineFieldExplanation, LastPass } from './trace.js';
export type {
  EngineOperation,
  SessionRefusal,
  SessionRefusalCode,
  StructuralWrite,
} from './ops.js';
export type { CandidateDelta, ChangedComputation, PendingCheck } from './delta.js';
export { SESSION_REFUSAL_CODES, SESSION_REFUSAL_REPAIRS, sessionRefusalRepair } from './ops.js';
export type { EnginePatch } from './patches.js';
export type { IdFactory, EvaluationObserver, EnginePorts } from './ports.js';
export { SessionRefusedError } from './session.js';

/** What a host opens a session with, `[ENGINE-1.1.2]`. */
export interface EngineConfig {
  readonly input: EvaluationInput;
  readonly env?: EvaluationEnv | undefined;
  /**
   * The identity manifest a resumed payload already carries, keyed by array `fieldId`.
   *
   * Supplying it reconciles the record's rows against those ids exactly as `hydrate` does — a
   * repeated id is `ROW_KEY_DUPLICATE`, a count the record does not hold is
   * `IDENTITY_UNSUPPORTED`, and an assigned array the manifest omits stays `unsupported` — so a
   * draft opened here keeps its row keys and its `reportHash` without a second pass, and its
   * `input.sessionWrites` still apply. The host's `idFactory` is still required: a later append
   * mints through it.
   */
  readonly identity?: Readonly<Record<string, readonly string[]>> | undefined;
  /**
   * The host services one session accepts. Every port is a callback the engine calls only when
   * it has something to say, so a session that needs none opens with `createEngine(compiled,
   * { input })` rather than an empty object at every call site.
   */
  readonly ports?: EnginePorts | undefined;
}

/** What one call changed: the patches that describe the commit, or the refusal that stopped it. */
export type EngineOutcome =
  | { readonly outcome: 'committed'; readonly patches: readonly EnginePatch[] }
  | { readonly outcome: 'queued' }
  | SessionRefusal;

/** A view of committed state with proposed operations applied, `[ENGINE-8.1.1]`. */
export interface EngineCandidate {
  readonly outcome: 'candidate';
  /** The session that produced the candidate; another session refuses it at commit. */
  readonly session: Engine;
  /** The committed basis the candidate was derived from; a stale one is refused at commit. */
  readonly basis: number;
  readonly report: EvaluationReport;
  readonly form: FormState;
  readonly operations: readonly EngineOperation[];
}

/** The outcome of previewing, proposing with a delta, or committing a candidate. */
export type CandidateOutcome = EngineCandidate | ProposedCandidate | SessionRefusal | EngineOutcome;

/** A candidate a host may inspect before applying it, with what applying it would move. */
export interface ProposedCandidate {
  readonly outcome: 'proposed';
  readonly candidate: EngineCandidate;
  /**
   * The blockers the change set adds, computed without sealing either report.
   *
   * A host that only decides whether a write is worth confirming reads this and nothing else, so
   * a staged write that is never inspected pays no canonicalisation or hash.
   */
  readonly addedBlockers: readonly FormBlocker[];
  /**
   * The whole delta, built on first read.
   *
   * Every member beyond `addedBlockers` is a fact only a host that shows a confirmation reads,
   * and the two report digests it carries require sealing both reports. Building it lazily keeps
   * that work off a write the host confirms without inspecting.
   */
  readonly delta: CandidateDelta;
}

/**
 * The stateful session over one compiled artifact, `spec/semantics/engine-v1.md`.
 *
 * One engine owns one session: the record, the context, the overlay, the environment and the
 * row identity. A commit is a four-phase pass that evaluates only the rules the change reaches,
 * publishes the derived field state a control renders, and emits the patches and notifications
 * that describe what changed. The sealed report is produced from committed state and equals the
 * report a stateless evaluation of the same inputs produces, byte for byte.
 */
export interface Engine {
  /** One binding's frozen derived state, `[ENGINE-7.1.2]`. Refuses a row it does not address. */
  getField(fieldId: string, rowKey?: string | number): EngineFieldState;
  /**
   * One binding's frozen derived state, or the absent binding when the field does not address the
   * row.
   *
   * A control can outlive its row — a list removes it, a natural key is renamed, a host mounts a
   * detail control beside the list — and none of that is a refusal at a read. The absent binding
   * is invisible, empty, unfillable and carries no message, while the declaration stays the
   * field's so the control keeps its label. `getField` keeps refusing an unaddressed row for a
   * caller that is asking a question rather than painting an answer.
   */
  getFieldOrAbsent(fieldId: string, rowKey?: string | number): EngineFieldState;
  /** The derived form state of committed state, `[ENGINE-7.1.6]`. */
  getFormState(): FormState;
  /** The sealed report of committed state, `[ENGINE-7.1.4]`. */
  report(): EvaluationReport;
  /** The counted facts of the last committed pass, `[ENGINE-7.1.1]`. */
  lastPass(): LastPass;
  /**
   * The rules, hashes, provenance and witnesses behind one binding, `[ENGINE-7.1.3]`.
   *
   * Committed contributions state the evidence the pass produced. `includePreOverrideDefaults`
   * asks additionally for what each overridden `defaultCompute` stated by this explanation would
   * have written before its companion override applied (`RULES-2.1.8`): those rules are evaluated
   * once, on demand, over a fork of committed state, so a pass and its `lastPass()` pay nothing
   * for evidence nobody read.
   */
  explainField(
    fieldId: string,
    rowKey?: string | number,
    options?: ExplainFieldOptions,
  ): EngineFieldExplanation;
  /** The closure a change to one field reaches, `[ENGINE-7.1.3]`. */
  inspectFieldDeps(fieldId: string): EngineFieldDeps;
  /**
   * The `onHide: "exclude"` submission projection of committed state, `[CANON-6.1.1]`.
   *
   * The session's committed identity manifest names its assigned rows, so this door states them
   * itself and takes the projection's own options alone; a stateless caller supplies its manifest
   * through `exportSubmission`.
   */
  exportSubmission(options?: SubmissionProjectionOptions): WireRecord;
  /**
   * Non-throwing submission projection of committed state, returning the projected `WireRecord`,
   * the aligned assigned-row `rowManifest`, export-aligned `rowIdentity`, and the deduplicated
   * code-point-sorted `withheld` references (with `[ACCESS-1.3.4]` natural-key collapse) in a
   * single walk, or `{ ok: false, refusal }` for any `AxiomError` refusal.
   */
  tryExportSubmission(options?: SubmissionProjectionOptions): SubmissionExportResult;
  /**
   * The committed record, as the host supplied and wrote it.
   *
   * This is the session's own client state, not a disclosure channel: the host already holds
   * every value here, and the access overlay is consistency rather than confidentiality
   * (`[ACCESS-7.1.1]`). A host persists a draft from it; nothing a control renders reads it.
   * The record is copied, so a caller that keeps or edits the answer cannot move the session's
   * committed state under its next pass.
   */
  values(): Readonly<Record<string, WireValue>>;
  /**
   * The session's assigned-row identity manifest, keyed by array `fieldId`.
   *
   * Without `{ writableOnly: true }`, this is host session bookkeeping (unfiltered, so withheld
   * assigned arrays retain their ids for lossless draft replay). With `{ writableOnly: true }`,
   * the manifest is projected by the same single walk as `exportSubmission({ writableOnly: true })`
   * so every entry aligns 1:1 with the exported writable rows. An assigned array whose identity is
   * unreconciled is absent. The manifest and every id list are copied, so editing the answer
   * cannot move the session's identity.
   */
  rowManifest(options?: {
    readonly writableOnly?: boolean | undefined;
  }): Readonly<Record<string, readonly string[]>>;
  /**
   * The export-aligned row identity of committed state, keyed by top-level repeating array.
   *
   * Every entry describes exactly the rows `exportSubmission(options)` exports for that array (its
   * `keys` or `rows` count is that array's exported value count), so a host that synchronizes rows
   * by their own key reads the row set the exported values carry rather than list positions. A
   * natural key is stated only where `[ACCESS-1.3.4]` permits, a key two exported rows share is
   * `unresolved`, and an array the projection withholds, clears or omits has no entry. The
   * assigned-row `rowManifest` is the persistence manifest of this same walk, narrowed to arrays
   * whose identity the host owns. Each call runs a full submission projection walk over committed
   * state, so prefer reading it at export or synchronization boundaries rather than on every
   * render or tick.
   */
  rowIdentity(options?: SubmissionProjectionOptions): SubmissionRowIdentity;
  /**
   * The references supplied or written as session writes, which govern `write_only` reads.
   * The frozen view carries identities only, never the values they name.
   */
  sessionWrites(): readonly FieldRef[];

  setValue(ref: FieldRef, value: WireValue, origin: WriteOrigin): EngineOutcome;
  setNull(ref: FieldRef, origin: WriteOrigin): EngineOutcome;
  removeValue(ref: FieldRef, origin: WriteOrigin): EngineOutcome;
  setContext(root: string, value: WireValue): EngineOutcome;
  setEnv(env: EvaluationEnv): EngineOutcome;
  /** Replaces the overlay and advances `accessVersion` by one, `[ENGINE-2.1.6]`. */
  setAccess(overlay: AccessOverlay): EngineOutcome;
  append(fieldId: string, value: WireValue, origin: WriteOrigin): EngineOutcome;
  insert(fieldId: string, index: number, value: WireValue, origin: WriteOrigin): EngineOutcome;
  remove(fieldId: string, rowKey: string | number, origin: WriteOrigin): EngineOutcome;
  /** Moves the row at `fromIndex` to `toIndex`; the position names it for this call only. */
  move(fieldId: string, fromIndex: number, toIndex: number, origin: WriteOrigin): EngineOutcome;
  /** Moves the row one key identifies to `toIndex`, `[IDENT-2.1.4]`. */
  moveRow(
    fieldId: string,
    rowKey: string | number,
    toIndex: number,
    origin: WriteOrigin,
  ): EngineOutcome;
  /** Stages every operation in issue order and commits once, `[ENGINE-2.1.3]`. */
  batch(operations: readonly EngineOperation[]): EngineOutcome;

  /** Replaces the record from a hydrated payload and its identity manifest, `[IDENT-3.1.1]`. */
  hydrate(values: unknown, manifest?: Readonly<Record<string, readonly string[]>>): EngineOutcome;

  subscribe(fieldId: string, rowKey: string | number | undefined, listener: () => void): () => void;
  subscribeForm(listener: () => void): () => void;
  subscriptionCount(fieldId: string, rowKey?: string | number): number;

  /** Derives the state proposed operations would produce without committing anything. */
  preview(operations: readonly EngineOperation[]): EngineCandidate | SessionRefusal;
  /**
   * Derives the state proposed operations would produce, with the delta that describes it.
   *
   * It is `preview` plus one fact: what the change set adds and clears, which computed values it
   * moves, which checks it leaves undecided, which user values it replaces, which rows it gives
   * an array or takes away, and which host option domains it makes stale. Like a preview it
   * assigns no committed state, bumps no basis, emits no patch and notifies no listener, so a
   * host can show the whole effect before applying it with `commit`.
   */
  propose(operations: readonly EngineOperation[]): ProposedCandidate | SessionRefusal;
  /**
   * Commits a candidate this session derived for its current basis, `[ENGINE-8.2.3]`.
   *
   * Accepts either the candidate object returned by `preview` or `propose`, or a by-value copy
   * whose session, basis, canonical operations and displayed form state match a candidate derived
   * on the current basis. Unknown or stale candidates are refused with `STALE_BASIS` rather than
   * re-derived, so committing a candidate never mints different assigned row keys than those it
   * displayed.
   */
  commit(candidate: EngineCandidate): EngineOutcome;
}

/**
 * The largest number of queued listener operations one commit drains before refusing the rest.
 *
 * Bounding total drained operations rather than rounds lets a finite multi-link listener cascade
 * commit every link cleanly, while stopping a livelocking listener that writes on every
 * notification and reporting the abandoned work with `DRAIN_BUDGET_EXCEEDED`.
 */
const MAX_DRAIN_OPERATIONS = 256;

/**
 * The maximum number of recent derived candidates retained for by-value `commit()` lookup on the
 * current committed basis.
 *
 * Bounding retention keeps repeated `preview()` and `propose()` calls on one basis O(1) in both
 * memory and insert cost while still allowing recent by-value copies to commit with their exact
 * displayed row keys (`[ENGINE-8.2.3]`). Live candidate references still resolve in O(1) through
 * `derivedCandidates` regardless of this window.
 */
const MAX_BASIS_CANDIDATES = 32;

/**
 * One piece of work a listener queued while a pass was emitting.
 *
 * An engine-derived commit travels as the candidate's own derived state rather than as the
 * operations it was derived from: adopting it installs the manifest, report and row keys the host
 * was shown, and an assigned array's factory is asked once instead of again at drain time. Every
 * candidate carries its basis because an earlier piece of queued work may have moved committed
 * state by the time it is applied.
 */
type QueuedWork =
  | { readonly kind: 'operations'; readonly operations: readonly EngineOperation[] }
  | {
      readonly kind: 'candidate';
      readonly derived: SessionState;
      readonly basis: number;
      readonly operations: readonly EngineOperation[];
    };

/** One candidate derived on the current basis, retained in bounded LRU order for by-value commit lookup. */
interface DerivedCandidateRecord {
  readonly opKey: string;
  readonly manifestKey: string;
  readonly operations: readonly EngineOperation[];
  readonly derived: SessionState;
}

/** A matched candidate's derived state beside its canonical frozen operations. */
interface ResolvedCandidate {
  readonly derived: SessionState;
  readonly operations: readonly EngineOperation[];
}

function isWriteOrigin(value: unknown): value is WriteOrigin {
  return value === 'user' || value === 'system' || value === 'hydrate' || value === 'sync';
}

function isFieldAccess(value: unknown): value is FieldAccess {
  return (
    value === 'read_write' ||
    value === 'read_only' ||
    value === 'write_only' ||
    value === 'masked' ||
    value === 'hidden'
  );
}

function isOverlayKind(value: unknown): value is AccessOverlayKind {
  return value === 'exact' || value === 'template' || value === 'container' || value === 'section';
}

/** Rejects accessors, symbol keys, non-enumerable members and callable `toJSON` on untrusted containers. */
function hasPlainShape(value: object, trusted: boolean): boolean {
  return trusted || objectShapeViolation(value) === undefined;
}

/** Copies a dense array of strings in one pass, or returns `undefined` if any entry is not a string. */
function copyStringArray(value: unknown, trusted: boolean): string[] | undefined {
  if (!Array.isArray(value) || !hasPlainShape(value, trusted)) return undefined;
  const out: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!trusted && !Object.hasOwn(value, index)) return undefined;
    const entry: unknown = value[index];
    if (typeof entry !== 'string') return undefined;
    out.push(entry);
  }
  return out;
}

/**
 * Copies an untrusted value into a fresh restricted-JSON tree in one pass so a mutating getter
 * cannot validate cleanly and then throw during canonicalisation.
 */
function copyKeyValue(
  value: unknown,
  trusted: boolean,
): { readonly ok: true; readonly value: WireValue } | { readonly ok: false } {
  if (trusted) {
    return isWireValue(value) ? { ok: true, value } : { ok: false };
  }
  try {
    const copied = copyRestricted(value, '$');
    return isWireValue(copied) ? { ok: true, value: copied } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/**
 * Whether a derived state carries an assigned-row manifest that changed from committed state and
 * whose keys are not all visible in `form`.
 */
function hasHiddenManifest(
  derived: SessionState,
  committedManifests: ReadonlyMap<string, readonly string[]>,
): boolean {
  const { manifests } = derived.working.identity;
  if (manifests.size === 0) return false;
  const fieldsById = fieldIndex(derived.form);
  for (const [fieldId, ids] of manifests) {
    if (ids.length === 0) continue;
    const committed = committedManifests.get(fieldId);
    if (
      committed !== undefined &&
      committed.length === ids.length &&
      committed.every((id, index) => id === ids[index])
    ) {
      continue;
    }
    const visibleKeys = fieldsById.get(fieldId)?.addressableRows;
    if (
      visibleKeys === undefined ||
      visibleKeys.length !== ids.length ||
      visibleKeys.some((key, index) => key !== ids[index])
    ) {
      return true;
    }
  }
  return false;
}

/** A compact canonical digest of an assigned-row manifest map, empty when no manifest is held. */
function manifestKey(manifests: ReadonlyMap<string, readonly string[]>): string {
  if (manifests.size === 0) return '';
  const entries = [...manifests.entries()].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return canonicalHashOwned(entries);
}

/** Normalises a field reference into a canonical ref object, or `undefined` when malformed. */
function normalizeRefForKey(value: unknown, trusted: boolean): FieldRef | undefined {
  if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
  const fieldId = value['fieldId'];
  if (typeof fieldId !== 'string') return undefined;
  const rowKey = value['rowKey'];
  if (rowKey === undefined) return { fieldId };
  if (typeof rowKey !== 'string' && (typeof rowKey !== 'number' || !isSafeInteger(rowKey))) {
    return undefined;
  }
  return { fieldId, rowKey };
}

/** Normalises an access overlay into a fresh copied overlay, or `undefined` when malformed. */
function normalizeOverlayForKey(value: unknown, trusted: boolean): AccessOverlay | undefined {
  if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
  const accessVersion = value['accessVersion'];
  const defaultAccess = value['defaultAccess'];
  const rules = value['rules'];
  if (typeof accessVersion !== 'number' || !isSafeInteger(accessVersion)) return undefined;
  if (!isFieldAccess(defaultAccess)) return undefined;
  if (!Array.isArray(rules) || !hasPlainShape(rules, trusted)) return undefined;
  const copiedRules: AccessOverlayRule[] = [];
  for (let index = 0; index < rules.length; index += 1) {
    if (!trusted && !Object.hasOwn(rules, index)) return undefined;
    const rule: unknown = rules[index];
    if (!isRecord(rule) || !hasPlainShape(rule, trusted)) return undefined;
    if (!trusted && Object.keys(rule).length !== 3) return undefined;
    const kind = rule['kind'];
    const match = rule['match'];
    const access = rule['access'];
    if (!isOverlayKind(kind) || typeof match !== 'string' || !isFieldAccess(access)) {
      return undefined;
    }
    copiedRules.push({ kind, match, access });
  }
  const allowMaskedRead = value['allowMaskedRead'];
  let copiedAllowMaskedRead: readonly string[] | undefined;
  if (allowMaskedRead !== undefined) {
    copiedAllowMaskedRead = copyStringArray(allowMaskedRead, trusted);
    if (copiedAllowMaskedRead === undefined) return undefined;
  }
  return {
    accessVersion,
    defaultAccess,
    rules: copiedRules,
    ...(copiedAllowMaskedRead === undefined ? {} : { allowMaskedRead: copiedAllowMaskedRead }),
  };
}

/** One binding's snapshot beside the derived entry it was built from. */
interface CachedBindingSnapshot {
  readonly field: FormFieldState;
  readonly snapshot: EngineFieldState;
}

/** The field, row or root one operation names, for the refusal a dropped queued write states. */
function operationRef(operation: EngineOperation): {
  readonly fieldId?: string;
  readonly rowKey?: string | number;
  readonly root?: string;
} {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return {
        fieldId: operation.ref.fieldId,
        ...(operation.ref.rowKey === undefined ? {} : { rowKey: operation.ref.rowKey }),
      };
    case 'append':
    case 'insert':
      return { fieldId: operation.fieldId };
    case 'removeRow':
    case 'move':
      return { fieldId: operation.fieldId, rowKey: operation.rowKey };
    case 'context':
      return { root: operation.root };
    case 'env':
    case 'access':
      return {};
  }
}

/** The field entry one identifier names, refusing one the artifact does not declare. */
function fieldOf(state: SessionState, fieldId: string): FormFieldState {
  const field = fieldIndex(state.form).get(fieldId);
  if (field === undefined) {
    throw new AxiomError('ENGINE_ERROR', `no field is named ${fieldId}`, fieldId);
  }
  return field;
}

/**
 * Opens one stateful session over a compiled artifact, `createEngine()`.
 *
 * The record and context cross the artifact's boundary before any rule reads them, and an
 * identity the artifact cannot support raises `SessionRefusedError` carrying the structured
 * code — no report is ever produced for it. A malformed value raises the runtime's own refusal
 * with its path. A payload that arrives with its identity manifest opens against those ids.
 *
 * A cost budget refused while a pass derives — an item rule's source cap, the availability row
 * walk, the node or decision ceiling — escapes as the `AxiomError` whose code is
 * `COST_BUDGET_EXCEEDED`. The pass stops and committed state is unchanged: a commit adopts one
 * whole derived state and never a partially derived one, so the record a caller read before the
 * call is the record it reads after.
 */
export function createEngine(compiled: CompiledSchema, config: EngineConfig): Engine {
  assertArtifactReceipt(compiled);
  const graph = engineGraph(compiled);
  const ports: EnginePorts = config.ports ?? {};
  const opened = openSession(compiled, config.input, config.env ?? {}, ports, config.identity);
  let state = opened.state;
  let basis = 0;
  let emitting = false;
  let queue: QueuedWork[] = [];
  // A failing listener is the host's bug; it is reported to the host and never rolls back the
  // commit `[ENGINE-2.1.8]`. With no channel the registry throws it after delivering the rest,
  // so a host cannot mistake a broken form for a quiet one.
  const subscriptions = new EngineSubscriptions(ports.onListenerError);
  const snapshots = new Map<string, CachedBindingSnapshot>();
  /**
   * The sealed report of one committed state. Sealing canonicalises and hashes the body, which
   * a per-keystroke derivation must not pay for; asking for the report once per commit seals it,
   * and the committed report body's identity is what makes the cache correct.
   */
  let sealed:
    | { readonly body: SessionState['report']; readonly report: EvaluationReport }
    | undefined;
  let writeSnapshot:
    | {
        readonly source: ReadonlyMap<string, FieldRef>;
        readonly refs: readonly FieldRef[];
      }
    | undefined;
  const sessionWrites = (): readonly FieldRef[] => {
    if (writeSnapshot?.source !== state.working.sessionWrites) {
      writeSnapshot = {
        source: state.working.sessionWrites,
        refs: Object.freeze(
          [...state.working.sessionWrites.values()].map((ref) => Object.freeze({ ...ref })),
        ),
      };
    }
    return writeSnapshot.refs;
  };
  const sealedReport = (): EvaluationReport => {
    // A drain can append dropped-write facts to the trace without changing the report body.
    // Keying to the body keeps that bookkeeping from paying a second canonicalisation and hash.
    if (sealed?.body !== state.report)
      sealed = { body: state.report, report: sealReport(state.report) };
    return sealed.report;
  };

  /**
   * The derived state each live candidate would install, so its commit adopts it rather than
   * staging the operations a second time.
   *
   * This is what makes a previewed append and its commit one change: an assigned array's factory
   * is asked once when the candidate is derived, and the row key it minted is the one the commit
   * installs. The map holds only what the candidate itself keeps alive, so a discarded proposal
   * leaves nothing behind.
   */
  const derivedCandidates = new WeakMap<EngineCandidate, ResolvedCandidate>();
  /**
   * Stable per-session identity tokens for borrowed `LookupPort` objects so env operations can be
   * indexed canonically without serialising host port methods.
   */
  let nextLookupToken = 0;
  const lookupTokens = new WeakMap<object, number>();
  const lookupTokenOf = (port: object, allocate: boolean): number | undefined => {
    const existing = lookupTokens.get(port);
    if (existing !== undefined) return existing;
    if (!allocate) return undefined;
    nextLookupToken += 1;
    lookupTokens.set(port, nextLookupToken);
    return nextLookupToken;
  };

  const normalizeEnvForKey = (
    value: unknown,
    trusted: boolean,
  ): { readonly key: Record<string, unknown>; readonly env: EvaluationEnv } | undefined => {
    if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
    const key: Record<string, unknown> = {};
    const tier = value['tier'];
    if (tier !== undefined) {
      if (!isTier(tier)) return undefined;
      key['tier'] = tier;
    }
    const accessVersion = value['accessVersion'];
    if (accessVersion !== undefined) {
      if (typeof accessVersion !== 'number' || !isSafeInteger(accessVersion)) return undefined;
      key['accessVersion'] = accessVersion;
    }
    const recordDate = value['recordDate'];
    if (recordDate !== undefined) {
      if (typeof recordDate !== 'string') return undefined;
      key['recordDate'] = recordDate;
    }
    const capabilities = value['capabilities'];
    let copiedCapabilities: readonly string[] | undefined;
    if (capabilities !== undefined) {
      copiedCapabilities = copyStringArray(capabilities, trusted);
      if (copiedCapabilities === undefined) return undefined;
      key['capabilities'] = copiedCapabilities;
    }
    const lookup = value['lookup'];
    let checkedLookup: LookupPort | undefined;
    if (lookup !== undefined) {
      if ((typeof lookup !== 'object' && typeof lookup !== 'function') || lookup === null) {
        return undefined;
      }
      const token = lookupTokenOf(lookup, trusted);
      if (token === undefined) return undefined;
      checkedLookup = toLookupPort(lookup, '$.env.lookup');
      key['lookup'] = token;
    }
    const env: EvaluationEnv = {
      ...(tier === undefined ? {} : { tier }),
      ...(accessVersion === undefined ? {} : { accessVersion }),
      ...(recordDate === undefined ? {} : { recordDate }),
      ...(copiedCapabilities === undefined ? {} : { capabilities: copiedCapabilities }),
      ...(checkedLookup === undefined ? {} : { lookup: checkedLookup }),
    };
    return { key, env };
  };

  const normalizeOperationForKey = (
    value: unknown,
    trusted: boolean,
  ): { readonly key: Record<string, unknown>; readonly operation: EngineOperation } | undefined => {
    if (!isRecord(value) || !hasPlainShape(value, trusted)) return undefined;
    const kind = value['kind'];
    if (typeof kind !== 'string') return undefined;
    switch (kind) {
      case 'value': {
        const origin = value['origin'];
        const ref = normalizeRefForKey(value['ref'], trusted);
        const opValue = copyKeyValue(value['value'], trusted);
        if (!isWriteOrigin(origin) || ref === undefined || !opValue.ok) return undefined;
        return {
          key: { kind, origin, ref, value: opValue.value },
          operation: { kind: 'value', origin, ref, value: opValue.value },
        };
      }
      case 'null': {
        const origin = value['origin'];
        const ref = normalizeRefForKey(value['ref'], trusted);
        if (!isWriteOrigin(origin) || ref === undefined) return undefined;
        return {
          key: { kind, origin, ref },
          operation: { kind: 'null', origin, ref },
        };
      }
      case 'remove': {
        const origin = value['origin'];
        const ref = normalizeRefForKey(value['ref'], trusted);
        if (!isWriteOrigin(origin) || ref === undefined) return undefined;
        return {
          key: { kind, origin, ref },
          operation: { kind: 'remove', origin, ref },
        };
      }
      case 'context': {
        const root = value['root'];
        const opValue = copyKeyValue(value['value'], trusted);
        if (typeof root !== 'string' || !opValue.ok) return undefined;
        return {
          key: { kind, root, value: opValue.value },
          operation: { kind: 'context', root, value: opValue.value },
        };
      }
      case 'env': {
        const parsedEnv = normalizeEnvForKey(value['env'], trusted);
        if (parsedEnv === undefined) return undefined;
        return {
          key: { kind, env: parsedEnv.key },
          operation: { kind: 'env', env: parsedEnv.env },
        };
      }
      case 'access': {
        const overlay = normalizeOverlayForKey(value['overlay'], trusted);
        if (overlay === undefined) return undefined;
        return {
          key: { kind, overlay },
          operation: { kind: 'access', overlay },
        };
      }
      case 'append': {
        const fieldId = value['fieldId'];
        const origin = value['origin'];
        const opValue = copyKeyValue(value['value'], trusted);
        if (typeof fieldId !== 'string' || !isWriteOrigin(origin) || !opValue.ok) {
          return undefined;
        }
        return {
          key: { kind, fieldId, origin, value: opValue.value },
          operation: { kind: 'append', fieldId, origin, value: opValue.value },
        };
      }
      case 'insert': {
        const fieldId = value['fieldId'];
        const index = value['index'];
        const origin = value['origin'];
        const opValue = copyKeyValue(value['value'], trusted);
        if (
          typeof fieldId !== 'string' ||
          typeof index !== 'number' ||
          !isSafeInteger(index) ||
          !isWriteOrigin(origin) ||
          !opValue.ok
        ) {
          return undefined;
        }
        return {
          key: { kind, fieldId, index, origin, value: opValue.value },
          operation: { kind: 'insert', fieldId, index, origin, value: opValue.value },
        };
      }
      case 'removeRow': {
        const fieldId = value['fieldId'];
        const rowKey = value['rowKey'];
        const origin = value['origin'];
        if (
          typeof fieldId !== 'string' ||
          (typeof rowKey !== 'string' && (typeof rowKey !== 'number' || !isSafeInteger(rowKey))) ||
          !isWriteOrigin(origin)
        ) {
          return undefined;
        }
        return {
          key: { kind, fieldId, rowKey, origin },
          operation: { kind: 'removeRow', fieldId, rowKey, origin },
        };
      }
      case 'move': {
        const fieldId = value['fieldId'];
        const rowKey = value['rowKey'];
        const toIndex = value['toIndex'];
        const origin = value['origin'];
        if (
          typeof fieldId !== 'string' ||
          (typeof rowKey !== 'string' && (typeof rowKey !== 'number' || !isSafeInteger(rowKey))) ||
          typeof toIndex !== 'number' ||
          !isSafeInteger(toIndex) ||
          !isWriteOrigin(origin)
        ) {
          return undefined;
        }
        return {
          key: { kind, fieldId, rowKey, toIndex, origin },
          operation: { kind: 'move', fieldId, rowKey, toIndex, origin },
        };
      }
      default:
        return undefined;
    }
  };

  /**
   * Normalises an operation list and computes its canonical digest in a single pass so untrusted
   * by-value commit candidates are never read twice and throwing getters refuse as `STALE_BASIS`.
   */
  const parseOperationsForKey = (
    operations: unknown,
    trusted: boolean,
  ): { readonly key: string; readonly operations: readonly EngineOperation[] } | undefined => {
    try {
      if (!Array.isArray(operations) || !hasPlainShape(operations, trusted)) return undefined;
      const normalizedKeys: Record<string, unknown>[] = [];
      const parsedOperations: EngineOperation[] = [];
      for (let index = 0; index < operations.length; index += 1) {
        if (!trusted && !Object.hasOwn(operations, index)) return undefined;
        const entry = normalizeOperationForKey(operations[index], trusted);
        if (entry === undefined) return undefined;
        normalizedKeys.push(entry.key);
        parsedOperations.push(entry.operation);
      }
      return {
        key: canonicalHashOwned(normalizedKeys),
        operations: parsedOperations,
      };
    } catch {
      return undefined;
    }
  };

  /**
   * Recent candidates derived on the current committed basis, bounded to `MAX_BASIS_CANDIDATES`
   * entries in LRU order and cleared whenever the basis advances.
   *
   * A candidate carried by value (spread or cloned across a host boundary) misses the identity
   * WeakMap above; indexing by canonical operation digest avoids O(n) form scans on every
   * `preview()`/`propose()`, while matching inside the operation bucket installs the exact state
   * displayed without invoking `idFactory` a second time. Unknown or evicted by-value candidates
   * are refused with `STALE_BASIS` instead of falling through to re-derivation.
   */
  const basisCandidates = new Set<DerivedCandidateRecord>();
  const basisCandidatesByOp = new Map<string, DerivedCandidateRecord[]>();
  const evictedOpKeys = new Set<string>();

  const removeFromOpIndex = (record: DerivedCandidateRecord): void => {
    const bucket = basisCandidatesByOp.get(record.opKey);
    if (bucket === undefined) return;
    const index = bucket.indexOf(record);
    if (index !== -1) bucket.splice(index, 1);
    if (bucket.length === 0) basisCandidatesByOp.delete(record.opKey);
  };

  const advanceBasis = (): void => {
    basis += 1;
    basisCandidates.clear();
    basisCandidatesByOp.clear();
    evictedOpKeys.clear();
  };

  const rememberDerived = (
    candidate: EngineCandidate,
    derived: SessionState,
    candidateBasis: number,
  ): void => {
    derivedCandidates.set(candidate, { derived, operations: candidate.operations });
    if (candidateBasis !== basis) return;
    const parsed = parseOperationsForKey(candidate.operations, true);
    if (parsed === undefined) return;
    const opKey = parsed.key;
    const manifest = manifestKey(derived.working.identity.manifests);
    const existingBucket = basisCandidatesByOp.get(opKey);
    if (existingBucket !== undefined) {
      const existing = existingBucket.find(
        (record) =>
          record.manifestKey === manifest &&
          (record.derived.form === derived.form || sameData(record.derived.form, derived.form)) &&
          (record.derived.report === derived.report ||
            sameData(record.derived.report, derived.report)),
      );
      if (existing !== undefined) {
        // Refresh recency in LRU order only when the manifest, displayed form, and report match;
        // a stateful lookup port can produce distinct results for the same operations.
        basisCandidates.delete(existing);
        basisCandidates.add(existing);
        return;
      }
    }
    if (basisCandidates.size >= MAX_BASIS_CANDIDATES) {
      const oldest = basisCandidates.values().next();
      if (!oldest.done) {
        basisCandidates.delete(oldest.value);
        removeFromOpIndex(oldest.value);
        evictedOpKeys.add(oldest.value.opKey);
      }
    }
    const record: DerivedCandidateRecord = {
      opKey,
      manifestKey: manifest,
      operations: candidate.operations,
      derived,
    };
    basisCandidates.add(record);
    const bucket = basisCandidatesByOp.get(opKey);
    if (bucket === undefined) {
      basisCandidatesByOp.set(opKey, [record]);
    } else {
      bucket.push(record);
    }
  };

  const resolveDerived = (candidate: EngineCandidate): ResolvedCandidate | undefined => {
    const byIdentity = derivedCandidates.get(candidate);
    if (byIdentity !== undefined) return byIdentity;
    if (basisCandidates.size === 0) return undefined;
    let rawOperations: unknown;
    let candidateForm: unknown;
    try {
      rawOperations = candidate.operations;
      candidateForm = candidate.form;
    } catch {
      return undefined;
    }
    const parsed = parseOperationsForKey(rawOperations, false);
    if (parsed === undefined) return undefined;
    const bucket = basisCandidatesByOp.get(parsed.key);
    if (bucket === undefined) return undefined;
    const matches = bucket.filter((record) => {
      try {
        return (
          sameOperations(record.operations, parsed.operations) &&
          (candidateForm === record.derived.form || sameData(candidateForm, record.derived.form))
        );
      } catch {
        return false;
      }
    });
    if (matches.length === 0) return undefined;
    const committedManifests = state.working.identity.manifests;
    if (matches.length === 1) {
      const only = matches[0];
      if (only === undefined) return undefined;
      if (evictedOpKeys.has(parsed.key)) {
        // An earlier candidate for this same operation was evicted from the bounded window on this
        // basis. If minted row keys that changed from committed state are hidden from `form`, an
        // evicted candidate and the retained one are indistinguishable by value, so refuse with
        // `STALE_BASIS`; otherwise verify the sealed report matches before committing.
        if (hasHiddenManifest(only.derived, committedManifests)) return undefined;
        let candidateReport: unknown;
        try {
          candidateReport = candidate.report;
        } catch {
          return undefined;
        }
        if (!isRecord(candidateReport)) return undefined;
        try {
          if (!sameData(candidateReport, sealReport(only.derived.report))) return undefined;
        } catch {
          return undefined;
        }
      }
      return { derived: only.derived, operations: only.operations };
    }
    // Multiple retained candidates on this basis share the same operations and visible form
    // (for example, hidden assigned-array rows with distinct manifests). Disambiguate using
    // `candidate.report`; if multiple candidates still match or none match, refuse as
    // `STALE_BASIS` rather than silently committing the wrong minted row key.
    let candidateReport: unknown;
    try {
      candidateReport = candidate.report;
    } catch {
      return undefined;
    }
    if (!isRecord(candidateReport)) return undefined;
    const reportMatches = matches.filter((record) => {
      try {
        return sameData(candidateReport, sealReport(record.derived.report));
      } catch {
        return false;
      }
    });
    if (reportMatches.length !== 1) return undefined;
    const onlyMatch = reportMatches[0];
    if (onlyMatch === undefined) return undefined;
    if (evictedOpKeys.has(parsed.key) && hasHiddenManifest(onlyMatch.derived, committedManifests)) {
      return undefined;
    }
    return { derived: onlyMatch.derived, operations: onlyMatch.operations };
  };

  /** One immutable candidate over a derived state, frozen so a later edit cannot restate it. */
  const candidateOf = (
    derived: SessionState,
    operations: readonly EngineOperation[],
    candidateBasis: number,
  ): EngineCandidate => {
    // The report is sealed on first read. A preview a host inspects only through `form` and a
    // staged write a host confirms without reading the candidate report both avoid a
    // canonicalisation and hash over the whole report body.
    let report: EvaluationReport | undefined;
    const candidate: EngineCandidate = {
      outcome: 'candidate',
      session: engine,
      basis: candidateBasis,
      get report(): EvaluationReport {
        report ??= sealReport(derived.report);
        return report;
      },
      form: derived.form,
      // `operations` are the validated, owned snapshots staged during derivation, frozen here so
      // a caller editing the original input cannot turn commit into a different operation.
      operations: freezeOperations(operations),
    };
    return Object.freeze(candidate);
  };

  /** The evaluation inputs committed state reads, so a projection resolves the same record. */
  const input = (): EvaluationInput =>
    evaluationInputOf(
      {
        values: state.working.values,
        context: state.working.context,
        ...(state.working.redacted === undefined ? {} : { redacted: state.working.redacted }),
        sessionWrites: [...state.working.sessionWrites.values()],
      },
      parsedAccessOf(state.working.overlay, state.working.access),
    );

  /** The snapshot every submission projection of committed state reads. */
  const submissionSnapshot = (): SubmissionSnapshot => ({
    report: state.report,
    access: state.access.snapshotAccess(),
    window: state.access,
    assignedRowKeys: (fieldId) => state.working.identity.manifests.get(fieldId),
  });

  /** Every binding one state delivers, indexed once rather than scanned once per subscriber. */
  const deliveredBindings = (from: SessionState): ReadonlySet<string> => {
    noteDeliveryIndexWalk();
    const delivered = new Set<string>();
    for (const field of from.form.fields) {
      const ref = { fieldId: field.fieldId };
      if (from.access.field(ref).readable) delivered.add(fieldKey(ref));
      for (const row of field.rows ?? []) {
        const rowRef = { fieldId: field.fieldId, rowKey: row.rowKey };
        if (permitsReadOf(row.access, fieldKey(rowRef), from.access.sessionWriteKeys)) {
          delivered.add(fieldKey(rowRef));
        }
      }
    }
    return delivered;
  };

  /**
   * Evicts the subscriptions a narrowed access or structural removal no longer permits,
   * `[ENGINE-5.1.2]`.
   *
   * A new overlay is one revocation of every binding it withholds, so each undelivered binding
   * is released. Any other commit releases the bindings it stopped delivering (a row removed
   * structurally, a natural key re-keyed, a hydrate that cleared an unlock) and nothing else. A
   * plain value edit with unchanged access and no structural or row-identity change cannot revoke
   * any delivered binding, so it skips the full-form delivery walk in O(1). A `write_only`
   * binding that never delivered keeps its listener, because nothing about it changed.
   */
  const evictRevoked = (previous: SessionState): void => {
    if (!subscriptions.hasBindings()) return;
    const narrowed = state.working.overlay !== previous.working.overlay;
    if (!narrowed && !state.mayRevokeBindings) return;
    // A form may hold thirty thousand row listeners. Index delivery once: resolving every
    // listener through a field/row scan made its first write O(listeners x rows).
    const after = deliveredBindings(state);
    if (narrowed) {
      subscriptions.evict((key) => !after.has(key));
      return;
    }
    const before = deliveredBindings(previous);
    subscriptions.evict((key) => before.has(key) && !after.has(key));
  };

  /** Forgets the cached snapshots whose binding no longer names a row of committed state. */
  const pruneSnapshots = (): void => {
    for (const key of [...snapshots.keys()]) {
      if (!addresses(state.form, refOfBindingKey(key))) snapshots.delete(key);
    }
  };

  /** Notifies the changed bindings, then commits whatever the listeners wrote, `[ENGINE-2.1.8]`. */
  const emit = (previous: SessionState, patches: readonly EnginePatch[]): void => {
    const keys = [...new Set(state.trace.notified)];
    // A binding whose facts survived the pass keeps the snapshot it already delivered; only a
    // binding committed state no longer addresses is forgotten here, so a long session cannot
    // accumulate an entry per row it once held.
    pruneSnapshots();
    // Eviction is not tied to an access or unlock change: a structural patch removes a binding
    // just as surely, and a listener left on a removed row would fire for the next row that
    // reuses its key.
    evictRevoked(previous);
    // A pass may assemble a body whose bytes are the committed one's — an environment change no
    // rule reads re-evaluates everything and states the same facts. Notification follows the
    // bytes, not the object identity.
    const formChanged =
      keys.length > 0 || patches.length > 0 || !sameData(state.report, previous.report);
    emitting = true;
    try {
      subscriptions.notify(keys, formChanged);
    } finally {
      emitting = false;
    }
  };

  /**
   * Stages one atomic group and publishes it; a refusal drops the group as a whole.
   *
   * `firstIndex` is the group's first position in the batch the door was handed, which the drain
   * needs once it has split one listener batch around an access barrier: the sub-batch begins
   * partway through the original batch, so the refusal is `firstIndex + result.index`. Omitted,
   * the group is the batch and the position speaks for itself.
   */
  const stage = (
    operations: readonly EngineOperation[],
    dropped: SessionRefusal[],
    firstIndex = 0,
  ): void => {
    const previous = state;
    const result = deriveSession(compiled, graph, state, operations, ports);
    if (result.outcome === 'refused') {
      dropped.push({
        ...result.refusal,
        operationIndex: firstIndex + result.index,
        queued: true,
      });
      return;
    }
    state = result.state;
    advanceBasis();
    emit(previous, result.patches);
  };

  /**
   * Discards what an aborted emission queued.
   *
   * A listener failure that escapes the notification aborts the emission, so the writes its
   * listeners had already queued belong to a batch that never committed. Keeping them would let
   * the next unrelated host operation adopt them, attributing one emission's writes to another.
   */
  const abandonQueuedWrites = (): void => {
    queue = [];
  };

  /**
   * Installs the candidate a listener committed while a pass was emitting.
   *
   * The derived state is adopted when the basis it was derived on is still committed state, so
   * the view the host was handed is the one that lands. An earlier piece of queued work that
   * moved committed state makes that basis stale, and `[ENGINE-8.1.2]` refuses the candidate
   * rather than installing state derived from a basis that no longer exists: staging its
   * operations instead would commit row keys the candidate never displayed, which is worse than
   * saying the candidate is stale. The refusal rides the drain's dropped list, as every queued
   * write the session refuses does.
   */
  const commitQueued = (
    work: Extract<QueuedWork, { kind: 'candidate' }>,
    dropped: SessionRefusal[],
  ): void => {
    if (work.basis !== basis) {
      dropped.push({
        outcome: 'refused',
        code: 'STALE_BASIS',
        basis: work.basis,
        queued: true,
      });
      return;
    }
    adopt(state, work.derived, work.derived.trace.patches);
  };

  const workSize = (work: QueuedWork): number => Math.max(1, work.operations.length);

  /**
   * Commits the operations listeners issued while the pass was emitting, `[ENGINE-2.1.8]`.
   *
   * The writes one emission queued are one batch under `[ENGINE-2.1.3]`: they commit together
   * and a refusal abandons the whole group, so a listener cannot publish half a logical turn.
   * An access change is a barrier and commits on its own, because a write it revoked must be
   * dropped with `ACCESS_DENIED` while the new overlay still takes effect. Writes a listener
   * issues in response to the resulting emission belong to the next round.
   */
  const drain = (): void => {
    const dropped: SessionRefusal[] = [];
    let drainedOperations = 0;
    try {
      while (queue.length > 0) {
        let groupOperations = 0;
        for (const work of queue) groupOperations += workSize(work);
        if (drainedOperations + groupOperations > MAX_DRAIN_OPERATIONS) break;
        drainedOperations += groupOperations;
        const basisBefore = basis;
        const group = queue.splice(0);
        let run: EngineOperation[] = [];
        // The first position of the run in the batch the door was handed, and the position the
        // next operation will take. An access operation stages on its own, so the run after it
        // starts at the access operation's position plus one rather than at zero.
        let runFirst = 0;
        let position = 0;
        for (const work of group) {
          if (work.kind === 'candidate') {
            if (run.length > 0) stage(run, dropped, runFirst);
            run = [];
            commitQueued(work, dropped);
            continue;
          }
          for (const operation of work.operations) {
            const at = position;
            position += 1;
            if (operation.kind !== 'access') {
              if (run.length === 0) runFirst = at;
              run.push(operation);
              continue;
            }
            if (run.length > 0) stage(run, dropped, runFirst);
            run = [];
            stage([operation], dropped, at);
          }
        }
        if (run.length > 0) stage(run, dropped, runFirst);
        // Stop if a drain round made no state progress, so queued work cannot spin without bound.
        if (basis === basisBefore) break;
      }
      if (queue.length > 0) {
        // The drain bound exists so a listener that writes on every notification cannot livelock
        // the host. Whatever is still queued is dropped with `DRAIN_BUDGET_EXCEEDED`, rather than
        // vanishing or claiming an access denial. A dropped operation keeps its position in the
        // batch its door was handed.
        for (const work of queue.splice(0)) {
          if (work.kind === 'candidate') {
            const first = work.operations[0];
            dropped.push({
              outcome: 'refused',
              code: 'DRAIN_BUDGET_EXCEEDED',
              queued: true,
              operationIndex: 0,
              ...(first === undefined ? {} : operationRef(first)),
            });
            continue;
          }
          for (const [index, operation] of work.operations.entries()) {
            dropped.push({
              outcome: 'refused',
              code: 'DRAIN_BUDGET_EXCEEDED',
              queued: true,
              operationIndex: index,
              ...operationRef(operation),
            });
          }
        }
      }
    } catch (error) {
      // A listener failure with no error channel escapes here; the batch that was draining did
      // not finish, so nothing it still had queued may be adopted by a later call.
      abandonQueuedWrites();
      throw error;
    }
    if (dropped.length > 0) {
      state = { ...state, trace: freezeTree({ ...state.trace, dropped }) };
    }
  };

  /** Adopts one commit and publishes it; the caller drains the writes it caused. */
  const adopt = (
    previous: SessionState,
    next: SessionState,
    patches: readonly EnginePatch[],
  ): EngineOutcome => {
    state = next;
    advanceBasis();
    try {
      emit(previous, patches);
    } catch (error) {
      // Every entry point — including hydrate — abandons an aborted emission's queue. The commit
      // itself stands, but writes its listeners staged must not leak into the next host operation.
      abandonQueuedWrites();
      throw error;
    }
    return { outcome: 'committed', patches };
  };

  /** Applies operations, or queues them when a listener is being notified. */
  const apply = (operations: readonly EngineOperation[]): EngineOutcome => {
    if (emitting) {
      queue.push({ kind: 'operations', operations });
      return { outcome: 'queued' };
    }
    const previous = state;
    const result = deriveSession(compiled, graph, state, operations, ports);
    if (result.outcome === 'refused') {
      return { ...result.refusal, operationIndex: result.index };
    }
    const outcome = adopt(previous, result.state, result.patches);
    drain();
    return outcome;
  };

  /** The row key at one committed position, refusing a position no row holds. */
  const rowKeyAt = (
    fieldId: string,
    index: number,
    origin: WriteOrigin,
  ): string | number | SessionRefusal => {
    const declared = fieldIndex(state.form).get(fieldId);
    if (declared === undefined || declared.primitive !== 'array') {
      return {
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        origin,
        fieldId,
        operationIndex: 0,
      };
    }
    // An otherwise writable user write may address only rows the derived view delivers. Other
    // origins still reach the ordinary access/enabled guard with its established refusal order.
    const keys =
      origin === 'user' && permitsUserWrite(declared.access) && declared.enabled
        ? declared.addressableRows
        : rowKeysOf(compiled, state.working.identity, state.working.values, fieldId);
    if (keys === undefined) {
      return {
        outcome: 'refused',
        code: 'IDENTITY_UNSUPPORTED',
        fieldId,
        operationIndex: 0,
      };
    }
    const key = keys[index];
    if (key === undefined) {
      return {
        outcome: 'refused',
        code: 'ROW_INDEX_OUT_OF_RANGE',
        fieldId,
        index,
        operationIndex: 0,
      };
    }
    return key;
  };

  /**
   * One binding's derived state, with the absent arm chosen by the caller.
   *
   * `getField` refuses a row the record does not address — that is a caller's mistake and the
   * explanation door keeps the same rule. `getFieldOrAbsent` answers the absent binding instead,
   * because a control can outlive its row and a read is not the place to refuse what the record
   * did. Both share the cache and the identity rule, so the two doors cannot disagree about a
   * binding that does exist.
   */
  const readField = (
    fieldId: string,
    rowKey: string | number | undefined,
    absent: 'state' | 'throw',
  ): EngineFieldState => {
    const field = fieldOf(state, fieldId);
    const key = fieldKey(rowKey === undefined ? { fieldId } : { fieldId, rowKey });
    // A derived entry is reused across every pass its facts survive, so its identity is the
    // snapshot's validity: a container entry that did not move cannot state a different
    // snapshot, and rebuilding one would walk and freeze every row to answer the same fact.
    const cached = snapshots.get(key);
    if (cached !== undefined && cached.field === field) return cached.snapshot;
    let candidate = snapshotOf(field, rowKey);
    if (candidate === undefined) {
      if (rowKey === undefined || absent === 'throw') {
        throw new AxiomError(
          'ENGINE_ERROR',
          `no row ${String(rowKey)} is addressed by ${fieldId}`,
          fieldId,
        );
      }
      candidate = absentRowSnapshot(field, rowKey);
    }
    if (cached !== undefined && rowKey !== undefined && sameData(cached.snapshot, candidate)) {
      // Re-deriving a member states a new row entry per row, so a sibling's write replaces
      // this row's entry object even when this row's facts are untouched. The binding is the
      // same fact, so the snapshot a control already holds stays the delivered object; the
      // fresh entry is cached beside it so the compare happens once, not once per read.
      snapshots.set(key, { field, snapshot: cached.snapshot });
      return cached.snapshot;
    }
    snapshots.set(key, { field, snapshot: candidate });
    return candidate;
  };

  const engine: Engine = {
    getField(fieldId: string, rowKey?: string | number): EngineFieldState {
      return readField(fieldId, rowKey, 'throw');
    },
    getFieldOrAbsent(fieldId: string, rowKey?: string | number): EngineFieldState {
      return readField(fieldId, rowKey, 'state');
    },
    getFormState(): FormState {
      return state.form;
    },
    report(): EvaluationReport {
      return sealedReport();
    },
    lastPass(): LastPass {
      return state.trace;
    },
    explainField(
      fieldId: string,
      rowKey?: string | number,
      options?: ExplainFieldOptions,
    ): EngineFieldExplanation {
      const field = fieldOf(state, fieldId);
      if (rowKey !== undefined && snapshotOf(field, rowKey) === undefined) {
        // A row key that names no row of committed state is not another row's answer: the
        // explanation states one binding's provenance, and the field accessor refuses it too.
        throw new AxiomError(
          'ENGINE_ERROR',
          `no row ${String(rowKey)} is addressed by ${fieldId}`,
          fieldId,
        );
      }
      // Capture the report before evidence can call a host lookup port. Such a port may commit
      // reentrantly; the field, contributions and hash must all describe the snapshot this call
      // opened with rather than pairing old evidence with the newly committed report.
      const report = sealedReport();
      const contributions =
        options?.includePreOverrideDefaults === true
          ? contributionsWithPreOverrideDefaults(compiled, graph, state, input(), fieldId, rowKey)
          : state.contributions;
      return explainFieldOf(graph, contributions, report, field, rowKey);
    },
    inspectFieldDeps(fieldId: string): EngineFieldDeps {
      declarationFor(compiled, fieldId);
      return inspectFieldDepsOf(compiled, graph, fieldId);
    },
    exportSubmission(options?: SubmissionProjectionOptions): WireRecord {
      return projectSubmission(compiled, input(), submissionSnapshot(), options);
    },
    tryExportSubmission(options?: SubmissionProjectionOptions): SubmissionExportResult {
      return tryProjectSubmission(compiled, input(), submissionSnapshot(), options);
    },
    values(): Readonly<Record<string, WireValue>> {
      // A copy, so a host that keeps the answer cannot mutate committed state through it.
      return copyRestricted(state.working.values) as Readonly<Record<string, WireValue>>;
    },
    rowManifest(options?: {
      readonly writableOnly?: boolean | undefined;
    }): Readonly<Record<string, readonly string[]>> {
      if (options?.writableOnly === true) {
        return projectSubmissionWalk(
          compiled,
          input(),
          submissionSnapshot(),
          { writableOnly: true },
          { includeRowIdentity: false },
        ).rowManifest;
      }
      return Object.fromEntries(
        [...state.working.identity.manifests].map(([fieldId, ids]) => [fieldId, [...ids]]),
      );
    },
    rowIdentity(options?: SubmissionProjectionOptions): SubmissionRowIdentity {
      return projectSubmissionWalk(compiled, input(), submissionSnapshot(), options, {
        includeRowIdentity: true,
      }).rowIdentity;
    },
    sessionWrites(): readonly FieldRef[] {
      return sessionWrites();
    },
    setValue(ref: FieldRef, value: WireValue, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'value', ref, value, origin }]);
    },
    setNull(ref: FieldRef, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'null', ref, origin }]);
    },
    removeValue(ref: FieldRef, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'remove', ref, origin }]);
    },
    setContext(root: string, value: WireValue): EngineOutcome {
      return apply([{ kind: 'context', root, value }]);
    },
    setEnv(env: EvaluationEnv): EngineOutcome {
      return apply([{ kind: 'env', env }]);
    },
    setAccess(overlay: AccessOverlay): EngineOutcome {
      return apply([{ kind: 'access', overlay }]);
    },
    append(fieldId: string, value: WireValue, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'append', fieldId, value, origin }]);
    },
    insert(fieldId: string, index: number, value: WireValue, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'insert', fieldId, index, value, origin }]);
    },
    remove(fieldId: string, rowKey: string | number, origin: WriteOrigin): EngineOutcome {
      return apply([{ kind: 'removeRow', fieldId, rowKey, origin }]);
    },
    move(fieldId: string, fromIndex: number, toIndex: number, origin: WriteOrigin): EngineOutcome {
      const rowKey = rowKeyAt(fieldId, fromIndex, origin);
      if (typeof rowKey !== 'string' && typeof rowKey !== 'number') return rowKey;
      return apply([{ kind: 'move', fieldId, rowKey, toIndex, origin }]);
    },
    moveRow(
      fieldId: string,
      rowKey: string | number,
      toIndex: number,
      origin: WriteOrigin,
    ): EngineOutcome {
      return apply([{ kind: 'move', fieldId, rowKey, toIndex, origin }]);
    },
    batch(operations: readonly EngineOperation[]): EngineOutcome {
      return apply(operations);
    },
    hydrate(
      values: unknown,
      manifest?: Readonly<Record<string, readonly string[]>>,
    ): EngineOutcome {
      if (emitting) {
        return { outcome: 'refused', code: 'EMISSION_IN_PROGRESS' };
      }
      const previous = state;
      const result = hydrateSession(compiled, graph, state, values, manifest, ports);
      if (result.outcome === 'refused') return result.refusal;
      const outcome = adopt(previous, result.state, result.patches);
      drain();
      return outcome;
    },
    subscribe(
      fieldId: string,
      rowKey: string | number | undefined,
      listener: () => void,
    ): () => void {
      const ref = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
      return subscriptions.subscribe(bindingKeyOf(ref), listener);
    },
    subscribeForm(listener: () => void): () => void {
      return subscriptions.subscribeForm(listener);
    },
    subscriptionCount(fieldId: string, rowKey?: string | number): number {
      return subscriptions.count(
        fieldKey(rowKey === undefined ? { fieldId } : { fieldId, rowKey }),
      );
    },
    preview(operations: readonly EngineOperation[]): EngineCandidate | SessionRefusal {
      const candidateBasis = basis;
      const result = deriveSession(compiled, graph, state, operations, ports);
      if (result.outcome === 'refused') {
        return { ...result.refusal, operationIndex: result.index };
      }
      const candidate = candidateOf(result.state, result.operations, candidateBasis);
      rememberDerived(candidate, result.state, candidateBasis);
      return candidate;
    },
    propose(operations: readonly EngineOperation[]): ProposedCandidate | SessionRefusal {
      // Evaluation ports are host code and can commit reentrantly. Keep the state and basis this
      // derivation actually read so such a commit makes the candidate stale instead of letting it
      // adopt its old view over the intervening write. The base *body* is captured rather than
      // its digest: a host that never reads the delta never pays to seal a report it never asked
      // for, and a reentrant commit is answered by comparing the body at read time.
      //
      // The base, its report body and this closure's candidate state are cleared once the delta
      // is built. Until then the closure below holds the pre-write state; afterwards the memoised
      // `delta` is all the getter needs. The session's own candidate record still holds the
      // derived state for `commit`, exactly as it does for a candidate a host never inspects, and
      // the store holds the same committed base while the proposal is pending. A build that
      // throws leaves the references set, so a retry rebuilds from the same basis.
      let base: SessionState | undefined = state;
      let baseBody: SessionState['report'] | undefined = base.report;
      const candidateBasis = basis;
      const result = deriveSession(compiled, graph, base, operations, ports);
      if (result.outcome === 'refused') {
        return { ...result.refusal, operationIndex: result.index };
      }
      let derivedState: SessionState | undefined = result.state;
      // The delta reads only the structural writes from this result, so hold that list rather
      // than the whole result: the closure below otherwise keeps the candidate's full session
      // state alive through `result.state` even after it has cleared its own reference.
      const structuralWrites = result.structuralWrites;
      const candidate = candidateOf(result.state, result.operations, candidateBasis);
      rememberDerived(candidate, result.state, candidateBasis);
      // The staging decision reads only which blockers the change set adds, and the whole delta
      // reads the same two identified lists. Both are built here once: the eager answer is the
      // pair's frozen `added` array, and the delta reuses it rather than canonicalising again.
      const blockers = identifyBlockers(base, result.state);
      const addedBlockers = blockers.added;
      let delta: CandidateDelta | undefined;
      const deltaOf = (): CandidateDelta => {
        if (delta !== undefined) return delta;
        const heldBase = base;
        const heldBody = baseBody;
        const heldCandidate = derivedState;
        if (heldBase === undefined || heldBody === undefined || heldCandidate === undefined) {
          throw new AxiomError(
            'ENGINE_ERROR',
            'the proposal delta was built after its basis was released',
          );
        }
        const baseReportHash = (heldBody === state.report ? sealedReport() : sealReport(heldBody))
          .reportHash;
        const built = freezeTree(
          candidateDelta(compiled, heldBase, heldCandidate, {
            operations: candidate.operations,
            structuralWrites,
            baseReportHash,
            candidateReportHash: candidate.report.reportHash,
            blockers,
          }),
        );
        base = undefined;
        baseBody = undefined;
        derivedState = undefined;
        delta = built;
        return built;
      };
      const proposed: ProposedCandidate = {
        outcome: 'proposed',
        candidate,
        addedBlockers,
        get delta(): CandidateDelta {
          return deltaOf();
        },
      };
      return Object.freeze(proposed);
    },
    commit(candidate: EngineCandidate): EngineOutcome {
      if (candidate.session !== engine || candidate.basis !== basis) {
        return { outcome: 'refused', code: 'STALE_BASIS', basis: candidate.basis };
      }
      const resolved = resolveDerived(candidate);
      // Unknown candidates are refused rather than re-derived, so committing a candidate never
      // falls through to minting different assigned row keys than those displayed (`[ENGINE-8.2.3]`).
      if (resolved === undefined) {
        return { outcome: 'refused', code: 'STALE_BASIS', basis: candidate.basis };
      }
      if (emitting) {
        // A candidate committed from a listener is work the drain performs once the emission
        // finishes, exactly as a listener's write is. Its derived state travels with it so the
        // view the host was handed is the one installed.
        queue.push({
          kind: 'candidate',
          derived: resolved.derived,
          basis: candidate.basis,
          operations: resolved.operations,
        });
        return { outcome: 'queued' };
      }
      derivedCandidates.delete(candidate);
      const outcome = adopt(state, resolved.derived, resolved.derived.trace.patches);
      drain();
      return outcome;
    },
  };
  return engine;
}
