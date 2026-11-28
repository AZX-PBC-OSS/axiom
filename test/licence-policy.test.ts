import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';

/**
 * A hang guard for the licence scanner child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 120_000 });

/**
 * The licence allow-list gate in `.github/workflows/dependency-audit.yml`.
 *
 * The lane's contract is exclusive: a dependency licence outside `trivy.yaml`'s list fails
 * the run unless `.github/trivyignore.yaml` carries an exception for it. Two things decide
 * that and neither can be read off the files — which category Trivy assigns a licence, and
 * which category-to-severity mapping the lane scans — so the cases below run the lane's own
 * Trivy invocation against a one-package tree.
 */
const repoRoot = path.resolve(import.meta.dirname, '..');
const AUDIT_WORKFLOW = '.github/workflows/dependency-audit.yml';
const CI_WORKFLOW = '.github/workflows/ci.yml';
const RELEASE_WORKFLOW = '.github/workflows/publish.yml';

/** The severities the licence step scans; a licence outside them is never a finding. */
const LANE_SEVERITIES = 'UNKNOWN,MEDIUM,HIGH,CRITICAL';

/** The Trivy version pinned across CI, release, and audit workflows. */
const PINNED_TRIVY_VERSION = 'v0.76.2';

/**
 * Whether Trivy is installed. Probed in `beforeAll`, not at module scope: collection-time work
 * has no hook budget and races the rest of the pool. Missing Trivy is always a hard failure,
 * never a skip, so this gate can never pass vacuously without executing the scanner.
 */
let trivyAvailable = false;
function probeTrivy(): boolean {
  return spawnSync('trivy', ['--version'], { encoding: 'utf8', timeout: 10_000 }).status === 0;
}
beforeAll(() => {
  trivyAvailable = probeTrivy();
}, 30_000);

const MISSING_TRIVY_MESSAGE =
  `Trivy (${PINNED_TRIVY_VERSION}) is required for the licence-policy gate; ` +
  'install `trivy` on PATH (CI and release lanes provision it via aquasecurity/setup-trivy).';

function requireTrivy(): void {
  expect(trivyAvailable, MISSING_TRIVY_MESSAGE).toBe(true);
}

/** Every fixture this file creates, removed once its cases have run. */
const fixtures: string[] = [];

afterAll(async () => {
  for (const fixture of fixtures) await rm(fixture, { recursive: true, force: true });
});

/**
 * A one-package tree in the shape the licence scanner reads — the lockfile names the
 * dependency and the installed manifest carries its licence — with the repository's own
 * `trivy.yaml` and an ignore file holding no licence exception, so the only thing a finding
 * can come from is the licence itself.
 */
async function dependencyFixture(licence: string): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-licence-'));
  fixtures.push(root);
  await mkdir(path.join(root, 'node_modules/probe-dependency'), { recursive: true });
  await mkdir(path.join(root, '.github'), { recursive: true });
  await writeFile(
    path.join(root, 'node_modules/probe-dependency/package.json'),
    JSON.stringify({ name: 'probe-dependency', version: '1.0.0', license: licence }),
    'utf8',
  );
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'probe',
      version: '1.0.0',
      dependencies: { 'probe-dependency': '*' },
    }),
    'utf8',
  );
  await writeFile(
    path.join(root, 'package-lock.json'),
    JSON.stringify({
      name: 'probe',
      version: '1.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': { name: 'probe', version: '1.0.0', dependencies: { 'probe-dependency': '*' } },
        'node_modules/probe-dependency': { version: '1.0.0' },
      },
    }),
    'utf8',
  );
  await writeFile(
    path.join(root, 'trivy.yaml'),
    await readFile(path.join(repoRoot, 'trivy.yaml'), 'utf8'),
    'utf8',
  );
  await writeFile(
    path.join(root, '.github/trivyignore.yaml'),
    'vulnerabilities: []\nlicenses: []\n',
    'utf8',
  );
  return root;
}

/** One run of the lane's command, with the report Trivy printed. */
interface LaneRun {
  readonly status: number | null;
  readonly report: string;
}

