/**
 * `@azx-pbc/axiom-runtime/testing` — the repository's own measurement and parity surface.
 *
 * **Not a host API.** Nothing here carries a compatibility guarantee: the shape of a parity
 * oracle follows the tests that compare against it, and a counter follows the budget a benchmark
 * states. This repository's gates, benches and packed-surface suites are the only consumers, and
 * none of these names is exported from `.` or `./evaluate`. A published name here would become a
 * compatibility promise with no consumer, and a counter on the narrow entry would add cost to the
 * door that exists to stay cheap.
 *
 * The names are pinned by `test/runtime-entry-split.test.ts` and
 * `test/package-entry-surface.test.ts`, so a new rule moves one of these behind a deliberate
 * edit rather than onto a host door.
 */
// The separate whole-record assembler the parity and scale suites measure the session against. It
// shares the rule executor, so it proves cache and closure completeness only; the Python corpus
// remains the independent oracle for the language.
export { evaluateAllNaive } from './eval/engine/naive.js';
// The process-lifetime counters a benchmark and a counted budget test read.
export { deliveryIndexWalks } from './eval/engine/measurement.js';
export { sealsPerformed } from './eval/seal.js';
export {
  artifactStaticDerivations,
  availabilityConditionsEvaluated,
  availabilityMapCopies,
  blockerIdentityBuilds,
  rowTemplateMemberWalks,
} from './eval/state/measurement.js';
export { artifactBehaviourDerivations } from './eval/rule/behaviour.js';
export { restrictedCanonicalizations } from './canonical/jcs.js';
export { wireValidations } from './model/wire.js';
// The two scale counters whose readers are counted budget tests, not hosts. They live here
// rather than on the source modules' deep paths so the suite reaches every counter through an
// `exports` entry.
export { overlayRowRuleComparisons } from './eval/access/overlay.js';
export { projectionWithheldComparisons } from './eval/submission.js';
// The Expr version seam: the keyed lookup and the evaluator shape, so a retention test can add a
// second arm and prove a v1 artifact is not routed to it. A host door exports no part of it.
export { evaluatorFor, readArtifactVersion } from './eval/version-dispatch.js';
export type { ArtifactEvaluator, EvaluatorTable } from './eval/version-dispatch.js';
// The one-evaluation seam a cost test needs to state an over-budget refusal as data rather than
// through a report: the refusal's own class, the state builder every pass uses, the checked
// input pair it accepts, and the alternatives reader that returns the refusal with its answer.
// None of these is a host API.
export { BudgetExceededError } from './eval/budget.js';
export { createEvaluationState } from './eval/rule/create-state.js';
export { evaluateSuggestions } from './eval/suggestions.js';
export { evaluationInputOf, parsedAccessOf } from './model/input.js';
