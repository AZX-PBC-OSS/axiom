import type {
  CandidateDelta,
  CompiledField,
  ContextRoot,
  Engine,
  EngineCandidate,
  EngineFieldExplanation,
  EngineOperation,
  EngineOutcome,
  EnginePorts,
  EvaluationEnv,
  EvaluationInput,
  ExplainFieldOptions,
  FieldRef,
  FormBlocker,
  FormState,
  LayoutNodeView,
  ReportFacts,
  SchemaLocaleResolution,
  SessionRefusal,
} from '@azx-pbc/axiom-runtime';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import type { SchemaDiagnostic, TranslationGap } from '@azx-pbc/axiom-compiler';

/**
 * The preview handle a builder renders from.
 *
 * A preview is a live, ephemeral form: it evaluates the document an author is editing so the UI
 * can show it, and it is *not* a deployable artifact. The distinction is the type, not a naming
 * convention. The handle carries a derived `FormState` whose report states no digest, and an
 * engine whose every report-bearing member is narrowed the same way. No member returns the
 * compiled schema, the artifact, or anything from which one could be serialised into a
 * deployment.
 *
 * **Both** digests a build states are withheld, not only the report's. `ReportFacts` is the
 * report body without `reportHash`, and it still carries `behaviorHash` — the artifact's own
 * behaviour commitment, which the compiler's publish gate compares evidence against
 * (`readinessGaps`). Because behaviour hashes strip presentation, the preview's value is
 * *identical* to the strict build's, so a preview that stated it would hand a host a correct
 * answer to "what will this ship" for a document that has not even been translated. A preview
 * therefore narrows the body to `PreviewReportFacts` and states neither digest.
 */

/** A report body without either digest a deployment is read from. */
export type PreviewReportFacts = Omit<ReportFacts, 'behaviorHash'>;

/** The derived form state a preview states: the runtime's own, with its report narrowed. */
export type PreviewFormState = Omit<FormState, 'report'> & {
  readonly report: PreviewReportFacts;
};

/** What a caller may supply to a preview engine; the artifact is already fixed. */
export interface PreviewEngineConfig {
  /** The record the session starts from; an empty record when the caller states none. */
  readonly input?: EvaluationInput | undefined;
  readonly env?: EvaluationEnv | undefined;
  /**
   * The row keys a resumed draft already assigned, replayed so the session addresses the same
   * rows rather than minting fresh ids for them.
   */
  readonly identity?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly ports?: EnginePorts | undefined;
}

/**
 * A proposal a preview session can commit, with its report and form state narrowed.
 *
 * `Engine.preview` seals the report of the state the operations would produce, and a sealed
 * report carries a digest. That digest is one of the two values a preview must not hand a
 * caller, so the proposal states the report's body and nothing a build could be mistaken for.
 * Commit maps this narrowed view back to the session's original owned candidate.
 */
export type PreviewCandidate = Omit<EngineCandidate, 'report' | 'form' | 'session'> & {
  readonly report: PreviewReportFacts;
  readonly form: PreviewFormState;
};

/** The audit trail behind one binding, without either digest a deployment is read from. */
export type PreviewFieldExplanation = Omit<EngineFieldExplanation, 'reportHash' | 'behaviorHash'>;

/**
 * A delta stated by a preview, with the two report digests withheld.
 *
 * The candidate delta names the reports before and after a change set, and both are digests a
 * build is read from. A preview states the same facts with those two members removed, exactly as
 * it states a proposal without a sealed report's digest.
 */
export type PreviewCandidateDelta = Omit<CandidateDelta, 'baseReportHash' | 'candidateReportHash'>;

/** A proposal a preview session can commit, with its report, form state and delta narrowed. */
export type PreviewProposal = {
  readonly outcome: 'proposed';
  readonly candidate: PreviewCandidate;
  /**
   * The blockers the change set adds, computed without sealing either report.
   *
   * A host that only decides whether a write is worth confirming reads this and nothing else, so
   * a staged write that is never inspected pays no canonicalisation or hash.
   */
  readonly addedBlockers: readonly FormBlocker[];
  /**
   * The whole delta, built lazily on first read with the two report digests withheld.
   */
  readonly delta: PreviewCandidateDelta;
};

/**
 * The `Engine` members a preview forwards unchanged: every member that states no digest.
 *
 * Stated as an allow-list rather than as the complement of the narrowed members, so a member the
 * runtime gains is absent from a preview until someone classifies it here. A deny-list would
 * forward it by default, and a runtime is likelier to grow a member that states a report than one
 * that cannot: that addition is exactly the one a deny-list would hand a preview engine
 * unchecked. Under this list the same addition fails `pnpm typecheck` at each producer's
 * `Record<Exclude<keyof Engine, keyof PreviewEngine>, never>` constraint, which rejects both
 * omitting the new member and forwarding it raw until it is classified here or narrowed on
 * `PreviewEngine`. The `Pick` below also rejects a stale key when `Engine` removes or renames
 * one.
 *
 * `@azx-pbc/axiom-react` states the same list for its own preview door, and the two cannot share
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
 * A live session over the preview artifact, with every hash a deployment could be read from
 * removed.
 *
 * Every operation, subscription and derived state of `Engine` is available. Five members answer
 * with a sealed report or a state that carries one — `report`, `getFormState`, `preview`,
 * `propose` and `explainField` — and each is narrowed here to the report's digest-free body.
 * `commit` is the sixth narrowed member: it maps the narrowed candidate back to the original,
 * whose owning session checks its basis and operations. Everything else is
 * `PreviewEnginePassthroughKey`, and nothing else.
 */
