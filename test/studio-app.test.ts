import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { moduleEdges } from '../tools/ts-ast.js';

/**
 * The studio application's build and its import boundary.
 *
 * `pnpm --dir examples/studio build` is a declared gate, but an exit code alone does not prove an
 * application was emitted: a build that produced only an HTML shell would pass it. The asset list
 * is asserted here. The import rule is the other half of what this application is for — it is the
 * one browser app allowed to import the compiler and the builder, and it must reach them through the
 * published entries rather than a relative path into `packages/`, which would hide a packaging
 * defect.
 *
 * The import scan parses each file. A regex over source text cannot tell an import from the same
 * words in a comment or a string, cannot see a dynamic `import()`, and would silently pass a file
 * it failed to read.
 *
 * The renderer is on the list because the preview paints the published renderer's own words:
 * its rows, buffer refusals and boolean/list spellings come from `@azx-pbc/axiom-web`'s host
 * copy, so the studio reads one catalogue rather than a second one per locale.
 */

const ROOT = path.resolve(import.meta.dirname, '..');
const APP = path.join(ROOT, 'examples', 'studio');
const SRC = path.join(APP, 'src');
const PACKAGES = new Set([
  '@azx-pbc/axiom-builder',
  '@azx-pbc/axiom-compiler',
  '@azx-pbc/axiom-form-builder',
  '@azx-pbc/axiom-react',
  '@azx-pbc/axiom-runtime',
  '@azx-pbc/axiom-web',
]);

/** Every source file of the application, tests included: the boundary covers what ships and what proves it. */
function sourceFiles(directory: string = SRC): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Every module specifier one source text imports or re-exports, read from its AST. */
export function specifiersIn(source: string): readonly string[] {
  return moduleEdges(source).map((edge) => edge.specifier);
}

/** The relative specifiers of one file that reach outside the application. */
function escapingSpecifiers(file: string, specifiers: readonly string[]): readonly string[] {
  return specifiers.filter((specifier) => {
    if (!specifier.startsWith('.')) return false;
    return path.resolve(path.dirname(file), specifier).split(path.sep).includes('packages');
  });
}

/** The specifiers of one file that name a package outside the closed set. */
function foreignPackages(specifiers: readonly string[]): readonly string[] {
  return specifiers.filter((specifier) => {
    if (!specifier.startsWith('@azx-pbc/')) return false;
    const door = specifier.split('/').slice(0, 2).join('/');
    return !PACKAGES.has(door);
  });
}

describe('the studio application', () => {
  it('builds and emits a script asset, not only an HTML shell', () => {
    // The output directory is the build's, not a fixture: clearing it first means the assertions
    // below read the artifact this run emitted, never one an earlier build left behind.
    rmSync(path.join(APP, 'dist'), { recursive: true, force: true });
    execFileSync('pnpm', ['run', 'build'], { cwd: APP, stdio: 'pipe' });
    const dist = path.join(APP, 'dist');
    expect(existsSync(path.join(dist, 'index.html'))).toBe(true);
    const scripts = readdirSync(path.join(dist, 'assets')).filter((name) => name.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
  }, 120_000);

  it('imports only the packages it is built from, through their entry points', () => {
    const files = sourceFiles();
    // A scan that read no files, or parsed no import, would report an empty problem list.
    expect(files.length).toBeGreaterThanOrEqual(50);

    let edgeCount = 0;
    const problems: string[] = [];
    for (const file of files) {
      const specifiers = specifiersIn(readFileSync(file, 'utf8'));
      edgeCount += specifiers.length;
      for (const specifier of escapingSpecifiers(file, specifiers)) {
        problems.push(`${path.relative(ROOT, file)} imports ${specifier}`);
      }
      for (const specifier of foreignPackages(specifiers)) {
        problems.push(`${path.relative(ROOT, file)} imports ${specifier}`);
      }
    }
    expect(edgeCount).toBeGreaterThanOrEqual(100);
    expect(problems).toEqual([]);
  });

  it('planted imports: a relative path into packages, a foreign package and a dynamic import are all reported', () => {
    const planted = [
      "import { compile } from '../../packages/compiler/src/index.js';",
      "import x from '@azx-pbc/other';",
      "const runtime = await import('../../packages/runtime/src/index.js');",
    ].join('\n');
    const plantedSpecifiers = specifiersIn(planted);

    expect(escapingSpecifiers(path.join(SRC, 'planted.ts'), plantedSpecifiers)).toEqual([
      '../../packages/compiler/src/index.js',
      '../../packages/runtime/src/index.js',
    ]);
    expect(foreignPackages(plantedSpecifiers)).toEqual(['@azx-pbc/other']);

    // A comment is not an import: the AST reader must not invent an edge the runtime never makes.
    const commented = [
      "// import x from '@azx-pbc/other';",
      'export const note = "from \'../../packages/compiler/src/index.js\'";',
    ].join('\n');
    expect(specifiersIn(commented)).toEqual([]);
  });
});
