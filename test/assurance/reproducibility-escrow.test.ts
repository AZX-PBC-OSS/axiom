import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { canonicalHash, canonicalizeRestricted, evaluate, isRecord } from '@azx-pbc/axiom-runtime';
import { DOCUMENT_TEXT, INPUT } from './fixtures.js';

/**
 * A hang guard for git and tar child processes, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * Reproducibility and the escrow proof.
 *
 * Two questions, one standard: can a third party rebuild from the commit alone, and does a
 * rebuild answer the same thing? The first is the escrow script's claim, and this file checks the
 * parts of it that are cheap and static — the archive is exactly the commit, the commit carries
 * no build artifact, the script's gate list cannot drift from `package.json`, and every CI action
 * is pinned. The second is checked by running the compiler and evaluator in a fresh process with
 * a different time zone, locale and working directory, because a result that depends on ambient
 * state is not reproducible.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');

/**
 * The `package.json` scripts the escrow lane must run.
 *
 * The list itself lives in `spec/release/gates.json`, which the script reads; this is the subset
 * that must be present for the lane to be the repository's gate, so removing one from the spec
 * fails here even though the script would still run whatever the spec says.
 */
const ESCROW_GATES = [
  'typecheck',
  'lint',
  'format:check',
  'deadcode:check',
  'packages:check',
  'metaschema:check',
  'docs:check',
  'expr-lock:check',
  'coverage',
  'test',
] as const;

const sandboxes: string[] = [];

afterAll(() => {
  for (const root of sandboxes.splice(0)) rmSync(root, { recursive: true, force: true });
});

function read(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), 'utf8');
}

function scriptOf(manifest: string): Readonly<Record<string, string>> {
  const parsed: unknown = JSON.parse(read(manifest));
  if (!isRecord(parsed) || !isRecord(parsed['scripts'])) {
    throw new Error(`${manifest} states no scripts`);
  }
  const scripts: Record<string, string> = {};
  for (const [name, command] of Object.entries(parsed['scripts'])) {
    if (typeof command !== 'string') throw new Error(`${manifest} script ${name} is not text`);
    scripts[name] = command;
  }
  return scripts;
}

/** Every `.yml` file in `.github/workflows`, repository-relative. */
function workflowFiles(): readonly string[] {
  return readdirSync(path.join(repoRoot, '.github/workflows'))
    .filter((entry) => entry.endsWith('.yml'))
    .map((entry) => `.github/workflows/${entry}`);
}

/**
 * The manifests a publish uploads, plus the private root, derived rather than listed.
 *
 * A list would have to be edited when a package is published, and the one moment it is not
 * edited is the moment a range reaches a tarball. Every package whose manifest carries a
 * `publishConfig` is a tarball a host installs, so every one is checked.
 */
