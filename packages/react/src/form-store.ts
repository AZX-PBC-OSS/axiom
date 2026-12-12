import {
  AxiomError,
  assertNever,
  checkWrite,
  createCancellationPort,
  rowKeyToken,
  sameWireValue,
  toAccessOverlay,
  toContextRootKey,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  EngineFieldDeps,
  EngineFieldState,
  EngineOperation,
  EngineOutcome,
  EvaluationEnv,
  ExplainFieldOptions,
  FieldRef,
  FormBlocker,
  FormFieldState,
  IdFactory,
  LastPass,
  LayoutNodeView,
  SessionRefusal,
  SubmissionExportResult,
  SubmissionProjectionOptions,
  SubmissionRowIdentity,
  ValueState,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { FieldError } from './field-error.js';
import type { FieldProps, PublishedFieldProps } from './field-props.js';
import { bindingKey, bindingRef } from './store/bindings.js';
import type { BindingWriters, DisplayOptions, MaskedDisplay } from './store/derive.js';
import { sameFieldErrors } from './store/derive.js';
import { fieldFacts, fieldFactsOf, validateInitialValues } from './store/fields.js';
import type { FieldFacts } from './store/fields.js';
import { bindingErrors } from './store/errors.js';
import { buildFormSummary, sameFormSummary } from './store/form-channel.js';
import type { FormSummary } from './store/form-channel.js';
import type { MissingMessageArgumentHandler } from './store/messages.js';
import { deriveFormWarnings, sameFormWarnings } from './store/warnings.js';
import type { FormWarning } from './store/warnings.js';
import { DEFAULT_POLICY, errorKey, incompleteRulesOf, sameIdSet } from './store/visibility.js';
import type { BindingVisibility } from './store/visibility.js';
import { isWireArray } from './store/wire-value.js';
import type { FormStoreConfig, FormStoreOverrides, SessionInputs } from './store/inputs.js';
import {
  evaluationInputOf,
  resolveSessionInputs,
  sameInputs,
  sameOverrides,
} from './store/inputs.js';
import { gateViewOf, sameGateView } from './store/gates.js';
import type { GateView } from './store/gates.js';
import { ArrayBindings, ArrayWriters } from './store/array-bindings.js';
import type { FieldArrayControls, FieldArrayView } from './store/array-bindings.js';
import { foldRowTransitions, rowKeysIn, sealedArrayIds } from './store/row-renames.js';
import type { ArrayDeclaration, RowRename, RowTransitions } from './store/row-renames.js';
import {
  findLayoutNode,
  findLayoutSection,
  layoutSliceOf,
  sameLayoutSlice,
  sameLayoutViews,
} from './store/layout.js';
import type { LayoutSlice } from './store/layout.js';
import { createFormStateIndex, fieldsByIdOf } from './store/form-state-index.js';
import type { FormStateIndex } from './store/form-state-index.js';
import { createOptionLifecycle } from './store/option-lifecycle.js';
import type { OptionLifecycle } from './store/option-lifecycle.js';
import { optionPageKey, OptionPages } from './store/option-pages.js';
import type { OptionBasis, OptionControls, OptionPageState } from './store/option-pages.js';
import { ArraySubscriptions, FieldSubscriptions } from './store/publish.js';
import type { PublishTrace } from './store/publish.js';
import {
  editedBinding,
  isStructuralOperation,
  isUserEdit,
  offersAlternatives,
  userWriteRefs,
} from './store/proposals.js';
import type { Proposal, ProposalRefusal, WriteProposal } from './store/proposals.js';
import { FieldSnapshots, ValueSnapshots } from './store/snapshots.js';
import { heldValuesOf, SessionView } from './store/view.js';
import { declarationFor, itemDeclarationFor, RowBound, writeRefusalError } from './store/writes.js';
import { compiledPresentation, previewPresentation, sessionSourceOf } from './session-source.js';
import type { SessionMount, SessionPresentation, SessionSource } from './session-source.js';
import type {
  SessionCandidate,
  SessionCandidateDelta,
  SessionEngine,
  SessionExplanation,
  SessionFormState,
  SessionReport,
} from './session-engine.js';
import type { PreviewFormSource } from './preview.js';
import type { ValueDisplay } from './render/value-text.js';

export type { FieldProps, PublishedFieldProps } from './field-props.js';
export type { FormSummary } from './store/form-channel.js';
export type { PublishTrace } from './store/publish.js';
export type { Proposal, ProposalRefusal, WriteProposal } from './store/proposals.js';

/**
 * The state one render derived before anything is committed: the session it derived, the inputs
 * and display it is rendering with, the raw overrides whose ownership it carries, and the revision
 * that names them.
 *
 * A candidate is never written to by the provider. Committing it adopts the session it holds, and
 * a candidate a discarded render built is simply never committed. The engine it names advances
 * with writes made after the render, which is why `isCurrentCandidate` exists: once committed
 * state has moved on, a control reads the committed session instead.
 */
export interface FormCandidate {
  readonly engine: SessionEngine;
  readonly inputs: SessionInputs;
  readonly overrides: FormStoreOverrides;
  readonly display: DisplayOptions;
  /** The catalogue and chrome this render paints with, which a recompiled mount may replace. */
  readonly presentation: SessionPresentation;
  readonly revision: number;
}

/** The options one submit call states. */
export interface SubmitOptions {
  /**
   * Receives an export refusal instead of the promise rejecting.
   *
   * A valid submit exports the writable projection before it calls `onValid`, and the runtime
   * may refuse that export: a captured signature must not travel without the value it binds.
   * Without this option the refusal rejects the returned promise exactly as a throwing handler
   * does, so a host cannot tell the two apart. Supplying it makes the promise resolve, hands the
   * `AxiomError` here, and leaves `isSubmitSuccessful` false. Only the export is guarded: a
   * throw or rejection from `onValid` or `onInvalid` still rejects, and an error thrown here
   * propagates.
   */
  readonly onExportRefused?: ((error: AxiomError) => void) | undefined;
}

/** The imperative surface a form handle exposes, one stable object per session. */
export interface FormHandle {
  /**
   * Submits the form: validates committed state and either exports or reports.
   *
   * A call already in flight is returned to the second caller rather than posted twice: two
   * `handleSubmit` calls before the first settles share one promise, one `onValid` run and the
   * options of the call that started it.
   * A valid submit exports the writable projection (exactly the values the principal may
   * write, which is the body the accept door expects) and hands it to `onValid`; an invalid
   * one touches only the bindings that block, and reports them to `onInvalid`. Either way
   * `isSubmitting` is cleared when the call settles, unless the provider has unmounted.
   *
   * The two failure lists divide the work: `errors` holds the binding-linked failures a
   * control paints (a rule failure, a missing required value, a cardinality refusal, an
   * invalid option), while `blockers` is the complete readiness answer and the only place a
   * gate item appears. Render `blockers` for completeness and `errors` for binding-linked UI.
   *
   * Every attempted submit states its refused verdict in the summary, and a valid one that
   * reaches `onValid` retires that statement, whichever refusal came before it.
   */
  handleSubmit(
    onValid: (values: WireRecord) => void | Promise<void>,
    onInvalid?:
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => void)
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => Promise<void>),
    options?: SubmitOptions,
  ): Promise<void>;
  /**
   * The submit function as an event handler.
   *
   * @deprecated Bind the promise `handleSubmit` returns instead: `void
   * form.handleSubmit(onValid, onInvalid)` in a handler, or `await` it. This alias keeps the
   * previous thunk shape working for existing consumers.
   */
  submitHandler(
    onValid: (values: WireRecord) => void | Promise<void>,
    onInvalid?:
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => void)
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => Promise<void>),
    options?: SubmitOptions,
  ): () => Promise<void>;
  /** Re-baselines the session from `values`, or from the record it opened with. */
  reset(values?: Readonly<Record<string, WireValue>>): void;
  /**
   * The `onHide: "exclude"` projection of committed state.
   *
   * A host that must *decide* whether to submit reads `getState().verdict` (or calls the
   * runtime's `submissionVerdict`) — one answer that folds the report, the gate and readiness.
   * The default projection is the record this server would store, `read_only` values included.
   * The body a client sends is `exportSubmission({ writableOnly: true })`: exactly the values
   * the principal may write, because a non-writable binding is the server's record rather than
   * the client's claim. `handleSubmit` hands its callback that writable projection.
   *
   * A bad wire value still reaches the runtime as a throw because the session validated it at
   * open, so there is no second failure surface here for a value the caller never supplied.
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
   * The committed record as this session holds it — React Hook Form's `getValues`.
   *
   * It is the host's own client state, copied, not a disclosure channel: the values are the ones
   * the host supplied or the user wrote, and access is consistency rather than confidentiality
   * (`[ACCESS-7.1.1]`). A draft is persisted from here, so it carries values the submission
   * projection deliberately excludes — a `hidden` field, a `write_only` value the session wrote,
   * a value in a `signature_ref`. Use `exportSubmission()` for the projection to send.
   */
  getValues(): Readonly<Record<string, WireValue>>;
  /**
   * Returns a defensive copy of the current committed session's assigned-row identity manifest,
   * keyed by array `fieldId`. The record is `{}` when no assigned arrays are declared,
   * `{ [fieldId]: [] }` for a reconciled empty assigned array, and an assigned array whose
   * identity is unreconciled (for example, populated rows whose entry was omitted from a supplied
   * `rowManifest`) is absent from the returned record.
   *
   * Without `{ writableOnly: true }`, this is session persistence bookkeeping for the host, like
   * `getValues()`, not an access-filtered or disclosure-filtered control view: a `hidden` or
   * `masked` assigned array, or a `write_only` value the session wrote, retains its ids so a full
   * draft saved from `getValues()` and `getRowManifest()` resumes cleanly through `rowManifest`.
   *
   * With `{ writableOnly: true }`, the manifest is projected by the same single walk as
   * `exportSubmission({ writableOnly: true })` so every entry aligns 1:1 with the exported
   * writable rows.
   *
   * Do not use the unfiltered manifest to render row counts or diagnostics for withheld
   * containers.
   */
  getRowManifest(options?: {
    readonly writableOnly?: boolean | undefined;
  }): Readonly<Record<string, readonly string[]>>;
  /**
   * Returns the committed session's export-aligned row identity, keyed by array `fieldId`.
   *
   * It describes exactly the rows `exportSubmission()` carries: an assigned array states the ids
   * of its exported rows, and a natural-key array states each exported row's own key (a `key`
   * where policy permits stating it, `withheld` where `[ACCESS-1.3.4]` forbids it, or
   * `unresolved` where no unique key can be named). An array the projection withholds, clears,
   * omits as non-writable, or exports with no row identity of its own is absent.
   *
   * Unlike `getRowManifest()`, this is the export-aligned view rather than host persistence
   * bookkeeping: use it to synchronize rows of a `writableOnly` body, and `getRowManifest()` to
   * persist and replay a draft's assigned ids. Each call runs a full submission projection walk
   * over committed state, so prefer reading it at export or synchronization boundaries rather
   * than on every render or tick.
   */
  getRowIdentity(options?: SubmissionProjectionOptions): SubmissionRowIdentity;
  /** The engine's identity-stable per-binding snapshot, selected rather than rebuilt. */
  getField(fieldId: string, rowKey?: string | number): EngineFieldState;
  /** The form-level summary committed state currently states. */
  getState(): FormSummary;
  /**
   * The committed engine's report: every rule decision, diagnostic and record-scoped result of
   * the state the session holds.
   *
   * This is the read-only door. It seals the report at most once per committed state and
   * mutates nothing: no proposal is staged, no publish is made and no counter moves, so a host
   * inspecting rule details (a `severity: 'warn'` rule attached to no field, a computed value's
   * diagnostics) asks here rather than staging an empty change set through `propose`.
   *
   * A compiled session states the runtime's whole report. A preview states the same facts with
   * neither `reportHash` nor `behaviorHash`: a draft has no build to name, and stating either
   * would hand a host a deployment answer for a document that has not shipped.
   */
  getReport(): SessionReport;
  batch(operations: readonly EngineOperation[]): EngineOutcome;
  /**
   * Derives the state a change set would commit, and what applying it would move, committing
   * nothing. It is the confirmation door: read `delta` to show the effect, then hand the
   * proposal to `applyProposal` or drop it with `discardProposal`.
   */
  propose(operations: readonly EngineOperation[]): Proposal | SessionRefusal;
  /**
   * Commits the exact state a proposal derived.
   *
   * The apply is the keystroke's own: one evaluation, one report, one publish, and the user-write
   * provenance and dirty and touched marks a control's write records. The candidate is committed
   * as the host was shown it, so an assigned row keeps the key the preview minted. A session
   * input the candidate carries (`context`, `env`, `access`) is kept in step with the engine's
   * committed answer, so a later re-open replays the accepted input instead of the one it
   * replaced.
   *
   * A session holds one pending proposal. A staged proposal whose `sequence` is not the latest is
   * refused with `PROPOSAL_SUPERSEDED` and writes nothing, and so is a proposal whose
   * confirmation was declined; an engine refusal (a stale basis) is returned as it always was.
   */
  applyProposal(proposal: Proposal): EngineOutcome | ProposalRefusal;
  /**
   * Writes nothing and repaints.
   *
   * Declining a change set commits nothing to the engine, records no dirty or touched mark and
   * leaves the draft as it was. The store publishes, so a control that showed the declined write
   * in its own state paints its committed value again. Declining the pending proposal clears it
   * and makes it no longer committable; declining an older one leaves the pending proposal in
   * place.
   */
  discardProposal(proposal: Proposal): void;
  setValue(fieldId: string, value: WireValue, rowKey?: string | number): EngineOutcome;
  setNull(fieldId: string, rowKey?: string | number): EngineOutcome;
  removeValue(fieldId: string, rowKey?: string | number): EngineOutcome;
  setContext(root: string, value: WireValue): EngineOutcome;
  setEnv(env: EvaluationEnv): EngineOutcome;
  setAccess(overlay: AccessOverlay): void;
  explainField(
    fieldId: string,
    rowKey?: string | number,
    options?: ExplainFieldOptions,
  ): SessionExplanation;
  inspectFieldDeps(fieldId: string): EngineFieldDeps;
}

interface Session {
  readonly engine: SessionEngine;
  readonly inputs: SessionInputs;
  readonly display: DisplayOptions;
  readonly presentation: SessionPresentation;
  readonly candidate: FormCandidate;
}

/** What one churned list may ask a store to count: the live entries of each per-binding cache. */
export interface RetainedBindings {
  readonly snapshots: number;
  readonly values: number;
  readonly writers: number;
  /** The non-throwing writers a control's `trySetValue` family is drawn from. */
  readonly attemptWriters: number;
  readonly views: number;
  readonly rowRefs: number;
  /** Bindings recorded as touched, and as written, for the session's dirty/touched answer. */
  readonly touched: number;
  readonly changed: number;
  readonly written: number;
}

/** The non-throwing write callbacks one binding's control is handed. */
interface TryBindingWriters {
  readonly trySetValue: (value: WireValue) => EngineOutcome;
  readonly trySetNull: () => EngineOutcome;
  readonly tryRemoveValue: () => EngineOutcome;
}

/**
 * One attempted user write: the engine outcome, and the boundary parse diagnostic when one
 * refused it.
 *
 * The cause rides along so the throwing door raises the same error it always did; the
 * non-throwing door returns the outcome alone.
 */
interface AttemptedWrite {
  readonly outcome: EngineOutcome;
  readonly cause?: unknown;
  /** Set when the session staged the write for confirmation instead of committing it. */
  readonly staged?: true;
}

/**
 * One committed change set, and where the bindings its caller named ended up.
 *
 * `userWrites` is aligned with the references the caller passed, one entry each: an in-place edit
 * of a row's natural key moves the binding the write was issued for, and a row the batch removed
 * leaves no binding to record against.
 */
interface CommittedWrite {
  readonly outcome: EngineOutcome;
  readonly userWrites: readonly (FieldRef | undefined)[];
  /** The value each user write started from, aligned with `userWrites`. */
  readonly before: readonly (ValueState | undefined)[];
  /** Whether the session staged the write for confirmation instead of committing it. */
  readonly staged: boolean;
}
interface SummaryCache {
  readonly form: SessionFormState;
  readonly submitCount: number;
  readonly isSubmitting: boolean;
  /** Whether the last settled submission called `onValid` and it returned without throwing. */
  readonly submitSucceeded: boolean;
  /** Whether the session is announcing a refused submit, and how many it has stated. */
  readonly verdictStated: boolean;
  readonly verdictSequence: number;
  readonly epoch: number;
  readonly pendingProposal: WriteProposal | undefined;
  readonly summary: FormSummary;
}

/** One binding's memoised visibility answer and the facts it was derived from. */
interface VisibilityEntry {
  readonly state: EngineFieldState;
  readonly incompleteRules: ReadonlySet<string>;
  readonly revealedErrors: ReadonlySet<string>;
  readonly visibility: BindingVisibility;
}

/**
 * The form session a provider owns: one artifact or draft, one engine in force, and the
 * React-side facts the engine does not keep.
 *
 * The engine owns values, access, row identity, the incremental pass, the derived field state
 * and the submission projection. This class is the session shell: it derives candidate views
 * without mutating committed state, keeps each binding's published props identity stable, holds
 * `touched`/`dirty`/`submitCount` — the facts a session has and a record does not — and
 * publishes only what changed. It owns no fact index, no derivation and no write rule of its
 * own (`[ENGINE-7.1.2]`, `[ENGINE-5.1.3]`).
 *
 * It opens over a `SessionSource`, not an artifact, so a compiled form and an opaque preview run
 * this one implementation: the source answers the four facts the shell would otherwise read from
 * a `CompiledSchema` (declarations, message catalogue, chrome, engine door) and withholds the
 * artifact from a preview entirely.
 */
