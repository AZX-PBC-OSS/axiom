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
  FormBlocker,
  FormState,
  ReportFacts,
  SessionRefusal,
} from '@azx-pbc/axiom-runtime';

/**
 * The report a session handle states.
 *
 * A compiled session states the runtime's whole report, digests included. A preview session
 * states the same facts with both deployment digests absent, because neither may travel out of a
 * draft: `reportHash` would name a build that does not exist and `behaviorHash` would answer what
 * the draft will ship. They are optional here so one door describes both honestly, and a host
 * that needs a digest knows whether its session is deployable.
 */
export interface SessionReport extends Omit<ReportFacts, 'behaviorHash'> {
  readonly behaviorHash?: string;
  readonly reportHash?: string;
}

/** The derived form state a session states, with the report narrowed as `SessionReport`. */
export interface SessionFormState extends Omit<FormState, 'report'> {
  readonly report: SessionReport;
}

/** A candidate change set a session derived, with its report stated as `SessionReport`. */
export interface SessionCandidate extends Omit<EngineCandidate, 'report' | 'form' | 'session'> {
  readonly report: SessionReport;
  readonly form: SessionFormState;
}

/**
 * What applying one change set would move, with the two report digests a build is read from.
 *
 * A compiled session states both; a preview session states neither, so they are optional for the
 * same reason `SessionReport`'s are.
 */
export interface SessionCandidateDelta
  extends Omit<CandidateDelta, 'baseReportHash' | 'candidateReportHash'> {
  readonly baseReportHash?: string;
  readonly candidateReportHash?: string;
}

/** One binding's audit trail, with the digests a preview session withholds optional. */
export interface SessionExplanation
  extends Omit<EngineFieldExplanation, 'reportHash' | 'behaviorHash'> {
  readonly reportHash?: string;
  readonly behaviorHash?: string;
}

/** A proposal the session derived, stated in the session's own report vocabulary. */
export interface SessionProposed {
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
  explainField(fieldId: string, rowKey?: string | number): SessionExplanation;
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
