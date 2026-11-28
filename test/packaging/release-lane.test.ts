import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as semver from 'semver';
import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  changelogProblems,
  checkoutProblems,
  preflight,
  readReleasePackages,
  releaseProblems,
  reportedVersionProblems,
  versionOfTag,
} from '../../tools/release-preflight.js';
import type { ReleasePackage } from '../../tools/release-preflight.js';
import { tarballOf } from '../../tools/packed-e2e.js';
import { importsAndCalls, stringArrayVariable } from '../../tools/ts-ast.js';
import {
  HANG_GUARD_MS,
  PACKAGE_DIRECTORIES,
  ROOT,
  manifestAt,
  manifestOf,
  missingPackages,
  publishOrder,
  readText,
  releasePublishOrder,
} from './support.js';
import {
  isRecord,
  jobNamed,
  parseWorkflowText,
  pushTags,
  readWorkflow,
  stepNamed,
  stringsIn,
  triggerEvents,
  triggerOf,
  workflowDispatchInputs,
} from './workflow.js';
import type { Workflow, WorkflowJob, WorkflowStep } from './workflow.js';

/**
 * The release lane: one tag, every package at one version, signed and in dependency order.
 *
 * A publish cannot be repeated — the registry refuses a version it already holds — so every check
 * that could stop the upload runs before the first one, and each is asserted here against the
 * script that performs it rather than against prose in the workflow. The preflight is a tool, so
 * this file can execute the refusal instead of matching the YAML that calls it.
 *
 * The workflow itself is parsed with `yaml`, not searched as text: the order of a lane is the order
 * of the parsed `steps` array, so a comment, a folded scalar or a reordered mapping cannot change
 * the answer. A step's `run:` block is shell and is read as shell, because that is what the runner
 * executes.
 */

const RELEASE = '.github/workflows/publish.yml';
const workflow = readWorkflow(RELEASE);
/** The job that holds no credential and runs every gate. */
const verify = jobNamed(workflow, 'verify');
/** The one job that holds `id-token: write`, and does nothing but upload. */
const job = jobNamed(workflow, 'publish');

/** The steps the verify job must run, in the order a publish requires. */
const RELEASE_GATE_ORDER = [
  'pnpm install --frozen-lockfile',
  'pnpm audit --audit-level=moderate',
  'pnpm exec tsx tools/release-preflight.ts',
  'pnpm packages:styles',
  'pnpm typecheck',
  'pnpm lint',
  'pnpm size:check',
  'pnpm test',
  'pnpm perf',
  'pnpm packages:check',
  'pnpm pack',
] as const;

/**
 * Why the verify job's steps are not the release order.
 *
 * The step's position is its index in the parsed `steps` array, so the answer does not depend on
 * where a command appears in the file's bytes. A command that appears zero times, or twice, is a
 * problem in its own right: an ambiguous match would let an unrelated step satisfy the order.
 */
function orderProblems(
  steps: readonly WorkflowStep[],
  required: readonly string[],
): readonly string[] {
  const problems: string[] = [];
  const positions: { readonly needle: string; readonly index: number }[] = [];
  for (const needle of required) {
    const matches = steps.filter((step) => step.run !== undefined && runsCommand(step.run, needle));
    if (matches.length !== 1) {
      problems.push(
        `the release job runs \`${needle}\` ${String(matches.length)} times, expected once`,
      );
    }
    const step = matches[0];
    if (step !== undefined) positions.push({ needle, index: step.index });
  }
  for (let index = 1; index < positions.length; index += 1) {
    const previous = positions[index - 1];
    const current = positions[index];
    if (previous !== undefined && current !== undefined && current.index < previous.index) {
      problems.push(`\`${current.needle}\` runs before \`${previous.needle}\``);
    }
  }
  return problems;
}

/** Whether a shell body runs `command` as a command, rather than as the prefix of a longer word. */
function runsCommand(body: string, command: string): boolean {
  const escaped = command.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?:^|[^\\w-])${escaped}(?:$|[^\\w-])`, 'u').test(body);
}

/** The actions the publish job may call: the artifact download and the Node setup, nothing else. */
const PUBLISH_ACTIONS: readonly string[] = ['actions/download-artifact', 'actions/setup-node'];

/** Commands that would execute repository code beside the publish credential. */
const REPOSITORY_EXECUTION = ['pnpm', 'tsx', 'npx', 'corepack', 'git', 'actions/checkout'] as const;

/**
 * Why the credential-bearing job is not upload-only.
 *
 * The job's value is that its whole step list is known: it restores no cache, installs nothing and
 * runs no repository code, so there is no third-party program beside the token. That is a property
 * of the parsed steps — each `uses:` in an allowlist, and each `run:` free of a package manager or
 * a checkout — rather than a substring search for the commands a previous version happened to use.
 */
function publishIsolationProblems(publishJob: WorkflowJob): readonly string[] {
  const problems: string[] = [];
  if (publishJob.env['NODE_AUTH_TOKEN'] !== undefined) {
    problems.push(`${publishJob.id} declares NODE_AUTH_TOKEN at job level`);
  }
  for (const step of publishJob.steps) {
    const label = `step ${String(step.index + 1)}${step.name === undefined ? '' : ` (${step.name})`}`;
    if (step.uses !== undefined) {
      const action = step.uses.split('@')[0] ?? step.uses;
      if (!PUBLISH_ACTIONS.includes(action)) {
        problems.push(`${publishJob.id} ${label} calls ${step.uses}`);
      }
    }
    if (step.run !== undefined) {
      for (const command of REPOSITORY_EXECUTION) {
        const escaped = command.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
        if (new RegExp(`(^|[\\s;|&(])${escaped}([\\s;|&)]|$)`, 'u').test(step.run)) {
          problems.push(`${publishJob.id} ${label} runs \`${command}\``);
        }
      }
    }
  }
  return problems;
}

