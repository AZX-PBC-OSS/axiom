import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * The suite mutation testing runs, deliberately forked from `vitest.config.ts`.
 *
 * The ordinary suite imports the built package entries a consumer does, and its config comment
 * says why. Mutation instruments source, so this config must resolve the package names to
 * `src`: without that fork the tests execute `dist` and every mutant survives untouched. The
 * fork is mutation-only on purpose; `pnpm test` keeps the packed-entry contract.
 *
 * The aliases are derived from each package's own `exports` map rather than restated here. A new
 * public door is then resolved to its source at the same commit that publishes it, and a door
 * whose source file does not exist fails at config load instead of silently running `dist` for
 * that subtree, where every mutant would survive unrecorded.
 *
 * Coverage-based test selection runs only the tests that reached a mutated statement, so a
 * broad include is affordable per mutant but expensive once in the dry run. The suites below
 * are the unit-level ones that exercise `packages/runtime/src/{eval,expr}`; process-boundary
 * lanes (CLI, packed tarballs, Hermes, browser bundles, the scale run) are excluded because
 * their cost per mutant is seconds and their reach into these pure modules is nil.
 */

const root = import.meta.dirname;

/** The packages whose public doors the mutation lane resolves to source. */
const SOURCE_PACKAGES = [
  { directory: 'packages/runtime', name: '@azx-pbc/axiom-runtime' },
  { directory: 'packages/compiler', name: '@azx-pbc/axiom-compiler' },
] as const;

/** One `resolve.alias` entry: an anchored specifier and the source it stands for. */
interface SourceAlias {
  readonly find: RegExp;
  readonly replacement: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One package's `exports` map, read from the manifest that publishes it. */
function exportsOf(directory: string): Readonly<Record<string, unknown>> {
  const manifestPath = path.join(root, directory, 'package.json');
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!isRecord(parsed)) throw new Error(`${directory}/package.json is not a JSON object`);
  const exports = parsed['exports'];
  if (!isRecord(exports)) {
    throw new Error(`${directory}/package.json states no exports map to derive aliases from`);
  }
  return exports;
}

/**
 * The `default` condition's target for one door.
 *
 * The mutation lane executes one module instance, and `default` is the module a Node test
 * resolves. A door that states no string target is refused rather than skipped: skipping it
 * would leave that subtree running `dist`, which is the exact failure the alias list exists to
 * prevent.
 */
function defaultTarget(directory: string, door: string, value: unknown): string {
  if (typeof value === 'string') return value;
  const target = isRecord(value) ? value['default'] : undefined;
  if (typeof target === 'string') return target;
  throw new Error(
    `${directory}/package.json: exports[${JSON.stringify(door)}] states no string default target, so the mutation lane cannot resolve it to source`,
  );
}

/**
 * Every source alias one package's `exports` map publishes, longest door first.
 *
 * A door that resolves to a non-`.js` file is an asset (a stylesheet), not a module a test
 * imports, so it has no alias. The longest door is placed first so `./messages/categories` is
 * matched before `./messages`; each pattern is anchored, so the order only matters to a reader.
 */
