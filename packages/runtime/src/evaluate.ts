/**
 * `@azx-pbc/axiom-runtime/evaluate` — the stateless evaluator alone.
 *
 * A bundler with tree shaking can take `evaluate` from the root entry and drop everything else,
 * but Metro does not: on Hermes every module the root entry reaches is instantiated, so a host
 * that only calls `evaluate` would pay for the wire contracts, canonical hashing and the rest of
 * the umbrella. This door states the evaluator's names once, so that host imports one module graph
 * instead of the root's.
 *
 * It is additive: every name below is also on `.`, and the whole entry's name set is pinned by
 * `test/runtime-entry-split.test.ts`. The types are here for the same reason they are on the root:
 * a caller that never loads the rest of the package must still be able to name the artifact it
 * passes and the report it receives. It states evaluation and those types only: the measurement
 * counters and the parity oracle live on `@azx-pbc/axiom-runtime/testing`, so the door chosen for
 * a smaller graph carries no instrumentation.
 */
export {
  artifactBehaviour,
  evaluate,
  evaluateGate,
  evaluateSubmission,
  evaluationBudget,
  explain,
  exportSubmission,
  findUnattestedWriteOnly,
  isArtifactBehaviourOf,
  tryEvaluateGate,
  tryEvaluateSubmission,
  tryExportSubmission,
} from './eval/evaluate.js';
export type {
  ArtifactBehaviour,
  EvaluationBudget,
  EvaluationExplanation,
  ExplainFieldOptions,
  ExplainOptions,
  GateEvaluation,
  GateEvaluationResult,
  PreOverrideDefaultBase,
  PreOverrideDefaultEvidence,
  RuleBehaviour,
  RuleExplanation,
  SubmissionEvaluation,
  UnattestedWriteOnlyRefusal,
} from './eval/evaluate.js';
// The shapes a caller names at the call: the artifact, the record and environment it evaluates,
// the host facts a submission crosses with, the report that comes back, and a refusal's structure.
export type {
  EvaluationEnv,
  EvaluationEnvDocument,
  EvaluationInput,
  SubmissionAuthority,
} from './model/access.js';
export type { CompiledSchema } from './model/schema.js';
export type { EvaluationReport } from './model/types.js';
export type { BoundaryRefusal } from './model/wire.js';
export type {
  ExportedRowIdentity,
  NaturalRowIdentity,
  SubmissionExportOptions,
  SubmissionExportResult,
  SubmissionProjectionOptions,
  SubmissionRowIdentity,
} from './eval/submission.js';
export type { HostAbortSignal } from './eval/engine/ports.js';
