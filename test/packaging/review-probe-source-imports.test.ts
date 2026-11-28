import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { moduleEdges } from '../../tools/ts-ast.js';

/**
 * Root-suite import boundary: files under `test/` import workspace packages through their
 * published `exports` doors rather than reaching into `packages/<name>/src`.
 *
 * A file under `test/` belongs to no package, so a relative edge into `packages/<name>/src`
 * executes an unexported source module in a second module instance beside the built `dist`
 * entry a consumer loads. The single explicit exemption is `test/sync-metaschema.test.ts`, whose
 * subject is the committed generated module `packages/compiler/src/schema/schema-v1.generated.ts`
 * itself.
 *
 * Imports are parsed from the AST (`moduleEdges`), so specifiers inside strings or comments are
 * never treated as edges.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const TEST_ROOT = 'test';
const PACKAGE_SOURCE = /^packages\/[^/]+\/src\//u;

/** The sole allowed `test/` -> `packages/<name>/src` edge, keyed by `fromFile -> resolvedTarget`. */
const ALLOWED_SOURCE_EDGES: ReadonlySet<string> = new Set([
  'test/sync-metaschema.test.ts -> packages/compiler/src/schema/schema-v1.generated.ts',
]);

/** Every TypeScript or JavaScript module under a repository-relative directory. */
function moduleFilesUnder(relative: string): readonly string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(path.join(ROOT, current), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const child = `${current}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (/\.(?:tsx?|mts|js)$/u.test(entry.name)) found.push(child);
    }
  };
  if (existsSync(path.join(ROOT, relative))) walk(relative);
  return found.sort();
}

/**
 * The repository-relative source path a relative specifier resolves to, or `undefined`.
 *
 * A TypeScript file spells the emitted name (`./x.js`) while the source beside it is `x.ts`, so
 * the extension is mapped before the file is looked for.
 */
function resolveSpecifier(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  const absolute = path.resolve(ROOT, path.dirname(fromFile), specifier);
  const candidates = absolute.endsWith('.js')
    ? [`${absolute.slice(0, -3)}.ts`, `${absolute.slice(0, -3)}.tsx`, absolute]
    : [absolute, `${absolute}.ts`, `${absolute}.tsx`];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) return undefined;
  return path.relative(ROOT, found).split(path.sep).join('/');
}

/** Every non-exempt relative edge in one file that resolves into a package's source tree. */
function sourceEdgesIn(
  relative: string,
  source: string = readFileSync(path.join(ROOT, relative), 'utf8'),
): readonly string[] {
  return moduleEdges(source).flatMap((edge) => {
    const resolved = resolveSpecifier(relative, edge.specifier);
    if (resolved === undefined || !PACKAGE_SOURCE.test(resolved)) return [];
    if (ALLOWED_SOURCE_EDGES.has(`${relative} -> ${resolved}`)) return [];
    return [`${relative}:${String(edge.line)} -> ${edge.specifier} (${resolved})`];
  });
}

describe('the root suite imports packages through their doors', () => {
  it('reaches no package source tree from a file under test/ outside the explicit allow-list', () => {
    const files = moduleFilesUnder(TEST_ROOT);
    // A scan over an empty set proves nothing, and the root suite has been over a hundred files
    // for a while: a discovery regression fails here rather than passing vacuously.
    expect(files.length).toBeGreaterThan(100);

    const offenders = files.flatMap((file) => sourceEdgesIn(file));
    expect(offenders).toEqual([]);
  }, 60_000); // Hang guard for O(repo) AST parsing across every test file under V8 coverage.

  it('keeps the explicit allow-list live for sync-metaschema.test.ts only', () => {
    const syncFile = 'test/sync-metaschema.test.ts';
    const resolvedTargets = moduleEdges(readFileSync(path.join(ROOT, syncFile), 'utf8'))
      .map((edge) => resolveSpecifier(syncFile, edge.specifier))
      .filter(
        (resolved): resolved is string => resolved !== undefined && PACKAGE_SOURCE.test(resolved),
      );
    expect(resolvedTargets).toEqual(['packages/compiler/src/schema/schema-v1.generated.ts']);
  });

  it('planted: a relative edge into a package source tree is refused, and a quoted one is not', () => {
    const planted =
      "import { MAX } from '../../packages/runtime/src/canonical/restricted.js';\n" +
      'const quoted = "import { x } from \'../../packages/runtime/src/canonical/restricted.js\'";\n' +
      'void quoted;\n';
    expect(sourceEdgesIn('test/probe/planted.test.ts', planted)).toEqual([
      'test/probe/planted.test.ts:1 -> ../../packages/runtime/src/canonical/restricted.js (packages/runtime/src/canonical/restricted.ts)',
    ]);

    // An allow-listed file is still refused if it imports any other package source module.
    const extraInExemptFile =
      "import { MAX } from '../packages/runtime/src/canonical/restricted.js';\n";
    expect(sourceEdgesIn('test/sync-metaschema.test.ts', extraInExemptFile)).toEqual([
      'test/sync-metaschema.test.ts:1 -> ../packages/runtime/src/canonical/restricted.js (packages/runtime/src/canonical/restricted.ts)',
    ]);
  });
});
