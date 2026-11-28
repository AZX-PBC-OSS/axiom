import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import config from '../../vitest.config.js';
import hermeticConfig from '../../vitest.hermetic.config.js';
import performanceConfig from '../../vitest.performance.config.js';
import mobileConfig from '../../examples/mobile-rn-expo/vitest.config.mjs';
import { literalOf, moduleEdges, nodeType, parseSource, walkAst } from '../../tools/ts-ast.js';
import {
  workspaceGlobsFrom,
  workspacePackagePattern,
  workspacePackages,
} from '../../tools/workspace-packages.js';

/**
 * The test harness's own configuration, asserted rather than assumed.
 *
 * The suite executes the built `dist` entry points, and a workspace package reached through two
 * symlink URLs executes the same file twice: V8 then records one copy as hit and one as a
 * zero-hit duplicate. Inlining the package makes Vite resolve it to its real path, and the
 * coverage `include` names the emitted files so the source-map remap can attribute them back to
 * `src`. Both lists used to be hand-maintained, which is how the builder was missed and 505
 * functions were fabricated as uncovered.
 *
 * The configuration now derives both lists from `pnpm-workspace.yaml`, and this file holds it to
 * that: every package the workspace manifest names must be inlined, every `packages/*` source
 * tree must be represented in the coverage include, and no inline entry may name nothing. The
 * planted cases at the end prove the predicates can fail, because a guard that cannot go red is
 * prose.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const PACKAGE_PREFIX = 'packages/';

/**
 * A hang guard for the repository-wide walks, never a latency budget.
 *
 * Several cases below parse the source of every test file in the tree to find the ones that
 * import `node:child_process`, which is O(repo) work: exact and fast on an idle machine, and
 * load-sensitive for the same reason as the other repository walks this suite budgets. The
 * assertions still read the parsed results, never elapsed time, and the global default stays at
 * Vitest's five seconds.
 */
vi.setConfig({ testTimeout: 60_000 });

type InlineMatcher = string | RegExp;

function matchesInline(matcher: InlineMatcher, packageName: string): boolean {
  if (matcher instanceof RegExp) return matcher.test(packageName);
  return packageName === matcher || packageName.startsWith(`${matcher}/`);
}

/** The package names no inline entry inlines. */
function missingFromInline(
  names: readonly string[],
  inline: readonly InlineMatcher[],
): readonly string[] {
  return names.filter((name) => !inline.some((matcher) => matchesInline(matcher, name)));
}

/**
 * The package directories no coverage include reaches.
 *
 * A package is reached when its emitted entry and a nested emitted module both match an include
 * pattern: a pattern that names only `dist/index.js` would drop every other module the build
 * emits, and a pattern that names `src` would instrument the wrong file.
 */
function missingFromCoverage(
  directories: readonly string[],
  include: readonly string[],
): readonly string[] {
  return directories.filter(
    (directory) =>
      !include.some(
        (pattern) =>
          path.matchesGlob(`${directory}/dist/index.js`, pattern) &&
          path.matchesGlob(`${directory}/dist/nested/module.js`, pattern),
      ),
  );
}

const packages = workspacePackages(ROOT);
const packageDirectories = packages.filter((entry) => entry.directory.startsWith(PACKAGE_PREFIX));
const names = packages.map((entry) => entry.name);

const inlineConfig = config.test?.server?.deps?.inline;
const inline: readonly InlineMatcher[] = inlineConfig === true ? [] : (inlineConfig ?? []);
const include = config.test?.coverage?.include ?? [];

/** Every test file under a directory, including hidden scratch directories' siblings. */
function testFilesUnder(directory: string): readonly string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(path.join(ROOT, relative), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (/\.test\.tsx?$/.test(entry.name)) found.push(child);
    }
  };
  if (existsSync(path.join(ROOT, directory))) walk(directory);
  return found;
}

