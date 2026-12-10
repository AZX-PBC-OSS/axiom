import type {
  CandidateDelta,
  Engine,
  EngineCandidate,
  EngineFieldExplanation,
  EngineOperation,
  EngineOutcome,
  EnginePorts,
  EvaluationEnv,
  EvaluationInput,
  ExplainFieldOptions,
  FormBlocker,
  FormState,
  ReportFacts,
  SessionRefusal,
} from '@azx-pbc/axiom-runtime';

/**
 * The report a session states.
 *
 * A compiled session states the runtime's own report facts, whose behaviour hash it always holds,
 * with the report digest `getReport()` seals added: both are required, never optional, so a
 * consumer of `FormProvider` reads `string` and never has to distinguish a missing digest from an
 * absent one. A draft states the same facts with both withheld.
 */
export type SessionReport = (ReportFacts & { readonly reportHash: string }) | DraftSessionReport;

/**
 * A preview session's report: the same facts without either digest.
 *
 * Neither member may travel out of a draft: `reportHash` would name a build that does not exist
 * and `behaviorHash` would answer what the draft will ship. They are stated as `never` rather
 * than omitted so the union below has a discriminant to narrow on, and so no consumer can read
 * either one as a `string` from a session that does not state it.
 */
export interface DraftSessionReport extends Omit<ReportFacts, 'behaviorHash'> {
  readonly behaviorHash?: never;
  readonly reportHash?: never;
}

/** A draft's derived form state: the same facts, with the behavior hash withheld too. */
export interface DraftSessionFormState extends Omit<FormState, 'report'> {
  readonly report: DraftSessionReport;
}

/**
 * The derived form state a session states.
 *
 * A compiled session states the runtime's own `FormState`, whose report is `ReportFacts`: the body
 * without `reportHash`, because sealing a report is the cost of proving a decision rather than
 * describing one. That digest is what `getReport()` states, so the per-keystroke derivation the
 * store carries is the compiled form state unchanged.
 */
export type SessionFormState = FormState | DraftSessionFormState;

/** A candidate a draft derived: the same change set with no digest in its report. */
export interface DraftSessionCandidate
  extends Omit<EngineCandidate, 'report' | 'form' | 'session'> {
  readonly report: DraftSessionReport;
  readonly form: DraftSessionFormState;
}

/** A candidate change set a session derived: the runtime's own, or a draft's narrowed one. */
export type SessionCandidate = EngineCandidate | DraftSessionCandidate;

/**
 * What applying one change set would move, with the two report digests a build is read from.
 *
 * A compiled session states both. A draft states the same facts with both withheld, which is
 * again what makes the distinction a property of the type rather than a convention.
 */
export type SessionCandidateDelta = CandidateDelta | DraftSessionCandidateDelta;

/** A draft's delta: every fact of the runtime's own, neither report digest stated. */
export interface DraftSessionCandidateDelta
  extends Omit<CandidateDelta, 'baseReportHash' | 'candidateReportHash'> {
  readonly baseReportHash?: never;
  readonly candidateReportHash?: never;
}

/** One binding's audit trail: the runtime's own, or a draft's without either digest. */
export type SessionExplanation = EngineFieldExplanation | DraftSessionExplanation;

/** A draft's audit trail: the same rules and reads, neither deployment digest stated. */
export interface DraftSessionExplanation
  extends Omit<EngineFieldExplanation, 'reportHash' | 'behaviorHash'> {
  readonly reportHash?: never;
  readonly behaviorHash?: never;
}

/** A proposal the session derived, stated in the session's own report vocabulary. */
interface SessionProposed {
  readonly outcome: 'proposed';
  readonly candidate: SessionCandidate;
  readonly addedBlockers: readonly FormBlocker[];
  readonly delta: SessionCandidateDelta;
}

/**
 * The engine surface one React session drives.
 *
 * The runtime's `Engine` and a preview's opaque engine both satisfy it: every member a session
 * reads is restated in the session's own report vocabulary, so the store is written once and
 * neither arm can hand a control a fact the other could not. The narrowed returns are what makes
 * preview opacity a property of the type rather than a runtime promise.
 *
 * The report-bearing members answer with `SessionReport` and its siblings, which are unions of a
 * compiled arm and a draft arm. A consumer that needs a digest narrows on one: the draft arm
 * states `reportHash?: never`, so `report.reportHash !== undefined` leaves the compiled arm with
 * two `string`s, and a consumer that does not care reads the shared facts either arm states.
 */
export interface SessionEngine
  extends Omit<
    Engine,
    'report' | 'getFormState' | 'preview' | 'propose' | 'commit' | 'explainField'
  > {
  report(): SessionReport;
  getFormState(): SessionFormState;
  preview(operations: readonly EngineOperation[]): SessionCandidate | SessionRefusal;
  propose(operations: readonly EngineOperation[]): SessionProposed | SessionRefusal;
  commit(candidate: SessionCandidate): EngineOutcome;
  explainField(
    fieldId: string,
    rowKey?: string | number,
    options?: ExplainFieldOptions,
  ): SessionExplanation;
}

/** What a session opens one engine with: the record, the environment and the host's services. */
export interface SessionEngineConfig {
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  /**
   * The identity manifest a resumed record already carries, keyed by array `fieldId`, so a
   * draft opened here keeps the row keys it was written with.
   */
  readonly identity?: Readonly<Record<string, readonly string[]>>;
  readonly ports: EnginePorts;
}