/** The jobs that grant `scope: write`, read from each job's parsed `permissions:` mapping. */
function jobsGranting(parsed: Workflow, scope: string): readonly string[] {
  return parsed.jobs
    .filter(
      (candidate) => isRecord(candidate.permissions) && candidate.permissions[scope] === 'write',
    )
    .map((candidate) => candidate.id);
}

describe('the release trigger and its authority', () => {
  it('runs on a version tag, and by hand only when the hand names a tag', () => {
    expect(triggerEvents(workflow)).toEqual(['push', 'workflow_dispatch']);
    expect(pushTags(workflow)).toEqual(['v*']);

    const push = triggerOf(workflow, 'push');
    if (!isRecord(push)) throw new Error(`${RELEASE} declares no push mapping`);
    // No branch filter: a tag push and a branch push cannot be confused by the trigger.
    expect(Object.keys(push)).toEqual(['tags']);

    // A dispatch exists so a release the tag could not start can be finished, and it is only a
    // way to name a version: the tag is a required input, so no run can publish something untagged.
    const inputs = workflowDispatchInputs(workflow);
    expect(Object.keys(inputs)).toContain('tag');
    const tag = inputs['tag'];
    if (!isRecord(tag)) throw new Error(`${RELEASE} dispatch input "tag" is not a mapping`);
    expect(tag['required']).toBe(true);
    expect(tag['description']).toBe('Release tag to publish, for example v0.0.2');

    expect(triggerEvents(workflow)).not.toContain('pull_request');
  });

  it('takes the provenance mint in one job, and no write access to the repository anywhere', () => {
    expect(workflow.document['permissions']).toEqual({ contents: 'read' });
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    // The build job must not hold the credential: anything it executes would execute beside it.
    expect(verify.permissions).toBeUndefined();
    expect(jobsGranting(workflow, 'id-token')).toEqual(['publish']);
    expect(jobsGranting(workflow, 'contents')).toEqual(['attach-sbom']);

    const setup = verify.steps.find((step) => step.uses?.startsWith('pnpm/action-setup@'));
    expect(setup?.with['run_install']).toBe(false);
  });

  it('planted credential job: a second job that grants id-token: write is named', () => {
    const planted = parseWorkflowText(
      'planted.yml',
      [
        'on: push',
        'permissions: {contents: read}',
        'jobs:',
        '  build:',
        '    timeout-minutes: 5',
        '    permissions: {contents: read, id-token: write}',
        '    steps: []',
        '  upload:',
        '    timeout-minutes: 5',
        '    permissions: {id-token: write}',
        '    steps: []',
      ].join('\n'),
    );

    expect(jobsGranting(planted, 'id-token')).toEqual(['build', 'upload']);
  });

  it('keeps repository code out of the job that holds the credential', () => {
    expect(publishIsolationProblems(job)).toEqual([]);
    expect(job.steps.flatMap((step) => (step.uses === undefined ? [] : [step.uses]))).toEqual([
      'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333',
      'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
    ]);
    // It publishes the bytes the verified job packed, not a rebuild.
    expect(job.steps.some((step) => step.run?.includes('npm publish "${tarball}"') ?? false)).toBe(
      true,
    );
  });

  it('planted repository execution: a checkout, an install and a job-level token are all refused', () => {
    const planted = parseWorkflowText(
      'planted-release.yml',
      [
        'on: push',
        'permissions: {contents: read}',
        'jobs:',
        '  publish:',
        '    timeout-minutes: 5',
        '    env: {NODE_AUTH_TOKEN: "${{ secrets.NPM_TOKEN }}"}',
        '    steps:',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
        '      - name: install',
        '        run: pnpm install --frozen-lockfile',
      ].join('\n'),
    );

    expect(publishIsolationProblems(jobNamed(planted, 'publish'))).toEqual([
      'publish declares NODE_AUTH_TOKEN at job level',
      'publish step 1 calls actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      'publish step 2 (install) runs `pnpm`',
    ]);
  });

  it('publishes on the Node version the repository declares, from the pinned pnpm', () => {
    const env = workflow.document['env'];
    if (!isRecord(env)) throw new Error(`${RELEASE} declares no top-level env`);
    const rootFloor = /^>=([0-9.]+)$/.exec(manifestAt('package.json').engines?.node ?? '')?.[1];

    expect(env['NODE_VERSION']).toBe(rootFloor);
    const setupNode = job.steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
    expect(setupNode?.with['node-version']).toBe('${{ env.NODE_VERSION }}');
  });
});