function publishedManifests(): readonly string[] {
  const packages = readdirSync(path.join(repoRoot, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}/package.json`)
    .filter((manifest) => {
      const parsed: unknown = JSON.parse(read(manifest));
      return isRecord(parsed) && isRecord(parsed['publishConfig']);
    })
    .sort();
  return ['package.json', ...packages];
}

/** Private example manifests under `examples/*`, which also consume the workspace catalogue. */
function exampleManifests(): readonly string[] {
  return readdirSync(path.join(repoRoot, 'examples'), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        existsSync(path.join(repoRoot, 'examples', entry.name, 'package.json')),
    )
    .map((entry) => `examples/${entry.name}/package.json`)
    .sort();
}

/** Advisory waivers whose `SECURITY.md` table row is missing or carries no ISO review dates. */
function advisoryWaiverProblems(
  ignoredGhsas: readonly string[],
  securityMarkdown: string,
): readonly string[] {
  const problems: string[] = [];
  const rows = securityMarkdown.split('\n').filter((line) => line.trimStart().startsWith('|'));
  for (const ghsa of ignoredGhsas) {
    const row = rows.find((line) => line.includes(`\`${ghsa}\``));
    if (row === undefined) {
      problems.push(
        `${ghsa}: listed in pnpm-workspace.yaml auditConfig.ignoreGhsas but absent from SECURITY.md`,
      );
      continue;
    }
    const isoDates = row.match(/\b\d{4}-\d{2}-\d{2}\b/gu) ?? [];
    if (isoDates.length < 2) {
      problems.push(
        `${ghsa}: SECURITY.md row must carry both Reviewed and Review by YYYY-MM-DD dates`,
      );
    }
  }
  return problems;
}

/** One workflow, parsed the way GitHub parses it rather than by reading its indentation. */
interface Workflow {
  readonly name: string;
  readonly document: Readonly<Record<string, unknown>>;
  readonly jobs: readonly (readonly [string, Readonly<Record<string, unknown>>])[];
}

/** Parse one workflow file. A file that is not a mapping with jobs is a failure, not a skip. */
function parseWorkflow(relative: string): Workflow {
  return parseWorkflowDocument(path.basename(relative), read(relative));
}

/** Parse workflow text, so a planted document exercises the same reader the files do. */
function parseWorkflowDocument(name: string, text: string): Workflow {
  const parsed: unknown = parseYaml(text);
  if (!isRecord(parsed)) throw new Error(`${name} is not a YAML mapping`);
  const jobsValue = parsed['jobs'];
  if (!isRecord(jobsValue)) throw new Error(`${name} declares no jobs mapping`);
  const jobs = Object.entries(jobsValue).map(([job, body]) => {
    if (!isRecord(body)) throw new Error(`${name} job ${job} is not a mapping`);
    return [job, body] as const;
  });
  return { name, document: parsed, jobs };
}

/**
 * The only write scopes this repository grants, per workflow.
 *
 * Each is a job that cannot do its work without it: release-please writes the release pull
 * request, the publish job mints an OIDC token and uploads the release asset, the audit report
 * opens an issue, and CodeQL uploads its findings. Naming them here is what makes a new workflow
 * that asks for `contents: write` a failure rather than a review nobody performs.
 */
const GRANTED_WRITE_SCOPES: Readonly<Record<string, readonly string[]>> = {
  'ci.yml': [],
  'codeql.yml': ['security-events: write'],
  'commitlint.yml': [],
  'deep-checks.yml': [],
  'dependency-audit.yml': ['issues: write'],
  'docs.yml': ['pages: write', 'id-token: write'],
  'release-please.yml': ['contents: write', 'pull-requests: write'],
  'publish.yml': ['contents: write', 'id-token: write'],
};

/** Every `uses:` reference, with the job and the step it belongs to. */
function actionReferences(workflow: Workflow): readonly {
  readonly job: string;
  readonly reference: string;
  readonly step: Readonly<Record<string, unknown>>;
}[] {
  const found: { job: string; reference: string; step: Readonly<Record<string, unknown>> }[] = [];
  for (const [job, body] of workflow.jobs) {
    const steps = body['steps'];
    if (!Array.isArray(steps)) continue;
    for (const step of steps) {
      if (!isRecord(step)) continue;
      const reference = step['uses'];
      if (typeof reference === 'string') found.push({ job, reference, step });
    }
  }
  return found;
}

/** The scopes a workflow's `permissions` blocks grant, document-level and job-level. */
function grantedScopes(workflow: Workflow): readonly string[] {
  const scopes: string[] = [];
  const read = (value: unknown): void => {
    if (value === 'write-all') {
      scopes.push('write-all');
      return;
    }
    if (!isRecord(value)) return;
    for (const [scope, grant] of Object.entries(value)) {
      if (grant === 'write') scopes.push(`${scope}: write`);
    }
  };
  read(workflow.document['permissions']);
  for (const [, job] of workflow.jobs) read(job['permissions']);
  return scopes;
}

/** Whether the workflow is triggered by `pull_request_target`, in any of its spellings. */
function usesPullRequestTarget(workflow: Workflow): boolean {
  const trigger = workflow.document['on'];
  if (typeof trigger === 'string') return trigger === 'pull_request_target';
  if (Array.isArray(trigger)) return trigger.includes('pull_request_target');
  return isRecord(trigger) && 'pull_request_target' in trigger;
}

/**
 * Every way one workflow breaks the CI policy, as `<file> <job>: <rule>`.
 *
 * The rules are the ones a reviewer would otherwise have to remember on every change: every
 * action pinned to a commit, every job bounded, a read-only default with each write scope named
 * in `GRANTED_WRITE_SCOPES`, no `pull_request_target`, no credential left in a checkout, and the
 * package manager chosen by `packageManager` rather than by a `version` input. It reads a parsed
 * document, so the tests below can feed it a planted workflow and prove each rule bites.
 */
function workflowProblems(workflow: Workflow): readonly string[] {
  const problems: string[] = [];
  const at = (job: string): string => `${workflow.name} ${job}`;

  if (workflow.document['permissions'] === undefined) {
    problems.push(`${workflow.name}: declares no top-level permissions`);
  }
  if (usesPullRequestTarget(workflow)) {
    problems.push(`${workflow.name}: runs pull_request_target`);
  }
  const granted = [...grantedScopes(workflow)].sort();
  const allowed = [...(GRANTED_WRITE_SCOPES[workflow.name] ?? [])].sort();
  if (granted.join(',') !== allowed.join(',')) {
    problems.push(
      `${workflow.name}: grants [${granted.join(', ')}], the policy names [${allowed.join(', ')}]`,
    );
  }

  for (const [job, body] of workflow.jobs) {
    if (typeof body['timeout-minutes'] !== 'number') {
      problems.push(`${at(job)}: declares no timeout-minutes`);
    }
  }

  for (const { job, reference, step } of actionReferences(workflow)) {
    if (!/^[^@\s]+\/[^@\s]+@[0-9a-f]{40}$/u.test(reference)) {
      problems.push(`${at(job)}: ${reference} is not pinned to a commit`);
    }
    if (reference.startsWith('actions/checkout@')) {
      const input = step['with'];
      if (!isRecord(input) || input['persist-credentials'] !== false) {
        problems.push(`${at(job)}: actions/checkout keeps a credential`);
      }
    }
    if (reference.startsWith('pnpm/action-setup@')) {
      const input = step['with'];
      if (!isRecord(input) || input['run_install'] !== false) {
        problems.push(`${at(job)}: pnpm/action-setup does not set run_install: false`);
      }
      if (isRecord(input) && 'version' in input) {
        problems.push(`${at(job)}: pnpm/action-setup pins a version instead of packageManager`);
      }
    }
  }
  return problems;
}

/**
 * The child imports the shipped entries by path, so it runs the same bytes a consumer would
 * without depending on resolution from the temporary working directory the test gives it.
 */
const CHILD_HARNESS = `
import { readFileSync } from 'node:fs';
import { compile } from __COMPILER__;
import { canonicalHash, canonicalizeRestricted, evaluate } from __RUNTIME__;

const documentText = readFileSync(process.argv[1], 'utf8');
const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const compiled = compile(documentText);
if (!compiled.ok) {
  console.error(JSON.stringify(compiled.diagnostics));
  process.exit(2);
}
const report = evaluate(compiled.schema, input, { tier: 'client' });
console.log(canonicalHash(compiled.schema));
console.log(report.reportHash);
console.log(canonicalizeRestricted(compiled.schema).length);
`;

function childDigests(): readonly string[] {
  for (const entry of ['packages/compiler/dist/index.js', 'packages/runtime/dist/index.js']) {
    if (!existsSync(path.join(repoRoot, entry))) {
      throw new Error(`${entry} is not built; run \`pnpm typecheck\` before this suite`);
    }
  }
  const root = mkdtempSync(path.join(tmpdir(), 'axiom-assurance-'));
  sandboxes.push(root);
  const documentPath = path.join(root, 'document.json');
  const inputPath = path.join(root, 'input.json');
  writeFileSync(documentPath, DOCUMENT_TEXT);
  writeFileSync(inputPath, canonicalizeRestricted(INPUT));

  const harness = CHILD_HARNESS.replace(
    '__COMPILER__',
    JSON.stringify(pathToFileURL(path.join(repoRoot, 'packages/compiler/dist/index.js')).href),
  ).replace(
    '__RUNTIME__',
    JSON.stringify(pathToFileURL(path.join(repoRoot, 'packages/runtime/dist/index.js')).href),
  );

  const run = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', harness, documentPath, inputPath],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        TZ: 'Pacific/Kiritimati',
        LANG: 'tr_TR.UTF-8',
        LC_ALL: 'tr_TR.UTF-8',
        NODE_OPTIONS: '',
      },
    },
  );
  if (run.status !== 0) throw new Error(`the child process failed: ${run.stderr}`);
  return run.stdout.trimEnd().split('\n');
}