export class FormStore {
  /** The artifact or draft every derivation reads, and the one engine door a session opens. */
  readonly source: SessionSource;
  private readonly facts: ReadonlyMap<string, FieldFacts>;
  /** Every array the artifact declares, so a whole-value write knows which rows it sealed. */
  private readonly arrayDeclarations: readonly ArrayDeclaration[];
  /** Each array's member fields, so one moved row's facts are reached without walking the artifact. */
  private readonly membersByArray: ReadonlyMap<string, readonly string[]>;
  /** Every rule's declared reads, from the source: an artifact's inspection, or a draft's own. */
  private readonly ruleReads: ReadonlyMap<string, readonly FieldRef[]>;
  private readonly initialValues: Readonly<Record<string, WireValue>>;
  private readonly idFactory: IdFactory | undefined;
  private readonly subscriptions = new FieldSubscriptions();
  private readonly visibilitySubscriptions = new FieldSubscriptions();
  /** Last published effective visibility per subscribed binding key, so only flips notify. */
  private readonly publishedVisible = new Map<string, boolean>();
  private readonly formSubscriptions = new Set<() => void>();
  private readonly warningSubscriptions = new Set<() => void>();
  private readonly snapshots = new FieldSnapshots();
  private readonly watched = new ValueSnapshots();
  private readonly writers = new RowBound<BindingWriters>();
  private readonly arrays = new ArrayBindings();
  private readonly arraySubscriptions = new ArraySubscriptions();
  private readonly arrayWriters = new ArrayWriters();
  private readonly optionPages: OptionPages;
  private readonly optionLifecycle: OptionLifecycle;
  /**
   * The last chrome pass one committed state and one presentation evaluated.
   *
   * Two identities, not one: a locale switch keeps the engine and its derived state while it
   * replaces the words and the layout apology, so a cache keyed by the form alone would repaint
   * the chrome in the language the session just stopped showing.
   */
  private layoutCache:
    | {
        readonly form: SessionFormState;
        readonly presentation: SessionPresentation;
        readonly views: readonly LayoutNodeView[];
      }
    | undefined;
  /** The declaration index shared by reads of one form, keyed by that form's identity. */
  private fieldIndex:
    | { readonly form: SessionFormState; readonly byId: ReadonlyMap<string, FormFieldState> }
    | undefined;
  /**
   * One slice per layout node and section id, per presentation the session has painted with.
   *
   * The keys are artifact identifiers, so the map is bounded by the artifact's chrome rather than
   * by a session; the group is the one presentation whose words those slices state, so a locale
   * switch starts a fresh group instead of reusing text the session no longer shows.
   */
  private sliceMemo: {
    readonly presentation: SessionPresentation;
    readonly slices: Map<string, LayoutSlice>;
  };
  /** One view per declared gate id: bounded by the artifact, like `sliceMemo`. */
  private readonly gateMemo = new Map<string, GateView>();
  private readonly layoutSubscriptions = new Set<() => void>();
  private readonly view = new SessionView();
  /** One structurally-shared visibility answer per binding, so unchanged facts keep its identity. */
  private readonly visibilityMemo = new Map<string, VisibilityEntry>();
  /** The non-throwing write callbacks of each binding, built beside `writers` so both stay stable. */
  private readonly attemptWriters = new RowBound<TryBindingWriters>();
  /**
   * The published props of each base snapshot, keyed by the snapshot they extend.
   *
   * Entries die with their base keys once the snapshot cache drops them, so neither a retire
   * nor a reset clears this: a candidate read and a committed read keep their own extension
   * without evicting one another.
   */
  private readonly publishedPropsMemo = new WeakMap<FieldProps, PublishedFieldProps>();
  /** The last paint list each binding stated, reused while the same failures hold. */
  private readonly announceMemo = new Map<string, readonly FieldError[]>();
  private session: Session;
  /** The presentation derived for one mount object, so a repeated render reuses its identity. */
  private presentationMemo:
    | {
        readonly mount: CompiledSchema | PreviewFormSource;
        readonly presentation: SessionPresentation;
      }
    | undefined;
  private previewed: FormCandidate | undefined;
  /** The unresolved inputs `previewed` was derived from, so StrictMode replays reuse it. */
  private previewedBaseInputs: SessionInputs | undefined;
  /**
   * Whether committed state has moved without a publish delivering it.
   *
   * A provider adopts a render's candidate in the insertion phase, where notifying a subscriber
   * is not allowed, and delivers the change at the layout boundary. A publish a control raised in
   * between derives every channel from the same committed state, so it delivers the change too.
   * `markChanged()` records this publish debt for `flushPendingPublish()` unless the caller
   * publishes immediately; `pendingPublish` stays separate from `snapshotEpoch` because
   * repaint-only updates (`blur`, submit bookkeeping) advance the epoch without owing a
   * committed-state publish.
   */
  private pendingPublish = false;
  /** Monotonic counter incremented on every committed engine mutation for shadow-proposal staleness. */
  private committedEngineMutation = 0;
  private hostOverrides: FormStoreOverrides;
  private imperativeOverlay: AccessOverlay | undefined;
  /** Inputs an event handler installed, which stay in force while the props name none. */
  private imperativeContext: Readonly<Record<string, unknown>> | undefined;
  private imperativeEnv: EvaluationEnv | undefined;
  private submitCount = 0;
  private isSubmitting = false;
  /** Whether the last settled submission reached `onValid` and it returned without throwing. */
  private submitSucceeded = false;
  /** Whether a refused submit is still being announced, and the monotonic count behind it. */
  private verdictStated = false;
  private verdictSequence = 0;
  /** High-water mark of refused-verdict sequences already claimed by a live region; survives reset. */
  private claimedVerdictSequence = 0;
  private inFlight: Promise<void> | null = null;
  private mounted = true;
  private published: FormSummary | undefined;
  private publishedWarnings: readonly FormWarning[] | undefined;
  private warningsCache:
    | {
        readonly form: SessionFormState;
        readonly presentation: SessionPresentation;
        readonly warnings: readonly FormWarning[];
      }
    | undefined;
  private candidateWarningsCache:
    | {
        readonly owner: FormCandidate;
        readonly form: SessionFormState;
        readonly presentation: SessionPresentation;
        readonly warnings: readonly FormWarning[];
      }
    | undefined;
  private summary: SummaryCache | undefined;
  private candidateSummary:
    | { readonly owner: FormCandidate; readonly cache: SummaryCache }
    | undefined;
  private trace: PublishTrace = {
    bindings: [],
    arrays: [],
    ruleEvaluations: {},
    recordChanged: false,
  };
  /** Sticky O(1) dirty flag set when committed record values, rows, or a session reset change. */
  private recordDirty = false;
  private reportedPass: LastPass | undefined;
  private publishListener: ((trace: PublishTrace, handle: FormHandle) => void) | undefined;
  /**
   * The host's staged-write interceptor, when it installed one.
   *
   * It is present exactly when `FormProvider` was given `onWriteProposed`: a session with no
   * interceptor hands every write straight to the engine, so a form that stages nothing pays
   * nothing for the feature.
   */
  private writeInterceptor: ((proposal: WriteProposal) => void) | undefined;
  /**
   * The one staged write the host is confirming, and the order that says which is newest.
   *
   * A session stages at most one write: a newer qualifying write replaces the pending one, so a
   * host never holds two proposals it could apply in either order. `nextProposalSequence` keeps
   * counting after a proposal is cleared, so an older staged proposal is still refused once the
   * newer one has been applied.
   */
  private pendingProposal: WriteProposal | undefined;
  private nextProposalSequence = 0;
  /**
   * The candidates a host declined while they were the pending confirmation.
   *
   * Cleared pending state alone cannot answer "was this write cancelled": the engine still holds
   * the derived candidate, so a sequence that outlived its confirmation would otherwise look
   * committable. A declined candidate is never applied, and the weak set lets it go with the
   * proposal the host stopped holding.
   */
  private readonly declinedCandidates = new WeakSet<SessionCandidate>();
  /**
   * The high-level user writes behind a staged candidate.
   *
   * Replacing an assigned array becomes remove/append operations, but its direct control write
   * marks the container. The candidate key carries that fact through a reconstructed public
   * wrapper without letting wrapper metadata describe a different change set.
   */
  private readonly proposalUserWrites = new WeakMap<SessionCandidate, readonly FieldRef[]>();
  /**
   * The bindings the user has written in this session, by binding key.
   *
   * The engine reports one reference per written binding but not who wrote it, so a host claim
   * and a user's own write look alike there. This is the provenance: a host claim the user never
   * wrote is dropped with the prop that declared it, and one the user did write is replayed —
   * subtracting it would blank the control the user is typing in.
   */
  private readonly userWrites = new Set<string>();
  /** The addressable-row index, memoised by the committed form object `publish` saw. */
  private rowIndex:
    | { readonly form: SessionFormState; readonly rows: ReadonlyMap<string, ReadonlySet<string>> }
    | undefined;
  /** The view identity a summary is keyed to; a write, blur or submit advances it. */
  private snapshotEpoch = 0;
  private nextRevision = 0;
  private formHandle: FormHandle | undefined;
  /**
   * The prefix every element id this session emits begins with.
   *
   * Settled once, when the session opens: `FormProvider` passes the host's `idPrefix` or the
   * `useId()` one it minted for this mount. It is not a display option a host flips mid-session —
   * re-keying every control's id under a rendered label helps no one — so it lives on the store
   * and every display the store derives carries it.
   */
  readonly idPrefix: string;

  constructor(config: FormStoreConfig, idPrefix: string) {
    this.idPrefix = idPrefix;
    this.source = sessionSourceOf(config);
    // One derivation for the opening, memoised for the mount it names: the first render hands
    // back this same presentation, so the session adopts nothing and publishes nothing until the
    // host actually recompiles its draft.
    const presentation = this.presentationOf(config);
    this.sliceMemo = { presentation, slices: new Map() };
    this.facts = fieldFacts(this.source.fields);
    this.arrayDeclarations = arrayDeclarationsOf(this.facts);
    this.membersByArray = membersByArrayOf(this.facts);
    this.ruleReads = this.source.ruleReads;
    this.hostOverrides = config;
    this.optionPages = new OptionPages(
      config.optionSources ?? {},
      config.cancellation ?? createCancellationPort,
      config.defer,
    );
    this.optionLifecycle = createOptionLifecycle({
      schemaId: this.source.schemaId,
      facts: this.facts,
      optionPages: this.optionPages,
      openEngine: (nextInputs, values, sessionWrites, identity) =>
        this.open(nextInputs, values, sessionWrites, identity),
    });
    // A loaded page is a derivation input: the field's eligibility is read from it, so a page
    // list that changed re-derives committed state before this publish tells anyone.
    this.optionPages.subscribe(() => {
      this.optionDomainChanged();
    });
    const inputs = this.effective(config);
    // Every value entering the store is read through the wire contract once, so a control
    // always holds a canonical, private copy of what the host supplied.
    this.initialValues = validateInitialValues(this.facts, config.initialValues);
    this.idFactory = config.idFactory;
    const engine = this.open(inputs, this.initialValues, inputs.sessionWrites, config.rowManifest);
    this.session = this.newSession(engine, inputs, this.defaultDisplay(), presentation, config);
    this.captureBaseline(engine);
  }

  /**
   * The catalogue, chrome and rule targets the session one candidate states.
   *
   * A render passes the candidate it derived, so the words it paints are the ones that render
   * committed to: the candidate's before the commit adopts it, and committed state's once it has.
   * Anchoring the read on the candidate, the way `layoutViews` and the field readers already do,
   * keeps a render React discarded from lending its presentation to a later commit.
   */
  presentationFor(candidate: FormCandidate | undefined): SessionPresentation {
    return this.sessionFor(candidate).presentation;
  }

  /** The published per-binding props of committed state. */
  getFieldProps(fieldId: string, rowKey?: string | number): PublishedFieldProps {
    return this.propsOf(this.session, fieldId, rowKey);
  }

  /** The per-binding props as one candidate derived them, for the render reading it. */
  getCandidateFieldProps(
    candidate: FormCandidate,
    fieldId: string,
    rowKey?: string | number,
  ): PublishedFieldProps {
    return this.propsOf(this.sessionOf(candidate), fieldId, rowKey);
  }

  /** The engine's identity-stable value state of one binding, as committed. */
  getValueState(fieldId: string, rowKey?: string | number): ValueState {
    return this.valueStateOf(this.session, fieldId, rowKey);
  }

  /** The value state as one candidate derived it. */
  getCandidateValueState(
    candidate: FormCandidate,
    fieldId: string,
    rowKey?: string | number,
  ): ValueState {
    return this.valueStateOf(this.sessionOf(candidate), fieldId, rowKey);
  }

  /** Whether one binding is effectively visible on screen, as committed. */
  getFieldVisible(fieldId: string, rowKey?: string | number): boolean {
    return this.visibleOf(this.session, fieldId, rowKey);
  }

  /** Whether one binding is effectively visible as one candidate derived it. */
  getCandidateFieldVisible(
    candidate: FormCandidate,
    fieldId: string,
    rowKey?: string | number,
  ): boolean {
    return this.visibleOf(this.sessionOf(candidate), fieldId, rowKey);
  }

  /**
   * Registers `listener` for visibility changes on one binding; the returned release is idempotent.
   *
   * Listeners are notified only when the binding's effective visibility flips, so container
   * wrappers do not re-render on child value edits. `reset()` clears the visibility baseline so
   * subscribers re-sync once on the first publish after a reset.
   */
  subscribeFieldVisible(
    fieldId: string,
    rowKey: string | number | undefined,
    listener: () => void,
  ): () => void {
    const ref = bindingRef(fieldId, rowKey);
    fieldFactsOf(this.facts, ref.fieldId, ref.rowKey, this.source.schemaId);
    const key = bindingKey(ref.fieldId, ref.rowKey);
    const release = this.visibilitySubscriptions.subscribe(ref, listener);
    if (!this.publishedVisible.has(key)) {
      this.publishedVisible.set(key, this.visibleOf(this.session, ref.fieldId, ref.rowKey));
    }
    return (): void => {
      release();
      if (this.visibilitySubscriptions.count(ref) === 0) {
        this.publishedVisible.delete(key);
      }
    };
  }

  /** The form-level summary of committed state. */
  getFormSummary(): FormSummary {
    return this.summaryOf(this.session);
  }

  /**
   * The host display port the session a render derived was opened with.
   *
   * A candidate carries the display its own render stated, so a consumer asking while that
   * render is on screen reads the live prop rather than the one the last commit adopted.
   */
  getCandidateValueDisplay(candidate: FormCandidate): ValueDisplay | undefined {
    return this.sessionOf(candidate).display.valueDisplay;
  }

  /** The missing-argument fallback handler the session a render derived was opened with. */
  getCandidateMissingArgumentHandler(
    candidate: FormCandidate,
  ): MissingMessageArgumentHandler | undefined {
    return this.sessionOf(candidate).display.onMissingArgument;
  }

  /** The visible non-blocking warnings of committed state, read without sealing the report. */
  getWarnings(): readonly FormWarning[] {
    return this.warningsOf(this.session);
  }

  /** The visible non-blocking warnings as one candidate derived them, without sealing. */
  getCandidateWarnings(candidate: FormCandidate): readonly FormWarning[] {
    return this.warningsOf(this.sessionOf(candidate));
  }

  /** Registers `listener` on the change-only warnings channel; the returned release is idempotent. */
  subscribeWarnings(listener: () => void): () => void {
    if (this.warningSubscriptions.size === 0 && this.publishedWarnings === undefined) {
      this.publishedWarnings = this.warningsOf(this.session);
    }
    this.warningSubscriptions.add(listener);
    return (): void => {
      this.warningSubscriptions.delete(listener);
    };
  }

  /**
   * Claims one refused-verdict announcement sequence for a live region.
   *
   * Returns `true` exactly once per monotonic sequence higher than every sequence claimed so far,
   * advancing the high-water mark without publishing. Survives `reset()`, matching `verdictSequence`.
   */
  claimVerdictAnnouncement(sequence: number): boolean {
    if (!Number.isSafeInteger(sequence) || sequence <= this.claimedVerdictSequence) return false;
    this.claimedVerdictSequence = sequence;
    return true;
  }

  /** The form-level summary as one candidate derived it. */
  getCandidateFormSummary(candidate: FormCandidate): FormSummary {
    return this.summaryOf(this.sessionOf(candidate));
  }

  /** Registers `listener` for one field's binding; the returned release is idempotent. */
  subscribe(fieldId: string, listener: () => void): () => void;
  /**
   * Registers `listener` for one binding — the field, or one row of it — refusing a reference
   * the artifact cannot bind rather than notifying a listener that can never read.
   */
  subscribe(fieldId: string, rowKey: string | number | undefined, listener: () => void): () => void;
  subscribe(
    fieldId: string,
    rowKey: string | number | undefined | (() => void),
    listener?: () => void,
  ): () => void {
    const ref =
      typeof rowKey === 'function' ? bindingRef(fieldId, undefined) : bindingRef(fieldId, rowKey);
    fieldFactsOf(this.facts, ref.fieldId, ref.rowKey, this.source.schemaId);
    const notify = typeof rowKey === 'function' ? rowKey : listener;
    if (notify === undefined) throw new Error('a subscription needs a listener');
    return this.subscriptions.subscribe(ref, notify);
  }

  /** Registers `listener` on the form channel; the returned release is idempotent. */
  subscribeForm(listener: () => void): () => void {
    this.formSubscriptions.add(listener);
    return (): void => {
      this.formSubscriptions.delete(listener);
    };
  }

  /** How many listeners one binding currently has, so a leak can be counted rather than assumed. */
  subscriptionCount(fieldId: string, rowKey?: string | number): number {
    return this.subscriptions.count(bindingRef(fieldId, rowKey));
  }

  /**
   * How many live entries each per-binding cache retains.
   *
   * A test seam, like `subscriptionCount`, and not part of the package entry: a list that
   * appends and removes rows has to be able to count what a removed row left behind instead of
   * trusting that the caches let go of it.
   */
  retainedBindings(): RetainedBindings {
    return {
      snapshots: this.snapshots.retained(),
      values: this.watched.retained(),
      writers: this.writers.retained(),
      attemptWriters: this.attemptWriters.retained(),
      views: this.view.retained(),
      rowRefs: this.arrays.retainedRows(),
      touched: this.view.touchedCount(),
      changed: this.view.changedCount(),
      written: this.userWrites.size,
    };
  }

  /**
   * Whether the artifact declares a field with this id.
   *
   * A read of the declaration, not of the record: an unmounted row and a withheld value are
   * still declared. The untyped `useField` door reads it for its development guard, so a
   * declared id where a row key belongs names the typed door instead of failing later.
   */
  declaresField(fieldId: string): boolean {
    return this.facts.has(fieldId);
  }