describe('the release gates run before the first upload', () => {
  it('installs from the lockfile, preflights the tag, then gates, then packs', () => {
    // A parse that read no steps would satisfy any order; the lane has more than these eleven.
    expect(verify.steps.length).toBeGreaterThanOrEqual(15);
    expect(orderProblems(verify.steps, RELEASE_GATE_ORDER)).toEqual([]);
  });

  it('builds package stylesheets before size:check both in root scripts and in publish.yml', () => {
    const scripts = manifestAt('package.json').scripts ?? {};
    expect(scripts['presize:check']).toBe('pnpm packages:styles');
    expect(orderProblems(verify.steps, ['pnpm packages:styles', 'pnpm size:check'])).toEqual([]);
  });

  it('planted order: a pack placed before the typecheck is refused by its step index', () => {
    // A document the parser cannot read fails; it does not become a workflow with no jobs, which
    // every order claim would satisfy.
    expect(() => parseWorkflowText('empty.yml', 'on: push\n')).toThrow(
      /empty.yml declares no jobs mapping/,
    );

    const planted = parseWorkflowText(
      'planted-order.yml',
      [
        'on: push',
        'permissions: {contents: read}',
        'jobs:',
        '  verify:',
        '    timeout-minutes: 5',
        '    steps:',
        '      - name: pack',
        '        run: pnpm pack',
        '      - name: typecheck',
        '        run: pnpm typecheck',
      ].join('\n'),
    );
    const parsed = jobNamed(planted, 'verify');

    expect(orderProblems(parsed.steps, ['pnpm typecheck', 'pnpm pack'])).toEqual([
      '`pnpm pack` runs before `pnpm typecheck`',
    ]);
    // A command the lane never runs is a failure, not a skipped comparison.
    expect(orderProblems(parsed.steps, ['pnpm typecheck', 'pnpm lint'])).toEqual([
      'the release job runs `pnpm lint` 0 times, expected once',
    ]);
  });

  it('preflights the actual tag, through the tool that owns the check', () => {
    const preflightStep = stepNamed(
      verify,
      'preflight — the tag is the version all eight packages publish',
    );

    // One name for the release, whichever trigger started it: the tag pushed, or the tag named.
    expect(preflightStep.run).toContain(
      'pnpm exec tsx tools/release-preflight.ts "${RELEASE_TAG}"',
    );
    expect(verify.env['RELEASE_TAG']).toBe('${{ inputs.tag || github.ref_name }}');
  });

  it('refuses a changed Expr v1 answer in the same preflight program', () => {
    // Removing the wiring would leave the gate in `spec/release/gates.json` but let an operator
    // run the preflight and publish a changed v1 answer without seeing the refusal. The claim is
    // read from the program's AST: the import and the call must both be there.
    const preflightSource = readText('tools/release-preflight.ts');
    expect(importsAndCalls(preflightSource, './expr-lock.js', 'answerLockProblems')).toBe(true);

    // The reader bites: a comment that names the symbol is not a call.
    expect(
      importsAndCalls(
        "// await answerLockProblems(root)\nimport { other } from './expr-lock.js';\nother();\n",
        './expr-lock.js',
        'answerLockProblems',
      ),
    ).toBe(false);
  });

  it('publishes the packed tarball with provenance and public access', () => {
    const publishing = stepNamed(job, 'publish in dependency order');
    const run = publishing.run;
    if (run === undefined) throw new Error('the publish step has no run block');
    const command = run
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.startsWith('npm publish '));
    if (command === undefined) throw new Error('the publish step runs no npm publish');

    expect(command).toContain('--provenance');
    expect(command).toContain('--access public');
    // No lifecycle script runs beside the credential, even though no package declares one.
    expect(command).toContain('--ignore-scripts');
  });

  it('authenticates from the environment, never from a file in the checkout', () => {
    const auth = stepNamed(job, 'authenticate to the registry');
    const run = auth.run;
    if (run === undefined) throw new Error('the authenticate step has no run block');

    expect(auth.env['NODE_AUTH_TOKEN']).toBe('${{ secrets.NPM_TOKEN }}');
    expect(run).toContain('//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}');
    expect(run).toContain('> "${NPM_CONFIG_USERCONFIG:-$HOME/.npmrc}"');
    expect(run).toContain('rm -f "${NPM_CONFIG_USERCONFIG:-}" "$HOME/.npmrc"');
  });

  it('puts the token in the environment of the step that expands the placeholder', () => {
    // The npmrc stores the placeholder, not the value: npm expands it when the publish reads the
    // file. A token on the authenticating step alone leaves the publish sending the eight characters
    // of `${NODE_AUTH_TOKEN}` as the bearer, which a registry refuses.
    const auth = stepNamed(job, 'authenticate to the registry');
    const publishing = stepNamed(job, 'publish in dependency order');

    expect(publishing.env['NODE_AUTH_TOKEN']).toBe('${{ secrets.NPM_TOKEN }}');
    // The publish step names the secret itself rather than inheriting it: a job-level `env:`
    // would hand the same value to the download and the read-back steps, which need no credential.
    expect(job.env['NODE_AUTH_TOKEN']).toBeUndefined();
    const withToken = job.steps
      .filter((step) => step.env['NODE_AUTH_TOKEN'] !== undefined)
      .map((step) => step.name);
    expect(withToken).toEqual(['authenticate to the registry', 'publish in dependency order']);
    const otherSteps = job.steps.filter((step) => step !== auth && step !== publishing);
    expect(stringsIn(otherSteps).filter((text) => text.includes('NPM_TOKEN'))).toEqual([]);
  });

  it('asks the build job whether the token exists, and gives it no value to hold', () => {
    // The build job runs the repository's install, build and test commands. It needs the answer
    // "is a bootstrap token configured?", never the credential, so the secret is compared with the
    // empty string in the expression and only the boolean reaches the step.
    const verifyStrings = stringsIn(verify.raw);
    expect(verifyStrings.filter((text) => text.includes('NODE_AUTH_TOKEN'))).toEqual([]);
    const tokenProbe = stepNamed(
      verify,
      'preflight — which packages still need this version, and the credential that can publish them',
    );
    expect(tokenProbe.env['NPM_TOKEN_SET']).toBe("${{ secrets.NPM_TOKEN != '' }}");
    expect(
      verify.steps.some((step) => step.run?.includes('if [ "${NPM_TOKEN_SET}" = "true" ]')),
    ).toBe(true);
    expect(verifyStrings.join('\n').match(/secrets\.NPM_TOKEN/gu) ?? []).toHaveLength(1);

    const attachSbom = jobNamed(workflow, 'attach-sbom');
    expect(stringsIn(attachSbom.raw)).not.toEqual([]);
    expect(stringsIn(attachSbom.raw).some((text) => text.includes('NPM_TOKEN'))).toBe(false);
  });

  it('reads the uploaded digest back against the tarball this run packed', () => {
    const publishing = stepNamed(job, 'publish in dependency order');
    const run = publishing.run;
    if (run === undefined) throw new Error('the publish step has no run block');
    const upload = run.indexOf('npm publish "${tarball}"');
    const readback = run.indexOf('npm view "${name}@${version}" dist.integrity');

    // The comparison is inside the loop, so it covers every upload rather than one package.
    expect(upload).toBeGreaterThanOrEqual(0);
    expect(readback).toBeGreaterThan(upload);
    // The local side is the file on disk: a digest the registry reported back would agree with
    // itself no matter what it stored.
    expect(run).toContain('integrity_of "${tarball}"');
    expect(run).toMatch(/createHash\("sha512"\)/);
    expect(run).toContain('not the bytes this run proved');
  });
});

