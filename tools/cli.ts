import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/**
 * The gate each tool runs in one of two modes: `write` produces the artifact, `check`
 * proves the committed artifact is current and reports every problem. A tool that
 * refuses to write an artifact it cannot check, and cannot check an artifact it would not
 * write, is the point of the pair; sharing this runner keeps the two conventions — the
 * `--check`/`--write` surface and the exit codes — from drifting apart.
 */
export interface ToolResult {
  /** One line printed when the tool produced or verified its artifact. */
  readonly message: string;
  /** Every problem found, empty when the mode succeeded. */
  readonly problems?: readonly string[];
}

export interface Tool {
  readonly name: string;
  readonly root: string;
  readonly write: () => Promise<ToolResult>;
  readonly check: () => Promise<ToolResult>;
}

/**
 * Whether this module is the program, compared by real path: a checkout, a `tools`
 * directory or an absolute path reached through a symlink must still run the gate rather
 * than exit 0 having checked nothing.
 */
export function isEntryPoint(moduleUrl: string): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

/** The repository root, from a module inside `tools/`. */
export function repoRootFrom(moduleUrl: string): string {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..');
}

/** Runs one gate tool: parse `--check`/`--write`, run it, print, and set the exit code. */
export async function runTool(tool: Tool): Promise<void> {
  let mode: 'check' | 'write';
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        check: { type: 'boolean' },
        write: { type: 'boolean' },
      },
      allowPositionals: false,
    });
    if (values.check === true && values.write === true) {
      throw new Error('--check and --write are exclusive');
    }
    mode = values.check === true ? 'check' : 'write';
  } catch (error) {
    console.error(`${tool.name}: ${describeFailure(error)}`);
    console.error(`usage: ${tool.name} [--check|--write] (default: --write)`);
    process.exitCode = 2;
    return;
  }

  let result: ToolResult;
  try {
    result = await (mode === 'check' ? tool.check() : tool.write());
  } catch (error) {
    // A gate that throws — a malformed source, an unwritable output — is still an
    // operator-facing failure. A stack trace would bury the cause and break the exit-code
    // contract `--check` promises CI.
    console.error(`${tool.name}: ${describeFailure(error)}`);
    process.exitCode = 1;
    return;
  }
  const problems = result.problems ?? [];
  if (problems.length === 0) {
    console.log(result.message);
    return;
  }
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
}

/** Names the cause in the repository's message style. */
function describeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const unknown = /^Unknown option '(.+)'$/.exec(message);
  return unknown?.[1] === undefined ? message : `unknown argument \`${unknown[1]}\``;
}
