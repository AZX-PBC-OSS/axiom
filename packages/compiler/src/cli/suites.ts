/**
 * Reading the scenario suites a `test` run names.
 *
 * This is the one place the suite file dialect is decided: a caller names files and gets parsed
 * `ScenarioSuiteDocument`s or the reasons they are not. The reader holds no runner, no coverage
 * logic and no report: a suite that reads is handed to `verifyPublishReadiness`, and one that does
 * not is refused with the parser's own code, path and detail.
 *
 * A `.csv` file is a flat scenario matrix: it is read against the compiled artifact the run will
 * judge it with, because a cell's primitive is the field's declaration, and it becomes the same
 * `ScenarioSuiteDocument` a JSON file does. Nothing downstream knows which dialect the bytes
 * arrived in.
 */
import { parseScenarioSuite } from '../scenarios/document.js';
import type { ScenarioSuiteDocument } from '../scenarios/document.js';
import { parseScenarioCsv } from '../scenarios/csv.js';
import type { ScenarioDiagnostic } from '../scenarios/report.js';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { MAX_INPUT_BYTES } from '../csv/limits.js';
import type { DiagnosticCap } from './args.js';
import { noun } from './count.js';
import { displayPath, readText } from './read.js';
import { printErrorLine } from './terminal.js';
import { EXIT_FAILED } from './usage.js';

/** One suite document, named by the file it was read from. */
export interface LoadedSuite {
  readonly source: string;
  readonly suite: ScenarioSuiteDocument;
}

/** Every suite a run named, or the exit code of the file that stopped it. */
export type SuiteRead =
  | { readonly ok: true; readonly suites: readonly LoadedSuite[] }
  | { readonly ok: false; readonly exitCode: number };

/** One scenario diagnostic as a terminal line: the document, the location and the reason. */
function diagnosticLine(diagnostic: ScenarioDiagnostic): string {
  return `${diagnostic.path}: ${diagnostic.code}: ${diagnostic.detail}`;
}

/** Prints a refused suite's diagnostics, bounded by the cap the operator named. */
function reportSuiteDiagnostics(
  source: string,
  diagnostics: readonly ScenarioDiagnostic[],
  cap: DiagnosticCap,
): void {
  const shown = cap === 'all' ? diagnostics : diagnostics.slice(0, cap);
  for (const diagnostic of shown) printErrorLine(`${source}: ${diagnosticLine(diagnostic)}`);
  const withheld = diagnostics.length - shown.length;
  if (withheld > 0) {
    printErrorLine(
      `${source}: … and ${String(withheld)} more ${noun(withheld, 'diagnostic')} withheld; run again with --max-diagnostics=all to see them`,
    );
  }
}

/** Whether a suite file is a flat scenario matrix rather than a JSON suite document. */
function isCsvTarget(target: string): boolean {
  return target.toLowerCase().endsWith('.csv');
}

/**
 * Reads every suite the operator named, in the order given.
 *
 * A file that cannot be read keeps the read's own exit code, because a missing file is a misuse
 * rather than a document defect. A file that reads but is not a suite document is a failed run
 * (`EXIT_FAILED`): it declares assertions this run was asked to execute, and it did not.
 */
export async function readSuites(
  targets: readonly string[],
  cap: DiagnosticCap,
  compiled: CompiledSchema,
): Promise<SuiteRead> {
  const suites: LoadedSuite[] = [];
  for (const target of targets) {
    const source = displayPath(target);
    const csv = isCsvTarget(target);
    // A scenario matrix carries the CSV front-end's declared input-byte bound, so it is refused
    // by the reader before a large file is buffered. A JSON suite declares no bound.
    const read = csv
      ? await readText(target, { maxBytes: MAX_INPUT_BYTES, boundsCode: 'CSV_BOUNDS' })
      : await readText(target);
    if (!read.ok) return { ok: false, exitCode: read.exitCode };
    const parsed = csv ? parseScenarioCsv(read.text, compiled) : parseScenarioSuite(read.text);
    if (!parsed.ok) {
      reportSuiteDiagnostics(source, parsed.diagnostics, cap);
      return { ok: false, exitCode: EXIT_FAILED };
    }
    suites.push({ source, suite: parsed.suite });
  }
  return { ok: true, suites };
}