describe('the publish order follows the dependency graph', () => {
  it('publishes the runtime before the packages that import it', () => {
    expect(publishOrder()).toEqual([
      'runtime',
      'compiler',
      'react',
      'builder',
      'web',
      'native',
      'form-builder',
      'axiom',
    ]);
    expect(releasePublishOrder(job)).toEqual([...publishOrder()]);
    expect(job.steps.some((step) => step.run?.includes('set -euo pipefail') ?? false)).toBe(true);
  });

  it('packs each package from its own directory, and uploads those bytes', () => {
    expect(
      verify.steps.some(
        (step) => step.run?.includes('(cd "packages/${package}" && pnpm pack') ?? false,
      ),
    ).toBe(true);
    expect(verify.steps.some((step) => step.uses?.startsWith('actions/upload-artifact@'))).toBe(
      true,
    );
    expect(job.steps.some((step) => step.uses?.startsWith('actions/download-artifact@'))).toBe(
      true,
    );
    expect(
      job.steps.some((step) => step.run?.includes('find "dist/${package}" -name') ?? false),
    ).toBe(true);
  });
});

/**
 * The registry client as a process boundary, doubled.
 *
 * `npm` is a child process, so it is stubbed: the stub records the environment and arguments the
 * workflow's own script hands it and answers `view` from the case. The script is the parsed step's
 * run block, not a copy, so a case asserts the shell a runner would execute.
 */
const FIXTURE_TARBALL = 'the bytes this run packed\n';
const FIXTURE_INTEGRITY = `sha512-${createHash('sha512').update(FIXTURE_TARBALL).digest('base64')}`;

interface PublishRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** One line per registry call the publish step made: `publish <tarball> token=<value>`. */
  readonly calls: string;
}

interface PublishFixture {
  readonly run: (options?: { readonly token?: string; readonly integrity?: string }) => PublishRun;
  readonly cleanup: () => void;
}