  /**
   * Whether the artifact holds rows under this field: an array container, or a member whose
   * value exists once per row.
   */
  declaresRows(fieldId: string): boolean {
    const facts = this.facts.get(fieldId);
    if (facts === undefined) return false;
    return facts.field.primitive === 'array' || facts.arrayContainerId !== undefined;
  }

  /**
   * Derives the session state a render with these inputs would read, without assigning any
   * committed state. The same inputs, raw overrides, display and presentation return the same
   * candidate, so an unchanged render neither re-evaluates nor replaces a snapshot.
   *
   * `mount` names the artifact or draft handle this render is under. `SessionProvider` refuses it
   * before calling here unless its behaviour is the session's, so the only thing a different mount
   * contributes is its presentation: a draft recompiled for another locale repaints the session
   * without replacing the engine, which keeps the values, the wizard step and the assigned row
   * keys. Adopting the candidate at commit is what makes the new words reach the next render.
   */
  preview(
    overrides: FormStoreOverrides,
    display?: DisplayOptions,
    mount?: SessionMount,
  ): FormCandidate {
    const baseInputs = this.effective(overrides);
    const shown = display ?? this.session.display;
    const painted = mount === undefined ? this.session.presentation : this.presentationOf(mount);
    if (
      this.previewed !== undefined &&
      this.previewedBaseInputs !== undefined &&
      this.samePreviewedView(
        this.previewed,
        this.previewedBaseInputs,
        baseInputs,
        shown,
        painted,
        overrides,
      )
    ) {
      return this.previewed;
    }
    if (
      sameInputs(baseInputs, this.session.inputs) &&
      sameDisplay(shown, this.session.display) &&
      painted === this.session.presentation &&
      sameOverrides(this.session.candidate.overrides, overrides)
    ) {
      this.previewed = this.session.candidate;
      this.previewedBaseInputs = baseInputs;
      return this.session.candidate;
    }
    // A display-only or presentation-only change reuses the session the store already holds:
    // neither moves the record, so re-opening the engine would evaluate the whole record again
    // and replay every assigned row id for nothing.
    let engine: SessionEngine;
    let inputs = baseInputs;
    if (sameInputs(baseInputs, this.session.inputs)) {
      engine = this.session.engine;
    } else {
      const opened = this.optionLifecycle.openPreviewEngine(
        baseInputs,
        this.session.engine.values(),
        this.writesFor(baseInputs),
        this.session.engine.rowManifest(),
      );
      engine = opened.engine;
      inputs = opened.inputs;
    }
    const candidate = this.newCandidate(engine, inputs, shown, painted, overrides);
    this.previewed = candidate;
    this.previewedBaseInputs = baseInputs;
    return candidate;
  }

  /**
   * Adopts a candidate a render derived, and nothing else. A candidate that is not the latest
   * preview belongs to a render React superseded or discarded — a Suspense abort, a transition
   * it threw away — so it commits nothing.
   *
   * It answers whether it adopted a *different* view. A commit that changed nothing needs no
   * publish, which is what keeps an unrelated re-render of the provider from re-deriving every
   * subscribed binding.
   */
  commit(candidate: FormCandidate): boolean {
    if (candidate !== this.previewed) return false;
    if (candidate.revision <= this.session.candidate.revision) return false;
    const previousEngine = this.session.engine;
    const previousInputs = this.session.inputs;
    // Only a committed render may change which props an imperative setter must yield to.
    this.hostOverrides = candidate.overrides;
    // A commit that re-opened the engine replaced the state a staged write was derived from, so
    // the confirmation it belonged to no longer names the write this session would take. A
    // display-only commit reuses the engine and leaves the confirmation answerable.
    if (candidate.engine !== previousEngine) {
      this.committedEngineMutation += 1;
      this.retirePending();
    }
    this.snapshots.commit(candidate);
    this.watched.commit(candidate);
    this.arrays.commit(candidate);
    if (this.candidateSummary?.owner === candidate) {
      const cache = this.candidateSummary.cache;
      // A summary derived before a write staged a proposal states no pending proposal; adopting
      // it would hide the confirmation the host must answer. Leave the committed summary unset so
      // the next read rebuilds it from the proposal the session now holds.
      this.summary = cache.pendingProposal === this.pendingProposal ? cache : undefined;
      this.candidateSummary = undefined;
    }
    if (this.candidateWarningsCache?.owner === candidate) {
      this.warningsCache = {
        form: this.candidateWarningsCache.form,
        presentation: this.candidateWarningsCache.presentation,
        warnings: this.candidateWarningsCache.warnings,
      };
      this.candidateWarningsCache = undefined;
    }
    const committedEngine = candidate.engine;
    const committedInputs =
      candidate.engine !== previousEngine
        ? this.optionLifecycle.reconcileCommit(candidate.engine, candidate.inputs)
        : candidate.inputs;
    const changed =
      committedEngine !== previousEngine ||
      !sameInputs(committedInputs, previousInputs) ||
      !sameDisplay(candidate.display, this.session.display) ||
      candidate.presentation !== this.session.presentation;
    // Both chrome caches are keyed by the presentation they state, so a locale switch is a miss
    // rather than a stale hit: the render that derived this candidate already painted through
    // its own presentation, and the next reader finds that entry or rebuilds it.
    this.session = {
      engine: committedEngine,
      inputs: committedInputs,
      display: candidate.display,
      presentation: candidate.presentation,
      candidate,
    };
    if (changed) this.markChanged();
    return changed;
  }

  /**
   * Applies the evaluation inputs the host is rendering with, as the imperative composition of
   * a preview and a commit, for a caller outside a render. A provider renders through `preview`
   * and commits in the insertion phase instead, so a render it abandons leaves the session
   * untouched.
   */
  configure(overrides: FormStoreOverrides): void {
    this.commit(this.preview(overrides));
  }

  /**
   * Tells every subscribed binding whose props object changed, then the form channel if the
   * summary changed. The trace names what this publish delivered and copies the pass counts
   * from the engine's own last-pass trace.
   */
  publish(): void {
    // Cleared before any listener runs, so a commit a listener raises re-entrantly is still
    // pending when this publish returns rather than being swallowed by it.
    this.pendingPublish = false;
    const notifyOptions = this.optionLifecycle.takePendingNotify();
    const recordChanged = this.recordDirty;
    this.recordDirty = false;
    // Sticky reveals are session history, so they are reconciled at the first moment committed
    // state is read as a whole: before any subscriber derives. A binding whose failure is still
    // true keeps its painted key; a binding whose failure was corrected drops it here, which is
    // what lets a later, different failure be judged by the policy afresh.
    this.reconcileReveal();
    // The row index is built from committed state only if a row-keyed binding asks for it, and
    // once per committed form: a form with thirty thousand rows pays one pass over its fields
    // rather than a scan of them per notified binding, and a publish nobody subscribed to a row
    // before pays nothing at all.
    let reachable: ReadonlyMap<string, ReadonlySet<string>> | undefined;
    const reachableRows = (): ReadonlyMap<string, ReadonlySet<string>> =>
      (reachable ??= this.addressableRows());
    const bindings = this.subscriptions.publish((key, ref) => {
      // A removed row's control is still mounted for the commit that removed it, and committed
      // state no longer addresses it. Its registration stays: `useField`'s subscribe callback is
      // stable for one binding, so React never re-registers a mounted control and evicting here
      // would leave it unable to learn that its row came back. A dormant registration costs
      // nothing — it is handed no derivation until it is addressable again, and then this
      // publish notifies it once. The caches it filled are dropped now, so a removed row's props
      // and the value they hold are not retained until the session ends.
      if (!this.addresses(ref, reachableRows)) {
        this.retireBinding(key, ref);
        return false;
      }
      // The previous object has to be read before the derivation replaces it: the cache holds
      // one entry per binding, and a derivation stores the new one. The comparison is on the
      // snapshot layer, which keeps its identity while the binding's state holds; the published
      // extension is a different object by construction and would notify every subscriber.
      const previous = this.snapshots.current(key);
      const facts = fieldFactsOf(this.facts, ref.fieldId, ref.rowKey, this.source.schemaId);
      const state = this.engineStateOf(this.session, ref.fieldId, ref.rowKey);
      return this.snapshotOf(this.session, key, facts, state, ref.fieldId, ref.rowKey) !== previous;
    });
    this.visibilitySubscriptions.publish((key, ref) => {
      const previous = this.publishedVisible.get(key);
      if (!this.addresses(ref, reachableRows)) {
        this.publishedVisible.set(key, false);
        return previous === true;
      }
      const next = this.visibleOf(this.session, ref.fieldId, ref.rowKey);
      this.publishedVisible.set(key, next);
      return previous === undefined || previous !== next;
    });
    const arrays = this.arraySubscriptions.publish((fieldId) => {
      // A committed read returns the view it already holds while the structure holds, so a
      // changed identity is exactly what a list subscriber must be told about.
      const previous = this.arrays.current(fieldId);
      const next = this.arrays.read(
        this.session.candidate,
        true,
        true,
        this.session.engine,
        fieldId,
        this.arrayRowsOf(this.session.engine, fieldId),
      );
      return next !== previous;
    });
    this.publishForm();
    this.publishWarnings();
    for (const listener of [...this.layoutSubscriptions]) listener();
    this.publishOptionBasis();
    // The counts belong to the pass this publish delivered. A publish that ran no pass — a
    // blur, a summary-only change, a reconfigure — reports none rather than repeating the
    // previous write's numbers as though it had evaluated them.
    const pass = this.session.engine.lastPass();
    const fresh = pass !== this.reportedPass;
    this.reportedPass = pass;
    this.trace = {
      bindings,
      arrays,
      ruleEvaluations: fresh ? pass.ruleEvaluations : {},
      recordChanged,
    };
    this.publishListener?.(this.trace, this.handle());
    // Notify option listeners after the session publish so pickers re-render and reload even when
    // the new session kept the same option basis, while `optionDomainChanged()` short-circuits.
    if (notifyOptions) this.optionPages.notifyAll();
  }

  /**
   * Observes every committed-state publish, or clears the observer with `undefined`.
   *
   * A summary-only notification is not a publish: `publishForm` states the changed summary on
   * the form channel alone, so a staged-write confirmation is announced there rather than here.
   */
  observePublishes(
    listener: ((trace: PublishTrace, handle: FormHandle) => void) | undefined,
  ): void {
    this.publishListener = listener;
  }

  /**
   * Delivers the publish committed state still owes, unless a publish already carried it.
   *
   * A provider commits a render's candidate in the insertion phase, where notifying a subscriber
   * is not allowed, so it delivers the change at the layout boundary. A control that wrote from
   * its own layout effect published first, and that publish derived every channel from the same
   * committed state; delivering a second one would only repeat it.
   */
  flushPendingPublish(): void {
    if (!this.pendingPublish) return;
    this.publish();
  }

  /**
   * Installs the staged-write interceptor, or removes it with `undefined`.
   *
   * While one is installed every user write is previewed before it commits: a change set that
   * adds a blocker offering alternatives is staged and reported instead of committed, and the
   * host answers it with `applyProposal` or `discardProposal`. With none installed a write is
   * handed to the engine exactly as before.
   */
  interceptWrites(listener: ((proposal: WriteProposal) => void) | undefined): void {
    this.writeInterceptor = listener;
  }

  /** The engine's counted facts of the last committed pass. */
  lastPass(): LastPass {
    return this.session.engine.lastPass();
  }

  /** The access version committed state was derived under. */
  accessVersion(): number {
    return this.session.engine.lastPass().accessVersion;
  }

  /**
   * The `onHide: "exclude"` submission projection of committed state. It accepts no
   * caller-supplied report, and refuses a signature that would travel without its coverage.
   * `writableOnly` is the body a client sends; the default is the record this process stores.
   */
  exportSubmission(options?: SubmissionProjectionOptions): WireRecord {
    return this.session.engine.exportSubmission(options);
  }

  /**
   * Non-throwing submission projection of committed state, returning the projected `WireRecord`,
   * aligned assigned-row `rowManifest`, export-aligned `rowIdentity`, and deduplicated `withheld`
   * references, or `{ ok: false, refusal }` for any `AxiomError` refusal.
   */
  tryExportSubmission(options?: SubmissionProjectionOptions): SubmissionExportResult {
    return this.session.engine.tryExportSubmission(options);
  }

  /** The committed session's assigned-row manifest, optionally filtered to writable rows. */
  getRowManifest(options?: {
    readonly writableOnly?: boolean | undefined;
  }): Readonly<Record<string, readonly string[]>> {
    return this.session.engine.rowManifest(options);
  }

  /**
   * The committed session's export-aligned row identity, keyed by array `fieldId`. Runs a full
   * submission projection walk over committed state.
   */
  getRowIdentity(options?: SubmissionProjectionOptions): SubmissionRowIdentity {
    return this.session.engine.rowIdentity(options);
  }

  /**
   * Re-baselines the session from `values`, or from the record it opened with.
   *
   * The new record crosses the wire contract, the engine derives its row identity afresh, and
   * the touched set, the dirty baselines, the submit count and every session write are cleared
   * — so a `write_only` value typed before a reset is no longer readable in the new session.
   */
  reset(values?: Readonly<Record<string, WireValue>>): void {
    const next = validateInitialValues(this.facts, values ?? this.initialValues);
    this.optionLifecycle.resetSession();
    const inputs: SessionInputs = {
      ...this.session.inputs,
      sessionWrites: [],
      optionDomains: this.optionLifecycle.domains(),
    };
    const engine = this.open(inputs, next, [], undefined);
    this.session = this.newSession(
      engine,
      inputs,
      this.session.display,
      this.session.presentation,
      this.hostOverrides,
    );
    this.committedEngineMutation += 1;
    this.captureBaseline(engine);
    // A reset is the one retirement path for a session write: the facts that said the user
    // typed a `write_only` value belong to the session that opened before this one.
    this.userWrites.clear();
    this.clearCaches();
    this.submitCount = 0;
    this.isSubmitting = false;
    this.submitSucceeded = false;
    // The record a refusal was about is gone, so the announcement is too. The sequence keeps
    // counting: the next refused submit of the new record must still read as a fresh one.
    this.verdictStated = false;
    this.retirePending();
    this.previewed = undefined;
    this.previewedBaseInputs = undefined;
    this.recordDirty = true;
    this.snapshotChanged();
  }

  /**
   * Drops every cache derived from the session that just ended.
   *
   * `capture()` clears the session facts (baselines, touched, changed, refusals, revealed and
   * per-binding views), but the per-binding props, watched values, writer closures and derived
   * chrome are keyed by binding and would otherwise outlive the reset. A `write_only` value an
   * unread binding still held in `FieldProps.value` is exactly the value `reset()` promises is
   * no longer readable. A binding that is still mounted re-derives on the publish that follows.
   */
  private clearCaches(): void {
    this.snapshots.clear();
    this.watched.clear();
    this.writers.clear();
    this.attemptWriters.clear();
    this.announceMemo.clear();
    this.arrays.clear();
    this.visibilityMemo.clear();
    this.publishedVisible.clear();
    this.sliceMemo.slices.clear();
    this.gateMemo.clear();
    this.layoutCache = undefined;
    this.fieldIndex = undefined;
    this.warningsCache = undefined;
    this.candidateWarningsCache = undefined;
  }

  /** The stable write callback for one binding; the same function on every call. */
  setValueFor(fieldId: string, rowKey?: string | number): (value: WireValue) => void {
    return this.writersOf(fieldId, rowKey).setValue;
  }

  /** The stable blur callback for one binding; the same function on every call. */
  blurFor(fieldId: string, rowKey?: string | number): () => void {
    return this.writersOf(fieldId, rowKey).onBlur;
  }

  /** One array binding's committed structure: its rows in order and its mutation permissions. */
  getArrayView(fieldId: string): FieldArrayView {
    return this.arrayViewOf(this.session, fieldId);
  }

  /** The array structure as one candidate derived it, for the render reading it. */
  getCandidateArrayView(candidate: FormCandidate, fieldId: string): FieldArrayView {
    return this.arrayViewOf(this.sessionOf(candidate), fieldId);
  }

  /** Registers `listener` for one array's structure; the returned release is idempotent. */
  subscribeArray(fieldId: string, listener: () => void): () => void {
    fieldFactsOf(this.facts, fieldId, undefined, this.source.schemaId);
    return this.arraySubscriptions.subscribe(fieldId, listener);
  }

  /** The five structural operations of one array, with stable identities. */
  arrayControls(fieldId: string): FieldArrayControls {
    return this.arrayWriters.for(fieldId, () => {
      const facts = fieldFactsOf(this.facts, fieldId, undefined, this.source.schemaId);
      const declaration = itemDeclarationFor(facts);
      const parse = (value: WireValue): WireValue =>
        toWireValue(value, `$.values.${fieldId}`, declaration);
      return {
        append: (value) =>
          this.structural([{ kind: 'append', fieldId, value: parse(value), origin: 'user' }]),
        insert: (index, value) =>
          this.structural([
            { kind: 'insert', fieldId, index, value: parse(value), origin: 'user' },
          ]),
        remove: (rowKey) =>
          this.structural([{ kind: 'removeRow', fieldId, rowKey, origin: 'user' }]),
        move: (fromIndex, toIndex) => this.moveArray(fieldId, fromIndex, toIndex),
        moveRow: (rowKey, toIndex) =>
          this.structural([{ kind: 'move', fieldId, rowKey, toIndex, origin: 'user' }]),
        replace: (values) => this.replaceArray(fieldId, values),
      };
    });
  }

  /**
   * The basis one option page list is keyed by, `[MODEL-3.1.8]`.
   *
   * The signature is built from the binding, the source, the declared dependencies' current
   * values, the session record date and the access version, so a change to any of them is a
   * different list. A dependency this device may not read makes the basis unreadable and never
   * reaches the loader. The reader's search text is not a member: it narrows the pages of one
   * domain, and the page machine publishes it and owns the request that answers it.
   */
  optionBasis(fieldId: string, rowKey?: string | number): OptionBasis {
    return this.optionLifecycle.basisOf(this.session.engine, this.session.inputs, fieldId, rowKey);
  }

