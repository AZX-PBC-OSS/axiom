import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluateSubmission } from '@azx-pbc/axiom-runtime';

/**
 * The outer edge of adoption: what a host must be, and what it must supply.
 *
 * The usability suite proves the documented path works. This file proves the *limits* of that
 * path, in both directions: a supported consumer is executed (TypeScript 5.x and 7, ESM, Node's
 * modern resolver), an unsupported one is made to fail (node10 resolution, CommonJS static
 * imports, React 18), and the runtime behaviours a host must know before it writes a line of
 * glue are pinned as data (text-only compile input, the server default target, the difference
 * between an omitted value and a redacted one, and the record that rides on a submission
 * outcome).
 *
 * The host-facing summary is `docs/integration/adoption-limits.md`.
 */

const REPOSITORY_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const TYPESCRIPT_SEVEN = join(REPOSITORY_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const PACKAGE_DIRECTORIES = [
  'runtime',
  'compiler',
  'react',
  'web',
  'native',
  'builder',
  'form-builder',
  'axiom',
] as const;

/**
 * A hang guard for the child `tsc` checks, never a latency budget.
 *
 * Every assertion in this file reads what the compiler printed or the exit code it returned;
 * none compares elapsed time. The value is set far above any observed run so a loaded machine
 * fails on a real hang instead of on build load.
 */
const HANG_GUARD_MS = 60_000;

const created: string[] = [];
afterAll(() => {
  for (const directory of created) rmSync(directory, { recursive: true, force: true });
});

function temporary(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  created.push(directory);
  return directory;
}

function recordAt(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${at} must be a JSON object`);
  }
  return value as Readonly<Record<string, unknown>>;
}

function manifest(directory: string): Readonly<Record<string, unknown>> {
  const path = join(REPOSITORY_ROOT, 'packages', directory, 'package.json');
  return recordAt(JSON.parse(readFileSync(path, 'utf8')), path);
}

function rootManifest(): Readonly<Record<string, unknown>> {
  return recordAt(
    JSON.parse(readFileSync(join(REPOSITORY_ROOT, 'package.json'), 'utf8')),
    'package.json',
  );
}

function textAt(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

/**
 * The TypeScript 5.x compiler that the lockfile already installs as a transitive dependency of
 * the packaging tooling. The suite must exercise a 5.x compiler without adding a dependency: the
 * declaration consumer check is about the files this repository emits, and adding a compiler to
 * the root manifest would not make another 5.x patch a gated version.
 */
function typescriptFive(): string {
  const store = join(REPOSITORY_ROOT, 'node_modules', '.pnpm');
  const candidates = readdirSync(store)
    .filter((entry) => /^typescript@5\./.test(entry))
    .sort()
    .map((entry) => join(store, entry, 'node_modules', 'typescript', 'bin', 'tsc'))
    .filter((path) => existsSync(path));
  const found = candidates[candidates.length - 1];
  if (found === undefined) {
    throw new Error(
      'the lockfile installs no TypeScript 5.x binary; run `pnpm install --frozen-lockfile` before running the adoption check',
    );
  }
  return found;
}

interface Typecheck {
  readonly ok: boolean;
  readonly output: string;
}

function typecheck(tsc: string, project: string): Typecheck {
  try {
    const output = execFileSync(process.execPath, [tsc, '-p', project], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { ok: true, output };
  } catch (error) {
    const failure = error as { readonly stdout?: string; readonly stderr?: string };
    return { ok: false, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

/** The declaration doors, resolved directly: the file each manifest's `types` condition names. */
function declarationPaths(directory: string): Readonly<Record<string, readonly string[]>> {
  const here = directory;
  const target = (path: string): readonly string[] => [relative(here, join(REPOSITORY_ROOT, path))];
  return {
    '@azx-pbc/axiom-runtime': target('packages/runtime/dist/index.d.ts'),
    '@azx-pbc/axiom-compiler': target('packages/compiler/dist/index.d.ts'),
    '@azx-pbc/axiom-react': target('packages/react/dist/index.d.ts'),
    react: target('node_modules/@types/react/index.d.ts'),
    'react/*': target('node_modules/@types/react/*'),
  };
}

interface ProjectOptions {
  readonly files: Readonly<Record<string, string>>;
  readonly include: readonly string[];
  readonly module?: string;
  readonly moduleResolution?: string;
  readonly skipLibCheck?: boolean;
}

function project(options: ProjectOptions): string {
  const directory = temporary('axiom-adoption-');
  // Without this, TypeScript 5.x reads `.ts` as CommonJS under `nodenext` and every import of an
  // ESM package is TS1479 — a different failure from the declaration one this check measures.
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
  writeFileSync(
    join(directory, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
          module: options.module ?? 'nodenext',
          moduleResolution: options.moduleResolution ?? 'nodenext',
          target: 'es2023',
          lib: ['es2023'],
          jsx: 'react-jsx',
          types: [],
          noEmit: true,
          skipLibCheck: options.skipLibCheck ?? false,
          paths: declarationPaths(directory),
        },
        include: [...options.include],
      },
      null,
      2,
    ),
    'utf8',
  );
  for (const [name, source] of Object.entries(options.files)) {
    writeFileSync(join(directory, name), source, 'utf8');
  }
  return directory;
}

/**
 * A consumer that imports every package the way a host does, through the bare specifier and the
 * declarations its manifest publishes. It names one value and one type from each door.
 */
const SUPPORTED_CONSUMER = `
import { evaluate, evaluateSubmission } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, EvaluationEnv } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { FormProvider } from '@azx-pbc/axiom-react';

declare const overlay: AccessOverlay;
declare const compiled: CompiledSchema;

const result: CompileResult = compile('{}');
if (result.ok) {
  const report = evaluate(result.schema, { values: {} }, { tier: 'client' });
  const submission = evaluateSubmission(compiled, { values: {} }, { tier: 'server' });
  const env: EvaluationEnv = { tier: 'server' };
  const version: number = overlay.accessVersion;
  const provider = FormProvider({ compiled, initialValues: {}, access: [] });
  void report;
  void submission;
  void env;
  void version;
  void provider;
}
`;

/**
 * A host whose Node resolution is the pre-`exports` model. The packages publish no top-level
 * `main`, `module` or `types`, so this consumer cannot see them at all; the error message names
 * the declaration it found and the setting it would need.
 */
function linkedConsumer(): string {
  const directory = temporary('axiom-resolution-');
  const scope = join(directory, 'node_modules', '@azx-pbc');
  mkdirSync(scope, { recursive: true });
  for (const name of ['runtime', 'compiler', 'react'] as const) {
    symlinkSync(join(REPOSITORY_ROOT, 'packages', name), join(scope, `axiom-${name}`), 'dir');
  }
  mkdirSync(join(directory, 'node_modules', '@types'), { recursive: true });
  symlinkSync(
    join(REPOSITORY_ROOT, 'node_modules', '@types', 'react'),
    join(directory, 'node_modules', '@types', 'react'),
    'dir',
  );
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
  writeFileSync(
    join(directory, 'consumer.ts'),
    `
import { evaluate } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider } from '@azx-pbc/axiom-react';
export { evaluate, compile, FormProvider };
`,
    'utf8',
  );
  writeFileSync(
    join(directory, 'consumer.cts'),
    `