/** The `workspace:` dependencies one package manifest declares. */
function workspaceDependenciesOf(relative: string): readonly string[] {
  const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${relative} is not a JSON object`);
  }
  const dependencies = (parsed as { readonly dependencies?: unknown }).dependencies;
  if (typeof dependencies !== 'object' || dependencies === null || Array.isArray(dependencies)) {
    throw new Error(`${relative} declares no dependencies`);
  }
  return Object.entries(dependencies).flatMap(([name, range]) =>
    typeof range === 'string' && range.startsWith('workspace:') ? [name] : [],
  );
}

/** Every file with the given suffix under a directory, recursively. */
function filesWithSuffix(directory: string, suffix: string): readonly string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(path.join(ROOT, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith(suffix)) found.push(child);
    }
  };
  if (existsSync(path.join(ROOT, directory))) walk(directory);
  return found;
}

/** Run a reader over one file, naming the file when its parse or scan throws. */
function withFileContext<T>(file: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Every test file in the repository, from the roots the suite actually collects. */
function allTestFiles(): readonly string[] {
  return [
    ...testFilesUnder('test'),
    ...readdirSync(path.join(ROOT, 'packages'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => testFilesUnder(`packages/${entry.name}/src`)),
    ...readdirSync(path.join(ROOT, 'examples'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => testFilesUnder(`examples/${entry.name}/src`)),
  ];
}

/** The `name` of an identifier node, when the value is one. */
function identifierOf(value: unknown): string | undefined {
  if (nodeType(value) !== 'Identifier') return undefined;
  const name = (value as Readonly<Record<string, unknown>>)['name'];
  return typeof name === 'string' ? name : undefined;
}

/** The base name of a callee: `it.each(…)()` is `it`, `vi.setConfig(…)` is `vi`. */
function calleeBase(value: unknown): string | undefined {
  switch (nodeType(value)) {
    case 'Identifier':
      return identifierOf(value);
    case 'MemberExpression':
      return calleeBase((value as Readonly<Record<string, unknown>>)['object']);
    case 'CallExpression':
      return calleeBase((value as Readonly<Record<string, unknown>>)['callee']);
    default:
      return undefined;
  }
}

/** The property a member expression names, when it names one. */
function propertyOf(value: unknown): string | undefined {
  if (nodeType(value) !== 'MemberExpression') return undefined;
  const property = (value as Readonly<Record<string, unknown>>)['property'];
  return identifierOf(property) ?? literalOf(property);
}

/** The keys of an object literal argument, when the value is one. */
function objectKeys(value: unknown): readonly string[] {
  if (nodeType(value) !== 'ObjectExpression') return [];
  const properties = (value as Readonly<Record<string, unknown>>)['properties'];
  if (!Array.isArray(properties)) return [];
  return properties.flatMap((property) => {
    if (typeof property !== 'object' || property === null) return [];
    const key = (property as Readonly<Record<string, unknown>>)['key'];
    const name = identifierOf(key) ?? literalOf(key);
    return name === undefined ? [] : [name];
  });
}

/** The test and hook builders whose call can carry a budget. */
const TEST_CALLEES: ReadonlySet<string> = new Set([
  'it',
  'test',
  'describe',
  'beforeAll',
  'beforeEach',
  'afterAll',
  'afterEach',
]);

/** Whether an argument states a case or hook ceiling: a number, `HANG_GUARD_MS`, or `{ timeout }`. */
function isBudgetArgument(value: unknown): boolean {
  if (nodeType(value) === 'NumericLiteral') return true;
  if (identifierOf(value) === 'HANG_GUARD_MS') return true;
  return objectKeys(value).includes('timeout');
}

/**
 * Whether a test file states a wall-clock ceiling for its *cases or hooks*.
 *
 * The spellings the repository uses: a file-level `vi.setConfig({ testTimeout: … })`, or a
 * per-test/per-describe/hook budget — the numeric last argument (`}, 120_000)`), or
 * `{ timeout: … }` among the call's arguments.
 *
 * A `timeout:` property inside a `spawnSync`/`execFileSync` options object is deliberately not
 * accepted. That property bounds the child, not the case that awaits it, and a `spawnSync` blocks
 * the worker's event loop — so a file whose only ceiling was a child timeout still relied on
 * Vitest's 5 s default for the work around it. The builder manifest had exactly that shape and
 * timed out with the gate green.
 *
 * The call shape is read from the AST rather than from a line: a budget named in a comment, or a
 * `{ timeout }` object that belongs to a different call, is not a budget on this case.
 */
function hasExplicitBudget(source: string): boolean {
  let budgeted = false;
  walkAst(parseSource(source), (node) => {
    if (nodeType(node) !== 'CallExpression') return;
    const callee = node['callee'];
    const args = node['arguments'];
    if (!Array.isArray(args)) return;
    if (calleeBase(callee) === 'vi' && propertyOf(callee) === 'setConfig') {
      if (args.some((argument) => objectKeys(argument).includes('testTimeout'))) budgeted = true;
      return;
    }
    const base = calleeBase(callee);
    if (base === undefined || !TEST_CALLEES.has(base)) return;
    if (args.some((argument) => isBudgetArgument(argument))) budgeted = true;
  });
  return budgeted;
}

/**
 * A clock read or a percentile: the values a wall-clock assertion ranges over.
 *
 * `duration` is deliberately absent: a form document has a `duration` control, and a case that
 * asserts its declaration is asserting data, not elapsed time. The clock spellings and the
 * percentile names are what a timing case actually reads.
 */
const DURATION_READING =
  /\b(?:p50|p95|p99|percentile|elapsed|hrtime|latency)\b|\b[A-Za-z_$][\w$]*(?:Millis|MILLIS|_MS|Ms|Micros|MICROS)\b/u;

/** The ordering matchers a ceiling is written with. */
const DURATION_ASSERTION: ReadonlySet<string> = new Set([
  'toBeLessThan',
  'toBeLessThanOrEqual',
  'toBeGreaterThan',
  'toBeGreaterThanOrEqual',
]);

/** Whether a value read inside an `expect(…)` is a clock reading or a percentile. */
function readsDuration(value: unknown): boolean {
  let read = false;
  walkAst(value, (node) => {
    if (nodeType(node) === 'Identifier') {
      const name = identifierOf(node);
      if (name !== undefined && DURATION_READING.test(name)) read = true;
    }
    if (nodeType(node) === 'MemberExpression' && propertyOf(node) === 'now') {
      const object = (node as Readonly<Record<string, unknown>>)['object'];
      const base = calleeBase(object);
      if (base === 'performance' || base === 'Date') read = true;
    }
  });
  return read;
}

/**
 * The `expect(…)` argument of a comparison assertion, when the call is one.
 *
 * `expect(x).toBeLessThan(y)` and `expect(x).not.toBeLessThan(y)` differ only in the member chain,
 * so the chain is walked to the `expect` call rather than matched against one spelling.
 */
function comparedExpectArgument(callee: unknown): unknown {
  let current: unknown = callee;
  let comparison = false;
  while (nodeType(current) === 'MemberExpression') {
    const property = propertyOf(current);
    if (property !== undefined && DURATION_ASSERTION.has(property)) comparison = true;
    current = (current as Readonly<Record<string, unknown>>)['object'];
  }
  if (!comparison || nodeType(current) !== 'CallExpression') return undefined;
  const call = current as Readonly<Record<string, unknown>>;
  if (calleeBase(call['callee']) !== 'expect') return undefined;
  const args = call['arguments'];
  return Array.isArray(args) ? args[0] : undefined;
}

/**
 * The lines of a file that compare a clock reading against a bound.
 *
 * The default suite is a correctness suite: a duration in it is a machine-speed claim, and a
 * loaded runner makes it a claim about the runner. The performance project owns every such
 * assertion, where one file, one worker and no instrumentation make the reading mean something.
 * The assertion is read from the AST, so the words in a string — this file's planted cases spell
 * one — are not an assertion, and a media query or a comment cannot invent one.
 */
function durationAssertions(source: string): readonly string[] {
  const found: string[] = [];
  const lines = source.split('\n');
  walkAst(parseSource(source), (node) => {
    if (nodeType(node) !== 'CallExpression') return;
    const argument = comparedExpectArgument(node['callee']);
    if (argument === undefined || !readsDuration(argument)) return;
    const loc = node['loc'];
    const start =
      typeof loc === 'object' && loc !== null
        ? (loc as Readonly<Record<string, unknown>>)['start']
        : undefined;
    const line =
      typeof start === 'object' && start !== null
        ? (start as Readonly<Record<string, unknown>>)['line']
        : undefined;
    if (typeof line !== 'number') return;
    found.push(`${String(line)}: ${lines[line - 1]?.trim() ?? ''}`);
  });
  return found;
}

/** The child-process entry points whose invocation is the thing a budget must bound. */
const CHILD_PROCESS_CALLS: ReadonlySet<string> = new Set(['execFileSync', 'execSync', 'spawnSync']);

/** The AST keys that carry location or comment metadata rather than syntax. */
const METADATA_KEYS: ReadonlySet<string> = new Set([
  'loc',
  'start',
  'end',
  'range',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'comments',
  'tokens',
]);

/**
 * Whether a file starts a child process while the module is being collected.
 *
 * Work at module scope has no `testTimeout` and no `hookTimeout` to bound it: it runs after the
 * file is discovered and before any hook, so a `pnpm pack` or a corpus walk there consumes the
 * file's import time and can race another file that reads the same directory. The call must live
 * in a hook or a case, where a budget can name it. The walk tracks whether it has entered a
 * function, so a child call inside a callback is not mistaken for one on the module's own path.
 */
function callsChildAtModuleScope(source: string): boolean {
  let found = false;
  const visit = (value: unknown, insideFunction: boolean): void => {
    if (Array.isArray(value)) {
      for (const child of value) visit(child, insideFunction);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const node = value as Readonly<Record<string, unknown>>;
    const type = nodeType(node);
    const entersFunction =
      type === 'FunctionDeclaration' ||
      type === 'FunctionExpression' ||
      type === 'ArrowFunctionExpression' ||
      type === 'ObjectMethod' ||
      type === 'ClassMethod' ||
      type === 'ClassPrivateMethod' ||
      type === 'StaticBlock';
    if (!insideFunction && type === 'CallExpression') {
      const base = calleeBase(node['callee']);
      if (base !== undefined && CHILD_PROCESS_CALLS.has(base)) found = true;
    }
    for (const [key, child] of Object.entries(node)) {
      if (METADATA_KEYS.has(key)) continue;
      visit(child, insideFunction || entersFunction);
    }
  };
  visit(parseSource(source), false);
  return found;
}

describe('the workspace manifest is the harness authority', () => {
  it('reads the packages globs from the block sequence, and refuses a spelling it cannot read', () => {
    expect(workspaceGlobsFrom('packages:\n  - packages/*\n  - examples/*\n')).toEqual([
      'packages/*',
      'examples/*',
    ]);
    // The manifest also carries comments and further top-level keys; neither ends the list early.
    expect(
      workspaceGlobsFrom("packages:\n  # the packages\n  - 'packages/*'\ncatalog:\n  react: 19\n"),
    ).toEqual(['packages/*']);

    expect(() => workspaceGlobsFrom('packages: [packages/*]\n')).toThrow(/flow sequence/);
    expect(() => workspaceGlobsFrom('catalog:\n  react: 19\n')).toThrow(/no `packages` key/);
    expect(() => workspaceGlobsFrom('packages:\n  - !packages/private\n')).toThrow(/exclude/);
  });

  it('names every directory under packages/ exactly once', () => {
    const onDisk = readdirSync(path.join(ROOT, 'packages'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${PACKAGE_PREFIX}${entry.name}`)
      .sort();

    expect(packageDirectories.map((entry) => entry.directory).sort()).toEqual(onDisk);
    expect(new Set(names).size).toBe(names.length);
  });

  it('matches a package as a path segment, so a subpath and a symlinked path inline too', () => {
    const pattern = workspacePackagePattern(['@azx-pbc/axiom-runtime']);

    expect(pattern.test('@azx-pbc/axiom-runtime')).toBe(true);
    expect(pattern.test('@azx-pbc/axiom-runtime/lookup')).toBe(true);
    expect(
      pattern.test('/repo/packages/react/node_modules/@azx-pbc/axiom-runtime/dist/index.js'),
    ).toBe(true);
    // A name that merely starts with the package name is not that package.
    expect(pattern.test('@azx-pbc/axiom-runtime-extra')).toBe(false);
    expect(pattern.test('/repo/packages/runtime/dist/index.js')).toBe(false);
  });
});

