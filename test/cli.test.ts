import { afterEach, describe, expect, it } from 'vitest';
import { runTool } from '../tools/cli.js';
import type { Tool } from '../tools/cli.js';

const originalArgv = process.argv;
const originalExitCode = process.exitCode;
const originalError = console.error;
const originalLog = console.log;

afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  console.error = originalError;
  console.log = originalLog;
});

function tool(overrides: Partial<Tool> = {}): Tool {
  return {
    name: 'sample-gate',
    root: '.',
    write: async () => ({ message: 'wrote the artifact' }),
    check: async () => ({ message: 'the artifact is current' }),
    ...overrides,
  };
}

/** Runs one tool with the given arguments, capturing what the operator would see. */
async function run(
  candidate: Tool,
  args: readonly string[],
): Promise<{ readonly code: number | undefined; readonly out: string; readonly err: string }> {
  process.argv = ['node', 'tool', ...args];
  process.exitCode = undefined;
  const out: string[] = [];
  const err: string[] = [];
  console.log = (...values: unknown[]) => out.push(values.join(' '));
  console.error = (...values: unknown[]) => err.push(values.join(' '));
  await runTool(candidate);
  return { code: process.exitCode, out: out.join('\n'), err: err.join('\n') };
}

describe('the shared gate runner', () => {
  it('exits 1 and prints every problem when a check reports one', async () => {
    const result = await run(
      tool({
        check: async () => ({ message: 'ignored', problems: ['a.md: drift', 'b.md: missing'] }),
      }),
      ['--check'],
    );
    expect(result.code).toBe(1);
    expect(result.err).toContain('a.md: drift');
    expect(result.err).toContain('b.md: missing');
    expect(result.out).toBe('');
  });

  it('prints the success line and leaves the exit code untouched', async () => {
    const result = await run(tool(), ['--write']);
    expect(result.code).toBeUndefined();
    expect(result.out).toBe('wrote the artifact');
    expect(result.err).toBe('');
  });

  it('reports a rejected tool as an operator-readable failure, not a stack trace', async () => {
    // A malformed source makes the tool throw. The runner owns the exit contract, so the
    // throw must become a named problem rather than an unhandled rejection.
    const result = await run(
      tool({
        check: async () => {
          throw new Error('source is not a JSON object');
        },
      }),
      ['--check'],
    );
    expect(result.code).toBe(1);
    expect(result.err).toContain('sample-gate: source is not a JSON object');
    expect(result.err).not.toContain('at ');
  });

  it('exits 2 with usage for an unknown argument', async () => {
    const result = await run(tool(), ['--not-a-mode']);
    expect(result.code).toBe(2);
    expect(result.err).toContain('unknown argument `--not-a-mode`');
    expect(result.err).toContain('usage: sample-gate [--check|--write]');
  });
});