function publishFixture(already: readonly string[] = []): PublishFixture {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-publish-'));
  const bin = path.join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  for (const directory of PACKAGE_DIRECTORIES) {
    mkdirSync(path.join(root, 'dist', directory), { recursive: true });
    const packageName = directory === 'axiom' ? '@azx-pbc/axiom' : `@azx-pbc/axiom-${directory}`;
    const tarball = `${packageName.replace('@', '').replace('/', '-')}-0.0.1.tgz`;
    writeFileSync(path.join(root, 'dist', directory, tarball), FIXTURE_TARBALL);
  }
  writeFileSync(
    path.join(root, 'dist', 'already-published.txt'),
    already.map((name) => `${name}\n`).join(''),
  );
  const npm = path.join(bin, 'npm');
  writeFileSync(
    npm,
    [
      '#!/bin/sh',
      'case "$1" in',
      '  publish)',
      '    printf \'publish %s token=%s\\n\' "$2" "${NODE_AUTH_TOKEN:-<unset>}" >> "$STUB_LOG"',
      '    exit 0',
      '    ;;',
      '  view)',
      '    printf \'view %s\\n\' "$2" >> "$STUB_LOG"',
      '    printf \'"%s"\\n\' "$STUB_INTEGRITY"',
      '    exit 0',
      '    ;;',
      'esac',
      'exit 1',
      '',
    ].join('\n'),
  );
  chmodSync(npm, 0o755);
  // The retry that absorbs registry lag sleeps between attempts. Refusing a mismatch is the
  // behaviour under test; waiting the minute a real registry is given is not.
  const sleep = path.join(bin, 'sleep');
  writeFileSync(sleep, '#!/bin/sh\nexit 0\n');
  chmodSync(sleep, 0o755);
  const log = path.join(root, 'npm-calls.log');
  const publishing = stepNamed(job, 'publish in dependency order');
  const script = publishing.run;
  if (script === undefined) throw new Error('the publish step has no run block');
  return {
    run: ({ token, integrity } = {}) => {
      const environment: Record<string, string> = {};
      for (const [name, value] of Object.entries(process.env)) {
        if (value !== undefined) environment[name] = value;
      }
      environment['PATH'] = `${bin}${path.delimiter}${process.env['PATH'] ?? ''}`;
      environment['RELEASE_TAG'] = 'v0.0.1';
      environment['STUB_LOG'] = log;
      environment['STUB_INTEGRITY'] = integrity ?? FIXTURE_INTEGRITY;
      delete environment['NODE_AUTH_TOKEN'];
      if (token !== undefined) environment['NODE_AUTH_TOKEN'] = token;
      writeFileSync(log, '');
      const result = spawnSync('bash', ['-c', script], {
        cwd: root,
        encoding: 'utf8',
        timeout: HANG_GUARD_MS,
        env: environment,
      });
      return {
        status: result.status,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
        calls: readFileSync(log, 'utf8'),
      };
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

describe('the publish step hands the registry client what the npmrc placeholder needs', () => {
  it(
    'publishes with the secret in the publishing process, four times, and reads each digest back',
    () => {
      const fixture = publishFixture();
      try {
        const run = fixture.run({ token: 'proof-token' });

        expect(run.stderr).toBe('');
        expect(run.status).toBe(0);
        // The token is present in the environment of the process that uploads — the whole defect was
        // that it was not, so npm sent the placeholder text as its bearer.
        expect(run.calls.match(/token=proof-token/gu) ?? []).toHaveLength(
          PACKAGE_DIRECTORIES.length,
        );
        expect(run.calls).not.toContain('token=<unset>');
        expect(run.stdout.match(/records the integrity this run packed/gu) ?? []).toHaveLength(
          PACKAGE_DIRECTORIES.length,
        );
      } finally {
        fixture.cleanup();
      }
    },
    HANG_GUARD_MS,
  );

  it(
    'refuses a registry digest that is not the digest of the packed file, before the next upload',
    () => {
      const fixture = publishFixture();
      try {
        const run = fixture.run({ token: 'proof-token', integrity: 'sha512-tampered' });

        expect(run.status).toBe(1);
        expect(run.stderr).toContain('not the bytes this run proved');
        expect(run.stderr).toContain('@azx-pbc/axiom-runtime@0.0.1');
        expect(run.stderr).toContain(FIXTURE_INTEGRITY);
        // The refusal stops the lane: a release whose first upload is not the proven one does not go
        // on to publish three more under the same version.
        expect(run.calls.match(/^publish /gmu) ?? []).toHaveLength(1);
      } finally {
        fixture.cleanup();
      }
    },
    HANG_GUARD_MS,
  );

  it(
    'neither uploads nor compares a package the preflight found already published',
    () => {
      const fixture = publishFixture(['axiom-runtime']);
      try {
        const run = fixture.run({ token: 'proof-token' });

        expect(run.status).toBe(0);
        expect(run.calls).not.toContain('publish dist/runtime/');
        // A version published by an earlier run was packed by that run; its bytes are not this
        // run's to compare.
        expect(run.calls).not.toContain('view @azx-pbc/axiom-runtime@0.0.1');
        expect(run.calls.match(/^publish /gmu) ?? []).toHaveLength(PACKAGE_DIRECTORIES.length - 1);
      } finally {
        fixture.cleanup();
      }
    },
    HANG_GUARD_MS,
  );
});

describe('the published Node floor is tested, not asserted in prose', () => {
  it('runs the build graph and the suite on the floor the packages publish', () => {
    const ci = readWorkflow('.github/workflows/ci.yml');
    const ciEnv = ci.document['env'];
    if (!isRecord(ciEnv)) throw new Error('ci.yml declares no top-level env');
    const floor = /^>=([0-9.]+)$/.exec(manifestOf('runtime').engines?.node ?? '')?.[1];
    const lane = ciEnv['NODE_MINIMUM_VERSION'];

    const floorJob = jobNamed(ci, 'test-node-minimum');
    const floorGate = jobNamed(ci, 'check-node-minimum');

    expect(floor).toBe('24');
    expect(typeof lane).toBe('string');
    expect(lane).toMatch(/^24\./);
    const setupNode = floorJob.steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
    expect(setupNode?.with['node-version']).toBe('${{ env.NODE_MINIMUM_VERSION }}');
    expect(floorJob.steps.some((step) => step.run === 'pnpm install --frozen-lockfile')).toBe(true);
    expect(floorJob.steps.some((step) => step.run?.includes('pnpm typecheck'))).toBe(true);
    expect(floorJob.steps.some((step) => step.run?.includes('vitest run --shard='))).toBe(true);
    expect(
      floorJob.steps.some(
        (step) => step.run === 'pnpm --dir examples/mobile-rn-expo run test:native',
      ),
    ).toBe(true);
    expect(floorGate.needs).toEqual(['static-checks', 'test-node-minimum']);
  });
});

describe('the preflight refuses a tag the packages cannot honour', () => {
  const packages = readReleasePackages(ROOT);
  const version = packages[0]?.version ?? '';

  it('accepts the tag that names the version the tree holds', () => {
    expect(versionOfTag(`v${version}`)).toBe(version);
    expect(releaseProblems(`v${version}`, packages)).toEqual([]);
    expect(preflight(ROOT, `v${version}`).problems).toEqual([]);
    expect(preflight(ROOT, `v${version}`).message).toBe(
      `release: v${version} is the version all ${String(packages.length)} packages publish, in dependency order`,
    );
  });

  it('rejects a tag that is not v<semver>', () => {
    expect(versionOfTag(version)).toBeUndefined();
    expect(releaseProblems(version, packages)).toEqual([
      `release tag "${version}" is not v<semver>`,
    ]);
  });

  it('planted version mismatch: one package at another version refuses the whole release', () => {
    const mismatched: readonly ReleasePackage[] = packages.map((entry) =>
      entry.directory === 'compiler' ? { ...entry, version: '0.0.2' } : entry,
    );

    expect(releaseProblems(`v${version}`, mismatched)).toEqual([
      'the packages disagree on the version: 0.0.1, 0.0.2',
      'packages/compiler is 0.0.2 but the tag is v0.0.1',
    ]);
  });

  it('planted order: a package published before its workspace dependency is refused', () => {
    expect(releaseProblems(`v${version}`, [...packages].reverse())).toEqual([
      'packages/axiom depends on packages/react, which would publish after it',
      'packages/axiom depends on packages/runtime, which would publish after it',
      'packages/form-builder depends on packages/builder, which would publish after it',
      'packages/form-builder depends on packages/compiler, which would publish after it',
      'packages/form-builder depends on packages/runtime, which would publish after it',
      'packages/native depends on packages/react, which would publish after it',
      'packages/native depends on packages/runtime, which would publish after it',
      'packages/web depends on packages/react, which would publish after it',
      'packages/web depends on packages/runtime, which would publish after it',
      'packages/builder depends on packages/compiler, which would publish after it',
      'packages/builder depends on packages/runtime, which would publish after it',
      'packages/react depends on packages/runtime, which would publish after it',
      'packages/compiler depends on packages/runtime, which would publish after it',
    ]);
  });

  it('planted partial set: a release of three packages is refused', () => {
    expect(releaseProblems(`v${version}`, packages.slice(0, 3))).toEqual([
      `expected ${String(packages.length)} publishable packages, read 3`,
    ]);
  });

  it.each(['v01.2.3', 'v0.0.1-01', 'v0.0.1-alpha..1', 'v1.2.3+meta', 'v0.0', 'v0.0.1-'])(
    'refuses the tag-shaped non-semver version %s',
    (tag) => {
      // `01.2.3` and `0.0.1-01` pass a `\\d+\\.\\d+\\.\\d+` shape and are not semver: npm refuses
      // the version, and `+meta` is stripped at upload, so the tag would name something else.
      expect(versionOfTag(tag)).toBeUndefined();
      expect(releaseProblems(tag, packages)).toEqual([`release tag "${tag}" is not v<semver>`]);
    },
  );

  it.each([
    ['v0.0.2', '0.0.2'],
    ['v1.2.3-rc.1', '1.2.3-rc.1'],
  ])('accepts the semver release version %s', (tag, expected) => {
    expect(versionOfTag(tag)).toBe(expected);
  });

  it('lets semver decide the grammar, including the canonical-form difference it reports', () => {
    // `1.2.3+meta` is valid semver — build metadata takes no part in precedence — and the library
    // answers with the canonical `1.2.3`. npm strips the metadata at upload, so a tag spelling it
    // would name a version the registry never holds. Comparing the tag's text with the canonical
    // form refuses it without a second rule beside the library's.
    expect(semver.valid('1.2.3+meta')).toBe('1.2.3');
    expect(versionOfTag('v1.2.3+meta')).toBeUndefined();
    expect(semver.valid('0.0.1')).toBe('0.0.1');
    expect(versionOfTag('v0.0.1')).toBe('0.0.1');
  });
});

/** A throwaway checkout holding only the two files the checkout checks read. */
interface CheckoutFixture {
  readonly root: string;
  readonly write: (relative: string, text: string) => void;
  readonly cleanup: () => void;
}

function checkoutFixture(): CheckoutFixture {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-preflight-'));
  return {
    root,
    write: (relative, text) => {
      const file = path.join(root, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** The runtime's version constant, as the release-please generic updater leaves it. */
function versionSource(version: string): string {
  return `/** The version all four Axiom packages publish at. */\nexport const AXIOM_VERSION = '${version}'; // x-release-please-version\n`;
}

describe('the preflight refuses a release record it cannot read unambiguously', () => {
  it('accepts one changelog entry for the version and the runtime constant that reports it', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '# Changelog\n\n## 0.0.1 — 2026-11-24\n\n- the release.\n');
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.1'));

      expect(checkoutProblems(fixture.root, 'v0.0.1')).toEqual([]);
    } finally {
      fixture.cleanup();
    }
  });

  it('planted duplicate: two headings for one version are refused, naming both lines', () => {
    // The shape a reset manifest leaves behind: release-please writes its own heading above the
    // curated one nobody deleted, and one version then carries two records of what changed.
    const fixture = checkoutFixture();
    try {
      fixture.write(
        'CHANGELOG.md',
        [
          '# Changelog', // 1
          '', // 2
          '## 0.0.1 — 2026-11-24', // 3
          '', // 4
          '### Added', // 5
          '', // 6
          '- the curated prose.', // 7
          '', // 8
          '## [0.0.1](https://example.invalid/compare/v0.0.0...v0.0.1) (2026-11-24)', // 9
        ].join('\n'),
      );
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.1'));

      expect(changelogProblems(fixture.root, 'v0.0.1')).toEqual([
        'CHANGELOG.md records 0.0.1 on lines 3 and 9; one version has one entry, so more than one record of the upload is refused',
      ]);
      expect(checkoutProblems(fixture.root, 'v0.0.1')).toEqual(
        changelogProblems(fixture.root, 'v0.0.1'),
      );
    } finally {
      fixture.cleanup();
    }
  });

  it('counts only the headings that name this release, and lists every duplicate line', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write(
        'CHANGELOG.md',
        [
          '## 0.0.1 — 2026-11-24', // 1
          '## 0.0.10 — 2026-11-25', // 2 a longer version is not this one
          '## 0.0.1-alpha.1 — 2026-11-25', // 3 a prerelease is not the release
          '## 0.0.1 (2026-11-26)', // 4
          '## 0.0.1', // 5
        ].join('\n'),
      );
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.1'));

      expect(changelogProblems(fixture.root, 'v0.0.1')).toEqual([
        'CHANGELOG.md records 0.0.1 on lines 1, 4 and 5; one version has one entry, so more than one record of the upload is refused',
      ]);
    } finally {
      fixture.cleanup();
    }
  });

  it('planted runtime version: a constant that disagrees with the tag is refused', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '## 0.0.1 — 2026-11-24\n');
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.2'));

      expect(reportedVersionProblems(fixture.root, 'v0.0.1')).toEqual([
        'packages/runtime/src/version.ts reports 0.0.2 but the tag releases 0.0.1; the published runtime would name a version its own package does not carry',
      ]);
      expect(checkoutProblems(fixture.root, 'v0.0.1')).toHaveLength(1);
    } finally {
      fixture.cleanup();
    }
  });

  it.each([
    ['no file', undefined, 'cannot be read'],
    ['no constant', '// nothing to read here\n', 'declares no AXIOM_VERSION'],
  ])('refuses a runtime version source with %s', (_label, source, expected) => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '## 0.0.1 — 2026-11-24\n');
      if (source !== undefined) fixture.write('packages/runtime/src/version.ts', source);

      const problems = reportedVersionProblems(fixture.root, 'v0.0.1');
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(expected);
    } finally {
      fixture.cleanup();
    }
  });

  it('reads the constant, not a comment that spells the version it used to hold', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '## 0.0.1 — 2026-11-24\n');
      fixture.write(
        'packages/runtime/src/version.ts',
        "// AXIOM_VERSION = '0.0.1' was here before the bump.\nexport const AXIOM_VERSION = '0.0.2';\n",
      );

      // The comment agrees with the tag; the declaration does not, and the declaration ships.
      expect(reportedVersionProblems(fixture.root, 'v0.0.1')).toEqual([
        'packages/runtime/src/version.ts reports 0.0.2 but the tag releases 0.0.1; the published runtime would name a version its own package does not carry',
      ]);
    } finally {
      fixture.cleanup();
    }
  });
});

