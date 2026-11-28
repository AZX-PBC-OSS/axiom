import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { regexPatterns } from '../../tools/ts-ast.js';

/**
 * The mutation lane resolves package names to source through an alias list, because a mutant in a
 * package's `src` is invisible to a test that imports built `dist`. A new public subpath without
 * an alias fails no ordinary test: the suite simply keeps running `dist` for that subtree, every
 * mutant there survives, and the score is quietly wrong. This gate holds the two lists together.
 *
 * The config is parsed, not imported: importing it would load the aliases this gate exists to
 * check, and reading it as text could match an alias inside a comment or a longer pattern. The
 * alias `find` values are regular-expression literals, so their patterns come from the AST.
 */

const ROOT = path.resolve(import.meta.dirname, '../..');
const CONFIG = readFileSync(path.join(ROOT, 'vitest.mutation.config.ts'), 'utf8');
const RUNTIME_MANIFEST = path.join(ROOT, 'packages/runtime/package.json');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const manifest: unknown = JSON.parse(readFileSync(RUNTIME_MANIFEST, 'utf8'));
if (!isRecord(manifest) || !isRecord(manifest['exports'])) {
  throw new Error('packages/runtime/package.json must state an exports map');
}

/** Every export subpath except the manifest passthrough, which no test imports as source. */
const SUBPATHS = Object.keys(manifest['exports']).filter((subpath) => subpath !== './package.json');

/** Every alias pattern in the config, read from the regular-expression literals. */
const PATTERNS = regexPatterns(CONFIG);

/** The alias `find` pattern for one subpath, exactly as an anchored regex literal states it. */
function aliasPatternFor(subpath: string): string {
  const specifier =
    subpath === '.'
      ? '@azx-pbc/axiom-runtime'
      : `@azx-pbc/axiom-runtime/${subpath.replace(/^\.\//u, '')}`;
  return `^${specifier.replaceAll('/', '\\/')}$`;
}

describe('the mutation lane resolves every runtime entry to source', () => {
  it('finds the manifest and the alias list it is checking', () => {
    // A parse that read no regex, or a manifest with no exports, would satisfy every case below.
    expect(SUBPATHS.length).toBeGreaterThan(0);
    expect(PATTERNS.length).toBeGreaterThanOrEqual(SUBPATHS.length);
  });

  it.each(SUBPATHS)('aliases %s', (subpath) => {
    expect(PATTERNS).toContain(aliasPatternFor(subpath));
  });

  it('aliases the compiler entry too', () => {
    expect(PATTERNS).toContain('^@azx-pbc\\/axiom-compiler$');
  });

  it('planted: a config that aliases only the entry names the subpath it omits', () => {
    const planted = regexPatterns(
      'const alias = [{ find: /^@azx-pbc\\/axiom-runtime$/ }];\n// { find: /^@azx-pbc\\/axiom-runtime\\/messages$/ }\n',
    );

    expect(planted).toEqual(['^@azx-pbc\\/axiom-runtime$']);
    // The comment is not an alias: the AST sees the literal and nothing else.
    expect(planted).not.toContain(aliasPatternFor('./messages'));
  });
});

describe('the mutation gate records a consistent threshold', () => {
  it('agrees across stryker.config.mjs, docs/architecture/mutation-testing.md, and deep-checks.yml', () => {
    const strykerText = readFileSync(path.join(ROOT, 'stryker.config.mjs'), 'utf8');
    const docText = readFileSync(path.join(ROOT, 'docs/architecture/mutation-testing.md'), 'utf8');
    const workflowText = readFileSync(path.join(ROOT, '.github/workflows/deep-checks.yml'), 'utf8');

    const match = /\bbreak:\s*(\d+(?:\.\d+)?)\b/u.exec(strykerText);
    expect(match, 'stryker.config.mjs must declare thresholds.break').not.toBeNull();
    const breakValue = match?.[1] ?? '';
    expect(Number(breakValue)).toBeGreaterThanOrEqual(95.9);

    expect(docText).toContain(`break ${breakValue}`);
    expect(docText).toContain(`\`thresholds.break\` (${breakValue})`);
    expect(workflowText).not.toMatch(/no break threshold/iu);
    expect(workflowText).toContain(`thresholds.break\` (${breakValue}`);
  });
});