import { evaluate } from '@azx-pbc/axiom-runtime';
export { evaluate };
`,
    'utf8',
  );
  const config = (name: string, content: unknown): void => {
    writeFileSync(join(directory, name), JSON.stringify(content, null, 2), 'utf8');
  };
  config('tsconfig.node10.json', {
    compilerOptions: {
      strict: true,
      module: 'commonjs',
      moduleResolution: 'node',
      target: 'es2022',
      lib: ['es2022'],
      types: [],
      noEmit: true,
      skipLibCheck: false,
    },
    include: ['consumer.ts'],
  });
  config('tsconfig.cjs.json', {
    compilerOptions: {
      strict: true,
      module: 'nodenext',
      moduleResolution: 'nodenext',
      target: 'es2022',
      lib: ['es2022'],
      types: [],
      noEmit: true,
      skipLibCheck: false,
    },
    include: ['consumer.cts'],
  });
  return directory;
}

const REDACTION_DOCUMENT = {
  schemaId: 's_adoption_limits',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ],
  messages: { 'validate.secret': { en: 'The secret is required.' } },
  rules: [
    {
      ruleId: 'r_secret',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_secret',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.secret',
      expr: 'f_secret != null',
      testCases: [
        { caseId: 'c_present', values: { f_secret: 'x' }, expected: 'PASS' },
        { caseId: 'c_absent', values: {}, expected: 'FAIL' },
      ],
    },
  ],
} as const;

const SERVER_RULE_DOCUMENT = {
  schemaId: 's_target_default',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
  messages: { 'validate.a': { en: 'The value must be ok.' } },
  rules: [
    {
      ruleId: 'r_a',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_a',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.a',
      expr: "f_a == 'ok'",
      testCases: [
        { caseId: 'c_ok', values: { f_a: 'ok' }, expected: 'PASS' },
        { caseId: 'c_no', values: { f_a: 'no' }, expected: 'FAIL' },
      ],
    },
  ],
} as const;

function compiledDocument(document: unknown): ReturnType<typeof compile> {
  return compile(JSON.stringify(document));
}

function expectSuccess(
  result: ReturnType<typeof compile>,
): Extract<ReturnType<typeof compile>, { ok: true }> {
  if (!result.ok) {
    throw new Error(`fixture did not compile: ${JSON.stringify(result.diagnostics, null, 2)}`);
  }
  return result;
}

describe('the supported declaration consumer', () => {
  it(
    'accepts every public door under TypeScript 7 with ESM and modern resolution',
    () => {
      expect(existsSync(TYPESCRIPT_SEVEN)).toBe(true);
      const directory = project({
        files: { 'consumer.ts': SUPPORTED_CONSUMER },
        include: ['consumer.ts'],
      });
      const result = typecheck(TYPESCRIPT_SEVEN, directory);
      expect(result.output).toBe('');
      expect(result.ok).toBe(true);
    },
    HANG_GUARD_MS,
  );

  it(
    'accepts the same doors under the youngest TypeScript 5.x the lockfile installs, so the floor is below 7',
    () => {
      const directory = project({
        files: { 'consumer.ts': SUPPORTED_CONSUMER },
        include: ['consumer.ts'],
      });
      const result = typecheck(typescriptFive(), directory);
      expect(result.output).toBe('');
      expect(result.ok).toBe(true);
    },
    HANG_GUARD_MS,
  );
});

describe('the resolution limits', () => {
  it(
    'cannot be resolved by a TypeScript 5.x consumer using moduleResolution "node" (node10)',
    () => {
      const directory = linkedConsumer();
      const result = typecheck(typescriptFive(), join(directory, 'tsconfig.node10.json'));

      expect(result.ok).toBe(false);
      expect(result.output).toContain('TS2307');
      expect(result.output).toContain('moduleResolution');
      // All three bare specifiers fail; a package that silently resolved would hide a partial door.
      for (const specifier of [
        '@azx-pbc/axiom-runtime',
        '@azx-pbc/axiom-compiler',
        '@azx-pbc/axiom-react',
      ]) {
        expect(result.output).toContain(`Cannot find module '${specifier}'`);
      }
    },
    HANG_GUARD_MS,
  );

  it(
    'cannot be statically imported from a TypeScript 5.x CommonJS module (ESM-only)',
    () => {
      const directory = linkedConsumer();
      const five = typecheck(typescriptFive(), join(directory, 'tsconfig.cjs.json'));
      expect(five.ok).toBe(false);
      expect(five.output).toContain('TS1479');
      expect(five.output).toContain('ECMAScript module');

      // TypeScript 7 models Node's require(esm) support, so the same file compiles there. The
      // package is still ESM-only: this is the compiler catching up, not a CommonJS build.
      const seven = typecheck(TYPESCRIPT_SEVEN, join(directory, 'tsconfig.cjs.json'));
      expect(seven.output).toBe('');
      expect(seven.ok).toBe(true);
    },
    HANG_GUARD_MS,
  );

  it('publishes no top-level main, module or types door, and exports its manifest', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      const manifestValue = manifest(directory);
      expect(manifestValue['type']).toBe('module');
      expect(manifestValue['main']).toBeUndefined();
      expect(manifestValue['module']).toBeUndefined();
      expect(manifestValue['types']).toBeUndefined();

      const exportsField = recordAt(manifestValue['exports'], `${directory} exports`);
      // Metadata is not a secret: tooling that reads a manifest expects the package's own
      // `package.json` specifier to resolve. `npm` always packs the manifest, so the door
      // needs no `files` change.
      expect(exportsField['./package.json']).toBe('./package.json');
      for (const [door, conditions] of Object.entries(exportsField)) {
        if (door === './package.json') continue;
        // A stylesheet door publishes an asset: one target, no declaration and no `default`
        // condition, because a `.css` file has no type to declare. Every module door is still held
        // to the declaration-beside-runtime rule below, so the exemption cannot hide a code door.
        if (door.endsWith('.css')) {
          expect(textAt(conditions, `${directory} exports[${door}]`)).toMatch(
            /^\.\/dist\/.+\.css$/,
          );
          continue;
        }
        const map = recordAt(conditions, `${directory} exports[${door}]`);
        const types = textAt(map['types'], `${directory} exports[${door}].types`);
        const runtime = textAt(map['default'], `${directory} exports[${door}].default`);
        // The declaration must name the same module the runtime entry does, or a consumer's
        // editor typechecks a different file from the one it imports.
        expect(types, `${directory} exports[${door}].types`).toMatch(/^\.\/dist\/.+\.d\.ts$/);
        expect(runtime, `${directory} exports[${door}].default`).toMatch(/^\.\/dist\/.+\.js$/);
        expect(runtime.replace(/\.js$/, '.d.ts'), `${directory} exports[${door}]`).toBe(types);
        // A `require` condition would promise a CommonJS build this package does not ship.
        expect(map['require']).toBeUndefined();
      }
    }
  });
});

describe('the runtime floor and the peer floor', () => {
  it('declares Node >=24 in every package and Node >=26.13.1 for the repository', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      const engines = recordAt(manifest(directory)['engines'], `${directory} engines`);
      expect(engines['node']).toBe('>=24');
    }
    const rootEngines = recordAt(rootManifest()['engines'], 'root engines');
    expect(rootEngines['node']).toBe('>=26.13.1');

    // The emitted JavaScript must not need a library newer than the declared floor. A build
    // target of ES2024 is syntax downlevelling; these are the runtime APIs a consumer would
    // actually miss on an older engine.
    const es2024Only =
      /\bObject\.groupBy\b|\bPromise\.withResolvers\b|\bArray\.fromAsync\b|\.toSorted\(|\.toReversed\(|\.toSpliced\(/;
    const offenders: string[] = [];
    for (const directory of PACKAGE_DIRECTORIES) {
      const dist = join(REPOSITORY_ROOT, 'packages', directory, 'dist');
      for (const file of javascriptFiles(dist)) {
        if (es2024Only.test(readFileSync(file, 'utf8')))
          offenders.push(relative(REPOSITORY_ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('pins React 19 as the only peer and leaves @types/react to the host', () => {
    const react = manifest('react');
    const peers = recordAt(react['peerDependencies'], 'react peerDependencies');
    expect(peers).toEqual({ react: '^19.0.0' });
    // The authoring UI is a React package too: it peers on the same floor and installs no second
    // reconciler, so a host that already mounts React 19 shares it.
    expect(recordAt(manifest('form-builder')['peerDependencies'], 'form-builder peers')).toEqual({
      react: '^19.0.0',
    });
    // The reference renderer mounts in a browser tree, so it names both React entries and still
    // installs neither.
    expect(recordAt(manifest('web')['peerDependencies'], 'web peers')).toEqual({
      react: '^19.0.0',
      'react-dom': '^19.0.0',
    });
    // The React Native renderer peers on React, React Native, and optionally Expo.
    expect(recordAt(manifest('native')['peerDependencies'], 'native peers')).toEqual({
      react: '^19.0.0',
      'react-native': '>=0.78.0',
      expo: '>=53.0.0',
    });

    // React ships no declarations, so a TypeScript host must install @types/react itself. The
    // manifest must not pretend otherwise: adding it as a dependency would create a second copy
    // of the React types in a host that already has them.
    const dependencies = recordAt(react['dependencies'] ?? {}, 'react dependencies');
    expect(dependencies['@types/react']).toBeUndefined();
    expect(peers['@types/react']).toBeUndefined();
  });

  it('names the CLI bin `axiom-cli`, clear of the unrelated `axiom` package', () => {
    const compiler = manifest('compiler');
    const bin = recordAt(compiler['bin'], 'compiler bin');
    // `axiom` on the public registry is an unrelated, actively published package. Naming our
    // binary `axiom-cli` keeps `npx axiom` from reaching a third party and gives a host that
    // depends on both a distinct `node_modules/.bin` entry.
    expect(bin['axiom-cli']).toBe('./dist/cli.js');
    expect(bin['axiom']).toBeUndefined();
    expect(recordAt(compiler['publishConfig'], 'compiler publishConfig')['access']).toBe('public');
  });
});

describe('the FormProvider contract a host must satisfy', () => {
  it(
    'makes compiled and initialValues required, and refuses both access sources at once',
    () => {
      const directory = project({
        files: {
          'missing.ts': `