  /**
   * Reconciles retained option entries against the newly committed `(engine, inputs)` state.
   *
   * Fast-paths when no page entries exist. When any entry's basis moved (or its row vanished),
   * aborts its in-flight request and drops its stale evidence in place, re-opens the engine if a
   * loaded domain was evicted and the engine still carried it, and schedules `notifyAll()` after
   * the upcoming `publish()`.
   */
  private reconcileCommittedOptions(isWrite: boolean): void {
    const outcome = this.optionLifecycle.reconcileCommitted(
      this.session.engine,
      this.session.inputs,
    );
    switch (outcome.kind) {
      case 'unchanged':
        return;
      case 'inputs-only':
        this.session = { ...this.session, inputs: outcome.inputs };
        return;
      case 'reopened': {
        const previousPass = this.session.engine.lastPass();
        this.session = this.newSession(
          outcome.engine,
          outcome.inputs,
          this.session.display,
          this.session.presentation,
          this.hostOverrides,
        );
        if (!isWrite && previousPass === this.reportedPass) {
          this.reportedPass = outcome.engine.lastPass();
        }
        return;
      }
      default:
        return assertNever(outcome);
    }
  }

  /** The declared host option `sourceId` for one field, refusing fields with no host source. */
  optionSourceId(fieldId: string, rowKey?: string | number): string {
    return this.optionLifecycle.sourceId(fieldId, rowKey);
  }

  /**
   * The bindings whose changes re-key one option list.
   *
   * A source declared on a row reads a top-level dependency as it stands and a sibling member
   * in that row, so the list re-renders only for the values its own page keys on.
   */
  optionDependencyRefs(fieldId: string, rowKey?: string | number): readonly FieldRef[] {
    return this.optionLifecycle.dependencyRefs(fieldId, rowKey);
  }

  /** One binding's current page list. */
  optionState(fieldId: string, rowKey?: string | number): OptionPageState {
    return this.optionPages.stateOf(optionPageKey(fieldId, rowKey));
  }

  /** Registers a listener for every page-list change; the returned release is idempotent. */
  subscribeOptionPages(listener: () => void): () => void {
    return this.optionPages.subscribe(listener);
  }

  /**
   * Starts a load when the committed basis or the page size moved; a no-op while they hold.
   *
   * The effect's render signature is only its wake-up. Reading the basis at effect time avoids
   * discarding the last committed change when no further render follows it.
   */
  ensureOptions(fieldId: string, rowKey: string | number | undefined, pageSize: number): void {
    this.optionPages.ensure(
      optionPageKey(fieldId, rowKey),
      this.optionBasis(fieldId, rowKey),
      pageSize,
    );
  }

  /** The stable load-more and reload callbacks of one page list. */
  optionControls(fieldId: string, rowKey?: string | number): OptionControls {
    return this.optionPages.controls(optionPageKey(fieldId, rowKey));
  }

  /**
   * Publishes the reader's search text for one host-loaded binding.
   *
   * The text reaches the page machine at the edit, so the pages that answered the previous
   * query are dropped and its request aborted before the loader is asked for the new one. A
   * binding the reader has not mounted has no pages, so it has nothing to narrow.
   */
  searchOptions(fieldId: string, rowKey: string | number | undefined, text: string): void {
    this.optionPages.search(optionPageKey(fieldId, rowKey), text);
  }

  /** Registers one mounted consumer of a page list; the release cancels when it was the last. */
  retainOptions(fieldId: string, rowKey?: string | number): () => void {
    return this.optionPages.retain(optionPageKey(fieldId, rowKey), fieldId, rowKey);
  }

  /** The layout chrome committed state renders, or the candidate's when it is current. */
  layoutViews(candidate: FormCandidate | undefined): readonly LayoutNodeView[] {
    const session = this.sessionFor(candidate);
    const form = session.engine.getFormState();
    if (this.layoutCache?.form === form && this.layoutCache.presentation === session.presentation)
      return this.layoutCache.views;
    const input = evaluationInputOf(
      session.inputs,
      session.engine.values(),
      session.engine.sessionWrites(),
    );
    const views = session.presentation.evaluateLayout(input, session.inputs.env);
    const previous = this.layoutCache?.views;
    // An edit that moves no chrome keeps the array a `useLayout` consumer already rendered.
    const chosen = previous !== undefined && sameLayoutViews(previous, views) ? previous : views;
    this.layoutCache = { form, presentation: session.presentation, views: chosen };
    return chosen;
  }

  /** One layout node's slice, by the node id the artifact states. */
  layoutNode(candidate: FormCandidate | undefined, nodeId: string): LayoutSlice {
    const node = findLayoutNode(this.layoutViews(candidate), nodeId);
    if (node === undefined) {
      throw new Error(
        `@azx-pbc/axiom-react: layout node ${JSON.stringify(nodeId)} is not declared by schema ${this.source.schemaId}`,
      );
    }
    return this.layoutSliceOf(candidate, `node\u0000${nodeId}`, node);
  }

  /** One layout section's slice, by the anchor its `sectionId` states. */
  layoutSection(candidate: FormCandidate | undefined, sectionId: string): LayoutSlice {
    const node = findLayoutSection(this.layoutViews(candidate), sectionId);
    if (node === undefined) {
      throw new Error(
        `@azx-pbc/axiom-react: layout section ${JSON.stringify(sectionId)} is not declared by schema ${this.source.schemaId}`,
      );
    }
    return this.layoutSliceOf(candidate, `section\u0000${sectionId}`, node);
  }

  /**
   * Whether the layout declares one wizard step, so a starting step is seeded only when it exists.
   *
   * The answer comes from the same chrome pass a render reads (cached with it, so a provider that
   * validates its starting step pays for the layout once), because a preview session states no
   * declared layout nodes to walk. An undeclared or stale id is ignored rather than seeded, which
   * keeps the shared cursor off a page no move can leave.
   */
  declaresStep(stepId: string | undefined): boolean {
    if (stepId === undefined) return false;
    return this.layoutViews(undefined).some(
      (node) => node.kind === 'wizard' && node.children.some((step) => step.stepId === stepId),
    );
  }

  /** One gate's state: the named one, or the artifact's primary gate when none is named. */
  gateView(candidate: FormCandidate | undefined, gateId: string | undefined): GateView | undefined {
    const named = gateId ?? this.source.primaryGateId;
    if (named === undefined) return undefined;
    const form = this.sessionFor(candidate).engine.getFormState();
    const next = gateViewOf(this.source, form, gateId);
    if (next === undefined) return undefined;
    const previous = this.gateMemo.get(named);
    if (previous !== undefined && sameGateView(previous, next)) return previous;
    this.gateMemo.set(named, next);
    return next;
  }

  /** Registers a listener for every publish that may move chrome; the release is idempotent. */
  subscribeLayout(listener: () => void): () => void {
    this.layoutSubscriptions.add(listener);
    return (): void => {
      this.layoutSubscriptions.delete(listener);
    };
  }

  /**
   * Registers a listener for a move in the session-wide members of an option basis — the record
   * date and the access version — so a mounted picker re-reads the basis it keys its pages by.
   * A declared dependency's value is a binding of its own; a consumer subscribes to that.
   */
  subscribeOptionBasis(listener: () => void): () => void {
    return this.optionLifecycle.subscribeBasis(listener);
  }

