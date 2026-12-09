import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { workspacePackages } from './workspace-packages.js';
import { isUnknownArray } from './value-guards.js';

/**
 * Whether every workspace package's `dist` was emitted from the `src` that is on disk now.
 *
 * The suite imports each package through its `exports` map, deliberately, so it exercises the
 * bytes a consumer receives. That only means something when those bytes came from the source in
 * this checkout: a stale `dist` can fail for a reason that no longer exists in `src` (the builder's
 * `document.js` still calling `JSON.stringify` after `document.ts` moved to
 * `canonicalizeRestricted`), or pass while the source is broken (a `jcs.js` still importing a
 * library its source had replaced). The resolution strategy is not the problem; the missing
 * freshness check was, and this module is that check.
 *
 * The evidence is the build's own record. `tsconfig.base.json` sets `inlineSources`, so every
 * emitted `*.js.map` carries the text that produced its module in `sourcesContent`. Comparing
 * that text with the file on disk proves the pair matches in content, not merely in timestamp.
 * That is stronger than `mtime` in both directions: a `dist` copied, restored or partially
 * rewritten can be newer than `src` while holding older code, and a `tsc -b` that decides the
 * emitted bytes are unchanged does not rewrite every module. It needs no manifest we would have
 * to write ourselves, which matters because `tsc -b` owns the build.
 *
 * What is a "build input"? Each package's program is `rootDir: src`, `outDir: dist`, and excludes
 * its test files. Tests therefore never appear in `dist` and must not count as staleness when a
 * test is edited; files under `src/__tests__` and named `*.test.ts(x)` are skipped for that
 * reason, as are ambient `*.d.ts` files, which emit no module to compare. A file added to `src`
 * with no emitted map is reported, so a forgotten build cannot pass by having nothing to compare.
 * A code source in an extension whose output path this gate cannot derive is reported rather than
 * skipped, because an unchecked file is exactly the silent pass this module exists to prevent.
 * An emitted module whose source was deleted is not a failure: the exports map cannot reach it,
 * and a clean build removes it; the defect this gate exists for is a module that still runs old
 * code for a source that exists.
 *
 * The limit follows from the evidence: a data file (`*.json`) a package might import is copied by
 * the build rather than emitted from a map, so it is not compared. No package enables that
 * today; a package that starts to needs its own check, not a relaxed rule here.
 *
 * Scope is every workspace package whose manifest points an `exports`/`main` target at `dist`.
 * That is all eight published packages today, and it will cover an example or tool that starts
 * exporting a built entry without an edit here. The examples' Vite and Expo bundles are not
 * surfaces: nothing under `test/` imports them. The tools project emits declarations into
 * `node_modules/.cache` and is imported from source by `tsx`/Vitest, so it has no built entry to
 * gate; the packages those tools import are covered by their own manifests.
 */

/** One workspace package whose manifest points at a built `dist` entry. */
export interface BuildSurface {
  /** The package directory relative to the workspace root, with POSIX separators. */
  readonly packageDirectory: string;
  /** The `name` field of the package manifest. */
  readonly packageName: string;
  /** The `src` directory relative to the workspace root. */
  readonly sourceDirectory: string;
  /** The `dist` directory relative to the workspace root. */
  readonly distDirectory: string;
}

/** Why one source no longer matches what the built entry was emitted from. */
export type StaleBuildKind =
  | 'missing-output'
  | 'missing-source'
  | 'changed-source'
  | 'unemitted-source'
  | 'unreadable-map'
  | 'unchecked-source';

/** One package build the suite must not test against. */
export interface StaleBuildProblem {
  readonly packageDirectory: string;
  readonly packageName: string;
  /** The source (or source directory) the problem concerns, relative to the workspace root. */
  readonly sourcePath: string;
  readonly kind: StaleBuildKind;
  readonly detail: string;
}