describe('the configuration inlines every workspace package', () => {
  it('inlines each package the workspace manifest names', () => {
    expect(packages.length).toBeGreaterThan(0);
    // `inline: true` inlines everything, which satisfies the invariant without a list.
    expect(inlineConfig === true ? [] : missingFromInline(names, inline)).toEqual([]);
  });

  it('carries no inline entry that names no workspace package', () => {
    if (inlineConfig === true) return;
    const stray = inline.filter((matcher) => !names.some((name) => matchesInline(matcher, name)));
    expect(stray.map(String)).toEqual([]);
  });
});

describe('the coverage include reaches every packages/* source tree', () => {
  it('includes the emitted build of every packages/* source directory', () => {
    const directories = packageDirectories.map((entry) => entry.directory);
    expect(directories.length).toBeGreaterThan(0);
    expect(missingFromCoverage(directories, include)).toEqual([]);

    for (const directory of directories) {
      expect(existsSync(path.join(ROOT, directory, 'src')), `${directory}/src`).toBe(true);
    }
  });

  it('names only emitted modules the source map can attribute to the package source', () => {
    for (const directory of packageDirectories.map((entry) => entry.directory)) {
      const emitted = filesWithSuffix(`${directory}/dist`, '.js');
      if (emitted.length === 0) continue;
      const sources = `${directory}/src/`;

      for (const file of emitted) {
        const text = readFileSync(path.join(ROOT, file), 'utf8').trimEnd();
        expect(text.endsWith(`//# sourceMappingURL=${path.basename(file)}.map`), file).toBe(true);

        const mapPath = path.join(ROOT, `${file}.map`);
        expect(existsSync(mapPath), `${file}.map`).toBe(true);
        const map: unknown = JSON.parse(readFileSync(mapPath, 'utf8'));
        if (typeof map !== 'object' || map === null || !('sources' in map)) {
          throw new Error(`${file}.map declares no sources`);
        }
        const mapSources = (map as { readonly sources?: unknown }).sources;
        if (!Array.isArray(mapSources) || !mapSources.every((s) => typeof s === 'string')) {
          throw new Error(`${file}.map declares no source list`);
        }
        expect(mapSources.length, `${file}.map`).toBeGreaterThan(0);
        for (const source of mapSources as readonly string[]) {
          const resolved = path.resolve(path.dirname(mapPath), source).split(path.sep).join('/');
          expect(
            resolved.startsWith(path.join(ROOT, sources).split(path.sep).join('/')),
            source,
          ).toBe(true);
        }
      }
    }
  });

  it('never names a source file or a declaration map as an executed module', () => {
    for (const pattern of include) {
      expect(pattern.startsWith(PACKAGE_PREFIX), pattern).toBe(true);
      expect(pattern).toContain('/dist/');
      expect(pattern).not.toContain('/src/');
      expect(pattern.endsWith('.js')).toBe(true);
    }
  });
});