  private arrayViewOf(session: Session, fieldId: string): FieldArrayView {
    const facts = fieldFactsOf(this.facts, fieldId, undefined, this.source.schemaId);
    if (facts.field.primitive !== 'array') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `${JSON.stringify(fieldId)} holds no rows, so it has no array binding`,
        fieldId,
      );
    }
    // A render of the session's own engine names the rows the session holds, so it mints their
    // identities even before its candidate commits. A preview derived on another engine only
    // reports what is already known.
    return this.arrays.read(
      session.candidate,
      session === this.session,
      session.engine === this.session.engine,
      session.engine,
      fieldId,
      this.arrayRowsOf(session.engine, fieldId),
    );
  }

  /**
   * The rows one array addresses, read from the declaration index a publish already shares.
   *
   * The index is keyed by the form state, so a publish that reads several arrays pays one pass
   * over the declarations for all of them rather than a scan of the snapshot per array.
   */
  private arrayRowsOf(
    engine: SessionEngine,
    fieldId: string,
  ): readonly (string | number)[] | undefined {
    return this.fieldsById(engine.getFormState()).get(fieldId)?.addressableRows;
  }

  /**
   * Applies one structural write, staging it when the host asked to confirm such a write.
   *
   * A staged structural write committed nothing, so the rows a refusal was about have not moved.
   */
  private structural(operations: readonly EngineOperation[]): void {
    const written = this.writeThrough(operations);
    if (written.outcome.outcome === 'refused') throw writeRefusalError(written.outcome);
    if (written.staged) return;
    this.structuralApplied();
  }

  /** Resolves a positional move, then previews the identity-addressed operation like every write. */
  private moveArray(fieldId: string, fromIndex: number, toIndex: number): void {
    const rowKey = this.session.engine.getField(fieldId).addressableRows?.[fromIndex];
    if (rowKey === undefined) {
      // Keep the engine's identity and index refusals exact for a position it cannot resolve.
      this.structuralRun((engine) => engine.move(fieldId, fromIndex, toIndex, 'user'));
      return;
    }
    this.structural([{ kind: 'move', fieldId, rowKey, toIndex, origin: 'user' }]);
  }

  /** Issues one structural write the engine expresses as a call rather than as an operation. */
  private structuralRun(run: (engine: SessionEngine) => EngineOutcome): void {
    const outcome = run(this.session.engine);
    if (outcome.outcome === 'refused') throw writeRefusalError(outcome);
    this.committedEngineMutation += 1;
    this.structuralApplied();
  }

  private structuralApplied(): void {
    // The rows a refusal was about may have moved or gone, so every refusal is stale now, and
    // so is the verdict a refused submit stated: the shape the sentence described has changed.
    this.view.clearRefusals();
    this.clearStatedVerdict();
    this.recordDirty = true;
    this.reconcileCommittedOptions(true);
    this.snapshotChanged();
  }

  /**
   * Replaces every row of one array through the container write the engine already owns.
   *
   * The container is where an array's whole value lives, so this is the one path that works for
   * a natural-key array and an `assigned` one alike: the engine re-derives row identity from the
   * new values (natural) or mints fresh ids through the host's factory (`assigned`). A row whose
   * natural key survives the replace keeps its `RowRef`, and with it the failure the item rule
   * decided about that key; a row the new list dropped retires, and a row it added starts fresh.
   */
  private replaceArray(fieldId: string, values: readonly WireValue[]): void {
    const attempted = this.write({ fieldId }, 'value', [...values]);
    // A staged write replaced nothing yet, so the rows a refusal was about have not moved.
    if (attempted.staged === true) return;
    // A replaced list moved or removed the rows a refusal was about.
    this.view.clearRefusals();
    this.snapshotChanged();
  }

  /**
   * The presentation one mount states, derived once per mount object.
   *
   * A host recompiles its draft for another request and hands over a new handle: the words and
   * the layout apology are that handle's, while the behaviour `sameMount` checked is unchanged.
   * Deriving per handle rather than per render keeps the answer identity-stable, so a render that
   * names the same handle again adopts nothing and publishes nothing.
   */
  private presentationOf(mount: SessionMount): SessionPresentation {
    const key = 'preview' in mount ? mount.preview : mount.compiled;
    if (this.presentationMemo?.mount === key) return this.presentationMemo.presentation;
    const presentation =
      'preview' in mount
        ? previewPresentation(mount.preview)
        : compiledPresentation(mount.compiled);
    this.presentationMemo = { mount: key, presentation };
    return presentation;
  }

  /** The slice map one presentation paints into, replaced when the session starts painting anew. */
  private slicesFor(presentation: SessionPresentation): Map<string, LayoutSlice> {
    if (this.sliceMemo.presentation === presentation) return this.sliceMemo.slices;
    this.sliceMemo = { presentation, slices: new Map() };
    return this.sliceMemo.slices;
  }

  /** One node's slice, reusing the previous object while every fact it states holds. */
  private layoutSliceOf(
    candidate: FormCandidate | undefined,
    key: string,
    node: LayoutNodeView,
  ): LayoutSlice {
    const session = this.sessionFor(candidate);
    const form = session.engine.getFormState();
    const next = layoutSliceOf(
      node,
      session.presentation,
      session.engine,
      form,
      this.facts,
      this.fieldsById(form),
      session.display.onMissingArgument,
    );
    const slices = this.slicesFor(session.presentation);
    const previous = slices.get(key);
    if (previous !== undefined && sameLayoutSlice(previous, next)) return previous;
    slices.set(key, next);
    return next;
  }

  /**
   * The declaration list indexed by field, shared by every read one publish makes of its form.
   *
   * A slice needs the `SessionFormState` entry of each field it places and an array view needs
   * the rows its container addresses, so indexing once per form keeps a host that reads many of
   * them from paying one pass per read.
   */
  private fieldsById(form: SessionFormState): ReadonlyMap<string, FormFieldState> {
    const cached = this.fieldIndex;
    if (cached !== undefined && cached.form === form) return cached.byId;
    const byId = fieldsByIdOf(form);
    this.fieldIndex = { form, byId };
    return byId;
  }

  /** The session a read answers from: the candidate while it is current, else committed state. */
  private sessionFor(candidate: FormCandidate | undefined): Session {
    return candidate === undefined || !this.isCurrentCandidate(candidate)
      ? this.session
      : this.sessionOf(candidate);
  }

  /**
   * A loaded page changed: re-derive committed state with the new domain and publish it.
   *
   * Eligibility is the field's derived `invalidValue`, so the derivation is the only place
   * that answers it — the hook never recomputes it and the engine stores no option state.
   */
  private optionDomainChanged(): void {
    const synced = this.optionLifecycle.syncDomainChange();
    if (!synced.changed) return;
    // A page list released during unmount changes the domain too; re-deriving a session nobody
    // renders would only re-open the engine on the way out.
    if (!this.mounted) return;
    // Re-open directly over the session's current committed inputs rather than re-resolving
    // `hostOverrides`, so an async page arrival preserves any imperative `setEnv`/`setContext`/
    // `setAccess` update currently in force while refreshing eligibility.
    const inputs: SessionInputs = { ...this.session.inputs, optionDomains: synced.domains };
    const engine = this.open(
      inputs,
      this.session.engine.values(),
      this.session.engine.sessionWrites(),
      this.session.engine.rowManifest(),
    );
    this.session = this.newSession(
      engine,
      inputs,
      this.session.display,
      this.session.presentation,
      this.hostOverrides,
    );
    this.committedEngineMutation += 1;
    this.retirePending();
    this.markChanged();
    // An option-page load re-opens the engine over unchanged record values; rebase `reportedPass`
    // cleanly so the freshly opened engine's baseline pass is not mistaken for a write pass, and
    // keep `recordDirty` untouched so this non-record publish reports `recordChanged: false`.
    this.reportedPass = engine.lastPass();
    this.publish();
  }

  /**
   * Tells the option consumers when the record date or the access version moved.
   *
   * Those two members appear in every basis and no field binding carries them, so nothing else
   * would wake a picker that keys on them. The comparison is against what the last publish
   * delivered: a keystroke re-derives the record but moves neither, so it notifies nobody.
   */
  private publishOptionBasis(): void {
    this.optionLifecycle.publishBasis(
      this.session.inputs.env.recordDate,
      this.session.engine.lastPass().accessVersion,
    );
  }

  /**
   * The imperative handle: one identity-stable object that never subscribes, so a host can
   * hold it across renders and call it from an event handler.
   */
  handle(): FormHandle {
    if (this.formHandle !== undefined) return this.formHandle;
    // Every member is an arrow inside this method, so `this` is already the instance: an alias
    // (`const store = this`) would say the same thing while reading as if scope were lost.
    const handle: FormHandle = {
      handleSubmit: (onValid, onInvalid, options) => this.submit(onValid, onInvalid, options),
      // The one deliberately retained deprecated member: the thunk alias keeps existing consumers
      // working while they move to the promise-returning `handleSubmit` above.
      // oxlint-disable-next-line typescript/no-deprecated
      submitHandler: (onValid, onInvalid, options) => () =>
        this.submit(onValid, onInvalid, options),
      reset: (values) => this.reset(values),
      exportSubmission: (options) => this.exportSubmission(options),
      tryExportSubmission: (options) => this.tryExportSubmission(options),
      getValues: () => this.session.engine.values(),
      getRowManifest: (options) => this.getRowManifest(options),
      getRowIdentity: (options) => this.getRowIdentity(options),
      getField: (fieldId, rowKey) => this.session.engine.getField(fieldId, rowKey),
      getState: () => this.getFormSummary(),
      getReport: () => this.session.engine.report(),
      batch: (operations) => this.apply(operations),
      setValue: (fieldId, value, rowKey) => {
        const ref = bindingRef(fieldId, rowKey);
        return this.apply([{ kind: 'value', ref, value, origin: 'user' }]);
      },
      setNull: (fieldId, rowKey) => {
        const ref = bindingRef(fieldId, rowKey);
        return this.apply([{ kind: 'null', ref, origin: 'user' }]);
      },
      removeValue: (fieldId, rowKey) => {
        const ref = bindingRef(fieldId, rowKey);
        return this.apply([{ kind: 'remove', ref, origin: 'user' }]);
      },
      propose: (operations) => this.propose(operations),
      applyProposal: (proposal) => this.applyProposal(proposal),
      discardProposal: (proposal) => {
        this.discardProposal(proposal);
      },
      setContext: (root, value) => this.applyContext(root, value),
      setEnv: (env) => this.applyEnv(env),
      setAccess: (overlay) => this.applyAccess(overlay),
      explainField: (fieldId, rowKey, options) =>
        this.session.engine.explainField(fieldId, rowKey, options),
      inspectFieldDeps: (fieldId) => this.session.engine.inspectFieldDeps(fieldId),
    };
    this.formHandle = handle;
    return handle;
  }

  /** Whether a candidate is still the view the session is rendering from. */
  isCurrentCandidate(candidate: FormCandidate): boolean {
    return candidate === this.session.candidate || candidate === this.previewed;
  }

  /** Marks the store as mounted, so a settled submission may still publish. */
  mount(): void {
    this.mounted = true;
    this.optionPages.mount();
  }

  /**
   * Marks the store as unmounted: a settled submission publishes nothing, and every option
   * request is cancelled so neither a resolve nor a reject writes afterwards.
   */
  unmount(): void {
    this.mounted = false;
    // A session that is gone has no confirmation left to answer, and a stored proposal would
    // keep a candidate and its report alive for the lifetime of the object. Mark the retired
    // candidate declined so a host still holding it from `onWriteProposed` cannot commit it
    // after teardown.
    if (this.pendingProposal !== undefined) {
      this.declinedCandidates.add(this.pendingProposal.candidate);
    }
    this.retirePending();
    this.optionPages.unmount();
  }

  private applyContext(root: string, value: WireValue): EngineOutcome {
    const outcome = this.session.engine.setContext(root, value);
    if (outcome.outcome === 'committed') {
      const name = toContextRootKey(root);
      const declaration = this.source.contextRoots?.find(
        (entry) => toContextRootKey(entry.path) === name,
      );
      if (declaration === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'a committed context root has no declaration', name);
      }
      // The engine owns its committed copy; the input carried into a later re-open needs its own
      // canonical copy too, or a caller mutating the original would change a future pass.
      const stored = toWireValue(value, `$.context.${name}`, {
        primitive: declaration.primitive,
        ...(declaration.items === undefined ? {} : { items: declaration.items }),
      });
      const context = { ...this.session.inputs.context, [name]: stored };
      this.imperativeContext = context;
      this.session = { ...this.session, inputs: { ...this.session.inputs, context } };
      this.committedEngineMutation += 1;
      // A committed session input moved the basis a staged write was derived from.
      this.retirePending();
      this.reconcileCommittedOptions(false);
      this.snapshotChanged();
    }
    return outcome;
  }

  private applyEnv(env: EvaluationEnv): EngineOutcome {
    const outcome = this.session.engine.setEnv(env);
    if (outcome.outcome === 'committed') {
      const installed: EvaluationEnv = {
        ...env,
        ...(env.capabilities === undefined ? {} : { capabilities: [...env.capabilities] }),
      };
      this.imperativeEnv = installed;
      this.session = { ...this.session, inputs: { ...this.session.inputs, env: installed } };
      this.committedEngineMutation += 1;
      // A committed session input moved the basis a staged write was derived from.
      this.retirePending();
      this.reconcileCommittedOptions(false);
      this.snapshotChanged();
    }
    return outcome;
  }

  /**
   * Installs the overlay as the session's access source.
   *
   * A provider that supplies `overlay` or `access` is the access authority, so the imperative
   * call yields to it; with no access prop the overlay sticks across renders, because it is the
   * session's own input from now on.
   */
  private applyAccess(overlay: AccessOverlay): void {
    const previous = this.imperativeOverlay;
    // The session owns the overlay it will replay on a later render, not the caller's mutable
    // object. Parsing here also refuses an invalid imperative input even while a prop is in force.
    this.imperativeOverlay = toAccessOverlay(overlay);
    if (this.hostOverrides.overlay !== undefined || this.hostOverrides.access !== undefined) {
      return;
    }
    let changed: boolean;
    try {
      changed = this.commit(this.preview(this.hostOverrides));
    } catch (error) {
      // A refused overlay was never the session's input; do not let it poison the next render.
      this.imperativeOverlay = previous;
      throw error;
    }
    if (changed) this.publish();
  }

  /**
   * Applies one user write outside a render and publishes what it changed.
   *
   * A control and the handle reach it with the same engine operations, so the two entry points
   * cannot disagree about provenance, the dirty and touched marks, or whether the session
   * staged the write for confirmation instead of committing it.
   */
  private apply(operations: readonly EngineOperation[]): EngineOutcome {
    const userWrote = operations.flatMap(userWriteRefs);
    const written = this.writeThrough(operations, userWrote);
    // A staged write committed nothing: the provenance and the marks belong to the host's
    // acceptance, so the attempt that asked for one records none of them.
    if (written.staged || written.outcome.outcome === 'refused') return written.outcome;
    this.syncCommittedInputs(operations);
    this.recordUserWrites(written.userWrites, written.before);
    if (operations.some(isUserEdit)) this.clearStatedVerdict();
    if (operations.some(isRecordOperation)) this.recordDirty = true;
    this.reconcileCommittedOptions(true);
    this.snapshotChanged();
    return written.outcome;
  }

  /**
   * Derives a candidate proposal without mutating `optionPages`, filtering out loaded option
   * domains whose stored basis would move under `operations`.
   */
  private proposeWithFilteredOptions(
    operations: readonly EngineOperation[],
  ): ReturnType<SessionEngine['propose']> {
    return this.optionLifecycle.propose(
      this.session.engine,
      this.session.inputs,
      this.committedEngineMutation,
      operations,
    );
  }

  /** Commits one candidate derived either directly on the committed engine or on a shadow engine. */
  private commitDerivedCandidate(
    candidate: SessionCandidate,
    userWrites: readonly FieldRef[],
  ): CommittedWrite {
    const priorRows = this.priorRowAddresses(this.affectedArrays(candidate.operations));
    const priorForm = this.session.engine.getFormState();
    const before = this.valuesBefore(userWrites);
    const committed = this.optionLifecycle.commitCandidate(
      candidate,
      this.session.engine,
      this.committedEngineMutation,
    );
    switch (committed.kind) {
      case 'stale':
        return { outcome: committed.outcome, staged: false, userWrites, before: [] };
      case 'direct':
        if (committed.outcome.outcome !== 'committed') {
          return { outcome: committed.outcome, staged: false, userWrites, before: [] };
        }
        this.committedEngineMutation += 1;
        return this.committedWrite(
          committed.outcome,
          candidate.operations,
          userWrites,
          priorRows,
          priorForm,
          before,
        );
      case 'shadow':
        this.session = this.newSession(
          committed.engine,
          committed.inputs,
          this.session.display,
          this.session.presentation,
          this.hostOverrides,
        );
        this.committedEngineMutation += 1;
        return this.committedWrite(
          committed.outcome,
          candidate.operations,
          userWrites,
          priorRows,
          priorForm,
          before,
        );
      default:
        return assertNever(committed);
    }
  }

  /**
   * Derives the state a change set would commit, and what applying it would move.
   *
   * Nothing is committed, no basis moves and no listener is notified: the answer is the engine's
   * own proposal, so a host can show the effect before deciding.
   */
  propose(operations: readonly EngineOperation[]): Proposal | SessionRefusal {
    const proposed = this.proposeWithFilteredOptions(operations);
    if (proposed.outcome === 'refused') return proposed;
    const { candidate } = proposed;
    // The delta is the engine's lazy property, so a host that dry-runs a change set and reads
    // only the blockers, the candidate or the operations seals neither report.
    const proposal: Proposal = Object.freeze({
      outcome: 'proposed',
      operations: candidate.operations,
      candidate,
      addedBlockers: proposed.addedBlockers,
      get delta(): SessionCandidateDelta {
        return proposed.delta;
      },
    });
    return proposal;
  }

  /** Commits the state one proposal derived, through the bookkeeping a keystroke performs. */
  applyProposal(proposal: Proposal): EngineOutcome | ProposalRefusal {
    if (!this.mounted) {
      return Object.freeze({
        outcome: 'refused' as const,
        code: 'STALE_BASIS' as const,
        basis: proposal.candidate.basis,
      });
    }
    if (!this.isLatestProposal(proposal)) {
      return this.supersededRefusal(proposal);
    }
    // The candidate is the immutable operation source the engine commits. A host reconstructing
    // the public wrapper cannot make the store's bookkeeping describe a different change set.
    const operations = proposal.candidate.operations;
    const userWrote =
      this.proposalUserWrites.get(proposal.candidate) ?? operations.flatMap(userWriteRefs);
    // The engine judges the candidate's session and basis, so a proposal derived before the
    // committed state moved is refused whole rather than applied over the newer state.
    const committed = this.commitDerivedCandidate(proposal.candidate, userWrote);
    const outcome = committed.outcome;
    // The apply is the end of the confirmation, whether the engine took it or refused it: a
    // refused proposal is stale, and keeping it pending would offer a host an answer the record
    // can no longer take.
    if (this.isPending(proposal)) this.retirePending();
    if (outcome.outcome === 'refused') {
      if (this.mounted) this.publishForm();
      return outcome;
    }
    // A candidate that moved an input moved it in the engine too; keep the store's own copy in
    // step so the next re-open replays the accepted input rather than the one it replaced.
    this.syncCommittedInputs(operations);
    this.recordUserWrites(committed.userWrites, committed.before);
    if (operations.some(isUserEdit)) this.clearStatedVerdict();
    // A structural operation or whole-array value replace moves the rows a refusal was about.
    // The kind test is total over the operation union, so a new operation kind fails typecheck.
    if (
      operations.some((operation) =>
        isStructuralOperation(
          operation,
          (fieldId) => this.facts.get(fieldId)?.field.primitive === 'array',
        ),
      )
    ) {
      this.view.clearRefusals();
    }
    if (operations.some(isRecordOperation)) this.recordDirty = true;
    this.reconcileCommittedOptions(true);
    this.markChanged();
    if (this.mounted) this.publish();
    return outcome;
  }

  /**
   * Declines one proposal: nothing is written, and every control repaints its committed value.
   *
   * Declining is not a write, so no dirty or touched mark is recorded and the engine's basis is
   * untouched. The store still publishes, because a control may have painted the declined write
   * in its own state before the session answered it.
   */
  discardProposal(proposal: Proposal): void {
    // Declining the write the session is confirming ends the confirmation and marks the
    // candidate declined: the engine still holds the derived state, so only this marker keeps a
    // later `applyProposal` for the same proposal from committing the cancelled write. Declining
    // an older proposal writes nothing either, and leaves the newer one pending for its own
    // answer.
    if (this.isPending(proposal)) {
      this.declinedCandidates.add(proposal.candidate);
      this.retirePending();
    }
    // Nothing was written, so no fact moved: what the host declined is a paint. Forgetting the
    // written bindings' props makes each of their controls re-derive and render the committed
    // value, which is the value the record still holds.
    const repainted = new Set<string>();
    const repaintValue = (ref: FieldRef): void => {
      const key = bindingKey(ref.fieldId, ref.rowKey);
      if (repainted.has(key)) return;
      repainted.add(key);
      this.snapshots.retire(key);
      // A value-only subscriber needs a new wrapper too: the committed value deliberately holds.
      this.watched.repaint(key);
      if (ref.rowKey === undefined && this.facts.get(ref.fieldId)?.field.primitive === 'array') {
        this.arrays.retireView(ref.fieldId);
      }
    };
    for (const operation of proposal.candidate.operations) {
      switch (operation.kind) {
        case 'value':
        case 'null':
        case 'remove':
          // Repaint every value target, including a host's system capture. Only provenance and
          // touched marks are restricted to user-origin operations; a decline has neither.
          repaintValue(operation.ref);
          continue;
        case 'append':
        case 'insert':
        case 'removeRow':
        case 'move':
          repaintValue({ fieldId: operation.fieldId });
          continue;
        case 'context':
        case 'env':
        case 'access':
          // A session input names no control, so a decline repaints nothing for it.
          continue;
        default:
          assertNever(operation);
      }
    }
    this.publish();
  }

  /**
   * Ends a confirmation, when one waits.
   *
   * The pending slot and the summary that stated it are one fact, so every path that makes the
   * staged write no longer answerable calls this rather than clearing the field: a cached summary
   * that survived would keep offering an Accept the session would refuse.
   */
  private retirePending(): void {
    if (this.pendingProposal === undefined) return;
    this.pendingProposal = undefined;
    this.summary = undefined;
  }

  /**
   * Whether a proposal is the one the session is currently prepared to commit.
   *
   * A staged proposal carries the sequence that says so, and a candidate the host declined is
   * refused even though the engine still holds its derived state. A proposal from the `propose`
   * door has no sequence: it is committable while no staged write is pending, and once one is it
   * is the second write door the single pending proposal exists to prevent. Declining a proposal
   * that was never staged therefore never marks it declined: that door asked for a dry run, not
   * for a confirmation, and a bare discard leaves its result committable.
   */
  private isLatestProposal(proposal: Proposal): boolean {
    if (this.declinedCandidates.has(proposal.candidate)) return false;
    const sequence = sequenceOf(proposal);
    if (sequence !== undefined) return sequence === this.nextProposalSequence;
    return this.pendingProposal === undefined;
  }

  /** Whether the pending proposal is this one, by identity or by the sequence it carries. */
  private isPending(proposal: Proposal): boolean {
    const pending = this.pendingProposal;
    if (pending === undefined) return false;
    if (proposal.candidate === pending.candidate) return true;
    const sequence = sequenceOf(proposal);
    return sequence !== undefined && sequence === pending.sequence;
  }

  /** The refusal a superseded proposal earns, naming the order the session holds. */
  private supersededRefusal(proposal: Proposal): ProposalRefusal {
    const sequence = sequenceOf(proposal);
    // Only a proposal that is actually pending is a newer answer to name. Once the confirmation
    // was applied or declined, a late proposal is refused without claiming another write waits.
    const latest = this.pendingProposal?.sequence;
    return {
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      ...(sequence === undefined ? {} : { sequence }),
      ...(latest === undefined ? {} : { latest }),
    };
  }

  /**
   * Keeps the store's own evaluation inputs in step with a commit that changed them.
   *
   * The engine owns the committed context, environment and overlay, but a later render re-opens
   * it from the store's copies when the host's props state an input anew. Without this, an
   * accepted `context`, `env` or `access` operation would be replayed from the value it replaced
   * on the next re-open. `handle.batch` and `applyProposal` both reach it, so the two doors
   * cannot disagree about what the session is now evaluating with.
   */
  private syncCommittedInputs(operations: readonly EngineOperation[]): void {
    let context = this.session.inputs.context;
    let env = this.session.inputs.env;
    let overlay = this.session.inputs.overlay;
    let access = this.session.inputs.access;
    let touched = false;
    for (const operation of operations) {
      switch (operation.kind) {
        case 'context': {
          const name = toContextRootKey(operation.root);
          const declaration = this.source.contextRoots?.find(
            (entry) => toContextRootKey(entry.path) === name,
          );
          // The engine refused an undeclared root, so the batch never committed and this walk
          // never runs. Skipping here keeps that refusal the only answer.
          if (declaration === undefined) continue;
          const stored = toWireValue(operation.value, `$.context.${name}`, {
            primitive: declaration.primitive,
            ...(declaration.items === undefined ? {} : { items: declaration.items }),
          });
          context = { ...(context ?? {}), [name]: stored };
          touched = true;
          continue;
        }
        case 'env': {
          const installed: EvaluationEnv = {
            ...operation.env,
            ...(operation.env.capabilities === undefined
              ? {}
              : { capabilities: [...operation.env.capabilities] }),
          };
          env = installed;
          touched = true;
          continue;
        }
        case 'access': {
          // The engine owns the version and advances it once per access operation; the
          // committed answer is the one a re-open must replay.
          overlay = {
            ...toAccessOverlay(operation.overlay),
            accessVersion: this.session.engine.lastPass().accessVersion,
          };
          // A session resolves one access source, so an accepted overlay replaces the flattened
          // projection rather than leaving two answers for the same reference.
          access = undefined;
          touched = true;
          continue;
        }
        case 'value':
        case 'null':
        case 'remove':
        case 'append':
        case 'insert':
        case 'removeRow':
        case 'move':
          continue;
        default:
          assertNever(operation);
      }
    }
    if (!touched) return;
    // The engine refused no operation, so each declared input applied as the engine took it.
    this.imperativeContext = context;
    this.imperativeEnv = env;
    this.imperativeOverlay = overlay;
    this.session = {
      ...this.session,
      inputs: { ...this.session.inputs, context, env, overlay, access },
    };
  }

  /**
   * Commits one user write, or stages it when the host asked to confirm a suggestion-bearing one.
   *
   * With no interceptor installed the operations reach the engine exactly as they always did. With
   * one, the write is previewed first: a change set that adds a blocker offering alternatives is
   * staged and reported instead of committed, and one that adds none commits the very state the
   * preview derived, so the previewed report, manifest and row keys are the committed ones.
   *
   * `userWrites` is what the caller will record provenance for; the answer states where each of
   * those bindings ended up, because a committed batch may move a row's address.
   */
  private writeThrough(
    operations: readonly EngineOperation[],
    userWrites: readonly FieldRef[] = [],
  ): CommittedWrite {
    const intercept = this.writeInterceptor;
    if (intercept === undefined) return this.commitOperations(operations, userWrites);
    const binding = editedBinding(operations);
    if (binding === undefined) return this.commitOperations(operations, userWrites);
    const proposed = this.proposeWithFilteredOptions(operations);
    if (proposed.outcome === 'refused') {
      return { outcome: proposed, staged: false, userWrites, before: [] };
    }
    if (!proposed.addedBlockers.some(offersAlternatives)) {
      const committed = this.commitDerivedCandidate(proposed.candidate, userWrites);
      // A narrower write the host did not ask about still moves committed state, so a proposal
      // the user was confirming is no longer the write it confirmed.
      if (committed.outcome.outcome === 'committed') this.retirePending();
      return committed;
    }
    const candidateBinding = editedBinding(proposed.candidate.operations);
    if (candidateBinding === undefined) {
      throw new Error('a staged candidate always names its user-written binding');
    }
    this.nextProposalSequence += 1;
    // The whole delta, and both report digests inside it, are built when a host reads it. A
    // staged write a host confirms without inspecting seals neither report, so `delta` is the
    // engine's lazy property rather than a value this object computes eagerly.
    const proposal: WriteProposal = Object.freeze({
      outcome: 'proposed',
      operations: proposed.candidate.operations,
      candidate: proposed.candidate,
      addedBlockers: proposed.addedBlockers,
      get delta() {
        return proposed.delta;
      },
      // Read the candidate's owned, frozen ref rather than aliasing the caller's input object.
      binding: candidateBinding,
      sequence: this.nextProposalSequence,
    });
    // Ordinary operations use the candidate's owned, frozen refs, so a caller that reuses the
    // object it passed cannot lend the proposal a different binding. The optional high-level write
    // is a store-private control ref, used when assigned-row operations erase the container
    // spelling and the candidate names no user write of its own.
    const candidateWrites = proposed.candidate.operations.flatMap(userWriteRefs);
    this.proposalUserWrites.set(
      proposed.candidate,
      candidateWrites.length > 0 ? candidateWrites : userWrites,
    );
    // One proposal is pending at a time: the newer write replaces the one it supersedes, and the
    // summary states the replacement so a host repaints the confirmation it is now answering.
    this.pendingProposal = proposal;
    this.publishForm();
    intercept(proposal);
    return STAGED;
  }

  /**
   * Hands one change set to the committed engine, and moves the session's row facts with it.
   *
   * The rows each affected array addresses are read before the batch, because the answer the
   * batch commits no longer states them: a rename is only visible as a difference between the
   * two. Everything downstream of the commit — what was touched, what was typed, which writers a
   * mounted control captured, where a user write's provenance belongs — is keyed by the row's
   * address, so it is carried across before anything reads it.
   */
  private commitOperations(
    operations: readonly EngineOperation[],
    userWrites: readonly FieldRef[],
  ): CommittedWrite {
    const priorRows = this.priorRowAddresses(this.affectedArrays(operations));
    const priorForm = this.session.engine.getFormState();
    const before = this.valuesBefore(userWrites);
    const outcome = this.session.engine.batch(operations);
    if (outcome.outcome !== 'committed') {
      return { outcome, staged: false, userWrites, before: [] };
    }
    this.committedEngineMutation += 1;
    this.retirePending();
    return this.committedWrite(outcome, operations, userWrites, priorRows, priorForm, before);
  }

  /** States one committed write, including the before values read through each write's lineage. */
  private committedWrite(
    outcome: EngineOutcome,
    operations: readonly EngineOperation[],
    userWrites: readonly FieldRef[],
    priorRows: ReadonlyMap<string, readonly (string | number)[]>,
    priorForm: SessionFormState,
    before: readonly (ValueState | undefined)[],
  ): CommittedWrite {
    const transitions = this.moveRows(operations, userWrites, priorRows);
    // Index the retained pre-commit form only when a write cannot reuse its direct pre-read,
    // including a moved lineage that must resolve its original row and key.
    let priorIndex: FormStateIndex | undefined;
    return {
      outcome,
      staged: false,
      userWrites: transitions.userWrites,
      before: before.map((value, index) => {
        const prior = transitions.priorUserWrites[index];
        // A fresh row had no binding when the batch opened, which is an absent before value rather
        // than a failed lookup. Its committed member write therefore moves that binding's value.
        if (prior === undefined) return ABSENT_VALUE;
        const original = userWrites[index];
        if (
          value !== undefined &&
          original !== undefined &&
          prior.fieldId === original.fieldId &&
          prior.rowKey === original.rowKey
        ) {
          return value;
        }
        // The write's key may have belonged to another row when the batch opened. Once its lineage
        // moved, only the origin reference reads the value this row actually started with.
        priorIndex ??= createFormStateIndex(priorForm);
        return priorValueOf(priorIndex, prior);
      }),
    };
  }

  /** One binding's value before a write, so the write can tell whether the value moved. */
  private valuesBefore(refs: readonly FieldRef[]): readonly (ValueState | undefined)[] {
    let reachable: ReadonlyMap<string, ReadonlySet<string>> | undefined;
    const rows = (): ReadonlyMap<string, ReadonlySet<string>> =>
      (reachable ??= this.addressableRows());
    return refs.map((ref) => {
      // Undeclared targets are refused by engine.batch (ACCESS_DENIED), and rows a batch
      // has not addressed yet are resolved through their lineage after the commit.
      if (!this.facts.has(ref.fieldId)) return undefined;
      if (ref.rowKey !== undefined && !this.addresses(ref, rows)) return undefined;
      return this.session.engine.getField(ref.fieldId, ref.rowKey).value;
    });
  }

  /**
   * Records what a committed user write changed: the session's provenance, the dirty comparison,
   * the visit a deliberate write is, and the refusal the write answers.
   */
  private recordUserWrites(
    userWrote: readonly (FieldRef | undefined)[],
    before: readonly (ValueState | undefined)[],
  ): void {
    for (const [index, ref] of userWrote.entries()) {
      // A write whose row the same batch removed has no committed binding to record against: the
      // row, its provenance and its visit all left the record together.
      if (ref === undefined) continue;
      const key = bindingKey(ref.fieldId, ref.rowKey);
      this.userWrites.add(key);
      // A write through `handle.setValue` is a write to the same binding a control writes, so
      // it marks the same visit: the two entry points must not disagree about whether an
      // identical write was an edit. One write, one answer.
      this.view.markChanged(key, ref);
      // Touched means the value *moved*. A write that commits the value already held is still
      // a change of provenance (the session now owns it), but it is not a visit the reveal
      // policy may treat as the user having answered anything.
      const previous = before[index];
      const next = valueAfter(this.session.engine, ref);
      if (previous !== undefined && next !== undefined && !sameValueState(previous, next)) {
        this.view.markEdited(key, ref);
      }
      // A successful write to the binding answers the entry the session refused, whether the
      // control or the handle issued it: the record now holds the value that replaced it, so
      // the control must not keep announcing the entry that did not.
      this.view.clearRefused(key);
    }
  }

  private submit(
    onValid: (values: WireRecord) => void | Promise<void>,
    onInvalid?:
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => void)
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => Promise<void>),
    options?: SubmitOptions,
  ): Promise<void> {
    if (this.inFlight !== null) return this.inFlight;
    const run = this.runSubmit(onValid, onInvalid, options);
    this.inFlight = run;
    const clear = (): void => {
      if (this.inFlight === run) this.inFlight = null;
    };
    void run.then(clear, clear);
    return run;
  }

  private async runSubmit(
    onValid: (values: WireRecord) => void | Promise<void>,
    onInvalid?:
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => void)
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => Promise<void>),
    options?: SubmitOptions,
  ): Promise<void> {
    this.submitCount += 1;
    this.isSubmitting = true;
    // RHF's `isSubmitSuccessful` answers the *last* attempt: a new attempt clears it before it
    // has decided, so a control that renders it cannot show the previous success beside this
    // attempt's failure.
    this.submitSucceeded = false;
    // The one time a deferred check is genuinely in flight: the submission may settle it.
    this.view.setSubmitting(true);
    this.snapshotEpoch += 1;
    try {
      const summary = this.summaryOf(this.session);
      // The one verdict, not `ready`: readiness is an input to it, and a gate's own `open`
      // badge is presentation. `SUBMIT` here still only proposes; the server re-derives.
      if (summary.verdict !== 'SUBMIT') {
        // The attempt is refused, which is what a live region announces. Stating it before the
        // touched marks keeps them from reading as an edit that retired the announcement.
        this.stateRefusedVerdict();
        // Only the bindings that actually stop the submission are marked touched: a control
        // the user never visited must not be revealed as failed by someone else's submit.
        this.view.markTouchedAll(this.failingBindings());
        this.snapshotChanged();
        await onInvalid?.(summary.errors, summary.blockers);
        return;
      }
      this.publish();
      // The body is the principal's answers only: a non-writable binding is the server's record,
      // so the accept door refuses it rather than treating the device's echo as a user write.
      let values: WireRecord;
      try {
        values = this.exportSubmission({ writableOnly: true });
      } catch (error) {
        // Only the export is guarded. A handler's own throw is the handler's, and a non-Axiom
        // failure here is a bug rather than a refusal the host could answer.
        if (!(error instanceof AxiomError)) throw error;
        this.stateRefusedVerdict();
        if (options?.onExportRefused === undefined) throw error;
        // The host's handler answers the refusal, and a throw from it is the host's own failure.
        options.onExportRefused(error);
        return;
      }
      // Validation and export have answered any earlier refusal before host code runs. A
      // handler's own failure is not a record refusal and must not leave that sentence stated.
      // The sequence does not move: nothing new is being announced.
      if (this.verdictStated) {
        this.clearStatedVerdict();
        this.snapshotEpoch += 1;
        // A pending host handler must not hold the old announcement on screen after the record
        // passed. Only the form fact moved; the submitting publish already settled the fields.
        this.publishForm();
      }
      await onValid(values);
      // Reached only when the projection was exported and the host's handler returned: a
      // signature-covered refusal or a throwing handler is not a success, and the `finally`
      // below still clears `isSubmitting`.
      this.submitSucceeded = true;
      this.snapshotEpoch += 1;
    } finally {
      this.isSubmitting = false;
      this.view.setSubmitting(false);
      this.snapshotEpoch += 1;
      if (this.mounted) this.publish();
    }
  }

  /**
   * States that this attempt was refused, so a live region announces it.
   *
   * The sequence is monotonic for the whole session, so a second refused submit of an unchanged
   * record is still a fresh announcement even though no other summary fact moved.
   */
  private stateRefusedVerdict(): void {
    this.verdictStated = true;
    this.verdictSequence += 1;
  }

  /**
   * Retires the announcement after a user edit or when validation and export reach `onValid`.
   * The sequence keeps counting for the same reason `reset()` leaves it alone.
   */
  private clearStatedVerdict(): void {
    this.verdictStated = false;
  }

  /**
   * Every array field's addressable rows, as row-key tokens, memoised by the committed form
   * object. A pass that changed nothing keeps the form identity, so a keystroke's publish reuses
   * the index it built for the previous one.
   */
  private addressableRows(): ReadonlyMap<string, ReadonlySet<string>> {
    const form = this.session.engine.getFormState();
    if (this.rowIndex?.form === form) return this.rowIndex.rows;
    const rows = new Map<string, Set<string>>();
    for (const field of form.fields) {
      if (field.addressableRows === undefined) continue;
      rows.set(field.fieldId, new Set(field.addressableRows.map((key) => rowKeyToken(key))));
    }
    this.rowIndex = { form, rows };
    return rows;
  }

  /**
   * Whether committed state still addresses one binding, so a derivation of it can answer.
   *
   * `reachable` is a supplier because a publish with no row-keyed subscriber must not pay for
   * the index at all; it is called only for a binding that names a row.
   */
  private addresses(
    ref: FieldRef,
    reachable: () => ReadonlyMap<string, ReadonlySet<string>>,
  ): boolean {
    if (ref.rowKey === undefined) return true;
    // A member of an array is addressed by the container's rows: the member's own state
    // carries no row list, because the array holds it.
    const containerId = this.facts.get(ref.fieldId)?.arrayContainerId ?? ref.fieldId;
    return reachable().get(containerId)?.has(rowKeyToken(ref.rowKey)) ?? false;
  }

  /**
   * Drops the per-binding caches of a row committed state no longer addresses.
   *
   * The registration is deliberately left in place (see `publish`); the caches are not, because
   * a removed row's `FieldProps` holds its value and nothing would read them again. A row that
   * comes back re-derives, and derives into a session that no longer remembers the old object.
   * The user-write provenance goes too: the engine drops that row's write in the same commit, so
   * keeping the key would only grow the set until a reopen happened to prune it.
   */
  private retireBinding(key: string, ref: FieldRef): void {
    this.forgetBinding(key);
    // A row member has no rows of its own; the container is the table its row's identity lives in.
    const containerId = this.facts.get(ref.fieldId)?.arrayContainerId ?? ref.fieldId;
    this.arrays.retireRow(containerId, ref.rowKey);
  }

  /** Drops every per-binding cache entry one binding key owns. */
  private forgetBinding(key: string): void {
    this.writers.retire(key);
    this.attemptWriters.retire(key);
    this.invalidateDerived(key);
    this.view.retire(key);
    this.userWrites.delete(key);
  }

  /**
   * Drops the props and values derived for one binding, leaving its callbacks and its visit facts.
   *
   * A rename invalidates both the address a binding left and the one it arrives at — a swap would
   * otherwise leave one row painting the other's committed ids — while the callbacks and the
   * session facts (`SessionView.migrate`) are the row's own and travel with it.
   */
  private invalidateDerived(key: string): void {
    this.snapshots.retire(key);
    this.watched.retire(key);
    this.announceMemo.delete(key);
    this.visibilityMemo.delete(key);
  }

  /**
   * Carries the session's row-scoped facts across a committed batch.
   *
   * Only the facts that follow the row move. A subscription is React's: it re-binds when the list
   * publishes the renamed row, and a published visibility baseline is re-read then too. A mounted
   * option list is re-keyed by its own basis, so it aborts the request it made for the old address
   * and loads the new one. Migrating any of the three here would leave a second registration, a
   * second baseline or a page whose request nothing owns.
   */
  private applyRowTransitions(transitions: RowTransitions): void {
    // Explicit retirement first: a key this batch removed may be the key another lineage moved
    // into, and the arriving row must not be handed the leaving row's facts.
    for (const row of transitions.retired) {
      for (const fieldId of this.rowBindingIds(row.arrayFieldId)) {
        this.forgetBinding(bindingKey(fieldId, row.rowKey));
      }
      this.arrays.retireRow(row.arrayFieldId, row.rowKey);
    }
    const byArray = groupRenames(transitions.renames);
    for (const [arrayFieldId, renames] of byArray) {
      this.arrays.renameRows(arrayFieldId, renames);
      const moves = bindingMoves(this.rowBindingIds(arrayFieldId), renames);
      this.view.migrate(moves.map((move) => ({ from: move.from, to: move.to })));
      const migrations = moves.map((move) => ({
        from: move.fromKey,
        to: move.toKey,
        rowKey: move.toRowKey,
      }));
      this.writers.migrate(migrations);
      this.attemptWriters.migrate(migrations);
      migrateSet(this.userWrites, moves);
      for (const move of moves) {
        this.invalidateDerived(move.fromKey);
        this.invalidateDerived(move.toKey);
      }
    }
  }

  /** The array itself and every member field it holds, as the bindings one row move covers. */
  private rowBindingIds(arrayFieldId: string): readonly string[] {
    return [arrayFieldId, ...(this.membersByArray.get(arrayFieldId) ?? [])];
  }

  /**
   * The arrays one change set can move rows in.
   *
   * A row addressed operation names its container. A whole-value write names a field instead, and
   * seals every array below the path it replaces — those arrays' rows have to be read before the
   * batch too, or the boundary could not tell a surviving key from a new one.
   */
  private affectedArrays(operations: readonly EngineOperation[]): readonly string[] {
    const arrays = new Set<string>();
    for (const operation of operations) {
      switch (operation.kind) {
        case 'value':
        case 'null':
        case 'remove': {
          const fieldId = operation.ref.fieldId;
          this.addContainerOf(arrays, fieldId);
          if (operation.ref.rowKey === undefined) {
            const writtenPath = this.facts.get(fieldId)?.path ?? [fieldId];
            for (const array of sealedArrayIds(this.arrayDeclarations, writtenPath)) {
              arrays.add(array);
            }
          }
          continue;
        }
        case 'append':
        case 'insert':
        case 'removeRow':
        case 'move':
          this.addContainerOf(arrays, operation.fieldId);
          continue;
        case 'context':
        case 'env':
        case 'access':
          continue;
        default:
          assertNever(operation);
      }
    }
    return [...arrays];
  }

  private addContainerOf(arrays: Set<string>, fieldId: string): void {
    const facts = this.facts.get(fieldId);
    if (facts === undefined) return;
    if (facts.arrayContainerId !== undefined) {
      arrays.add(facts.arrayContainerId);
      return;
    }
    if (facts.field.primitive === 'array') arrays.add(fieldId);
  }

  /** The rows each array addresses right now, by the keys its declaration states. */
  private rowAddresses(
    fieldIds: readonly string[],
  ): ReadonlyMap<string, readonly (string | number)[]> {
    const rows = new Map<string, readonly (string | number)[]>();
    for (const fieldId of fieldIds) {
      rows.set(fieldId, this.session.engine.getField(fieldId).addressableRows ?? []);
    }
    return rows;
  }

  /**
   * Every row a batch starts with, including one whose key the current access answer withholds.
   *
   * A list can have minted a handle before it unsubscribes or becomes hidden. Reading only the
   * addressable projection would forget that row before a hidden container write retires it, so a
   * later row at the same key would inherit its mounted identity. The session's own record and
   * assigned-row manifest retain the keys without publishing them through the access projection.
   */
  private priorRowAddresses(
    fieldIds: readonly string[],
  ): ReadonlyMap<string, readonly (string | number)[]> {
    const engine = this.session.engine;
    const rows = new Map<string, readonly (string | number)[]>();
    for (const fieldId of fieldIds) {
      const state = engine.getField(fieldId);
      if (state.rowAddressing !== 'unsupported') {
        rows.set(fieldId, state.addressableRows ?? []);
        continue;
      }
      // `unsupported` also publishes an empty key list, so an actually empty readable list takes
      // the allocation-free branch above; only a withheld or unreconciled one reads the record.
      const declaration = this.arrayDeclarations.find((array) => array.fieldId === fieldId);
      if (declaration === undefined) {
        rows.set(fieldId, []);
        continue;
      }
      const fromValues = rowKeysIn(declaration, [], engine.values(), this.facts);
      rows.set(
        fieldId,
        fromValues === undefined ? (engine.rowManifest()[fieldId] ?? []) : [...fromValues.values()],
      );
    }
    return rows;
  }

  /**
   * Folds one committed batch into the session's row facts, and states where its writes landed.
   *
   * The fold reads the rows either side of the commit, which is the only record of which row used
   * to be under which key.
   */
  private moveRows(
    operations: readonly EngineOperation[],
    userWrites: readonly FieldRef[],
    priorRows: ReadonlyMap<string, readonly (string | number)[]>,
  ): RowTransitions {
    const committedRows = this.rowAddresses([...priorRows.keys()]);
    const transitions = foldRowTransitions({
      arrays: this.arrayDeclarations,
      facts: this.facts,
      priorRows,
      committedRows,
      operations,
      userWrites,
    });
    this.applyRowTransitions(transitions);
    return transitions;
  }

  /**
   * The binding keys a failed submit names: a blocking error or an unsatisfied requirement.
   *
   * The answer is read from the engine's committed state rather than from derived props,
   * deliberately: `propsOf` primes the published-snapshot cache, and a binding whose props a
   * submit had just changed would then look unchanged to the `publish` that follows, so a
   * control the user had already visited never heard that its failure was now revealed.
   */
  private failingBindings(): readonly FieldRef[] {
    const refs = new Map<string, FieldRef>();
    const consider = (fieldId: string, rowKey: string | number | undefined): void => {
      const state = this.session.engine.getField(fieldId, rowKey);
      if (state.visible && bindingErrors(state).invalid) {
        refs.set(bindingKey(fieldId, rowKey), bindingRef(fieldId, rowKey));
      }
    };
    for (const field of this.session.engine.getFormState().fields) {
      const itemMember = this.facts.get(field.fieldId)?.arrayContainerId !== undefined;
      if (!itemMember) consider(field.fieldId, undefined);
      for (const row of field.rows ?? []) consider(field.fieldId, row.rowKey);
    }
    return [...refs.values()];
  }

  /**
   * One binding's engine state, with the refusal kept for a key the store never registered.
   *
   * A binding the store keeps registered after its row left is read through the absent arm: a
   * mounted control must be able to render between the row leaving and the control unmounting,
   * and the read is not the place to refuse what the record did. A key no control ever registered
   * is a different answer: nothing in the session addresses it, so `getField` refuses it, and a
   * test or a host learns it typed the wrong key instead of reading a silent empty binding.
   */
  private engineStateOf(
    session: Session,
    fieldId: string,
    rowKey: string | number | undefined,
  ): EngineFieldState {
    const dormant =
      rowKey !== undefined &&
      (this.subscriptions.count(bindingRef(fieldId, rowKey)) > 0 ||
        this.visibilitySubscriptions.count(bindingRef(fieldId, rowKey)) > 0);
    return dormant
      ? session.engine.getFieldOrAbsent(fieldId, rowKey)
      : session.engine.getField(fieldId, rowKey);
  }

  private visibleOf(
    session: Session,
    fieldId: string,
    rowKey: string | number | undefined,
  ): boolean {
    fieldFactsOf(this.facts, fieldId, rowKey, this.source.schemaId);
    if (rowKey === undefined) {
      const field = this.fieldsById(session.engine.getFormState()).get(fieldId);
      if (field !== undefined) return field.visible;
    }
    return this.engineStateOf(session, fieldId, rowKey).visible;
  }

  private propsOf(
    session: Session,
    fieldId: string,
    rowKey: string | number | undefined,
  ): PublishedFieldProps {
    const facts = fieldFactsOf(this.facts, fieldId, rowKey, this.source.schemaId);
    const key = bindingKey(fieldId, rowKey);
    const state = this.engineStateOf(session, fieldId, rowKey);
    const base = this.snapshotOf(session, key, facts, state, fieldId, rowKey);
    return this.publishedProps(key, base, fieldId, rowKey);
  }

  /**
   * The snapshot-layer props of one binding, identity-stable while its published state holds.
   *
   * `publish` compares these — never the published extension, which is a different object by
   * construction — so a publish that moved no fact notifies nobody.
   */
  private snapshotOf(
    session: Session,
    key: string,
    facts: FieldFacts,
    state: EngineFieldState,
    fieldId: string,
    rowKey: string | number | undefined,
  ): FieldProps {
    const view = this.view.viewFor(key, this.submitCount > 0);
    const visibility = this.visibilityOf(session.engine, state, fieldId, rowKey, view.revealed);
    const renderKey = this.renderKeyOf(session, facts, fieldId, rowKey);
    return this.snapshots.read(
      session.candidate,
      session === this.session,
      key,
      renderKey,
      state,
      view,
      session.display,
      visibility,
      () => ({
        descriptor: facts.field,
        bindingKey: key,
        writers: this.writersOf(fieldId, rowKey),
      }),
    );
  }

  /**
   * The mounted lifetime of one binding's control, which survives an in-place key edit.
   *
   * A top-level binding is named by the provider's prefix and the field, so it keeps its control —
   * and the DOM node under it — across a `reset()` that replaces the writer behind it. A row
   * binding takes the ordinal of the row's handle, so the row and its controls stay mounted while
   * the committed address moves under them. A read of another engine — a preview of a change set —
   * states the identity it did not create, so a render React discards leaves nothing behind.
   */
  private renderKeyOf(
    session: Session,
    facts: FieldFacts,
    fieldId: string,
    rowKey: string | number | undefined,
  ): string {
    const idPrefix = session.display.idPrefix;
    if (rowKey === undefined) return `${idPrefix}:${fieldId}`;
    // A dormant read names no live row, so it must not create the very handle a later row would
    // inherit. The memoised address index keeps this check to one form walk per committed pass.
    const mints =
      session.engine === this.session.engine &&
      this.addresses({ fieldId, rowKey }, () => this.addressableRows());
    return this.arrays.renderKeyOf(
      facts.arrayContainerId ?? fieldId,
      fieldId,
      rowKey,
      idPrefix,
      mints,
    );
  }

  /**
   * The props a control renders: the snapshot plus the members the derivation layer does not
   * own.
   *
   * The snapshot keeps its identity while a binding's published state holds, so the extended
   * object is cached against it: the same snapshot always publishes the same props, and a new
   * snapshot publishes once. The non-throwing writers come from the store's own stable cache.
   */
  private publishedProps(
    key: string,
    base: FieldProps,
    fieldId: string,
    rowKey: string | number | undefined,
  ): PublishedFieldProps {
    const cached = this.publishedPropsMemo.get(base);
    if (cached !== undefined) return cached;
    const writers = this.tryWritersOf(fieldId, rowKey);
    const published: PublishedFieldProps = Object.freeze({
      ...base,
      announce: this.announceFor(key, base.showError, base.visibleErrors),
      trySetValue: writers.trySetValue,
      trySetNull: writers.trySetNull,
      tryRemoveValue: writers.tryRemoveValue,
    });
    this.publishedPropsMemo.set(base, published);
    return published;
  }

  /**
   * The failures a control renders now, reused while the same failures hold.
   *
   * The list is `visibleErrors` once the control shows a failure, and the painted warnings
   * alone before that. Identity follows content rather than the snapshot: an edit that moves
   * no failure keeps the array the control already rendered.
   */
  private announceFor(
    key: string,
    showError: boolean,
    visibleErrors: readonly FieldError[],
  ): readonly FieldError[] {
    const next: readonly FieldError[] = showError
      ? visibleErrors
      : Object.freeze(visibleErrors.filter(isPaintedWarning));
    const previous = this.announceMemo.get(key);
    if (previous !== undefined && sameFieldErrors(previous, next)) return previous;
    this.announceMemo.set(key, next);
    return next;
  }

  private valueStateOf(
    session: Session,
    fieldId: string,
    rowKey: string | number | undefined,
  ): ValueState {
    fieldFactsOf(this.facts, fieldId, rowKey, this.source.schemaId);
    return this.watched.read(
      session.candidate,
      session === this.session,
      bindingKey(fieldId, rowKey),
      this.engineStateOf(session, fieldId, rowKey).value,
    );
  }

  private writersOf(fieldId: string, rowKey: string | number | undefined): BindingWriters {
    const key = bindingKey(fieldId, rowKey);
    const writers = this.writers.for(key, rowKey, (address) => ({
      // A control's writers answer nothing: whether the session staged the write is the
      // handle's and the host's question, never a control's. The row address is read when the
      // callback runs, so a natural-key edit that moves the row under this control does not turn
      // the next keystroke into a write to where the row used to be.
      setValue: (value) => {
        this.write(this.refOf(fieldId, address), 'value', value);
      },
      setNull: () => {
        this.write(this.refOf(fieldId, address), 'null');
      },
      removeValue: () => {
        this.write(this.refOf(fieldId, address), 'remove');
      },
      onBlur: () => {
        const ref = this.refOf(fieldId, address);
        this.blur(ref.fieldId, ref.rowKey);
      },
    }));
    this.attemptWriters.for(key, rowKey, (address) => ({
      trySetValue: (value) =>
        this.attemptWrite(this.refOf(fieldId, address), 'value', value).outcome,
      trySetNull: () => this.attemptWrite(this.refOf(fieldId, address), 'null').outcome,
      tryRemoveValue: () => this.attemptWrite(this.refOf(fieldId, address), 'remove').outcome,
    }));
    return writers;
  }

  /** The reference one binding's callbacks write to, as the row stands when they run. */
  private refOf(fieldId: string, address: () => string | number | undefined): FieldRef {
    const rowKey = address();
    return rowKey === undefined ? { fieldId } : { fieldId, rowKey };
  }

  /** The stable non-throwing write callbacks for one binding; built beside `writersOf`. */
  private tryWritersOf(fieldId: string, rowKey: string | number | undefined): TryBindingWriters {
    this.writersOf(fieldId, rowKey);
    const writers = this.attemptWriters.get(bindingKey(fieldId, rowKey));
    if (writers === undefined) throw new Error('a binding always has attempt writers');
    return writers;
  }

  /**
   * Writes one value as the user, refusing by throwing.
   *
   * The attempt is judged the same way `attemptWrite` judges it; a refusal the record never
   * took is raised as the runtime's structured write error, except for a duplicate row key,
   * which the attempt already announced beside its control and published.
   */
  private write(
    ref: FieldRef,
    kind: 'value' | 'null' | 'remove',
    value?: WireValue,
  ): AttemptedWrite {
    const attempted = this.attemptWrite(ref, kind, value);
    if (attempted.outcome.outcome === 'refused') {
      // The record never took the refused entry, so it is still valid; what failed is the value
      // the user just typed, which the attempt already announced and published.
      if (attempted.outcome.code === 'ROW_KEY_DUPLICATE') return attempted;
      throw writeRefusalError(attempted.outcome, attempted.cause);
    }
    return attempted;
  }

  /**
   * Writes one value as the user, returning the refusal instead of throwing it.
   *
   * The guard runs before the value is parsed, so a write the rendered state does not permit
   * is refused with its own code rather than by whatever the value happens to be. The value is
   * then parsed against its declaration before the engine sees it, so a control is refused with
   * the same `INVALID_VALUE` code the session handle reports, and the boundary diagnostic rides
   * along as the attempt's cause. The engine then judges the write with its own guard, the same
   * derivation the control rendered.
   */
  private attemptWrite(
    ref: FieldRef,
    kind: 'value' | 'null' | 'remove',
    value?: WireValue,
  ): AttemptedWrite {
    const facts = fieldFactsOf(this.facts, ref.fieldId, ref.rowKey, this.source.schemaId);
    const engine = this.session.engine;
    const state = engine.getField(ref.fieldId, ref.rowKey);
    const refusal = checkWrite({
      ref,
      origin: 'user',
      access: state.access,
      enabled: state.enabled,
      primitive: facts.field.primitive,
      item: facts.arrayContainerId !== undefined || ref.rowKey !== undefined,
      changed: true,
    });
    if (refusal !== undefined) {
      // The guard refusal carries the reference the write named; the handle reports the same
      // shape, so the control's non-throwing door and the session agree code for code.
      return {
        outcome: {
          outcome: 'refused',
          code: refusal.code,
          origin: refusal.origin,
          fieldId: refusal.fieldId,
          ...(refusal.rowKey === undefined ? {} : { rowKey: refusal.rowKey }),
        },
      };
    }
    const assigned =
      ref.rowKey === undefined &&
      facts.field.primitive === 'array' &&
      facts.field.rowKey?.mode === 'assigned';
    if (kind === 'value') {
      let parsed: WireValue;
      try {
        parsed = toWireValue(value, `$.values.${ref.fieldId}`, declarationFor(facts, ref.rowKey));
      } catch (error) {
        if (!(error instanceof AxiomError)) throw error;
        return {
          outcome: {
            outcome: 'refused',
            code: 'INVALID_VALUE',
            origin: 'user',
            fieldId: ref.fieldId,
            ...(ref.rowKey === undefined ? {} : { rowKey: ref.rowKey }),
          },
          cause: error,
        };
      }
      if (assigned) {
        // An assigned array's rows carry ids no positional replacement can invent, so a container
        // that changes the row count is expressed with the structural operations that mint them.
        return this.attemptWriteAssignedArray(facts.field.fieldId, parsed, ref);
      }
      return this.finishAttempt(
        ref,
        this.writeThrough([{ kind: 'value', ref, value: parsed, origin: 'user' }], [ref]),
      );
    }
    if (assigned) {
      return this.attemptWriteAssignedArray(
        facts.field.fieldId,
        kind === 'null' ? null : undefined,
        ref,
      );
    }
    return this.finishAttempt(
      ref,
      this.writeThrough(
        [{ kind: kind === 'null' ? 'null' : 'remove', ref, origin: 'user' }],
        [ref],
      ),
    );
  }

  /**
   * Settles one engine verdict for a scalar write.
   *
   * A duplicate row key is announced beside its control and published, because the record never
   * took the entry and the control must name the entry that failed. Any other refusal is
   * returned for the caller: the throwing door raises it, the non-throwing door hands it back.
   * A commit records the provenance the engine cannot state — this binding holds a value the
   * user typed — and clears the refusal the write answered.
   */
  private finishAttempt(ref: FieldRef, written: CommittedWrite): AttemptedWrite {
    const { outcome } = written;
    if (outcome.outcome === 'refused') {
      if (outcome.code === 'ROW_KEY_DUPLICATE') {
        // The record never took the entry, so it is still valid; what failed is the value the
        // user just typed. The control announces that beside itself instead of making React
        // unwind an event handler with an engine error it cannot render.
        const duplicate = outcome.rowKey ?? ref.rowKey ?? '';
        // A row-member binding has no `rowAddressing` of its own; read the enclosing array's mode
        // so natural/value duplicate keys carry `rowName` while assigned keys stay unnamed.
        const containerId = this.facts.get(ref.fieldId)?.arrayContainerId ?? ref.fieldId;
        const addressing = this.session.engine.getField(containerId).rowAddressing;
        const rowName =
          addressing === 'natural' || addressing === 'value' ? String(duplicate) : undefined;
        this.view.markRefused(bindingKey(ref.fieldId, ref.rowKey), {
          kind: 'row-key',
          blocking: false,
          status: 'FAIL',
          code: 'ROW_KEY_DUPLICATE',
          rowKey: duplicate,
          ...(rowName === undefined ? {} : { rowName }),
        });
        this.snapshotEpoch += 1;
        this.publish();
      }
      return { outcome };
    }
    // A staged write is the host's to accept: the record has not taken it, so it is neither a
    // dirty mark nor a visit the user has made.
    if (written.staged) return { outcome, staged: true };
    this.clearStatedVerdict();
    this.recordUserWrites(written.userWrites, written.before);
    this.recordDirty = true;
    this.reconcileCommittedOptions(true);
    this.snapshotChanged();
    return { outcome };
  }

  /**
   * Replaces one assigned array through the structural operations that own its row identity,
   * returning the refusal instead of throwing it.
   *
   * A value that is neither an array nor `null` reached past the declaration parse, so it is
   * still a programmer error and throws.
   */
  private attemptWriteAssignedArray(
    fieldId: string,
    value: WireValue | null | undefined,
    ref: FieldRef,
  ): AttemptedWrite {
    const current = this.session.engine.getField(fieldId).addressableRows ?? [];
    const removed: EngineOperation[] = current.map(
      (rowKey) => ({ kind: 'removeRow', fieldId, rowKey, origin: 'user' }) as const,
    );
    let written: CommittedWrite;
    if (value === undefined || value === null) {
      // Removing the rows first retires their manifest. The final operation then preserves the
      // distinction the wire contract makes between an authored null and an absent container.
      written = this.writeThrough(
        [
          ...removed,
          value === null
            ? { kind: 'null', ref: { fieldId }, origin: 'user' }
            : { kind: 'remove', ref: { fieldId }, origin: 'user' },
        ],
        [ref],
      );
    } else {
      // The wire declaration of an array admits an array or `null`, so anything else is a caller
      // that bypassed the parse rather than a value the session can hold.
      const values = isWireArray(value) ? value : undefined;
      if (values === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'an array field holds an array or null', fieldId);
      }
      written =
        values.length === current.length
          ? this.writeThrough([{ kind: 'value', ref: { fieldId }, value, origin: 'user' }], [ref])
          : this.writeThrough(
              [
                ...removed,
                ...values.map(
                  (item) => ({ kind: 'append', fieldId, value: item, origin: 'user' }) as const,
                ),
              ],
              [ref],
            );
    }
    if (written.staged) return { outcome: written.outcome, staged: true };
    if (written.outcome.outcome === 'refused') return { outcome: written.outcome };
    this.clearStatedVerdict();
    this.recordUserWrites(written.userWrites, written.before);
    this.view.clearRefusals();
    this.recordDirty = true;
    this.reconcileCommittedOptions(true);
    this.snapshotChanged();
    return { outcome: written.outcome };
  }

  /** Records a blur on a binding the user could actually use, and publishes it. */
  private blur(fieldId: string, rowKey: string | number | undefined): void {
    const state = this.session.engine.getField(fieldId, rowKey);
    // A control the user could not use was never visited: marking it touched would reveal a
    // failure on a binding that cannot be corrected. `fillable` is the runtime's one answer for
    // that — visibility, access, the enabled rules, and the facts that stop a user write before
    // any of them (a writer owns the value, or it is a `signature_ref`). `enabled` alone is not
    // it: a `read_write` computed field is enabled and never writable.
    if (!state.fillable) return;
    this.view.markTouched(bindingKey(fieldId, rowKey), bindingRef(fieldId, rowKey));
    this.snapshotEpoch += 1;
    this.publish();
  }

  /**
   * One binding's visibility answer, structurally shared while the facts it states hold.
   *
   * The incomplete-rule set is derived from the current state of every field the binding's rules
   * read, so a write to a sibling can change it without replacing this binding's engine state.
   * The memo therefore compares the sets by value and reuses the previous object, which keeps a
   * publish from re-deriving props whose painted answer did not move.
   */
  private visibilityOf(
    engine: SessionEngine,
    state: EngineFieldState,
    fieldId: string,
    rowKey: string | number | undefined,
    revealedErrors: ReadonlySet<string>,
  ): BindingVisibility {
    const key = bindingKey(fieldId, rowKey);
    const incompleteRules = incompleteRulesOf(
      engine,
      this.facts,
      this.ruleReads,
      state,
      rowKey,
      (answeredKey) => this.view.isAnswered(answeredKey),
    );
    const cached = this.visibilityMemo.get(key);
    if (
      cached !== undefined &&
      cached.state === state &&
      cached.revealedErrors === revealedErrors &&
      sameIdSet(cached.incompleteRules, incompleteRules)
    ) {
      return cached.visibility;
    }
    const visibility: BindingVisibility = Object.freeze({
      // Reuse the cached set when its members are equal, so the memo's own identity comparison
      // can succeed on the next derivation.
      incompleteRules:
        cached !== undefined && sameIdSet(cached.incompleteRules, incompleteRules)
          ? cached.incompleteRules
          : Object.freeze(incompleteRules),
      revealedErrors,
    });
    this.visibilityMemo.set(key, {
      state,
      incompleteRules: visibility.incompleteRules,
      revealedErrors,
      visibility,
    });
    return visibility;
  }

  /**
   * Brings the sticky reveal set in line with committed state.
   *
   * A failure that is still true keeps its key even when the operand question that would decide
   * whether to paint it changed: a sentence the user has already seen must not flicker away.
   * A failure that is no longer true loses its key, so a later, different failure is judged by
   * the policy afresh rather than inheriting the old paint.
   */
  private reconcileReveal(): void {
    const policy = this.session.display.reveal;
    if (policy !== 'touched') return;
    const submitted = this.submitCount > 0;
    const engine = this.session.engine;
    for (const { key, ref } of this.view.revealCandidates()) {
      let state: EngineFieldState;
      try {
        state = engine.getField(ref.fieldId, ref.rowKey);
      } catch {
        // The row was removed by the commit this publish is delivering. Its registration is
        // retired below by the publish loop, and a row that returns is a new row with no history.
        this.view.setRevealed(ref, EMPTY_REVEALED);
        continue;
      }
      const current = bindingErrors(state).errors;
      const previous = this.view.revealedOf(key);
      const next = new Set<string>();
      if (state.visible) {
        const view = this.view.viewFor(key, submitted);
        const visibility = this.visibilityOf(engine, state, ref.fieldId, ref.rowKey, previous);
        for (const error of current) {
          // Only a blocking failure is something the session latches: a warning is painted
          // whenever it exists and needs no history, and access diagnostics are not failures.
          if (!error.blocking) continue;
          const failureKey = errorKey(error);
          // A key that survives is sticky: the failure is still true even if its operands no
          // longer make it answerable.
          if (previous.has(failureKey)) {
            next.add(failureKey);
            continue;
          }
          // A new failure is painted only once the policy lets it be: the binding has been
          // visited and every operand the rule reads has been supplied.
          const undecided =
            error.kind === 'validate' &&
            (error.status !== 'FAIL' || visibility.incompleteRules.has(error.ruleId));
          if (view.touched && !undecided) next.add(failureKey);
        }
      }
      this.view.setRevealed(ref, next);
    }
  }

  private summaryOf(session: Session): FormSummary {
    const form = session.engine.getFormState();
    const committed = session === this.session;
    const cached = committed
      ? this.summary
      : this.candidateSummary?.owner === session.candidate
        ? this.candidateSummary.cache
        : undefined;
    if (
      cached !== undefined &&
      cached.form === form &&
      cached.submitCount === this.submitCount &&
      cached.isSubmitting === this.isSubmitting &&
      cached.submitSucceeded === this.submitSucceeded &&
      cached.verdictStated === this.verdictStated &&
      cached.verdictSequence === this.verdictSequence &&
      cached.epoch === this.snapshotEpoch &&
      cached.pendingProposal === this.pendingProposal
    ) {
      return cached.summary;
    }
    const built = buildFormSummary({
      engine: session.engine,
      form,
      facts: this.facts,
      view: this.view,
      submitCount: this.submitCount,
      isSubmitting: this.isSubmitting,
      submitSucceeded: this.submitSucceeded,
      verdictStated: this.verdictStated,
      verdictSequence: this.verdictSequence,
      reveal: session.display.reveal,
      ruleReads: this.ruleReads,
      pendingProposal: this.pendingProposal,
      visibilityOf: (fieldId, rowKey) =>
        this.visibilityOf(
          session.engine,
          session.engine.getField(fieldId, rowKey),
          fieldId,
          rowKey,
          this.view.revealedOf(bindingKey(fieldId, rowKey)),
        ),
    });
    // Candidate summaries share structure with committed state, but have their own cache slot:
    // an aborted render must not replace the snapshot a committed subscriber last read.
    const previous = cached ?? (committed ? undefined : this.summary);
    const summary =
      previous !== undefined && sameFormSummary(previous.summary, built) ? previous.summary : built;
    const next: SummaryCache = {
      form,
      submitCount: this.submitCount,
      isSubmitting: this.isSubmitting,
      submitSucceeded: this.submitSucceeded,
      verdictStated: this.verdictStated,
      verdictSequence: this.verdictSequence,
      epoch: this.snapshotEpoch,
      pendingProposal: this.pendingProposal,
      summary,
    };
    if (committed) this.summary = next;
    else this.candidateSummary = { owner: session.candidate, cache: next };
    return summary;
  }

  private publishForm(): void {
    if (this.formSubscriptions.size === 0) return;
    const summary = this.summaryOf(this.session);
    if (summary === this.published) return;
    this.published = summary;
    for (const listener of [...this.formSubscriptions]) listener();
  }

  private warningsOf(session: Session): readonly FormWarning[] {
    const form = session.engine.getFormState();
    const committed = session === this.session;
    const cached = committed
      ? this.warningsCache
      : this.candidateWarningsCache?.owner === session.candidate
        ? this.candidateWarningsCache
        : undefined;
    if (
      cached !== undefined &&
      cached.form === form &&
      cached.presentation === session.presentation
    ) {
      return cached.warnings;
    }
    const built = deriveFormWarnings(form, session.presentation, this.fieldsById(form));
    const previous =
      cached?.warnings ?? (committed ? this.publishedWarnings : this.warningsCache?.warnings);
    const warnings = previous !== undefined && sameFormWarnings(previous, built) ? previous : built;
    if (committed) {
      this.warningsCache = { form, presentation: session.presentation, warnings };
    } else {
      this.candidateWarningsCache = {
        owner: session.candidate,
        form,
        presentation: session.presentation,
        warnings,
      };
    }
    return warnings;
  }

  private publishWarnings(): void {
    if (this.warningSubscriptions.size === 0) return;
    const warnings = this.warningsOf(this.session);
    if (this.publishedWarnings !== undefined && warnings === this.publishedWarnings) return;
    this.publishedWarnings = warnings;
    for (const listener of [...this.warningSubscriptions]) listener();
  }

  /**
   * Records that committed state moved on: nothing previewed survives it, the next read
   * re-derives, and the change is owed to subscribers until a publish delivers it. A caller that
   * publishes does so deliberately, so a reconfigure applied during a render stays silent until
   * the commit boundary delivers it.
   */
  private markChanged(): void {
    this.previewed = undefined;
    this.previewedBaseInputs = undefined;
    this.snapshotEpoch += 1;
    this.pendingPublish = true;
  }

  /** One committed-state change, delivered to its subscribers now. */
  private snapshotChanged(): void {
    this.markChanged();
    this.publish();
  }

  /**
   * Baselines every binding from the record a session opened with.
   *
   * The record is read once here, not per derivation: the baseline is what `dirty` compares a
   * binding against, and only this moment and a reset define it.
   */
  private captureBaseline(engine: SessionEngine): void {
    const form = engine.getFormState();
    this.view.capture(form, heldValuesOf(engine.values(), form, this.facts));
  }

  private newCandidate(
    engine: SessionEngine,
    inputs: SessionInputs,
    display: DisplayOptions,
    presentation: SessionPresentation,
    overrides: FormStoreOverrides,
  ): FormCandidate {
    this.nextRevision += 1;
    return Object.freeze({
      engine,
      inputs,
      overrides,
      display,
      presentation,
      revision: this.nextRevision,
    });
  }

  private newSession(
    engine: SessionEngine,
    inputs: SessionInputs,
    display: DisplayOptions,
    presentation: SessionPresentation,
    overrides: FormStoreOverrides,
  ): Session {
    const candidate = this.newCandidate(engine, inputs, display, presentation, overrides);
    this.previewed = candidate;
    this.previewedBaseInputs = inputs;
    return { engine, inputs, display, presentation, candidate };
  }

  private sessionOf(candidate: FormCandidate): Session {
    if (candidate === this.session.candidate) return this.session;
    return {
      engine: candidate.engine,
      inputs: candidate.inputs,
      display: candidate.display,
      presentation: candidate.presentation,
      candidate,
    };
  }

  private samePreviewedView(
    candidate: FormCandidate,
    previewedBaseInputs: SessionInputs,
    inputs: SessionInputs,
    display: DisplayOptions,
    presentation: SessionPresentation,
    overrides: FormStoreOverrides,
  ): boolean {
    return (
      sameInputs(previewedBaseInputs, inputs) &&
      sameDisplay(candidate.display, display) &&
      candidate.presentation === presentation &&
      sameOverrides(candidate.overrides, overrides)
    );
  }

  /**
   * The inputs one evaluation runs with: the host's props, with the inputs an event handler
   * installed beside them.
   *
   * A prop is the authority for the input it states; an imperative `setAccess`/`setContext`/
   * `setEnv` stays in force only while the props name none, so a host that drives an input from
   * props is never overridden by its own earlier call.
   */
  private effective(overrides: FormStoreOverrides): SessionInputs {
    const resolved = resolveSessionInputs(overrides);
    const inputs =
      resolved.overlay !== undefined ||
      resolved.access !== undefined ||
      this.imperativeOverlay === undefined
        ? resolved
        : { ...resolved, overlay: this.imperativeOverlay };
    return {
      ...inputs,
      optionDomains: this.optionLifecycle.domains(),
      ...(overrides.context === undefined && this.imperativeContext !== undefined
        ? { context: this.imperativeContext }
        : {}),
      ...(overrides.env === undefined && this.imperativeEnv !== undefined
        ? { env: this.imperativeEnv }
        : {}),
    };
  }

  private defaultDisplay(): DisplayOptions {
    return {
      reveal: DEFAULT_POLICY,
      maskedDisplay: undefined,
      valueDisplay: undefined,
      onMissingArgument: undefined,
      idPrefix: this.idPrefix,
    };
  }

  /**
   * Replays the session writes a re-opened engine keeps.
   *
   * The host's current declaration comes first. Beside it travel the engine's references that
   * are the *user's* own writes, and nothing else: a host claim the props no longer state is
   * dropped, so a revoked unlock does not become session-owned, while a claim the user has since
   * written at is kept — the engine cannot tell the two apart, and subtracting it blanks the
   * control mid-edit. Only `reset()` retires a user write.
   */
  private writesFor(inputs: SessionInputs): readonly FieldRef[] {
    const engineWrites = this.session.engine.sessionWrites();
    const live = new Set(engineWrites.map(writeKey));
    for (const key of this.userWrites) {
      // A binding the engine no longer reports was removed with its row: its entry would only
      // grow the set without ever matching a claim again.
      if (!live.has(key)) this.userWrites.delete(key);
    }
    const claimed = new Set(this.session.inputs.sessionWrites.map(writeKey));
    const writes = new Map<string, FieldRef>();
    for (const ref of inputs.sessionWrites) writes.set(writeKey(ref), ref);
    for (const ref of engineWrites) {
      const key = writeKey(ref);
      if (writes.has(key)) continue;
      if (claimed.has(key) && !this.userWrites.has(key)) continue;
      writes.set(key, ref);
    }
    return [...writes.values()];
  }

  private open(
    inputs: SessionInputs,
    values: Readonly<Record<string, WireValue>>,
    sessionWrites: readonly FieldRef[],
    identity: Readonly<Record<string, readonly string[]>> | undefined,
  ): SessionEngine {
    return this.source.openEngine({
      input: evaluationInputOf(inputs, values, sessionWrites),
      env: inputs.env,
      ...(identity === undefined ? {} : { identity }),
      ports: {
        ...(this.idFactory === undefined ? {} : { idFactory: this.idFactory }),
        ...(inputs.optionDomains === undefined ? {} : { optionDomains: inputs.optionDomains }),
      },
    });
  }
}

