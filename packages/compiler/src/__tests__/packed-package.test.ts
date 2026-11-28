import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AXIOM_VERSION } from '@azx-pbc/axiom-runtime';

const packageRoot = path.resolve(import.meta.dirname, '..', '..');
const repoRoot = path.resolve(packageRoot, '..', '..');
const corpusDir = path.join(repoRoot, 'spec/corpus/walking-skeleton');

const scratchDirs: string[] = [];

afterEach(async () => {
  for (const directory of scratchDirs.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * A hang guard for the `pnpm`/`tsc` children this file spawns, never a latency budget.
 *
 * The case's ceiling is 180 s; a child that outlives it is a hang, and `spawnSync` blocks the
 * worker's event loop, so the test timeout alone cannot interrupt it.
 */
const CHILD_HANG_GUARD_MS = 180_000;

function run(command: string, args: readonly string[], cwd: string): Run {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: CHILD_HANG_GUARD_MS,
  });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function expectSucceeded(what: string, result: Run): void {
  expect(result.status, `${what} failed:\n${result.stdout}\n${result.stderr}`).toBe(0);
}

/** The tarball `pnpm pack` wrote for `prefix`, whatever version the workspace is at. */
function tarballFor(files: readonly string[], prefix: string): string {
  const match = files.find((file) => file.startsWith(prefix) && file.endsWith('.tgz'));
  if (match === undefined) throw new Error(`pnpm pack produced no tarball for ${prefix}`);
  return match;
}

interface PackedManifest {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly bin?: Readonly<Record<string, string>>;
  readonly exports?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

async function readPackedManifest(app: string): Promise<PackedManifest> {
  const file = path.join(app, 'node_modules', '@azx-pbc', 'axiom-compiler', 'package.json');
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null)
    throw new Error('the manifest is not an object');
  return parsed as PackedManifest;
}

/** The bindings manifest, read straight out of its tarball. */
function readPackedReactManifest(tarball: string): PackedManifest {
  const result = run('tar', ['-xzOf', tarball, 'package/package.json'], repoRoot);
  expectSucceeded('reading the packed bindings manifest', result);
  const parsed: unknown = JSON.parse(result.stdout);
  if (typeof parsed !== 'object' || parsed === null)
    throw new Error('the manifest is not an object');
  return parsed as PackedManifest;
}

/** The tar members carrying TypeScript incremental state, which a tarball must never ship. */
async function tsbuildinfoMembers(tarball: string): Promise<readonly string[]> {
  const listing = run('tar', ['-tzf', tarball], repoRoot);
  expectSucceeded(`listing ${path.basename(tarball)}`, listing);
  return listing.stdout.split('\n').filter((member) => member.endsWith('.tsbuildinfo'));
}

/** The tar members whose path names one substring, so a class of publish surface is refused. */
async function membersMatching(tarball: string, needle: string): Promise<readonly string[]> {
  const listing = run('tar', ['-tzf', tarball], repoRoot);
  expectSucceeded(`listing ${path.basename(tarball)}`, listing);
  return listing.stdout.split('\n').filter((member) => member.includes(needle));
}

/** Every JavaScript module under `directory`, so a packed `dist` is walked as it was shipped. */
async function javascriptUnder(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await javascriptUnder(full)));
    else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

/**
 * Every packed `dist` module outside the CLI that names a Node built-in.
 *
 * The tarball's own bytes are read, not the working tree: a test helper emitted into `dist`
 * would be shipped by `files: ["dist"]`, and one that imports `node:child_process` puts
 * Node-only code in a package whose entry is browser-safe. Only the `bin` and its modules may
 * import a built-in.
 */
async function nodeModulesOutsideCli(tarball: string): Promise<readonly string[]> {
  const directory = await mkdtemp(path.join(tmpdir(), 'axiom-packed-dist-'));
  scratchDirs.push(directory);
  expectSucceeded(
    `extracting ${path.basename(tarball)}`,
    run('tar', ['-xzf', tarball, '-C', directory], repoRoot),
  );
  const dist = path.join(directory, 'package', 'dist');
  const found: string[] = [];
  for (const file of await javascriptUnder(dist)) {
    const relative = path.relative(dist, file);
    if (relative === 'cli.js' || relative.startsWith(`cli${path.sep}`)) continue;
    const text = await readFile(file, 'utf8');
    if (/(?:from|import)\s*\(?\s*['"]node:|require\s*\(\s*['"]node:/.test(text)) {
      found.push(relative);
    }
  }
  return found.sort();
}

interface Vector {
  readonly expectedReport: { readonly reportHash: string } & Readonly<Record<string, unknown>>;
}

/**
 * The walking-skeleton vector is the one authority for the report hash: a copy in this test
 * would be the copy the test trusted while the vector drifted.
 */
async function goldenReportHash(): Promise<string> {
  const parsed: unknown = JSON.parse(
    await readFile(path.join(corpusDir, 'basic.vector.json'), 'utf8'),
  );
  if (typeof parsed !== 'object' || parsed === null) throw new Error('the vector is not an object');
  return (parsed as Vector).expectedReport.reportHash;
}

/**
 * The script a plain Node process runs outside the repository: it imports the two packed
 * packages by name, compiles the schema text it is handed and evaluates the vector, so any
 * import that only resolves through a monorepo path fails here.
 */
const SMOKE_SCRIPT = `
import { readFile } from 'node:fs/promises';
import { compile, layoutShapeErrors, readLayout } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';

const schemaText = await readFile(process.argv[2], 'utf8');
const vector = JSON.parse(await readFile(process.argv[3], 'utf8'));
const compiled = compile(schemaText);
if (!compiled.ok) {
  console.error(JSON.stringify(compiled.diagnostics));
  process.exit(1);
}
const report = evaluate(compiled.schema, vector.input, vector.env);
const layout = compiled.schema.layout ?? [];
const shape = layoutShapeErrors(readLayout({ layout }), {
  fieldIds: new Set(compiled.schema.fields.map((field) => field.fieldId)),
  sectionIds: new Set(),
  gateIds: new Set((compiled.schema.rules ?? []).filter((rule) => rule.kind === 'gate').map((rule) => rule.ruleId)),
});
console.log(
  JSON.stringify({
    schemaId: compiled.schema.schemaId,
    reportHash: report.reportHash,
    layoutErrors: shape.length,
  }),
);
`;

/**
 * A strict-mode consumer of the packed runtime: every engine entry point the session surface
 * declares, imported by package name and annotated so a missing or malformed declaration is a
 * compile error rather than a green test. It runs against the tarball's own `exports` map, so
 * the proof is what an installed consumer sees, not what the workspace resolves.
 */
const STRICT_CONSUMER = `
import {
  createEngine,
  sealReport,
} from '@azx-pbc/axiom-runtime';
import { evaluateAllNaive } from '@azx-pbc/axiom-runtime/testing';
import type {
  CompiledSchema,
  Engine,
  EngineConfig,
  EngineFieldDeps,
  EngineFieldExplanation,
  EngineFieldState,
  EngineOperation,
  EngineOutcome,
  EvaluationReport,
  LastPass,
  SessionRefusal,
} from '@azx-pbc/axiom-runtime';

const compiled: CompiledSchema = {
  schemaId: 'packed_consumer',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  rules: [],
};

const config: EngineConfig = { input: { values: { f_note: 'x' } }, identity: {}, ports: {} };
const engine: Engine = createEngine(compiled, config);
const field: EngineFieldState = engine.getField('f_note');
const rowManifest: Readonly<Record<string, readonly string[]>> = engine.rowManifest();
const batch: EngineOutcome = engine.batch([] satisfies readonly EngineOperation[]);
const explanation: EngineFieldExplanation = engine.explainField('f_note');
const deps: EngineFieldDeps = engine.inspectFieldDeps('f_note');
const pass: LastPass = engine.lastPass();
const report: EvaluationReport = engine.report();
const naive: EvaluationReport = evaluateAllNaive(compiled, { values: { f_note: 'x' } });
// A derived form state carries the report body; sealing it states the decision digest.
const sealed: EvaluationReport = sealReport(engine.getFormState().report);

// Refusals are a discriminated union the consumer narrows rather than a bag of optionals.
const describe = (outcome: EngineOutcome | SessionRefusal): string =>
  outcome.outcome === 'refused' ? outcome.code : outcome.outcome;

// The surface is used, not merely imported: a declaration that only exists in a .d.ts no
// consumer can read would still typecheck above, so these reads make the values observable.
export const used = [
  field.value.kind,
  batch.outcome,
  explanation.reportHash,
  deps.rules.length,
  pass.ruleEvaluations,
  report.reportHash,
  rowManifest,
  naive.reportHash,
  sealed.reportHash,
  describe(batch),
];
`;

const STRICT_TSCONFIG = {
  compilerOptions: {
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    noImplicitOverride: true,
    noEmit: true,
    target: 'es2022',
    module: 'nodenext',
    moduleResolution: 'nodenext',
    skipLibCheck: false,
  },
  include: ['strict-consumer.ts'],
};

describe('packed package', () => {
  it('compiles and evaluates from an install outside the monorepo, through the packed layout', async () => {
    const scratch = await mkdtemp(path.join(tmpdir(), 'axiom-packed-'));
    scratchDirs.push(scratch);
    const tarballDir = path.join(scratch, 'tarballs');
    await mkdir(tarballDir);
    for (const name of [
      '@azx-pbc/axiom-runtime',
      '@azx-pbc/axiom-compiler',
      '@azx-pbc/axiom-react',
    ]) {
      // Packing from the workspace is what rewrites `workspace:*` and `catalog:` to the
      // versions a publish carries.
      expectSucceeded(
        `packing ${name}`,
        run('pnpm', ['--filter', name, 'pack', '--pack-destination', tarballDir], repoRoot),
      );
    }
    const tarballs = await readdir(tarballDir);
    const runtimeTarball = path.join(tarballDir, tarballFor(tarballs, 'azx-pbc-axiom-runtime-'));
    const compilerTarball = path.join(tarballDir, tarballFor(tarballs, 'azx-pbc-axiom-compiler-'));
    const reactTarball = path.join(tarballDir, tarballFor(tarballs, 'azx-pbc-axiom-react-'));

    // Incremental build state lives outside `dist/` in every package, so no tarball
    // carries a `.tsbuildinfo` — checked on the artifact, not the working tree.
    for (const tarball of [runtimeTarball, compilerTarball, reactTarball]) {
      expect(await tsbuildinfoMembers(tarball), `${tarball} ships incremental state`).toEqual([]);
      // A test helper is not a published module: `files: ["dist"]` would ship it, and a helper
      // that imports `node:child_process` puts Node-only code in a browser-safe package.
      expect(
        await membersMatching(tarball, '__tests__'),
        `${tarball} ships test scaffolding`,
      ).toEqual([]);
    }
    // The compiler's entry graph is browser-safe; only the `bin` may read a Node built-in.
    expect(
      await nodeModulesOutsideCli(compilerTarball),
      'the compiler ships a Node-only module outside the CLI',
    ).toEqual([]);
    // The packed bindings declare the same condition order the manifest test pins on the
    // workspace files, so a publish cannot silently drop a host condition.
    expect(Object.keys(readPackedReactManifest(reactTarball).exports?.['.'] ?? {})).toEqual([
      'types',
      'react-native',
      'browser',
      'default',
    ]);

    const app = path.join(scratch, 'app');
    await cp(corpusDir, app, { recursive: true });
    await writeFile(
      path.join(app, 'package.json'),
      `${JSON.stringify(
        {
          name: 'axiom-packed-smoke',
          private: true,
          type: 'module',
          dependencies: {
            '@azx-pbc/axiom-compiler': `file:${compilerTarball}`,
            '@azx-pbc/axiom-runtime': `file:${runtimeTarball}`,
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    // The compiler's own dependency on `@azx-pbc/axiom-runtime@0.0.1` is redirected to
    // the packed runtime tarball, because this version is not on any registry yet. That
    // is the only thing the override changes: the layout under test is the packed one.
    await writeFile(
      path.join(app, 'pnpm-workspace.yaml'),
      [
        'packages: []',
        'overrides:',
        `  "@azx-pbc/axiom-runtime": "file:${runtimeTarball}"`,
        '',
      ].join('\n'),
      'utf8',
    );
    // `--prefer-offline` reuses every tarball the workspace install already placed in the local
    // pnpm store while still permitting metadata resolution when a clean runner ran
    // `pnpm install --frozen-lockfile` (which populates tarballs without registry `*.jsonl`
    // metadata). The packed `@azx-pbc/axiom-*` packages are pinned by `file:` tarballs above.
    expectSucceeded(
      'installing the packed packages',
      run('pnpm', ['install', '--prefer-offline', '--ignore-scripts', '--no-frozen-lockfile'], app),
    );

    const manifest = await readPackedManifest(app);
    // The contract is that the workspace protocol and catalog are rewritten on pack, not
    // that a particular patch version is current: an exact map would redden this 180s test
    // on every dependency bump while proving nothing about the layout.
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(
      expect.arrayContaining(['@azx-pbc/axiom-runtime', '@cfworker/json-schema']),
    );
    expect(manifest.dependencies?.['@azx-pbc/axiom-runtime']).toBe(AXIOM_VERSION);
    for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
      expect(version, name).not.toMatch(/^(?:workspace|catalog):/);
      // A sibling ships one lockstep version, so it publishes that exact version; a third-party
      // dependency publishes a range over one, so a host that already resolved a newer patch
      // shares this copy instead of installing a second.
      expect(version, name).toMatch(
        name.startsWith('@azx-pbc/') ? /^\d+\.\d+\.\d+/u : /^[\^~]\d+\.\d+\.\d+/u,
      );
    }
    expect(manifest.bin).toEqual({ 'axiom-cli': './dist/cli.js' });
    for (const conditions of Object.values(manifest.exports ?? {})) {
      expect(Object.keys(conditions)).not.toContain('react-native');
    }

    // A strict consumer compiled against the installed tarball. `tsc` is the workspace's,
    // because the temp project has no toolchain of its own; module resolution starts in the
    // app, so every import below resolves through the packed `exports` map and its `.d.ts`.
    await writeFile(path.join(app, 'strict-consumer.ts'), STRICT_CONSUMER, 'utf8');
    await writeFile(
      path.join(app, 'tsconfig.json'),
      `${JSON.stringify(STRICT_TSCONFIG, null, 2)}\n`,
      'utf8',
    );
    const typecheck = run(
      path.join(repoRoot, 'node_modules', '.bin', 'tsc'),
      ['--project', path.join(app, 'tsconfig.json')],
      app,
    );
    expectSucceeded('typechecking a strict consumer of the packed runtime', typecheck);

    const smoke = path.join(app, 'smoke.mjs');
    await writeFile(smoke, SMOKE_SCRIPT, 'utf8');
    const result = run(
      process.execPath,
      [smoke, path.join(app, 'basic.schema.json'), path.join(app, 'basic.vector.json')],
      app,
    );
    expectSucceeded('compiling and evaluating from the packed packages', result);
    expect(JSON.parse(result.stdout)).toEqual({
      schemaId: 'demo_walking_skeleton',
      reportHash: await goldenReportHash(),
      // The structural predicate resolves through the packed entry point and is satisfied by
      // the artifact's own layout.
      layoutErrors: 0,
    });

    const cli = run(
      path.join(app, 'node_modules', '.bin', 'axiom-cli'),
      ['check', path.join(app, 'basic.schema.json')],
      app,
    );
    expectSucceeded('running the packed `axiom-cli` bin', cli);
    expect(cli.stdout).toContain('demo_walking_skeleton');

    // The rest of the command set resolves the same packed layout, and `compile`, `diff` and
    // `explain-deps` each reach a different part of it: the artifact emitter, the behaviour
    // hashes and the derived graph.
    const schema = path.join(app, 'basic.schema.json');
    const compiled = run(
      path.join(app, 'node_modules', '.bin', 'axiom-cli'),
      ['compile', schema],
      app,
    );
    expectSucceeded('compiling through the packed `axiom-cli` bin', compiled);
    expect(JSON.parse(compiled.stdout)).toMatchObject({ schemaId: 'demo_walking_skeleton' });
    const diff = run(
      path.join(app, 'node_modules', '.bin', 'axiom-cli'),
      ['diff', schema, schema],
      app,
    );
    expectSucceeded('diffing through the packed `axiom-cli` bin', diff);
    expect(diff.stdout).toContain('behaviour hash: unchanged');
    const deps = run(
      path.join(app, 'node_modules', '.bin', 'axiom-cli'),
      ['explain-deps', schema],
      app,
    );
    expectSucceeded('explaining through the packed `axiom-cli` bin', deps);
    expect(deps.stdout).toContain('computed order:');
  }, 180_000);
});