describe('the device lane derives its inline list from its own manifest', () => {
  it('inlines every workspace dependency the example declares', () => {
    const dependencies = workspaceDependenciesOf('examples/mobile-rn-expo/package.json');
    expect(dependencies.length).toBeGreaterThan(0);

    const deviceInline = mobileConfig.test?.server?.deps?.inline;
    expect(
      deviceInline === true ? [] : missingFromInline(dependencies, deviceInline ?? []),
    ).toEqual([]);
  });
});

/**
 * The test files that import `node:child_process`, from their import declarations.
 *
 * The import is read from the AST, not searched for in the text: this file spells the module name
 * inside planted strings, and a text search would count itself as a shelling file — which is how
 * the old gate was satisfied by its own fixture.
 */
function shellingFiles(): readonly string[] {
  return allTestFiles().filter((file) =>
    moduleEdges(readFileSync(path.join(ROOT, file), 'utf8')).some(
      (edge) => edge.specifier === 'node:child_process',
    ),
  );
}

describe('the timeout policy is explicit', () => {
  it('keeps Vitest’s 5 s default and states every budget per file or per test', () => {
    // The suite deliberately does not raise the global default: a hang guard is stated where
    // the slow work lives, so an ordinary unit test that takes six seconds is still a finding.
    expect(config.test?.testTimeout).toBeUndefined();
    expect(config.test?.hookTimeout).toBeUndefined();
  });

  it('gives every file that starts a child process a budget for its cases or hooks', () => {
    const shelling = shellingFiles();
    expect(shelling.length).toBeGreaterThan(20);

    const unbudgeted = shelling.filter(
      (file) =>
        !withFileContext(file, () =>
          hasExplicitBudget(readFileSync(path.join(ROOT, file), 'utf8')),
        ),
    );
    expect(unbudgeted).toEqual([]);
  });

  it('starts no child process at module scope, where no budget can bound it', () => {
    const collected = shellingFiles().filter((file) =>
      withFileContext(file, () =>
        callsChildAtModuleScope(readFileSync(path.join(ROOT, file), 'utf8')),
      ),
    );
    expect(collected).toEqual([]);
  });

  it('planted: a file that shells out and states no case budget is refused', () => {
    expect(
      hasExplicitBudget("import { spawnSync } from 'node:child_process';\nit('x', () => {});\n"),
    ).toBe(false);
    expect(hasExplicitBudget("it('x', () => {\n  expect(1).toBe(1);\n}, 120_000);\n")).toBe(true);
    expect(hasExplicitBudget('vi.setConfig({ testTimeout: 60_000 });\n')).toBe(true);
    expect(
      hasExplicitBudget("it('x', () => {\n  expect(1).toBe(1);\n}, { timeout: HANG_GUARD_MS });\n"),
    ).toBe(true);
    expect(hasExplicitBudget("describe('x', { timeout: 60_000 }, () => {});\n")).toBe(true);
    // The case the gate used to miss: a child bounded, the case around it not.
    expect(
      hasExplicitBudget(
        "it('x', () => {\n  execFileSync('pnpm', ['pack'], { timeout: 120_000 });\n});\n",
      ),
    ).toBe(false);
  });

  it('planted: a child started during collection is refused', () => {
    expect(callsChildAtModuleScope("const tarball = execFileSync('pnpm', ['pack']);\n")).toBe(true);
    expect(callsChildAtModuleScope("spawnSync('tar', ['-tzf', tarball]);\n")).toBe(true);
    expect(
      callsChildAtModuleScope(
        "beforeAll(() => {\n  const tarball = execFileSync('pnpm', []);\n});\n",
      ),
    ).toBe(false);
  });
});

