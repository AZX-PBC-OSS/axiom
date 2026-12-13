import type {
  CompiledField,
  ContextRoot,
  Engine,
  EngineOperation,
  EngineOutcome,
  EnginePorts,
  EvaluationEnv,
  EvaluationInput,
  ExplainFieldOptions,
  FieldRef,
  FormBlocker,
  LayoutNodeView,
  SchemaLocaleResolution,
  SessionRefusal,
} from '@azx-pbc/axiom-runtime';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import type {
  DraftSessionCandidate,
  DraftSessionCandidateDelta,
  DraftSessionExplanation,
  DraftSessionFormState,
  DraftSessionReport,
} from './session-engine.js';

/**
 * A preview's report body: the runtime's facts without either digest a build is read from.
 *
 * A draft has no build to name, so it states no `reportHash`; and because behaviour hashes strip
 * presentation, stating `behaviorHash` would answer "what will this ship" for a document that has
 * not been shipped. Both are withheld by the type, not by a convention.
 */
export type PreviewReportFacts = DraftSessionReport;

/** The derived form state a preview states: the runtime's own, with its report narrowed. */
export type PreviewFormState = DraftSessionFormState;

/** A candidate a preview derived, with its report and form state narrowed. */
export type PreviewCandidate = DraftSessionCandidate;

/** What applying a preview's change set would move, with the two report digests withheld. */
export type PreviewCandidateDelta = DraftSessionCandidateDelta;

/** One binding's audit trail behind a preview, without either deployment digest. */
export type PreviewFieldExplanation = DraftSessionExplanation;

/**
 * What a preview session opens an engine with; the artifact underneath is already fixed.
 *
 * `identity` replays the row keys a resumed draft carries, so a preview reopened over a saved
 * draft addresses the same rows rather than acquiring fresh ids.
 */
export interface PreviewEngineConfig {
  /** The record the session starts from; the empty record when the caller states none. */
  readonly input?: EvaluationInput | undefined;
  readonly env?: EvaluationEnv | undefined;
  readonly identity?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly ports?: EnginePorts | undefined;
}

/** A proposal a preview session derived, stated without a sealed report's digest. */
export interface PreviewProposal {
  readonly outcome: 'proposed';
  readonly candidate: PreviewCandidate;
  readonly addedBlockers: readonly FormBlocker[];
  readonly delta: PreviewCandidateDelta;
}

/**
 * The `Engine` members a preview forwards unchanged: every member that states no digest.
 *
 * Stated as an allow-list rather than as the complement of the narrowed members, so a member the
 * runtime gains is absent from a preview until someone classifies it here. A deny-list would
 * forward it by default, and a runtime is likelier to grow a member that states a report than one
 * that cannot: that addition is exactly the one a deny-list would hand a draft engine unchecked.
 * Under this list the same addition fails `pnpm typecheck` at each producer's
 * `Record<Exclude<keyof Engine, keyof PreviewEngine>, never>` constraint, which rejects both
 * omitting the new member and forwarding it raw until it is classified here or narrowed on
 * `PreviewEngine`. The `Pick` below also rejects a stale key when `Engine` removes or renames
 * one.
 *
 * `@azx-pbc/axiom-builder` states the same list for its own preview door, and the two cannot share
 * it: the dependency graph runs builder -> runtime <- react.
 */
type PreviewEnginePassthroughKey =
  | 'getField'
  | 'getFieldOrAbsent'
  | 'lastPass'
  | 'inspectFieldDeps'
  | 'exportSubmission'
  | 'tryExportSubmission'
  | 'values'
  | 'rowManifest'
  | 'rowIdentity'
  | 'sessionWrites'
  | 'setValue'
  | 'setNull'
  | 'removeValue'
  | 'setContext'
  | 'setEnv'
  | 'setAccess'
  | 'append'
  | 'insert'
  | 'remove'
  | 'move'
  | 'moveRow'
  | 'batch'
  | 'hydrate'
  | 'subscribe'
  | 'subscribeForm'
  | 'subscriptionCount';

/**
 * A live preview session, with every member a deployment could be read from narrowed.
 *
 * Every operation, subscription and derived state of the runtime's `Engine` is available; the
 * five members that answer with a sealed report or a state carrying one state the digest-free
 * body instead. `commit` is the sixth narrowed member, and nothing else is forwarded. It maps
 * the narrowed proposal back to the candidate the source owns, so a preview applies exactly
 * the change set it showed. Because the narrowed candidate carries no session, a candidate this
 * engine did not derive (a proposal whose basis moved, or one a host rebuilt) is refused with
 * `STALE_BASIS` and never thrown: the apply door stays an outcome a host branches on, exactly as
 * the runtime's own engine answers.
 */
export interface PreviewEngine extends Pick<Engine, PreviewEnginePassthroughKey> {
  report(): PreviewReportFacts;
  /**
   * The committed form state, identity-stable until a commit moves it.
   *
   * The session's layout, summary and row indexes are keyed by this object, just as they are by
   * the runtime engine's own state. Narrowing must therefore memoise against the underlying
   * `FormState`, not allocate a fresh wrapper on every read.
   */
  getFormState(): PreviewFormState;
  preview(operations: readonly EngineOperation[]): PreviewCandidate | SessionRefusal;
  propose(operations: readonly EngineOperation[]): PreviewProposal | SessionRefusal;
  commit(candidate: PreviewCandidate): EngineOutcome;
  explainField(
    fieldId: string,
    rowKey?: string | number,
    options?: ExplainFieldOptions,
  ): PreviewFieldExplanation;
}

