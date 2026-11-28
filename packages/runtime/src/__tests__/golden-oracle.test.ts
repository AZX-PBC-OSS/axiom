import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';

/**
 * A hang guard for the Python oracle child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * The oracle's negative control.
 *
 * The gate that runs `compute_golden_hash.py` against the shipped vector only shows that the
 * two agree on that one file; an oracle that always agreed would pass it. So the oracle is
 * copied beside a copy of the vector, the copy is perturbed, and the oracle must refuse it —
 * naming the report it computed and the report the vector declares, so the operator can see
 * what diverged. The pristine copy is verified first, so a failure here cannot be blamed on
 * the sandbox layout.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const oracleSource = path.join(repoRoot, 'spec/corpus/tools/compute_golden_hash.py');
const corpusSource = path.join(repoRoot, 'spec/corpus/walking-skeleton');
const RULE_ID = 'r_fee_total';

/** Sandboxes created by a test, removed whether it passes or fails. */
const sandboxes: string[] = [];

afterEach(() => {
  for (const root of sandboxes.splice(0)) rmSync(root, { recursive: true, force: true });
});

interface OracleRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface OracleSandbox {
  readonly vectorPath: string;
  readonly runOracle: () => OracleRun;
}

/** A temp dir laid out as the oracle expects: `tools/` beside `walking-skeleton/`. */
function oracleSandbox(): OracleSandbox {
  const root = mkdtempSync(path.join(tmpdir(), 'axiom-golden-oracle-'));
  sandboxes.push(root);
  const toolsDir = path.join(root, 'tools');
  const corpusDir = path.join(root, 'walking-skeleton');
  mkdirSync(toolsDir);
  mkdirSync(corpusDir);
  copyFileSync(oracleSource, path.join(toolsDir, 'compute_golden_hash.py'));
  for (const name of ['basic.schema.json', 'basic.vector.json']) {
    copyFileSync(path.join(corpusSource, name), path.join(corpusDir, name));
  }
  // The oracle is manifest-driven, so the sandbox registers the one vector it holds. The shape
  // is the committed projection of the report contract, copied rather than restated.
  copyFileSync(
    path.join(repoRoot, 'spec/corpus/report-shape.json'),
    path.join(root, 'report-shape.json'),
  );
  writeFileSync(
    path.join(root, 'manifest.json'),
    `${JSON.stringify(
      {
        corpusId: 'sandbox',
        vectors: [
          {
            vectorId: 'walking-skeleton.basic',
            path: 'walking-skeleton/basic.vector.json',
            hashSource: 'python',
            clauses: ['EXPR-5.1.7'],
            witness: { kind: 'value', fieldId: 'f_measure_b', value: '5' },
          },
        ],
        uncovered: [],
      },
      null,
      2,
    )}\n`,
  );
  const script = path.join(toolsDir, 'compute_golden_hash.py');
  return {
    vectorPath: path.join(corpusDir, 'basic.vector.json'),
    runOracle: () => {
      const run = spawnSync('python3', [script], { encoding: 'utf8' });
      if (run.error !== undefined) throw run.error;
      return { status: run.status, stdout: run.stdout, stderr: run.stderr };
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function expectedReportOf(vector: unknown): Record<string, unknown> {
  if (!isRecord(vector)) throw new Error('the vector is not a JSON object');
  const report = vector['expectedReport'];
  if (!isRecord(report)) throw new Error('the vector carries no expectedReport');
  return report;
}

function ruleResult(report: unknown, ruleId: string): Record<string, unknown> {
  if (!isRecord(report)) throw new Error('the report is not a JSON object');
  const rules = report['rules'];
  if (!Array.isArray(rules)) throw new Error('the report carries no rules');
  const rule = rules.find(
    (entry): entry is Record<string, unknown> => isRecord(entry) && entry['ruleId'] === ruleId,
  );
  if (rule === undefined) throw new Error(`the report carries no rule ${ruleId}`);
  return rule;
}

/** One of the two reports the oracle prints on a difference, read back as JSON. */
function printedReport(stream: string, label: 'computed' | 'expected'): unknown {
  const prefix = `${label}: `;
  const line = stream.split('\n').find((candidate) => candidate.startsWith(prefix));
  if (line === undefined) throw new Error(`the oracle printed no ${label} report`);
  return parseRestrictedJson(line.slice(prefix.length));
}

describe('the golden-hash oracle', () => {
  it('reproduces the shipped vector unchanged', () => {
    const run = oracleSandbox().runOracle();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('reproduced independently');
  });

  it('refuses a perturbed expected report and names the difference', () => {
    const sandbox = oracleSandbox();
    const vector = parseRestrictedJson(readFileSync(sandbox.vectorPath, 'utf8'));
    const report = expectedReportOf(vector);
    expect(ruleResult(report, RULE_ID)['status']).toBe('PASS');

    ruleResult(report, RULE_ID)['status'] = 'FAIL';
    writeFileSync(sandbox.vectorPath, JSON.stringify(vector, null, 2));

    const run = sandbox.runOracle();
    expect(run.status, run.stderr).not.toBe(0);
    expect(run.stderr).toContain('the independently computed report differs from the vector:');
    // The message names both reports, and the perturbed rule is the difference between them.
    expect(ruleResult(printedReport(run.stderr, 'computed'), RULE_ID)['status']).toBe('PASS');
    expect(ruleResult(printedReport(run.stderr, 'expected'), RULE_ID)['status']).toBe('FAIL');
  });

  it('derives a different hash when the input moves, so an echo cannot survive', () => {
    // Perturbing the report makes an oracle that echoes `expectedReport` fail. Perturbing the
    // *input* is the stronger control: a report that is simply the expected one no longer
    // matches what the artifact and the new input produce, and only a real derivation notices.
    const sandbox = oracleSandbox();
    const vector = parseRestrictedJson(readFileSync(sandbox.vectorPath, 'utf8'));
    const committed = expectedReportOf(vector)['reportHash'];
    if (typeof committed !== 'string') throw new Error('the vector commits no reportHash');
    if (!isRecord(vector)) throw new Error('the vector is not a JSON object');
    const input = vector['input'];
    if (!isRecord(input) || !isRecord(input['values'])) {
      throw new Error('the vector carries no input values');
    }
    input['values']['f_measure_a'] = '11.5';
    writeFileSync(sandbox.vectorPath, JSON.stringify(vector, null, 2));

    const run = sandbox.runOracle();
    expect(run.status, run.stdout).not.toBe(0);
    expect(run.stderr).toContain('the independently computed report differs from the vector:');
    const computed = printedReport(run.stderr, 'computed');
    expect(isRecord(computed)).toBe(true);
    if (!isRecord(computed)) throw new Error('the computed report is not an object');
    expect(computed['reportHash']).not.toBe(committed);
    expect(run.stdout).not.toContain(`${committed} reproduced independently`);
  });
});