describe('wall clocks live in the performance project', () => {
  it('asserts no duration in a file in the default suite', () => {
    // Every collected test file except the performance project's clock-bearing smoke files.
    const files = allTestFiles().filter((file) => !file.startsWith('test/performance/'));
    // A scan over an empty set proves nothing; the suite has been over a hundred files for a
    // while, so a discovery regression fails here instead of passing vacuously.
    expect(files.length).toBeGreaterThan(100);

    const offenders = files.flatMap((file) =>
      withFileContext(file, () =>
        durationAssertions(readFileSync(path.join(ROOT, file), 'utf8')),
      ).map((line) => `${file}:${line}`),
    );
    expect(offenders).toEqual([]);
  });

  it('runs the performance project with one worker, no instrumentation and out of the default suite', () => {
    expect(performanceConfig.test?.include).toEqual(['test/performance/**/*.smoke.test.ts']);
    expect(performanceConfig.test?.fileParallelism).toBe(false);
    expect(performanceConfig.test?.maxWorkers).toBe(1);
    expect(performanceConfig.test?.coverage?.enabled).toBe(false);

    // The default configuration (`vitest.config.ts`) is the one `pnpm test` and `pnpm coverage`
    // both read, so excluding the glob here excludes it from both lanes.
    expect(config.test?.exclude).toContain('test/performance/**/*.smoke.test.ts');
  });

  it('planted: a percentile or a clock read compared against a bound is refused', () => {
    expect(durationAssertions('expect(p95).toBeLessThanOrEqual(250);')).toHaveLength(1);
    expect(durationAssertions('expect(elapsed).toBeLessThan(5_000);')).toHaveLength(1);
    expect(
      durationAssertions('expect(performance.now() - start).toBeLessThan(2_000);'),
    ).toHaveLength(1);
    // A count and a document member called `duration` are not clock readings.
    expect(durationAssertions('expect(items.length).toBeLessThanOrEqual(10);')).toEqual([]);
    expect(durationAssertions("expect(field.kind).toEqual('duration');")).toEqual([]);
  });
});