/** The licence step's invocation, run against a tree that carries one dependency. */
async function runLicenceLane(licence: string): Promise<LaneRun> {
  const root = await dependencyFixture(licence);
  const result = spawnSync(
    'trivy',
    [
      'fs',
      '--scanners',
      'license',
      '--severity',
      LANE_SEVERITIES,
      '--exit-code',
      '1',
      '-c',
      'trivy.yaml',
      '--ignorefile',
      '.github/trivyignore.yaml',
      '.',
    ],
    { cwd: root, encoding: 'utf8', timeout: 120_000 },
  );
  return { status: result.status, report: `${result.stdout}\n${result.stderr}` };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Jobs in a workflow file that execute the Vitest suite (and therefore this licence-policy gate). */
function suiteJobsMissingTrivy(workflowPath: string, yamlText: string): readonly string[] {
  const parsed: unknown = parseYaml(yamlText);
  if (!isRecord(parsed) || !isRecord(parsed['jobs'])) {
    throw new Error(`${workflowPath} declares no jobs map`);
  }
  const missing: string[] = [];
  for (const [jobId, job] of Object.entries(parsed['jobs'])) {
    if (!isRecord(job) || !Array.isArray(job['steps'])) continue;
    const steps: readonly unknown[] = job['steps'];
    const runsSuite = steps.some((step) => {
      if (!isRecord(step) || typeof step['run'] !== 'string') return false;
      return /\bpnpm\s+(?:test(?::hermetic|:unit)?|coverage)\b|tools\/escrow-check\.sh/u.test(
        step['run'],
      );
    });
    if (!runsSuite) continue;
    const provisionsTrivy = steps.some((step) => {
      if (!isRecord(step) || typeof step['uses'] !== 'string') return false;
      if (!step['uses'].startsWith('aquasecurity/setup-trivy@')) return false;
      const withConfig = step['with'];
      return isRecord(withConfig) && withConfig['version'] === PINNED_TRIVY_VERSION;
    });
    if (!provisionsTrivy) missing.push(`${workflowPath}#${jobId}`);
  }
  return missing;
}

describe('the licence lane', () => {
  it('requires Trivy to be installed and refuses a vacuous skip', () => {
    // Missing Trivy must fail explicitly in every environment (local, CI, and release). A
    // conditional skip would let the suite report green while running zero scanner assertions.
    expect(trivyAvailable, MISSING_TRIVY_MESSAGE).toBe(true);
  });

  it('fails on a licence outside the allow-list that no exception covers', async () => {
    requireTrivy();
    // `Unlicense` is in this repository's own lockfile (big-integer, stream-buffers) and is
    // in no exception entry, so the lane has to report it.
    const { status, report } = await runLicenceLane('Unlicense');
    expect(status, report).toBe(1);
    expect(report).toContain('Unlicense');
  });

  it('passes a licence the allow-list names', async () => {
    requireTrivy();
    // The control for the case above: a fixture Trivy never read would fail that case, so
    // this one only has to show that an allow-listed licence is not itself a finding.
    const { status, report } = await runLicenceLane('MIT');
    expect(status, report).toBe(0);
  });

  it('fails on a copyleft licence even though its category is stated empty', async () => {
    requireTrivy();
    // `trivy.yaml` empties Trivy's `forbidden` and `restricted` lists so an unlisted licence
    // falls to `unknown`. That moves a copyleft licence from CRITICAL/HIGH to UNKNOWN: it
    // must not move it to allowed.
    const { status, report } = await runLicenceLane('AGPL-3.0');
    expect(status, report).toBe(1);
    expect(report).toContain('AGPL-3.0');
  });

  it('reports nothing for a licence the scanner cannot resolve', async () => {
    requireTrivy();
    // The documented limit in `trivy.yaml` and the README: a manifest that names a licence file
    // instead of a licence produces no finding, so this lane cannot be what catches that class.
    // Pinned so the policy text cannot drift back into claiming cover it does not have, and so a
    // scanner release that starts reporting the class is noticed rather than absorbed.
    const { status, report } = await runLicenceLane('SEE LICENSE IN LICENSE.txt');
    expect(status, report).toBe(0);
  });
});

describe('the licence policy', () => {
  it('leaves no licence at a severity the lane never scans', async () => {
    // Trivy assigns each licence to a category and maps the category to a severity. Two
    // arrangements satisfy "a licence outside the allow-list fails this lane": state every
    // non-allow-list category, so anything unlisted is classified `unknown` and scanned, or
    // scan every severity and express the allow-list as exceptions. Narrowing `notice`
    // alone does neither: Trivy keeps its built-in `permissive` and `unencumbered` lists, so
    // `Unlicense` and `0BSD` (both of which this repository's lockfile carries) stay
    // `LOW`, and the lane never looks at them.
    const config = await readFile(path.join(repoRoot, 'trivy.yaml'), 'utf8');
    const statesEveryCategory = [
      'forbidden',
      'restricted',
      'reciprocal',
      'permissive',
      'unencumbered',
    ].every((category) => new RegExp(`^ {2}${category}: \\[\\]$`, 'm').test(config));
    const audit = await readFile(path.join(repoRoot, AUDIT_WORKFLOW), 'utf8');
    const scansEverySeverity = audit.includes('severity: UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL');

    expect(
      statesEveryCategory || scansEverySeverity,
      'a licence outside the allow-list is classified at a severity the lane never scans',
    ).toBe(true);
  });

  it('provisions pinned Trivy in every CI and release job that runs the suite', async () => {
    const ciYaml = await readFile(path.join(repoRoot, CI_WORKFLOW), 'utf8');
    const releaseYaml = await readFile(path.join(repoRoot, RELEASE_WORKFLOW), 'utf8');
    expect([
      ...suiteJobsMissingTrivy(CI_WORKFLOW, ciYaml),
      ...suiteJobsMissingTrivy(RELEASE_WORKFLOW, releaseYaml),
    ]).toEqual([]);
  });
});