/**
 * Whether a revealed failure paints before the control shows a failure.
 *
 * A decided warning is visible without making the control invalid. A deferred check is a
 * handoff the device has not decided, never a sentence a control paints.
 */
function isPaintedWarning(error: FieldError): boolean {
  return error.kind === 'validate' && error.severity === 'warn' && error.status !== 'DEFERRED';
}

/** Whether two value states state the same value, for the "did the value move" question. */
function sameValueState(left: ValueState, right: ValueState): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'value')
    return right.kind === 'value' && sameWireValue(left.value, right.value);
  if (left.kind === 'withheld') return right.kind === 'withheld' && left.reason === right.reason;
  return true;
}

/** The value one binding held in a retained pre-commit form, through that snapshot's index. */
function priorValueOf(index: FormStateIndex, ref: FieldRef): ValueState | undefined {
  const field = index.field(ref.fieldId);
  if (field === undefined) return undefined;
  if (ref.rowKey === undefined) return field.value;
  return index.row(field, ref.rowKey)?.value;
}

/**
 * One binding's value after a write, or `undefined` when committed state no longer addresses it.
 *
 * A write may re-key a row and retire the reference it was issued for. The write still committed;
 * what it cannot answer is whether the old binding's value moved, and a retired binding has no
 * touch fact to carry.
 */
