import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fc from 'fast-check';

/**
 * The seed and run policy of the systematic exercise layer.
 *
 * The suite proves the shapes a person thought of; these properties exercise the shapes nobody
 * enumerated. Every property starts from one seed, so a CI run is the same property a developer
 * ran locally, and the run count is short enough that a commit can afford it. `pnpm fuzz`
 * raises the same properties to ten thousand runs without changing a line of them.
 *
 * `FC_SEED` is the seed the fuzz profile prints and a developer replays; `AXIOM_PROPERTY_SEED`
 * is honoured as the alias the older property suite already uses, and the fixed literal is the
 * fallback that makes the default run reproducible in a bare checkout.
 */

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/** Reads an integer seed from `env[name]`, accepting negative and zero seeds fast-check prints. */
function integerSeed(
  name: string,
  fallback: number,
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : fallback;
}

/** Resolves `FC_SEED`, then `AXIOM_PROPERTY_SEED`, falling back to the fixed default seed. */
function resolveFuzzSeed(env: Readonly<Record<string, string | undefined>> = process.env): number {
  return integerSeed('FC_SEED', integerSeed('AXIOM_PROPERTY_SEED', 20_261_124), env);
}

/** fast-check parameters for fuzz properties: pins `numRuns` and the `FC_SEED` replay seed. */
export function fuzzParameters(
  numRuns: number,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { readonly numRuns: number; readonly seed: number } {
  return { numRuns, seed: resolveFuzzSeed(env) };
}

/** The seed every systematic property starts from unless the environment names another. */
export const SYSTEMATIC_SEED = resolveFuzzSeed();

/** The per-commit run count; `AXIOM_SYSTEMATIC_RUNS` raises it for the fuzz profile. */
export const SYSTEMATIC_RUNS = positiveInteger('AXIOM_SYSTEMATIC_RUNS', 100);

/** Writes one line naming the seed and budget a suite ran under, so a failure is replayable. */
export function announce(area: string, runs: number = SYSTEMATIC_RUNS): void {
  process.stdout.write(
    `\nsystematic[${area}]: FC_SEED=${String(SYSTEMATIC_SEED)} runs=${String(runs)}\n`,
  );
}

/** One property, its area, and how a counterexample becomes a permanent regression case. */
export interface SystematicProperty<T> {
  /** A short name used in the failure message and the regression file name. */
  readonly name: string;
  /** The suite area; the regression directory under `test/regressions/`. */
  readonly area: string;
  readonly arbitrary: fc.Arbitrary<T>;
  /** The invariant. Throwing (or a failed `expect`) is a counterexample. */
  readonly predicate: (value: T) => void;
  /** A short spelling of the value for the failure message. */
  readonly render: (value: T) => string;
  /**
   * JavaScript for the body of the generated regression case.
   *
   * The body is written inside `it('replays …', () => { … })`, so it may reference the public
   * names the suite imports and must embed its own minimal input. It is only used when a
   * counterexample exists.
   */
  readonly regression: (value: T) => string;
  /** Import lines the generated regression case needs, written verbatim after the vitest line. */
  readonly imports?: readonly string[];
  /** Whether the generated case's callback is async. */
  readonly async?: boolean;
  readonly runs?: number;
}

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REGRESSION_ROOT = path.join(REPO_ROOT, 'test', 'regressions');

function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '')
    .slice(0, 72);
}

function indented(text: string): string {
  return text
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
}

/**
 * Writes a failing seed and its shrunk input as a case the normal suite runs.
 *
 * The file is written only when a property fails. It carries the seed and the minimal input in
 * a comment for a reader and executes the same assertion in its body, so the finding is a case
 * in `pnpm test` rather than a number in a log. `AXIOM_WRITE_REGRESSIONS=0` suppresses the
 * write for a run on a read-only checkout.
 */
