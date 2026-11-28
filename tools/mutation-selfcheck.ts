import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The mutation lane's smoke test: can Stryker report a kill at all?
 *
 * `test/mutation/sentinel.ts` holds one function and one arithmetic operator, and its suite has
 * one case. Stryker must report both of that file's mutants as killed. A runner that cannot kill
 * this cannot be trusted to call a survivor in the evaluator a test gap, and a score it prints is
 * fiction. `premutation` runs this before `pnpm mutation`.
 *
 * This is deliberately *not* a score threshold. It asserts the mechanism, not the test quality.
 */

const REPORT = path.resolve('reports/mutation/mutation.json');
const SENTINEL = 'test/mutation/sentinel.ts';

interface Location {
  readonly line: number;
  readonly column: number;
}

interface Mutant {
  readonly mutatorName: string;
  readonly status: string;
  readonly location: { readonly start: Location };
}

interface FileReport {
  readonly mutants: readonly Mutant[];
}

interface MutationReport {
  readonly files: Readonly<Record<string, FileReport>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMutant(value: unknown): value is Mutant {
  if (!isRecord(value) || typeof value['mutatorName'] !== 'string') return false;
  if (typeof value['status'] !== 'string') return false;
  const location = value['location'];
  if (!isRecord(location)) return false;
  const start = location['start'];
  return (
    isRecord(start) && typeof start['line'] === 'number' && typeof start['column'] === 'number'
  );
}

function isReport(value: unknown): value is MutationReport {
  if (!isRecord(value) || !isRecord(value['files'])) return false;
  return Object.values(value['files']).every(
    (entry) =>
      isRecord(entry) && Array.isArray(entry['mutants']) && entry['mutants'].every(isMutant),
  );
}

const run = spawnSync(
  'pnpm',
  [
    'exec',
    'stryker',
    'run',
    '--mutate',
    SENTINEL,
    // The main configuration narrows `testFiles` to the measured bounded scope, so the sentinel
    // must name its own suite or the runner finds the mutants uncovered and the threshold fails
    // the smoke test for the wrong reason.
    '--testFiles',
    'test/mutation/sentinel.test.ts',
    '--reporters',
    'json',
    '--concurrency',
    '1',
    // Keep the sentinel out of the real run's incremental report, or the next `pnpm mutation`
    // would replay two mutants from a fixture that is not in its glob.
    '--incrementalFile',
    'reports/mutation/selfcheck-incremental.json',
  ],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
);

if (run.status !== 0) {
  process.stderr.write(run.stdout ?? '');
  process.stderr.write(run.stderr ?? '');
  throw new Error(`the sentinel mutation run exited ${String(run.status)}`);
}

const parsed: unknown = JSON.parse(readFileSync(REPORT, 'utf8'));
if (!isReport(parsed)) throw new Error(`the mutation report at ${REPORT} is not a report`);

const entry = Object.entries(parsed.files).find(
  ([name]) => name === SENTINEL || name.endsWith(`/${SENTINEL}`),
);
if (entry === undefined) throw new Error(`the mutation report does not name ${SENTINEL}`);

const mutants = entry[1].mutants;
const survived = mutants.filter((mutant) => mutant.status === 'Survived');
const missed = mutants.filter((mutant) => mutant.status === 'NoCoverage');
const killed = mutants.filter(
  (mutant) => mutant.status === 'Killed' || mutant.status === 'Timeout',
);

if (mutants.length === 0 || survived.length > 0 || missed.length > 0 || killed.length === 0) {
  throw new Error(
    [
      `the mutation runner is not reporting kills for ${SENTINEL}:`,
      ...mutants.map(
        (mutant) =>
          `  ${mutant.status.padEnd(12)} ${mutant.mutatorName} at ${String(mutant.location.start.line)}:${String(mutant.location.start.column)}`,
      ),
      'A reported survivor here is a runner defect, not a test gap; do not trust any score it prints.',
      'Known cause: @stryker-mutator/vitest-runner under Vitest 5 (stryker-js#6210).',
    ].join('\n'),
  );
}

process.stdout.write(
  `mutation self-check: ${String(killed.length)} of ${String(mutants.length)} sentinel mutants killed\n`,
);