function valueAfter(engine: SessionEngine, ref: FieldRef): ValueState | undefined {
  try {
    return engine.getField(ref.fieldId, ref.rowKey).value;
  } catch {
    return undefined;
  }
}

/** The binding key one session write names, so a host claim and an engine write can be matched. */
function writeKey(ref: FieldRef): string {
  return bindingKey(ref.fieldId, ref.rowKey);
}

/** The empty reveal set, shared so a retired row's entry is cleared without an allocation. */
const EMPTY_REVEALED: ReadonlySet<string> = Object.freeze(new Set<string>());

/** The before value of a binding the batch itself introduced. */
const ABSENT_VALUE: ValueState = Object.freeze({ kind: 'absent' });

/**
 * What a staged write answers: the record has not taken it, and nothing was refused.
 *
 * `queued` is the outcome union's "not applied yet" arm, which is exactly the fact: applying the
 * proposal is the only thing that writes it.
 */
const STAGED: CommittedWrite = Object.freeze({
  outcome: Object.freeze({ outcome: 'queued' as const }),
  staged: true,
  userWrites: [],
  before: [],
});

/** Whether an engine operation mutates record values or array rows (as opposed to session inputs). */
function isRecordOperation(operation: EngineOperation): boolean {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
    case 'append':
    case 'insert':
    case 'removeRow':
    case 'move':
      return true;
    case 'context':
    case 'env':
    case 'access':
      return false;
    default:
      return assertNever(operation);
  }
}

