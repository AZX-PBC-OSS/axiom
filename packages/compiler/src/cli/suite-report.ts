/**
 * Summarising what a run's scenario suites decided.
 *
 * An executed suite is evidence, so it is reported like the embedded vectors are: one summary
 * line per suite and one line per assertion that did not hold, named by its scenario and target.
 * The lines are built here and printed by the command, which owns the diagnostic cap and the
 * choice of stream.
 */
import { describeTarget } from '../scenarios/report.js';
import type { ScenarioSuiteReport } from '../scenarios/report.js';
import { counted } from './count.js';
import type { LoadedSuite } from './suites.js';

/** One run's suite lines, split into what always prints and what the cap bounds. */
export interface SuiteReport {
  /** One line per suite: assertions run, passed, failed, and the suite's own verdict. */
  readonly summaries: readonly string[];
  /** One line per assertion that did not hold, in suite then document order. */
  readonly failures: readonly string[];
}

/** The assertion counts one suite's report states. */
function counts(report: ScenarioSuiteReport): { readonly total: number; readonly passed: number } {
  if (report.status === 'invalid') return { total: 0, passed: 0 };
  const assertions = report.scenarios.flatMap((scenario) => scenario.assertions);
  return {
    total: assertions.length,
    passed: assertions.filter((assertion) => assertion.passed).length,
  };
}

/** One suite's failure lines: every assertion that did not hold, named by scenario and target. */
function failureLines(source: string, report: ScenarioSuiteReport): readonly string[] {
  if (report.status === 'invalid') {
    return report.diagnostics.map(
      (diagnostic) => `${source}: ${diagnostic.path}: ${diagnostic.code}: ${diagnostic.detail}`,
    );
  }
  return report.scenarios.flatMap((scenario) =>
    scenario.assertions.flatMap((assertion) =>
      assertion.passed
        ? []
        : [
            `${source}: scenario \`${scenario.scenarioId}\`: ${describeTarget(assertion.target)}: ${assertion.detail}`,
          ],
    ),
  );
}

/**
 * Builds the lines a run prints for the suites it executed.
 *
 * A suite the run named but could not execute is stated with the reason the run refused before
 * executing it. A missing report with no reason is a caller defect — the command must say why —
 * so it throws instead of dropping the suite from the transcript.
 */
export function suiteReport(
  suites: readonly LoadedSuite[],
  reports: readonly ScenarioSuiteReport[],
  notRun?: string,
): SuiteReport {
  const summaries: string[] = [];
  const failures: string[] = [];
  suites.forEach((suite, index) => {
    const report = reports[index];
    if (report === undefined) {
      if (notRun === undefined) {
        throw new Error(
          `internal error: suite ${suite.source} has no report and no reason; the caller must state why it did not run`,
        );
      }
      summaries.push(`${suite.source}: not run: ${notRun}`);
      return;
    }
    const { total, passed } = counts(report);
    const status = report.status === 'invalid' ? 'refused' : report.status;
    summaries.push(
      `${suite.source}: ${counted(total, 'assertion')}, ${String(passed)} passed, ${String(total - passed)} failed (suite ${status})`,
    );
    failures.push(...failureLines(suite.source, report));
  });
  return { summaries, failures };
}