describe('the escrow proof is wired and cannot drift', () => {
  it('runs a gate list that names real scripts', () => {
    const spec = JSON.parse(read('spec/release/gates.json')) as {
      gates: readonly { readonly command: string; readonly escrow: boolean }[];
    };
    const declared = spec.gates
      .filter((gate) => gate.escrow)
      .flatMap(({ command }) => {
        const match = /^pnpm ([a-z:-]+)$/.exec(command);
        return match?.[1] === undefined ? [] : [match[1]];
      });
    const scripts = scriptOf('package.json');

    expect(declared).toEqual(expect.arrayContaining([...ESCROW_GATES]));
    expect(read('tools/escrow-check.sh')).toContain('spec/release/gates.json');
    for (const gate of declared) {
      expect(scripts[gate], `package.json has no \`${gate}\` script`).toBeTypeOf('string');
    }
    // The script's own comment says the lane and the script cannot drift; the lane runs the
    // script rather than restating the list.
    expect(read('.github/workflows/ci.yml')).toContain('bash tools/escrow-check.sh');
  });

  it('keeps the commit exactly the archive and carries no build artifact', () => {
    const tracked = spawnSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(tracked.status).toBe(0);
    const archive = spawnSync('bash', ['-c', 'git archive HEAD | tar -tf - | grep -v "/$"'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(archive.status).toBe(0);

    const listing = (text: string): readonly string[] =>
      text
        .trimEnd()
        .split('\n')
        .filter((line) => line.length > 0);
    expect(listing(archive.stdout)).toEqual(listing(tracked.stdout));

    const artifacts = listing(tracked.stdout).filter((entry) =>
      /(^|\/)(node_modules|dist|coverage)\/|\.tsbuildinfo$/.test(entry),
    );
    expect(artifacts).toEqual([]);
  });

  it('installs from the committed lockfile so the resolved graph is the committed one', () => {
    expect(statSync(path.join(repoRoot, 'pnpm-lock.yaml')).isFile()).toBe(true);
    expect(read('pnpm-lock.yaml')).toMatch(/^lockfileVersion: '\d+\.\d+'$/m);

    for (const workflow of workflowFiles()) {
      if (!read(workflow).includes('pnpm install')) continue;
      expect(read(workflow), `${workflow} installs without --frozen-lockfile`).toContain(
        'pnpm install --frozen-lockfile',
      );
    }
  });

  it.each(publishedManifests())('pins every dependency in %s', (manifest) => {
    const parsed: unknown = JSON.parse(read(manifest));
    if (!isRecord(parsed)) throw new Error(`${manifest} is not an object`);
    const sections = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
    for (const section of sections) {
      const declared = parsed[section];
      if (!isRecord(declared)) continue;
      for (const [name, spec] of Object.entries(declared)) {
        // An exact version, the workspace's own `catalog:` indirection, or a workspace link;
        // a range would let a rebuild resolve a different graph from the same commit.
        expect(spec, `${manifest} ${section} ${name}`).toMatch(
          /^(?:\d+\.\d+\.\d+|catalog:|workspace:)/,
        );
      }
    }
    // A peer is the host's choice by contract, so a range there is the published meaning.
  });

  it.each(exampleManifests())(
    'references the workspace catalogue or workspace links in %s',
    (manifest) => {
      const parsed: unknown = JSON.parse(read(manifest));
      if (!isRecord(parsed)) throw new Error(`${manifest} is not an object`);
      const sections = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
      for (const section of sections) {
        const declared = parsed[section];
        if (!isRecord(declared)) continue;
        for (const [name, spec] of Object.entries(declared)) {
          expect(spec, `${manifest} ${section} ${name}`).toMatch(
            /^(?:\d+\.\d+\.\d+|catalog:|workspace:)/,
          );
        }
      }
    },
  );

  it('records every accepted advisory waiver with review and expiry dates in SECURITY.md', () => {
    const workspace: unknown = parseYaml(read('pnpm-workspace.yaml'));
    if (!isRecord(workspace) || !isRecord(workspace['auditConfig'])) {
      throw new Error('pnpm-workspace.yaml declares no auditConfig');
    }
    const rawIds = workspace['auditConfig']['ignoreGhsas'];
    if (!Array.isArray(rawIds)) {
      throw new Error('pnpm-workspace.yaml auditConfig declares no ignoreGhsas list');
    }
    const ignoredGhsas = rawIds.filter((entry): entry is string => typeof entry === 'string');
    expect(ignoredGhsas.length).toBeGreaterThan(0);

    const security = read('SECURITY.md');
    expect(advisoryWaiverProblems(ignoredGhsas, security)).toEqual([]);
    // All four top-level parents from `pnpm why minimatch` must be recorded in SECURITY.md.
    for (const parent of [
      'expo',
      '@cyclonedx/cdxgen',
      '@stryker-mutator/core',
      '@storybook/react-vite',
    ]) {
      expect(security, `SECURITY.md minimatch parent ${parent}`).toContain(parent);
    }
  });

  it('planted undated advisory waiver: refuses a SECURITY.md row with no review dates', () => {
    const table = '| `GHSA-0000-0000-0000` | `pkg` | dev | not shipped |';
    expect(advisoryWaiverProblems(['GHSA-0000-0000-0000'], table)).toEqual([
      'GHSA-0000-0000-0000: SECURITY.md row must carry both Reviewed and Review by YYYY-MM-DD dates',
    ]);
  });

  it('parallelises static, hermetic, coverage and browser lanes so downstream jobs are not starved', () => {
    const ci = parseWorkflow('.github/workflows/ci.yml');
    const jobs = new Map(ci.jobs);
    const staticChecks = jobs.get('static-checks');
    const testHermetic = jobs.get('test-hermetic');
    const testCoverage = jobs.get('test-coverage');
    const checkNode = jobs.get('check-node');
    const browserStorybook = jobs.get('browser-storybook');
    const browserWeb = jobs.get('browser-web');
    const browserStudio = jobs.get('browser-studio');
    const checkBrowser = jobs.get('check-browser');
    expect(staticChecks).toBeDefined();
    expect(testHermetic).toBeDefined();
    expect(testCoverage).toBeDefined();
    expect(checkNode).toBeDefined();
    expect(browserStorybook).toBeDefined();
    expect(browserWeb).toBeDefined();
    expect(browserStudio).toBeDefined();
    expect(checkBrowser).toBeDefined();
    expect(staticChecks?.['timeout-minutes']).toBeGreaterThanOrEqual(10);
    expect(testHermetic?.['timeout-minutes']).toBeGreaterThanOrEqual(10);
    expect(testCoverage?.['timeout-minutes']).toBeGreaterThanOrEqual(15);
    expect(testHermetic?.['needs']).toBe('static-checks');
    expect(testCoverage?.['needs']).toBe('static-checks');
    expect(checkNode?.['needs']).toEqual(['static-checks', 'test-hermetic', 'test-coverage']);
    expect(browserStorybook?.['needs']).toBe('check-node');
    expect(browserWeb?.['needs']).toBe('check-node');
    expect(browserStudio?.['needs']).toBe('check-node');
    expect(checkBrowser?.['needs']).toEqual(['browser-storybook', 'browser-web', 'browser-studio']);
  });

  it('states the true published package count rather than stale four-package prose', () => {
    const checkedFiles = [
      ...workflowFiles(),
      'packages/runtime/src/version.ts',
      'tools/packed-e2e.ts',
      'CHANGELOG.md',
      'pnpm-workspace.yaml',
    ];
    const stalePattern =
      /\b(?:all four (?:Axiom )?packages|the four (?:published )?packages|four manifests|four packed manifests|four public|two of four packages|four `extra-files`)\b/iu;
    const matches = checkedFiles.filter((file) => stalePattern.test(read(file)));
    expect(matches).toEqual([]);
  });

  it('parses every workflow, so a rule cannot pass by finding nothing', () => {
    const workflows = workflowFiles().map(parseWorkflow);
    const references = workflows.flatMap((workflow) => actionReferences(workflow));

    // A parser that read no jobs, or no actions, would satisfy every rule below vacuously.
    expect(workflows.length).toBeGreaterThanOrEqual(7);
    for (const workflow of workflows)
      expect(workflow.jobs.length, workflow.name).toBeGreaterThan(0);
    expect(references.length).toBeGreaterThanOrEqual(10);
    expect(
      references.filter(({ reference }) => reference.startsWith('actions/checkout@')),
    ).toHaveLength(
      workflows.reduce(
        (total, workflow) =>
          total +
          workflow.jobs.filter(([, body]) => JSON.stringify(body).includes('actions/checkout@'))
            .length,
        0,
      ),
    );
  });

  it('finds no problem in the committed workflows', () => {
    const problems = workflowFiles().flatMap((file) => workflowProblems(parseWorkflow(file)));

    expect(problems).toEqual([]);
  });

  it('reads a flow-style permissions mapping, which the indentation reader could not', () => {
    // The defect this replaced: a document written `permissions: {contents: write}` was read as
    // a workflow with no permissions at all, so a write scope passed unnoticed.
    const workflow = parseWorkflowDocument(
      'flow.yml',
      [
        'on: push',
        'permissions: {contents: write}',
        'jobs:',
        '  build:',
        '    timeout-minutes: 5',
      ].join('\n'),
    );

    expect(grantedScopes(workflow)).toEqual(['contents: write']);
    expect(workflowProblems(workflow)).toEqual([
      'flow.yml: grants [contents: write], the policy names []',
    ]);
  });

  it.each([
    {
      label: 'an action pinned to a tag',
      yaml: [
        'on: push',
        'permissions: {contents: read}',
        'jobs:',
        '  build:',
        '    timeout-minutes: 5',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '        with: {persist-credentials: false}',
      ].join('\n'),
      file: 'tag.yml',
      problem: 'tag.yml build: actions/checkout@v4 is not pinned to a commit',
    },
    {
      label: 'a job with no bound',
      yaml: [
        'on: push',
        'permissions: {contents: read}',
        'jobs:',
        '  build:',
        '    steps: []',
      ].join('\n'),
      file: 'bound.yml',
      problem: 'bound.yml build: declares no timeout-minutes',
    },
    {
      label: 'no top-level permissions',
      yaml: ['on: push', 'jobs:', '  build:', '    timeout-minutes: 5', '    steps: []'].join('\n'),
      file: 'noperms.yml',
      problem: 'noperms.yml: declares no top-level permissions',
    },
    {
      label: 'pull_request_target',
      yaml: [
        'on: pull_request_target',
        'permissions: {contents: read}',
        'jobs:',
        '  build:',
        '    timeout-minutes: 5',
        '    steps: []',
      ].join('\n'),
      file: 'prt.yml',
      problem: 'prt.yml: runs pull_request_target',
    },
    {
      label: 'a checkout that keeps its credential',
      yaml: [
        'on: push',
        'permissions: {contents: read}',
        'jobs:',
        '  build:',
        '    timeout-minutes: 5',
        '    steps:',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      ].join('\n'),
      file: 'cred.yml',
      problem: 'cred.yml build: actions/checkout keeps a credential',
    },
    {
      label: 'a pnpm version input',
      yaml: [
        'on: push',
        'permissions: {contents: read}',
        'jobs:',
        '  build:',
        '    timeout-minutes: 5',
        '    steps:',
        '      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115',
        '        with: {run_install: false, version: 9}',
      ].join('\n'),
      file: 'pnpm.yml',
      problem: 'pnpm.yml build: pnpm/action-setup pins a version instead of packageManager',
    },
  ])('refuses $label', ({ file, yaml, problem }) => {
    expect(workflowProblems(parseWorkflowDocument(file, yaml))).toContain(problem);
  });
});

describe('a rebuild answers the same thing', () => {
  it('compiles and evaluates identically in a fresh process', () => {
    const result = compile(DOCUMENT_TEXT);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const [artifactHash, reportHash, artifactLength] = childDigests();

    expect(artifactHash).toBe(canonicalHash(result.schema));
    expect(reportHash).toBe(evaluate(result.schema, INPUT, { tier: 'client' }).reportHash);
    expect(Number(artifactLength)).toBe(canonicalizeRestricted(result.schema).length);
  });

  it('does not read a clock, a locale or a working directory', () => {
    // The child ran in a temporary directory under a different zone and a Turkish locale, where
    // a case-folding or date-formatting dependency would change the answer. The digests above
    // matched; this case makes the ambient-state claim explicit rather than incidental.
    const result = compile(DOCUMENT_TEXT);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(childDigests()[1]).toBe(evaluate(result.schema, INPUT, { tier: 'client' }).reportHash);
  });
});