/** One binding moving to the address its row now holds, as its two keys and its two references. */
interface RenameMove {
  readonly fromKey: string;
  readonly toKey: string;
  readonly from: FieldRef;
  readonly to: FieldRef;
  readonly toRowKey: string | number;
}

/** Every array the artifact declares, with the record path its value lives at. */
function arrayDeclarationsOf(facts: ReadonlyMap<string, FieldFacts>): readonly ArrayDeclaration[] {
  const declarations: ArrayDeclaration[] = [];
  for (const [fieldId, entry] of facts) {
    if (entry.field.primitive === 'array' && entry.arrayContainerId === undefined) {
      declarations.push({ fieldId, path: entry.path });
    }
  }
  return Object.freeze(declarations);
}

/** Each array's member fields, indexed once so one moved row's bindings need no artifact walk. */
function membersByArrayOf(
  facts: ReadonlyMap<string, FieldFacts>,
): ReadonlyMap<string, readonly string[]> {
  const members = new Map<string, string[]>();
  for (const [fieldId, entry] of facts) {
    const containerId = entry.arrayContainerId;
    if (containerId === undefined) continue;
    const list = members.get(containerId);
    if (list === undefined) members.set(containerId, [fieldId]);
    else list.push(fieldId);
  }
  return new Map([...members].map(([fieldId, list]) => [fieldId, Object.freeze(list)] as const));
}

/** One array's renames, in the order the fold stated them. */
function groupRenames(renames: readonly RowRename[]): ReadonlyMap<string, readonly RowRename[]> {
  const byArray = new Map<string, RowRename[]>();
  for (const rename of renames) {
    const list = byArray.get(rename.arrayFieldId);
    if (list === undefined) byArray.set(rename.arrayFieldId, [rename]);
    else list.push(rename);
  }
  return byArray;
}

/** Every binding one array's renames move: the array itself and each member field it holds. */
function bindingMoves(
  fieldIds: readonly string[],
  renames: readonly RowRename[],
): readonly RenameMove[] {
  const moves: RenameMove[] = [];
  for (const rename of renames) {
    for (const fieldId of fieldIds) {
      moves.push({
        fromKey: bindingKey(fieldId, rename.fromRowKey),
        toKey: bindingKey(fieldId, rename.toRowKey),
        from: bindingRef(fieldId, rename.fromRowKey),
        to: bindingRef(fieldId, rename.toRowKey),
        toRowKey: rename.toRowKey,
      });
    }
  }
  return moves;
}

/** Moves the members one batch of renames carried, in two phases so a swap is safe. */
function migrateSet(keys: Set<string>, moves: readonly RenameMove[]): void {
  const moved: string[] = [];
  for (const move of moves) {
    if (!keys.delete(move.fromKey)) continue;
    moved.push(move.toKey);
  }
  for (const key of moved) keys.add(key);
}

/**
 * The monotonic sequence one staged proposal carries, or `undefined` for a proposal the
 * `propose` door derived outside the staging machine.
 *
 * The member is read through a guard rather than a cast: `Proposal` deliberately does not state
 * it, because a proposal that was never staged has no order to compare.
 */
function sequenceOf(proposal: Proposal): number | undefined {
  if (!('sequence' in proposal)) return undefined;
  const sequence: unknown = proposal['sequence'];
  return typeof sequence === 'number' ? sequence : undefined;
}

function sameDisplay(left: DisplayOptions, right: DisplayOptions): boolean {
  // The prefix is constant for a session, and compared anyway: a display that names a different
  // one is a display belonging to another form, not an unchanged one.
  if (left.idPrefix !== right.idPrefix) return false;
  if (left.reveal !== right.reveal) return false;
  if (left.valueDisplay !== right.valueDisplay) return false;
  if (left.onMissingArgument !== right.onMissingArgument) return false;
  return sameMaskedDisplay(left.maskedDisplay, right.maskedDisplay);
}

function sameMaskedDisplay(
  left: MaskedDisplay | undefined,
  right: MaskedDisplay | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  if (typeof left === 'string' || typeof right === 'string') return false;
  if (typeof left === 'function' || typeof right === 'function') return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  );
}