/** The module specifiers one file mocks or unmocks through `vi.mock` / `vi.doUnmock`. */
function moduleMockSpecifiers(source: string, method: 'mock' | 'doUnmock'): readonly string[] {
  const found: string[] = [];
  walkAst(parseSource(source), (node) => {
    if (nodeType(node) !== 'CallExpression') return;
    const callee = node['callee'];
    if (propertyOf(callee) !== method || calleeBase(callee) !== 'vi') return;
    const args = node['arguments'];
    const first = Array.isArray(args) ? args[0] : undefined;
    const specifier = literalOf(first);
    if (specifier !== undefined) found.push(specifier);
  });
  return found;
}

/** The module specifiers one file mocks and never removes. */
function missingUnmockSpecifiers(source: string): readonly string[] {
  const unmocked = new Set(moduleMockSpecifiers(source, 'doUnmock'));
  return [...new Set(moduleMockSpecifiers(source, 'mock'))].filter(
    (specifier) => !unmocked.has(specifier),
  );
}

describe('the no-isolation lane', () => {
  it('shuffles the ordinary suite and restores the stubs a case forgot', () => {
    expect(config.test?.sequence?.shuffle).toEqual({ files: false, tests: true });
    expect(config.test?.unstubGlobals).toBe(true);
    expect(config.test?.unstubEnvs).toBe(true);
  });

  it('runs without isolation over a bounded pool and shuffles the files too', () => {
    expect(hermeticConfig['test']?.isolate).toBe(false);
    expect(hermeticConfig['test']?.maxWorkers).toBe('75%');
    expect(hermeticConfig['test']?.sequence?.shuffle).toEqual({ files: true, tests: true });
    expect(hermeticConfig['test']?.setupFiles).toContain('./test/support/hermetic.setup.ts');
  });

  it('removes every module mock when its file ends', () => {
    const missing = allTestFiles().flatMap((file) =>
      missingUnmockSpecifiers(readFileSync(path.join(ROOT, file), 'utf8')).map(
        (specifier) => `${file}: vi.mock('${specifier}')`,
      ),
    );
    expect(missing).toEqual([]);
  });
});

