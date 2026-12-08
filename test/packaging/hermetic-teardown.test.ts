import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HANG_GUARD_MS, ROOT } from './support.js';

/**
 * Shared-worker teardown contract for `test/support/hermetic.setup.ts`.
 *
 * Vitest's `unstubGlobals` and `unstubEnvs` restore stubs in `beforeEach` of the next test rather
 * than after the final test of a file. In a non-isolated shared worker (`isolate: false`), a stub
 * left behind by one file's final test stays active while Vitest collects the next file. Spawning
 * a real single-worker Vitest run across two deterministically ordered files verifies that the
 * shared setup restores globals and environment variables before the next file is collected.
 */

const HERMETIC_SETUP = path.join(ROOT, 'test', 'support', 'hermetic.setup.ts');

const ORDER_MODULE = 'export const events = [];\n';

const STUBBER_FILE = `import { describe, expect, it, vi } from 'vitest';
import { events } from './order.mjs';

describe('stubbing file without local restore', () => {
  it('leaves AbortController and an env var stubbed at the end of the file', () => {
    events.push('stubber-ran');
    vi.stubGlobal('AbortController', undefined);
    vi.stubEnv('AXIOM_HERMETIC_TEARDOWN_LEAK', 'leaked');
    expect(typeof AbortController).toBe('undefined');
    expect(process.env['AXIOM_HERMETIC_TEARDOWN_LEAK']).toBe('leaked');
  });
});
`;

const CONSUMER_FILE = `import { describe, expect, it } from 'vitest';
import { events } from './order.mjs';

const stubberRanFirst = events.includes('stubber-ran');
const abortTypeAtCollection = typeof AbortController;
const envAtCollection = process.env['AXIOM_HERMETIC_TEARDOWN_LEAK'];

describe('next file collected in the same shared worker', () => {
  it('sees AbortController and env restored at collection and runtime', () => {
    expect(stubberRanFirst).toBe(true);
    expect(abortTypeAtCollection).toBe('function');
    expect(typeof AbortController).toBe('function');
    expect(new AbortController().signal.aborted).toBe(false);
    expect(envAtCollection).toBeUndefined();
    expect(process.env['AXIOM_HERMETIC_TEARDOWN_LEAK']).toBeUndefined();
  });
});
`;

function buildChildConfig(tempDir: string): string {
  return `class LexicalSequencer {
  async shard(files) {
    return files;
  }

  async sort(files) {
    return [...files].sort((a, b) => a.moduleId.localeCompare(b.moduleId));
  }
}

export default {
  test: {
    root: ${JSON.stringify(tempDir)},
    pool: 'threads',
    environment: 'node',
    isolate: false,
    maxWorkers: 1,
    fileParallelism: false,
    unstubGlobals: true,
    unstubEnvs: true,
    sequence: {
      shuffle: { files: false, tests: false },
      sequencer: LexicalSequencer,
    },
    setupFiles: [${JSON.stringify(HERMETIC_SETUP)}],
  },
};
`;
}

interface ChildSuiteResult {
  readonly name: string;
  readonly status: string;
}

interface ChildReport {
  readonly success: boolean;
  readonly numFailedTestSuites: number;
  readonly numPassedTests: number;
  readonly testResults: readonly ChildSuiteResult[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseChildReport(raw: string): ChildReport {
  const parsed: unknown = JSON.parse(raw);
  if (
    !isRecord(parsed) ||
    typeof parsed['success'] !== 'boolean' ||
    typeof parsed['numFailedTestSuites'] !== 'number' ||
    typeof parsed['numPassedTests'] !== 'number' ||
    !Array.isArray(parsed['testResults'])
  ) {
    throw new Error(`unexpected Vitest JSON report shape: ${raw}`);
  }
  const testResults: ChildSuiteResult[] = [];
  for (const entry of parsed['testResults']) {
    if (
      !isRecord(entry) ||
      typeof entry['name'] !== 'string' ||
      typeof entry['status'] !== 'string'
    ) {
      throw new Error(`unexpected Vitest JSON suite entry: ${raw}`);
    }
    testResults.push({ name: entry['name'], status: entry['status'] });
  }
  return {
    success: parsed['success'],
    numFailedTestSuites: parsed['numFailedTestSuites'],
    numPassedTests: parsed['numPassedTests'],
    testResults,
  };
}

describe('shared-worker hermetic teardown', () => {
  it(
    'restores stubbed globals and env before Vitest collects the next file in an isolate: false worker',
    () => {
      const tempDir = mkdtempSync(path.join(os.tmpdir(), 'axiom-hermetic-teardown-'));
      try {
        const configPath = path.join(tempDir, 'vitest.config.mjs');
        const reportPath = path.join(tempDir, 'report.json');
        writeFileSync(path.join(tempDir, 'order.mjs'), ORDER_MODULE, 'utf8');
        writeFileSync(path.join(tempDir, '01-stubber.test.ts'), STUBBER_FILE, 'utf8');
        writeFileSync(path.join(tempDir, '02-consumer.test.ts'), CONSUMER_FILE, 'utf8');
        writeFileSync(configPath, buildChildConfig(tempDir), 'utf8');

        const run = spawnSync(
          'pnpm',
          [
            'exec',
            'vitest',
            'run',
            '--config',
            configPath,
            '--reporter=json',
            '--outputFile',
            reportPath,
          ],
          {
            cwd: ROOT,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: HANG_GUARD_MS,
          },
        );

        const output = `${run.stdout}\n${run.stderr}`;
        expect(run.error, output).toBeUndefined();
        expect(run.signal, output).toBeNull();
        expect(run.status, output).toBe(0);

        const report = parseChildReport(readFileSync(reportPath, 'utf8'));
        expect(report.success).toBe(true);
        expect(report.numFailedTestSuites).toBe(0);
        expect(report.numPassedTests).toBe(2);
        expect(
          report.testResults.map((suite) => ({
            file: path.basename(suite.name),
            status: suite.status,
          })),
        ).toEqual([
          { file: '01-stubber.test.ts', status: 'passed' },
          { file: '02-consumer.test.ts', status: 'passed' },
        ]);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
    HANG_GUARD_MS,
  );
});