/** One throwaway repository pair: a bare `origin` and a worktree whose `main` it holds. */
interface ProvenanceFixture {
  readonly work: string;
  readonly mainCommit: string;
  readonly mainTag: string;
  readonly sideCommit: string;
  readonly sideTag: string;
  readonly cleanup: () => void;
}

const AUTHOR = {
  GIT_AUTHOR_NAME: 'release test',
  GIT_AUTHOR_EMAIL: 'release-test@example.invalid',
  GIT_COMMITTER_NAME: 'release test',
  GIT_COMMITTER_EMAIL: 'release-test@example.invalid',
} as const;

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...AUTHOR },
  });
}

function provenanceFixture(): ProvenanceFixture {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-release-'));
  const origin = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  git(root, ['init', '--bare', '-b', 'main', origin]);
  git(root, ['init', '-b', 'main', work]);
  writeFileSync(path.join(work, 'release.txt'), 'main\n', 'utf8');
  git(work, ['add', 'release.txt']);
  git(work, ['commit', '-m', 'main commit']);
  git(work, ['remote', 'add', 'origin', origin]);
  git(work, ['push', 'origin', 'main']);
  const mainCommit = git(work, ['rev-parse', 'HEAD']).trim();
  // An annotated tag's own object is what a tag push reports, so both forms are exercised.
  git(work, ['tag', '-a', 'v0.0.1', '-m', 'release']);
  const mainTag = git(work, ['rev-parse', 'v0.0.1']).trim();
  git(work, ['checkout', '-b', 'side']);
  writeFileSync(path.join(work, 'release.txt'), 'side\n', 'utf8');
  git(work, ['commit', '-am', 'side commit']);
  const sideCommit = git(work, ['rev-parse', 'HEAD']).trim();
  git(work, ['tag', '-a', 'v0.0.2-side', '-m', 'side release']);
  const sideTag = git(work, ['rev-parse', 'v0.0.2-side']).trim();
  return {
    work,
    mainCommit,
    mainTag,
    sideCommit,
    sideTag,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function runBash(
  script: string,
  cwd: string,
  sha: string,
): Readonly<{ status: number | null; stdout: string; stderr: string }> {
  const result = spawnSync('bash', ['-c', script], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, RELEASE_TAG: sha },
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

describe('the tag must name a commit on main', () => {
  const ancestryScript = (): string => {
    const run = stepNamed(verify, 'preflight — the tag is on main').run;
    if (run === undefined) throw new Error('the ancestry step has no run block');
    return run;
  };

  it('checks out the full history, because ancestry has no answer in a shallow clone', () => {
    const checkout = verify.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with['fetch-depth']).toBe(0);
  });

  it('fetches origin/main explicitly and asks the graph before the version preflight', () => {
    const script = ancestryScript();
    const ancestry = stepNamed(verify, 'preflight — the tag is on main');
    const versionTag = stepNamed(
      verify,
      'preflight — the tag is the version all eight packages publish',
    );

    expect(script).toContain('git fetch --no-tags origin main:refs/remotes/origin/main');
    // An annotated tag push reports the tag object, so the object is peeled before the compare.
    expect(script).toContain('git rev-parse --verify --quiet "${RELEASE_TAG}^{commit}"');
    expect(script).toContain('git merge-base --is-ancestor "$release_commit" origin/main');
    expect(script).toContain('exit 1');
    expect(ancestry.index).toBeLessThan(versionTag.index);
  });

  it(
    'refuses a tag on a side branch and accepts the commit main carries',
    () => {
      const fixture = provenanceFixture();
      try {
        // A tag object is peeled before the graph question, so both sides report the commit.
        const refusedRefs: readonly (readonly [string, string])[] = [
          [fixture.sideCommit, fixture.sideCommit],
          [fixture.sideTag, fixture.sideCommit],
        ];
        for (const [ref, sha] of refusedRefs) {
          const refused = runBash(ancestryScript(), fixture.work, ref);

          expect(refused.status, ref).toBe(1);
          expect(refused.stderr, ref).toContain(
            `points at ${sha}, which is not an ancestor of origin/main`,
          );
          expect(refused.stderr, sha).toContain(
            'a release tag must be pushed from a commit on main',
          );
          expect(refused.stdout, sha).not.toContain('names a commit on main');
        }

        // The commit and the annotated tag object that names it are both accepted, because the
        // script peels the object before asking the graph.
        for (const sha of [fixture.mainCommit, fixture.mainTag]) {
          const accepted = runBash(ancestryScript(), fixture.work, sha);

          expect(accepted.status, sha).toBe(0);
          expect(accepted.stdout, sha).toContain('names a commit on main');
        }
      } finally {
        fixture.cleanup();
      }
    },
    HANG_GUARD_MS,
  );
});

describe('the packed lane installs the release, not a sample of it', () => {
  it('packs every published package, in the manifest order the other gates read', () => {
    const names = stringArrayVariable(readText('tools/packed-e2e.ts'), 'PACKAGES');

    // A package added to the release and left out of the lane is the one tarball nobody installed,
    // and the failure it hides is an unresolved import in a host's first build.
    expect(names).toEqual([...PACKAGE_DIRECTORIES]);
  });

  it('planted short list: a lane that packs three packages names the four it omits', () => {
    const planted = "const PACKAGES = ['runtime', 'compiler', 'react'] as const;\n";
    const names = stringArrayVariable(planted, 'PACKAGES');

    expect(names).toEqual(['runtime', 'compiler', 'react']);
    expect(missingPackages(names, PACKAGE_DIRECTORIES)).toEqual([
      'builder',
      'web',
      'native',
      'form-builder',
      'axiom',
    ]);
    // A reader that found no array must fail rather than answer "nothing to check".
    expect(() => stringArrayVariable('const OTHER = [] as const;', 'PACKAGES')).toThrow(
      /no `const PACKAGES/,
    );
  });

  it('anchors tarballOf to a semver suffix so the meta package never matches a sibling archive', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'axiom-tarball-match-'));
    try {
      // Only sibling tarballs are present (including one whose name starts with a digit):
      // `@azx-pbc/axiom` must not match `axiom-runtime` or `axiom-2fa`.
      writeFileSync(path.join(dir, 'azx-pbc-axiom-runtime-0.0.1.tgz'), '');
      writeFileSync(path.join(dir, 'azx-pbc-axiom-2fa-0.0.1.tgz'), '');
      expect(() => tarballOf(dir, '@azx-pbc/axiom')).toThrow(
        /produced no tarball for @azx-pbc\/axiom/u,
      );

      // With all three present, each name resolves to its own tarball regardless of directory order.
      writeFileSync(path.join(dir, 'azx-pbc-axiom-0.0.1.tgz'), '');
      expect(path.basename(tarballOf(dir, '@azx-pbc/axiom'))).toBe('azx-pbc-axiom-0.0.1.tgz');
      expect(path.basename(tarballOf(dir, '@azx-pbc/axiom-runtime'))).toBe(
        'azx-pbc-axiom-runtime-0.0.1.tgz',
      );
      expect(path.basename(tarballOf(dir, '@azx-pbc/axiom-2fa'))).toBe(
        'azx-pbc-axiom-2fa-0.0.1.tgz',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The update lanes, parsed as YAML.
 *
 * A release that turns out to be compromised is usually withdrawn within days, so the cooldown is
 * read as a policy rather than a number that happens to be present. A lane without one adopts
 * whatever was published most recently, which is the attack's whole premise.
 */
function cooldownProblems(updates: readonly unknown[]): readonly string[] {
  const problems: string[] = [];
  for (const [index, update] of updates.entries()) {
    if (!isRecord(update)) {
      problems.push(`update ${String(index + 1)} is not a mapping`);
      continue;
    }
    const ecosystem = update['package-ecosystem'];
    if (typeof ecosystem !== 'string') {
      problems.push(`update ${String(index + 1)} names no package-ecosystem`);
      continue;
    }
    const cooldown = update['cooldown'];
    const days = isRecord(cooldown) ? cooldown['default-days'] : undefined;
    if (typeof days !== 'number' || days < 1) {
      problems.push(`${ecosystem} lane has no cooldown default-days`);
    }
  }
  return problems;
}

describe('the dependency lane waits before it proposes a version', () => {
  it('sets a cooldown on every update lane, so a withdrawn release is never proposed', () => {
    const parsed: unknown = parseYaml(readText('.github/dependabot.yml'));
    if (!isRecord(parsed) || !Array.isArray(parsed['updates'])) {
      throw new Error('.github/dependabot.yml declares no updates list');
    }
    const updates = parsed['updates'];

    // Two lanes: the npm workspace and the pinned GitHub Actions. A parse that read none would
    // satisfy the loop below vacuously.
    expect(updates).toHaveLength(2);
    expect(cooldownProblems(updates)).toEqual([]);
  });

  it('planted lane: a lane with no cooldown, or a zero-day window, is named', () => {
    expect(
      cooldownProblems([
        { 'package-ecosystem': 'npm', cooldown: { 'default-days': 7 } },
        { 'package-ecosystem': 'github-actions', schedule: { interval: 'weekly' } },
        { 'package-ecosystem': 'pip', cooldown: { 'default-days': 0 } },
      ]),
    ).toEqual([
      'github-actions lane has no cooldown default-days',
      'pip lane has no cooldown default-days',
    ]);
  });
});

describe('the release policy is documented where a maintainer reads it', () => {
  it('states the lockstep version, the tag from main and the preflight gate', () => {
    // The README is prose: the claim is that a section names certain words, so the text itself is
    // the artifact being checked, not a structure inferred from it.
    const section = /## Releases\n([\s\S]*?)\n## /.exec(readText('README.md'))?.[1] ?? '';

    expect(section).not.toBe('');
    expect(section).toContain('all eight packages');
    expect(section).toContain('v<semver>');
    expect(section).toContain('lands the change on `main`');
    expect(section).toContain('tools/release-preflight.ts');
    expect(section).toContain('no changesets');
    expect(section).toContain(
      '`runtime`, `compiler`, `react`, `web`, `native`, `builder`, `form-builder` and `axiom`',
    );
  });

  it('documents the eight-package publish order, nine extra-files and release gates in docs/release.md', () => {
    const doc = readText('docs/release.md');
    const normalized = doc.replace(/\s+/gu, ' ');
    const order = publishOrder()
      .map((name) => `\`${name}\``)
      .join(', ');

    expect(normalized).toContain('all eight packages');
    expect(normalized).toContain('nine `extra-files` entries');
    expect(normalized).toContain(`(${order})`);
    expect(normalized).toContain('pnpm size:check');
    expect(normalized).toContain('pnpm perf');
    expect(normalized).toContain('pnpm audit --audit-level=moderate');
    expect(normalized).not.toMatch(/\bseven (?:packages|manifests|tarballs|versions)\b/iu);
  });
});