import { FormProvider } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
declare const compiled: CompiledSchema;
export const el = FormProvider({ compiled });
`,
          'both.ts': `
import { FormProvider } from '@azx-pbc/axiom-react';
import type { AccessEntry, AccessOverlay, CompiledSchema } from '@azx-pbc/axiom-runtime';
declare const compiled: CompiledSchema;
declare const overlay: AccessOverlay;
declare const access: readonly AccessEntry[];
export const el = FormProvider({ compiled, initialValues: {}, overlay, access });
`,
          'result.ts': `
import { FormProvider } from '@azx-pbc/axiom-react';
import { compile } from '@azx-pbc/axiom-compiler';
export const el = FormProvider({ compiled: compile('{}'), initialValues: {} });
`,
        },
        include: ['missing.ts', 'both.ts', 'result.ts'],
        skipLibCheck: true,
      });
      const result = typecheck(TYPESCRIPT_SEVEN, directory);

      expect(result.ok).toBe(false);
      expect(result.output).toContain("Property 'initialValues' is missing");
      expect(result.output).toContain("Types of property 'access' are incompatible");
      expect(result.output).toContain(
        "Type 'CompileResult' is not assignable to type 'CompiledSchema'",
      );
    },
    HANG_GUARD_MS,
  );

  it(
    'accepts the documented shape: a compiled artifact, initial values and one access source',
    () => {
      const directory = project({
        files: {
          'documented.ts': `
