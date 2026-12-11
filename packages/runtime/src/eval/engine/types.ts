/**
 * The stateful session's contract and the state a derivation records.
 *
 * The exported half is what a host names: the configuration a session opens with, the outcome a
 * call states, a candidate a host may inspect, and the `Engine` door itself. The internal half is
 * the bookkeeping `createEngine` and the candidate store index by: queued listener work and the
 * derived states a candidate retains. Nothing here imports `index.ts`, so the facade, the store
 * and the implementation can all depend on these types without a cycle.
 */

import type { AccessOverlay, EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { EvaluationReport, FieldRef, WireRecord, WireValue } from '../../model/types.js';
import type { ExplainFieldOptions } from '../default-evidence.js';
import type { FormState } from '../state/derive.js';
import type { FormBlocker } from '../state/readiness.js';
import type {
  SubmissionExportResult,
  SubmissionProjectionOptions,
  SubmissionRowIdentity,
} from '../submission.js';
import type { CandidateDelta } from './delta.js';
import type { EngineOperation, SessionRefusal, WriteOrigin } from './ops.js';
import type { EnginePatch } from './patches.js';
import type { EnginePorts } from './ports.js';
import type { SessionState } from './session.js';
import type { EngineFieldState } from './snapshot.js';
import type { EngineFieldDeps, EngineFieldExplanation, LastPass } from './trace.js';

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
 * One piece of work a listener queued while a pass was emitting.
 *
 * An engine-derived commit travels as the candidate's own derived state rather than as the
 * operations it was derived from: adopting it installs the manifest, report and row keys the host
 * was shown, and an assigned array's factory is asked once instead of again at drain time. Every
 * candidate carries its basis because an earlier piece of queued work may have moved committed
 * state by the time it is applied.
 */
export type QueuedWork =
  | { readonly kind: 'operations'; readonly operations: readonly EngineOperation[] }
  | {
      readonly kind: 'candidate';
      readonly derived: SessionState;
      readonly basis: number;
      readonly operations: readonly EngineOperation[];
    };

/** One candidate derived on the current basis, retained in bounded LRU order for by-value commit lookup. */
export interface DerivedCandidateRecord {
  readonly opKey: string;
  readonly manifestKey: string;
  readonly operations: readonly EngineOperation[];
  readonly derived: SessionState;
}

/** A matched candidate's derived state beside its canonical frozen operations. */
export interface ResolvedCandidate {
  readonly derived: SessionState;
  readonly operations: readonly EngineOperation[];
}