export type PreviewEngine = Pick<Engine, PreviewEnginePassthroughKey> & {
  readonly report: () => PreviewReportFacts;
  readonly getFormState: () => PreviewFormState;
  readonly preview: (operations: readonly EngineOperation[]) => PreviewCandidate | SessionRefusal;
  readonly propose: (operations: readonly EngineOperation[]) => PreviewProposal | SessionRefusal;
  readonly commit: (candidate: PreviewCandidate) => EngineOutcome;
  readonly explainField: (
    fieldId: string,
    rowKey?: string | number,
    options?: ExplainFieldOptions,
  ) => PreviewFieldExplanation;
};

/** The preview could not be built: the document does not compile, or the locale is not carried. */
export interface PreviewFailure {
  readonly ok: false;
  readonly previewOnly: true;
  /** Why no preview exists, in the compiler's own vocabulary, so an editor underlines them. */
  readonly diagnostics: readonly SchemaDiagnostic[];
}

/**
 * A live preview of the document, with every member opaque about the artifact beneath it.
 *
 * Beyond the derived state and the outstanding gaps, the handle states every fact a form
 * session needs to bind and paint the draft: the field declarations, the catalogue's locales,
 * the context roots, the rule reads and the messages. It states them with the runtime's own
 * types and never with the artifact's, so a preview handle is structurally the React bindings'
 * draft source without the builder importing them, and neither package depends on the other.
 */
export interface PreviewSuccess {
  readonly ok: true;
  readonly previewOnly: true;
  /**
   * SHA-256 of the authored source document the preview was built from.
   *
   * It identifies *the draft*, not a build: two edits to one field produce two hashes, and the
   * same draft always produces the same one. It is deliberately not a report hash.
   */
  readonly sourceHash: string;
  /**
   * The compilation identity of the tables this preview compiled the draft against.
   *
   * A table's columns, kind and hit policy are derived from the document digest the compiler
   * sealed, so a declaration's identity is the table, its version and that digest. A live session
   * holds values entered against one set of tables, so a handle whose datasets moved is a
   * different behaviour and a provider refuses to adopt it in place.
   */
  readonly datasetHash: string;
  readonly schemaId: string;
  /** The draft's field declarations, which a control binds and a renderer places. */
  readonly fields: readonly CompiledField[];
  /**
   * The locales this handle's form paints, and the one it paints by default.
   *
   * A preview holds the language the author wrote for every slot still waiting for a translation,
   * so these are the languages actually on screen rather than the draft's declared set. A reader is
   * told `lang`/`dir` from the resolution, and a request for a language the form holds no text in
   * is answered with the default rather than with a language nobody wrote.
   */
  readonly locales?: readonly string[];
  readonly defaultLocale?: string;
  /** The gate a caller acts on when it names none, when the draft designates one. */
  readonly primaryGateId?: string;
  /** The declared context roots a session may set. */
  readonly contextRoots?: readonly ContextRoot[];
  /** Every rule's declared reads, so a failure waits for the operands it needs. */
  readonly ruleReads: ReadonlyMap<string, readonly FieldRef[]>;
  /**
   * Every rule that decides exactly one binding, by rule id.
   *
   * A warning dialog that names a reported `ruleId` links it to the control it is about through
   * this map, so a host never reads the draft document to answer it. A rule naming several
   * bindings, or none, is absent: one rule id cannot name one control.
   */
  readonly ruleTargets: ReadonlyMap<string, string>;
  /**
   * Renders one catalogue message with the text the preview compiled for it.
   *
   * `locale` is a request resolved against the preview's own catalogue, so a malformed tag keeps the
   * runtime's `invalid_tag` refusal and a caller learns which catalogued language it asked for. The
   * words are the ones the fallback compiled for that key: the language the preview shows where the
   * author wrote the slot in it, otherwise the authored text the slot borrows, filed under the locale
   * it was written in, so plural branches are always judged by the rules of the language they are in.
   * A key the draft does not declare, or one with no text in any locale, renders as the key itself.
   */
  readonly formatMessage: (
    key: string,
    locale?: string,
    params?: Readonly<Record<string, MessageParam>>,
  ) => string;
  /** Whether the draft's catalogue declares one message key. */
  readonly hasMessage: (key: string) => boolean;
  /** The locale a request selects, resolved through the preview's own catalogue. */
  readonly resolveLocale: (requested?: string) => SchemaLocaleResolution;
  /** The layout chrome one record evaluates to; presentation only, so it carries no report. */
  readonly evaluateLayout: (
    input: EvaluationInput,
    env?: EvaluationEnv,
  ) => readonly LayoutNodeView[];
  /** The form the preview's record evaluates to, with no digest in its report. */
  readonly state: PreviewFormState;
  /** Every declared locale a catalogue entry is missing, from the compiler's own walk. */
  readonly translationGaps: readonly TranslationGap[];
  /** Evaluates another record against the same preview artifact, purely. */
  readonly evaluatePreview: (input: EvaluationInput, env?: EvaluationEnv) => PreviewFormState;
  /** Opens a live session over the same preview artifact. */
  readonly createPreviewEngine: (config?: PreviewEngineConfig) => PreviewEngine;
}

/** A preview or the reasons there is none. */
export type PreviewCompileResult = PreviewSuccess | PreviewFailure;