import { FormProvider } from '@azx-pbc/axiom-react';
import type { AccessOverlay, CompiledSchema } from '@azx-pbc/axiom-runtime';
declare const compiled: CompiledSchema;
declare const overlay: AccessOverlay;
export const el = FormProvider({ compiled, initialValues: {}, overlay });
export const empty = FormProvider({ compiled, initialValues: {} });
`,
        },
        include: ['documented.ts'],
        skipLibCheck: true,
      });
      const result = typecheck(TYPESCRIPT_SEVEN, directory);
      expect(result.output).toBe('');
      expect(result.ok).toBe(true);
    },
    HANG_GUARD_MS,
  );
});

describe('the runtime behaviours a host must plan for', () => {
  it('takes document text: a parsed document is refused as ingest data, not a TypeError', () => {
    const compileUntyped = compile as unknown as (source: unknown) => ReturnType<typeof compile>;
    const refused = compileUntyped(REDACTION_DOCUMENT);

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(refused.diagnostics[0]?.path).toBe('$');
    expect(refused.diagnostics[0]?.detail).toContain('supplied as text');
  });

  it('defaults a compile to the server tier; a device artifact must ask for target: "client"', () => {
    const server = expectSuccess(compiledDocument(SERVER_RULE_DOCUMENT));
    const client = expectSuccess(
      compile(JSON.stringify(SERVER_RULE_DOCUMENT), { target: 'client' }),
    );

    const serverRule = server.schema.rules?.[0];
    const clientRule = client.schema.rules?.[0];
    if (serverRule === undefined || clientRule === undefined)
      throw new Error('fixture lost its rule');

    expect(serverRule.evaluateOn).toBe('server');
    expect(serverRule.expr).toEqual({
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'path', path: 'f_a' },
        { kind: 'literal', domain: 'string', value: 'ok' },
      ],
    });
    // The client artifact replaces the server-tier expression with a literal true stub. A
    // host that forgets the option ships the server expression to the device.
    expect(clientRule.expr).toEqual({ kind: 'literal', domain: 'boolean', value: true });
  });

  it('treats an omitted value as UNKNOWN and a listed redaction as DEFERRED', () => {
    const compiled = expectSuccess(compiledDocument(REDACTION_DOCUMENT));

    const omitted = evaluate(compiled.schema, { values: {} }, { tier: 'client' });
    expect(omitted.status).toBe('UNKNOWN');

    const redacted = evaluate(
      compiled.schema,
      { values: {}, redacted: [{ fieldId: 'f_secret' }] },
      { tier: 'client' },
    );
    expect(redacted.status).toBe('DEFERRED');
  });

  it('carries the parsed record on a successful submission outcome, so logging it logs the record', () => {
    const compiled = expectSuccess(compiledDocument(REDACTION_DOCUMENT));
    const outcome = evaluateSubmission(
      compiled.schema,
      { values: { f_secret: 'hunter2' } },
      { tier: 'server' },
    );

    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    // The success arm is the record this report describes; that is useful for export and a
    // hazard for logging. A host must log `report`, not the whole outcome.
    expect(JSON.stringify(outcome)).toContain('hunter2');

    const refused = evaluateSubmission(
      compiled.schema,
      { values: { f_secret: 7 } },
      { tier: 'server' },
    );
    expect(refused.outcome).toBe('refused');
    if (refused.outcome === 'evaluated') return;
    expect(Object.keys(refused.refusal).sort()).toEqual(['code', 'detail', 'path']);
    expect(refused.refusal.code).toBe('ENGINE_ERROR');
    expect(JSON.stringify(refused.refusal)).not.toContain('7');
  });
});

function javascriptFiles(directory: string): readonly string[] {
  if (!existsSync(directory)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...javascriptFiles(path));
    else if (entry.name.endsWith('.js')) found.push(path);
  }
  return found;
}

describe('the documented adoption limits', () => {
  it('states the supported ranges in docs/integration/adoption-limits.md', () => {
    const page = readFileSync(
      join(REPOSITORY_ROOT, 'docs', 'integration', 'adoption-limits.md'),
      'utf8',
    );
    for (const statement of [
      'TypeScript 5.0',
      'Node 24',
      'React 19',
      'ESM-only',
      'Hermes',
      '@types/react',
      'moduleResolution',
    ]) {
      expect(page).toContain(statement);
    }
  });

  it('keeps the package names scoped and distinct from the unrelated `axiom` package', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      const expected = directory === 'axiom' ? '@azx-pbc/axiom' : `@azx-pbc/axiom-${directory}`;
      expect(textAt(manifest(directory)['name'], `${directory} name`)).toBe(expected);
    }
    // `npm view axiom version` answers 0.52.2: the bare name belongs to another project. The
    // scoped package names are unclaimed (404) as of this audit; publishing needs the scope.
    expect(textAt(manifest('compiler')['name'], 'compiler name')).not.toBe('axiom');
  });
});