describe('the planted defects the invariants refuse', () => {
  it('refuses a module mock the file never removes', () => {
    expect(missingUnmockSpecifiers("vi.mock('node:fs');")).toEqual(['node:fs']);
    expect(
      missingUnmockSpecifiers("vi.mock('node:fs'); afterAll(() => vi.doUnmock('node:fs'));"),
    ).toEqual([]);
    // A different specifier does not cover it.
    expect(
      missingUnmockSpecifiers("vi.mock('node:fs'); afterAll(() => vi.doUnmock('node:path'));"),
    ).toEqual(['node:fs']);
  });

  it('refuses a hand-maintained inline list that omits a package', () => {
    const handList = [/@azx-pbc\/axiom-(?:runtime|compiler|react)$/];

    expect(
      missingFromInline(['@azx-pbc/axiom-runtime', '@azx-pbc/axiom-builder'], handList),
    ).toEqual(['@azx-pbc/axiom-builder']);
    expect(
      missingFromInline(
        ['@azx-pbc/axiom-runtime', '@azx-pbc/axiom-builder'],
        ['@azx-pbc/axiom-runtime'],
      ),
    ).toEqual(['@azx-pbc/axiom-builder']);
  });

  it('refuses a coverage include that omits a package, or stops at one entry file', () => {
    expect(
      missingFromCoverage(
        ['packages/runtime', 'packages/builder'],
        ['packages/runtime/dist/**/*.js'],
      ),
    ).toEqual(['packages/builder']);

    expect(
      missingFromCoverage(
        ['packages/runtime'],
        ['packages/runtime/dist/index.js', 'packages/runtime/src/**/*.ts'],
      ),
    ).toEqual(['packages/runtime']);
  });
});