function writeRegression<T>(
  spec: SystematicProperty<T>,
  value: T,
  seed: number,
  runs: number,
): string | undefined {
  if (process.env['AXIOM_WRITE_REGRESSIONS'] === '0') return undefined;
  const directory = path.join(REGRESSION_ROOT, spec.area);
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${slugOf(spec.name)}.test.ts`);
  const rendered = spec.render(value);
  const header = [
    '/**',
    ` * Fuzz finding: ${spec.name}`,
    ` * seed: ${String(seed)}`,
    ` * runs: ${String(runs)}`,
    ' * minimal input:',
    ...rendered.split('\n').map((line) => ` *   ${line}`),
    ' */',
  ].join('\n');
  const source = [
    "import { expect, it } from 'vitest';",
    ...(spec.imports ?? []),
    '',
    header,
    '',
    `it(${JSON.stringify(`replays ${spec.name}`)}, ${spec.async === true ? 'async ' : ''}() => {`,
    indented(spec.regression(value)),
    '});',
    '',
  ].join('\n');
  writeFileSync(file, source, 'utf8');
  return path.relative(REPO_ROOT, file);
}

/** Runs one property under the shared seed and turns a failure into a permanent case. */
export function assertProperty<T>(spec: SystematicProperty<T>): void {
  const runs = spec.runs ?? SYSTEMATIC_RUNS;
  const details = fc.check(fc.property(spec.arbitrary, spec.predicate), {
    seed: SYSTEMATIC_SEED,
    numRuns: runs,
    verbose: true,
  });
  if (!details.failed) return;
  const counterexample = details.counterexample;
  const value = counterexample?.[0];
  if (value === undefined) {
    throw new Error(
      `systematic[${spec.area}] ${spec.name} failed without a counterexample (seed ${String(
        details.seed,
      )}): ${details.errorInstance instanceof Error ? details.errorInstance.message : 'no error'}`,
    );
  }
  const written =
    value === undefined ? undefined : writeRegression(spec, value, details.seed, details.numRuns);
  const reason =
    details.errorInstance instanceof Error ? details.errorInstance.message : 'no error instance';
  throw new Error(
    [
      `systematic[${spec.area}] ${spec.name} failed`,
      `seed: ${String(details.seed)} (replay with FC_SEED=${String(details.seed)})`,
      `runs: ${String(details.numRuns)}`,
      `minimal input: ${spec.render(value)}`,
      `reason: ${reason}`,
      ...(written === undefined ? [] : [`regression: ${written}`]),
    ].join('\n'),
  );
}

/** A property whose assertion awaits: the queue and the store machines. */
export interface AsyncSystematicProperty<T> extends Omit<SystematicProperty<T>, 'predicate'> {
  readonly predicate: (value: T) => Promise<void>;
}

/** The async half of {@link assertProperty}, for the store machines whose operations await. */
export async function assertAsyncProperty<T>(spec: AsyncSystematicProperty<T>): Promise<void> {
  const runs = spec.runs ?? SYSTEMATIC_RUNS;
  const details = await fc.check(fc.asyncProperty(spec.arbitrary, spec.predicate), {
    seed: SYSTEMATIC_SEED,
    numRuns: runs,
    verbose: true,
  });
  if (!details.failed) return;
  const value = details.counterexample?.[0];
  if (value === undefined) {
    throw new Error(`systematic[${spec.area}] ${spec.name} failed without a counterexample`);
  }
  const written = writeRegression(spec, value, details.seed, details.numRuns);
  const reason =
    details.errorInstance instanceof Error ? details.errorInstance.message : 'no error instance';
  throw new Error(
    [
      `systematic[${spec.area}] ${spec.name} failed`,
      `seed: ${String(details.seed)} (replay with FC_SEED=${String(details.seed)})`,
      `runs: ${String(details.numRuns)}`,
      `minimal input: ${spec.render(value)}`,
      `reason: ${reason}`,
      ...(written === undefined ? [] : [`regression: ${written}`]),
    ].join('\n'),
  );
}

/** The outcome a door returns or the typed refusal it throws, captured without swallowing. */
export type DoorOutcome<T> =
  | { readonly kind: 'returned'; readonly value: T }
  | { readonly kind: 'threw'; readonly error: unknown };

export function outcomeOf<T>(call: () => T): DoorOutcome<T> {
  try {
    return { kind: 'returned', value: call() };
  } catch (error) {
    return { kind: 'threw', error };
  }
}

/** A short, total spelling of a value for a message; never throws on a cycle or a bigint. */
export function summarize(value: unknown): string {
  try {
    const text: unknown = JSON.stringify(value);
    if (typeof text !== 'string') return String(text);
    return text.length > 200 ? `${text.slice(0, 200)}…` : text;
  } catch {
    return Object.prototype.toString.call(value);
  }
}