function aliasesOf(packageDirectory: string, packageName: string): readonly SourceAlias[] {
  const exports = exportsOf(packageDirectory);
  const doors = Object.keys(exports)
    .filter((door) => door !== './package.json')
    .toSorted((left, right) => right.length - left.length);

  const aliases: SourceAlias[] = [];
  for (const door of doors) {
    const target = defaultTarget(packageDirectory, door, exports[door]);
    const withinPackage = target.replace(/^\.\//u, '');
    // An asset door (a stylesheet) is not a module a test imports, so it has no alias.
    if (!withinPackage.endsWith('.js')) continue;
    if (!withinPackage.startsWith('dist/')) {
      throw new Error(
        `${packageDirectory}/package.json: exports[${JSON.stringify(door)}] resolves to ${target}, which is not an emitted \`dist/\` module the mutation lane can resolve to source`,
      );
    }
    const source = path.join(
      root,
      packageDirectory,
      `src/${withinPackage.slice('dist/'.length).replace(/\.js$/u, '.ts')}`,
    );
    if (!existsSync(source)) {
      throw new Error(
        `${packageDirectory}/package.json: exports[${JSON.stringify(door)}] resolves to ${target}, but ${path.relative(root, source)} does not exist; the mutation lane would run the stale dist for every suite that imports it`,
      );
    }
    const specifier = door === '.' ? packageName : `${packageName}/${door.replace(/^\.\//u, '')}`;
    aliases.push({
      find: new RegExp(`^${specifier.replaceAll('/', '\\/')}$`),
      replacement: source,
    });
  }
  return aliases;
}

export default defineConfig({
  resolve: {
    alias: [
      // A handful of suites import `../../dist/...` directly, to read measurement hooks or to
      // freeze a built artifact. Under source resolution that is a *second* module instance:
      // the runtime calls `src`, the test reads `dist`, and every counter reads zero. Rewriting
      // the relative form to the sibling `src` file keeps one instance, so those suites remain
      // meaningful instead of being excluded. Anchored to relative specifiers so a dependency's
      // own `dist` is never rewritten.
      {
        find: /^(\.\.?\/.*?)\/dist\/(.+)\.js$/,
        replacement: '$1/src/$2.ts',
      },
      // Every public door of the two packages a mutated module lives in, derived from the
      // exports maps above.
      ...SOURCE_PACKAGES.flatMap((entry) => aliasesOf(entry.directory, entry.name)),
    ],
  },
  test: {
    environment: 'node',
    restoreMocks: true,
    // A dry run starts one Vitest process per Stryker worker; ordinary cases can lose the 5s
    // default to scheduling noise on a loaded machine. The mutation lane is not a latency gate,
    // so a longer ceiling keeps noise from failing the dry run. The two deliberate budget cases
    // are filtered below because instrumentation, not scheduling, makes them expensive.
    testTimeout: 20_000,
    // Cases that exist to prove an operation *budget*: one drives a pathological regex through
    // the bounded matcher, another an aggregate predicate past the cost ceiling, and a third a
    // 100,000-row audit against its decision ceiling. Per-test coverage instrumentation wraps
    // their inner loops, so they take tens of seconds in the dry run instead of milliseconds —
    // and would cost that per mutant. They assert a bound, not an operator, so the mutation lane
    // runs every other case and leaves these to `pnpm test`. A renamed case stops matching and
    // fails the dry run loudly rather than weakening the lane.
    testNamePattern:
      /^(?!.*(?:refuses a legal pattern whose work exceeds the matcher budget|refuses an evaluation whose predicate costs more than the rows allow|admits the measured 100,000-row, two-rule audit and reports its decision count))/u,
    // Vitest 5 caches transformed modules on disk and reuses them across processes
    // (`fsModuleCache`, default true). A mutation run starts a runner per mutant in the same
    // sandbox tree, so a cache hit can execute the previous transform. Off is the correct
    // setting; it does not by itself fix the false survivors documented in
    // `docs/architecture/mutation-testing.md`.
    fsModuleCache: false,
    include: [
      'packages/runtime/src/__tests__/**/*.test.ts',
      'test/runtime/**/*.test.ts',
      // `example-expression` is exported by the runtime and its real suite is the documentation
      // corpus: these cases evaluate every published example through the public entry, which is
      // the door a mutant in that module must pass. In-process, no CLI spawn.
      'test/extract-doc-examples.test.ts',
      // The self-check's one case; see `tools/mutation-selfcheck.ts`.
      'test/mutation/sentinel.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      // A throughput suite: one case derives twelve item rules over thirty thousand rows and
      // sets its own 60s ceiling. Its claims are asymptotic, not operator-level, and running it
      // once per mutant would dominate the lane's cost without judging a mutant in `expr`.
      'packages/runtime/src/__tests__/scale.test.ts',
    ],
    // `vitest run` defaults to watching nothing, but Stryker passes no `--run`; pinning it here
    // keeps a bare `vitest --config vitest.mutation.config.ts` from hanging on a watcher.
    watch: false,
  },
});
