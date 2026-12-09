/**
 * The harness the built-CLI tests share: one scratch directory discipline and one runner.
 *
 * Every CLI test spawns the emitted `dist/cli.js`, so the binary a packed install ships is the
 * one under test, and every document it reads is written to a scratch directory this module
 * removes afterwards. Kept here rather than in one test file so a second CLI test cannot grow a
 * second copy of the runner.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const packageRoot = path.resolve(import.meta.dirname, '..', '..');

/** The built entry point, so a test runs the file a packed install ships rather than the source. */
export const cliPath: string = path.join(packageRoot, 'dist', 'cli.js');

/**
 * Per-child termination ceiling for synchronous `runAxiom` launches.
 *
 * Ordered strictly below `cli.test.ts`'s per-case wall-clock guard (`HANG_GUARD_MS = 60_000`) so
 * a hung child is terminated by `spawnSync` and surfaces `ETIMEDOUT` first rather than being
 * misattributed to a case-level `TestTimeoutError`.
 */
export const CHILD_TIMEOUT_MS: number = 30_000;

export interface CliRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** How a test supplies standard input, working directory, or an explicit child timeout. */
export interface RunOptions {
  readonly input?: string | NodeJS.ArrayBufferView;
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

const scratchDirs: string[] = [];

/** Creates one scratch directory this run removes afterwards. */
export async function scratchDir(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'axiom-cli-'));
  scratchDirs.push(directory);
  return directory;
}

/** Writes one scratch file and returns its path. */
export async function scratchFile(name: string, content: string): Promise<string> {
  const file = path.join(await scratchDir(), name);
  await writeFile(file, content, 'utf8');
  return file;
}

/** Writes one scratch JSON document and returns its path. */
export async function scratchDocument(name: string, document: unknown): Promise<string> {
  return scratchFile(name, `${JSON.stringify(document, null, 2)}\n`);
}

/** Removes every scratch directory this run created; the tests call it from `afterEach`. */
export async function removeScratchDirs(): Promise<void> {
  for (const directory of scratchDirs.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Runs the built CLI synchronously and captures both streams. */
export function runAxiom(args: readonly string[], options: RunOptions = {}): CliRun {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8',
    // Per-child termination ceiling ordered below `cli.test.ts`'s per-case wall-clock guard
    // (`HANG_GUARD_MS = 60_000`), so a hung child terminates first with `ETIMEDOUT` instead of
    // surfacing as a case-level `TestTimeoutError`.
    timeout: options.timeoutMs ?? CHILD_TIMEOUT_MS,
    ...(options.input === undefined ? {} : { input: options.input }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
