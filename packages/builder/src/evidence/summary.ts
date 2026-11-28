import type { PublishVerification } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The one count a Tests panel and a Publish section can both read.
 *
 * The defect this replaces was two answers derived from two runs: a scenario replay reported
 * "all tests passed" over the one suite it executed while the publish fold reported the cases and
 * branches that suite never touched. A reader could not tell which answer was wrong, because both
 * were true of different evidence. This summary is derived from one `verifyPublishReadiness` run,
 * which executed every embedded vector and every supplied suite, so "all passed" and "ready to
 * publish" are the same fact.
 *
 * `unverified` is what keeps a stale answer out of the panel: a run refused before it executed
 * anything still holds an artifact whose cases exist, and those cases have no verdict. Counting
 * them is the difference between "nothing failed" and "everything that exists held".
 */
export interface EvidenceSummary {
  /** Cases the run executed: every embedded vector plus every scenario of every suite. */
  readonly cases: number;
  /** Executed cases whose claim did not hold. */
  readonly failed: number;
  /** Reasons publishing still refuses the artifact, exactly the Publish section's count. */
  readonly pending: number;
  /** Cases the artifact declares that this run did not execute. */
  readonly unverified: number;
  /**
   * Whether every existing case executed, every one held, and every branch publishing asks for is
   * proved. True only when `verifyPublishReadiness` says `ready`, so the panel cannot claim more
   * than the publisher.
   */
  readonly allPassed: boolean;
}

/** The cases one artifact declares on its rules, including a declaration's compiled evidence. */
function declaredCases(schema: CompiledSchema): number {
  return (schema.rules ?? []).reduce((total, rule) => total + (rule.testCases?.length ?? 0), 0);
}

/** The verdict of one executed scenario, and whether its suite ran at all. */
function suiteCounts(suite: PublishVerification['suites'][number]): {
  readonly cases: number;
  readonly failed: number;
  readonly refused: boolean;
} {
  if (suite.status === 'invalid') return { cases: 0, failed: 0, refused: true };
  return {
    cases: suite.scenarios.length,
    failed: suite.scenarios.filter((scenario) => scenario.status === 'failed').length,
    refused: false,
  };
}

/** One run's executed evidence, as both the Tests panel and the Publish section read it. */
export function evidenceSummary(
  schema: CompiledSchema,
  verification: PublishVerification,
): EvidenceSummary {
  const vectorFailures = verification.vectors.filter((vector) => !vector.verdict.ok).length;
  const suites = verification.suites.map(suiteCounts);
  const scenarios = suites.reduce((total, suite) => total + suite.cases, 0);
  const scenarioFailures = suites.reduce((total, suite) => total + suite.failed, 0);
  const refusedSuite = suites.some((suite) => suite.refused);
  const cases = verification.vectors.length + scenarios;
  const pending = verification.ready ? 0 : verification.gaps.length;
  const unverified = Math.max(0, declaredCases(schema) - verification.vectors.length);
  return {
    cases,
    failed: vectorFailures + scenarioFailures,
    pending,
    unverified,
    allPassed:
      verification.ready &&
      cases > 0 &&
      vectorFailures === 0 &&
      scenarioFailures === 0 &&
      unverified === 0 &&
      !refusedSuite,
  };
}