type JsonObject = Readonly<Record<string, unknown>>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJsonObject(file: string): JsonObject {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isJsonObject(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed;
}

/** Every string a nested `exports` conditional can resolve to, in declaration order. */
function moduleTargets(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(moduleTargets);
  if (isJsonObject(value)) return Object.values(value).flatMap(moduleTargets);
  return [];
}

function manifestTargets(manifest: JsonObject): readonly string[] {
  const topLevel = ['main', 'module', 'types'].map((key) => manifest[key]).flatMap(moduleTargets);
  return [...moduleTargets(manifest['exports']), ...topLevel];
}

/** Whether a manifest target names the package's own built JavaScript entry. */
function namesDist(target: string): boolean {
  const normalized = target.replace(/^\.\//, '');
  if (normalized === 'dist') return true;
  if (!normalized.startsWith('dist/')) return false;
  // A declaration-only target is the typecheck gate's surface, not a module Vitest imports.
  return !/\.d\.(?:ts|mts|cts)$/.test(normalized);
}

/**
 * Every workspace package the suite can reach through a built entry, sorted by directory.
 *
 * A package that exports only `src` (the shared example does) is not a surface: Vitest runs the
 * same source the bundler does, so there is no second copy to go stale.
 */
export function discoverBuildSurfaces(root: string): readonly BuildSurface[] {
  return workspacePackages(root)
    .filter((entry) => {
      const manifest = readJsonObject(path.join(root, entry.directory, 'package.json'));
      return manifestTargets(manifest).some(namesDist);
    })
    .map((entry) => ({
      packageDirectory: entry.directory,
      packageName: entry.name,
      sourceDirectory: `${entry.directory}/src`,
      distDirectory: `${entry.directory}/dist`,
    }));
}

function filesUnder(directory: string): readonly string[] {
  const found: string[] = [];
  const walk = (absolute: string): void => {
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const child = path.join(absolute, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) found.push(child);
    }
  };
  walk(directory);
  return found.sort();
}

/** Whether a source is typechecked only, so it never appears in `dist` to compare. */
function isIgnoredSource(absolute: string): boolean {
  // An ambient declaration carries no module of its own, so there is no emitted map to compare.
  if (/\.d\.(?:ts|mts|cts)$/.test(absolute)) return true;
  const relative = absolute.split(path.sep).join('/');
  if (/(^|\/)__tests__(\/|$)/.test(relative)) return true;
  return /\.(?:test|spec)\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(relative);
}

/** The source extensions whose emitted module path this gate knows how to derive. */
function isSupportedBuildInput(absolute: string): boolean {
  return /\.(?:ts|tsx)$/.test(absolute);
}

/** A code source in an extension the gate cannot map; it must fail rather than be skipped. */
function isUncheckedCodeSource(absolute: string): boolean {
  return /\.(?:mts|cts|js|jsx|mjs|cjs)$/.test(absolute);
}

/** The `sourcesContent` entry one map records for the given source, if it records one. */
function emittedTextFor(
  mapFile: string,
  sourceFile: string,
):
  | { readonly kind: 'found'; readonly text: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(mapFile, 'utf8'));
  } catch {
    return { kind: 'unreadable' };
  }
  if (!isJsonObject(parsed)) return { kind: 'unreadable' };

  const sources = parsed['sources'];
  const contents = parsed['sourcesContent'];
  if (!isUnknownArray(sources) || !isUnknownArray(contents)) return { kind: 'absent' };

  for (const [index, source] of sources.entries()) {
    if (typeof source !== 'string') continue;
    if (path.resolve(path.dirname(mapFile), source) !== sourceFile) continue;
    const content = contents[index];
    return typeof content === 'string' ? { kind: 'found', text: content } : { kind: 'absent' };
  }
  return { kind: 'absent' };
}

function problem(
  surface: BuildSurface,
  sourcePath: string,
  kind: StaleBuildKind,
  detail: string,
): StaleBuildProblem {
  return {
    packageDirectory: surface.packageDirectory,
    packageName: surface.packageName,
    sourcePath,
    kind,
    detail,
  };
}