/**
 * What a `<PreviewFormProvider>` mounts over: one opaque draft handle and nothing deployable.
 *
 * It states every fact a form session needs and none of the three an artifact is read from: no
 * `CompiledSchema`, no `reportHash`, no `behaviorHash`. The producer is whichever authoring tool
 * owns the draft, which is why `createPreviewEngine` is the only way a session is opened: the
 * React layer never holds, constructs or retains an artifact in preview mode.
 */
export interface PreviewFormSource {
  /** Marks the source as a draft, so a handle or a report cannot be mistaken for a build. */
  readonly previewOnly: true;
  /**
   * SHA-256 of the draft this handle was produced from.
   *
   * It identifies the draft, not a build: two edits to one field produce two hashes and the same
   * draft always produces the same one. A provider refuses a swap to a different hash, because
   * the values a user entered against one draft are not a record of another.
   */
  readonly sourceHash: string;
  /**
   * The compilation identity of the datasets this handle compiled the draft against.
   *
   * A dataset is behaviour, not presentation: the tables a rule looks up decide its verdict and
   * the options a control offers. It is therefore part of what a live session is a session
   * *of*, alongside `sourceHash`, and a provider refuses a swap that moves it for the same
   * reason: a record entered against one set of tables is not a record of another.
   */
  readonly datasetHash: string;
  readonly schemaId: string;
  /** The draft's field declarations, which a control binds and a renderer places. */
  readonly fields: readonly CompiledField[];
  /**
   * The locales this source paints text in, and the one it paints by default.
   *
   * A preview paints the language the draft's author wrote for every slot still waiting for a
   * translation, so this is the set on screen rather than the set the draft is complete in. Paint
   * `lang` and `dir` from `resolveLocale`, which answers out of this same set, so a reader is told
   * the language of the words it is reading.
   */
  readonly locales?: readonly string[] | undefined;
  readonly defaultLocale?: string | undefined;
  /** The gate a caller acts on when it names none, when the draft designates one. */
  readonly primaryGateId?: string | undefined;
  /** The declared context roots a session may set, matching the runtime's own declarations. */
  readonly contextRoots?: readonly ContextRoot[] | undefined;
  /**
   * Every rule's declared reads, so a failure waits for the operands it needs.
   *
   * A producer that can inspect its own draft states them; one that cannot omits them, and every
   * rule then reads as complete, which can only paint a failure the engine already decided.
   */
  readonly ruleReads?: ReadonlyMap<string, readonly FieldRef[]> | undefined;
  /**
   * Every rule's declared target field, by rule id.
   *
   * A rule that targets one binding states it here so a host warning dialog can link a reported
   * `ruleId` back to the control it is about without reading the draft document. A rule that
   * targets several bindings, or none, states no entry: one rule id cannot name one control.
   */
  readonly ruleTargets?: ReadonlyMap<string, string> | undefined;
  /**
   * Renders one catalogue message the source holds words for.
   *
   * The locale is a request resolved against the draft's own catalogue, and the text is the one the
   * source holds for that key: a preview borrows the author's words for a slot still waiting for a
   * translation and states the language it borrowed them from. A key the catalogue does not declare
   * renders as the key itself: a preview shows host-supplied option labels and half-translated
   * drafts, so an unknown key is a state to paint rather than a crash. `params`
   * arrive already formatted: the host's `FormatValue` display port turns a money amount, a date
   * or an instant into text before this door sees it, so a producer never derives display text
   * from a wire spelling.
   */
  readonly formatMessage: (
    key: string,
    locale?: string,
    params?: Readonly<Record<string, MessageParam>>,
  ) => string;
  /**
   * Whether the draft's catalogue declares one message key, when the producer can answer it.
   *
   * `useFormatMessage` renders an undeclared key as the key; without this door every key is
   * treated as declared, so `formatMessage` is the one place that answers membership.
   */
  readonly hasMessage?: ((key: string) => boolean) | undefined;
  /**
   * Resolves a requested locale against the draft's painted catalogue.
   *
   * `formatMessage` validates against this same catalogue, including a single-locale catalogue
   * whose artifact declares neither `locales` nor `defaultLocale`. The answer supplies direction
   * and language attributes even when no message is being rendered. A source with per-slot
   * fallback still renders each key in the language it actually holds for that key.
   */
  readonly resolveLocale: (requested?: string) => SchemaLocaleResolution;
  /**
   * Evaluates the draft's layout chrome for one record.
   *
   * Presentation only, so nothing it reads can reach a sealed decision.
   */
  readonly evaluateLayout: (
    input: EvaluationInput,
    env?: EvaluationEnv,
  ) => readonly LayoutNodeView[];
  /** Opens a live session over the same draft: the only engine a preview ever evaluates with. */
  readonly createPreviewEngine: (config?: PreviewEngineConfig) => PreviewEngine;
}