function staleBuildIn(root: string, surface: BuildSurface): readonly StaleBuildProblem[] {
  const sourceRoot = path.join(root, surface.sourceDirectory);
  const distRoot = path.join(root, surface.distDirectory);

  if (!existsSync(sourceRoot)) {
    return [
      problem(
        surface,
        surface.sourceDirectory,
        'missing-source',
        'the manifest exports a built entry but the package has no src directory to compare it with',
      ),
    ];
  }
  if (!existsSync(distRoot)) {
    return [
      problem(
        surface,
        surface.distDirectory,
        'missing-output',
        'the build output is missing, so the exports map has no module for the suite to import',
      ),
    ];
  }

  const problems: StaleBuildProblem[] = [];
  for (const sourceFile of filesUnder(sourceRoot)) {
    if (isIgnoredSource(sourceFile)) continue;

    const relative = path.relative(sourceRoot, sourceFile).split(path.sep).join('/');
    const sourcePath = `${surface.sourceDirectory}/${relative}`;

    if (!isSupportedBuildInput(sourceFile)) {
      if (isUncheckedCodeSource(sourceFile)) {
        problems.push(
          problem(
            surface,
            sourcePath,
            'unchecked-source',
            'this source extension has no emitted-module mapping in the freshness gate; extend tools/dist-freshness.ts rather than letting the file pass unchecked',
          ),
        );
      }
      continue;
    }

    const emitted = path.join(distRoot, relative.replace(/\.(?:ts|tsx)$/, '.js.map'));

    if (!existsSync(emitted)) {
      problems.push(
        problem(
          surface,
          sourcePath,
          'unemitted-source',
          `${path.relative(root, emitted).split(path.sep).join('/')} does not exist; the source has never been built`,
        ),
      );
      continue;
    }

    const record = emittedTextFor(emitted, sourceFile);
    if (record.kind === 'unreadable') {
      problems.push(
        problem(
          surface,
          sourcePath,
          'unreadable-map',
          `${path.relative(root, emitted).split(path.sep).join('/')} is not readable JSON: the build cannot be verified`,
        ),
      );
      continue;
    }
    if (record.kind === 'absent') {
      problems.push(
        problem(
          surface,
          sourcePath,
          'unreadable-map',
          `${path.relative(root, emitted).split(path.sep).join('/')} records no inline source for this file; rebuild with inlineSources on`,
        ),
      );
      continue;
    }
    if (record.text !== readFileSync(sourceFile, 'utf8')) {
      problems.push(
        problem(
          surface,
          sourcePath,
          'changed-source',
          `${path.relative(root, emitted).split(path.sep).join('/')} was emitted from different text; the source changed after the build (or dist was restored from elsewhere)`,
        ),
      );
    }
  }
  return problems;
}

/** Code-unit order, so a stale-build report does not vary with the host's locale. */
function compareText(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/**
 * Every source whose built module no longer matches it, across every built workspace surface.
 *
 * An empty list means the suite's `dist` imports were emitted from the `src` on disk. That is the
 * only condition under which a green run says anything about this checkout.
 */
export function checkDistFreshness(root: string): readonly StaleBuildProblem[] {
  return discoverBuildSurfaces(root)
    .flatMap((surface) => staleBuildIn(root, surface))
    .sort(
      (left, right) =>
        compareText(left.packageDirectory, right.packageDirectory) ||
        compareText(left.sourcePath, right.sourcePath),
    );
}

/** What a Vitest global setup throws, and what `pnpm dist:check` prints, when a build is stale. */
export function formatStaleBuilds(problems: readonly StaleBuildProblem[]): string {
  const lines = [
    'The suite imports each workspace package through its exports map, so it runs the built',
    'dist. That build no longer matches the source it claims to test:',
    '',
  ];
  for (const entry of problems) {
    lines.push(`  ${entry.packageName} (${entry.packageDirectory})`);
    lines.push(`    ${entry.sourcePath}`);
    lines.push(`    ${entry.detail}`);
  }
  lines.push(
    '',
    'Rebuild before running Vitest:',
    '  pnpm typecheck',
    '',
    'If a source was added, renamed or removed since the last build, rebuild from clean:',
    '  rm -rf packages/*/dist && pnpm typecheck',
  );
  return lines.join('\n');
}
