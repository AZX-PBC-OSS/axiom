import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import base from '../../vitest.config.js';
import hermetic from '../../vitest.hermetic.config.js';
import { literalOf, nodeType, parseSource, walkAst } from '../../tools/ts-ast.js';

/**
 * The no-isolation lane runs the same files as the ordinary suite, without isolation and without
 * resetting the shared module registry between files.
 *
 * `vitest.hermetic.config.ts` exists to expose cross-file module-state leaks, stale caches,
 * leftover mocks, and order dependence. An extra exclusion in the hermetic config would silently
 * drop files from that proof, and a `vi.resetModules()` call in `test/support/hermetic.setup.ts`
 * would re-instantiate every module after each file and erase the cross-file module-state leaks
 * the lane is meant to catch.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** The patterns one config excludes, as a set. */
function excludesOf(config: {
  readonly test?: { readonly exclude?: readonly string[] };
}): ReadonlySet<string> {
  return new Set(config.test?.exclude ?? []);
}

/** The patterns `hermetic` excludes that `ordinary` does not. */
function extraExclusions(
  ordinary: readonly string[],
  withoutIsolation: readonly string[],
): readonly string[] {
  const inherited = new Set(ordinary);
  return withoutIsolation.filter((pattern) => !inherited.has(pattern));
}

/** Narrows an unknown AST node to a plain object without a cast. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `source` contains a `*.resetModules()` call in executable AST nodes. */
function callsResetModules(source: string): boolean {
  let found = false;
  walkAst(parseSource(source), (node) => {
    if (nodeType(node) !== 'CallExpression') return;
    const callee = node['callee'];
    if (nodeType(callee) !== 'MemberExpression' || !isRecord(callee)) return;
    const property = callee['property'];
    const name =
      nodeType(property) === 'Identifier' && isRecord(property)
        ? property['name']
        : literalOf(property);
    if (name === 'resetModules') found = true;
  });
  return found;
}

describe('the no-isolation lane', () => {
  it('excludes nothing the ordinary suite runs', () => {
    expect(extraExclusions([...(base.test?.exclude ?? [])], [...excludesOf(hermetic)])).toEqual([]);
  });

  it('planted: an exclusion added to the lane is refused', () => {
    expect(
      extraExclusions(
        ['**/node_modules/**'],
        ['**/node_modules/**', 'test/packaging/ladder.test.ts'],
      ),
    ).toEqual(['test/packaging/ladder.test.ts']);
  });

  it('leaves the shared module registry intact across files (no vi.resetModules in hermetic setup)', () => {
    const setupSource = readFileSync(path.join(ROOT, 'test/support/hermetic.setup.ts'), 'utf8');
    expect(callsResetModules(setupSource)).toBe(false);
  });

  it('planted: a vi.resetModules call in the hermetic setup is refused, while a comment is not', () => {
    expect(callsResetModules('afterAll(() => {\n  vi.resetModules();\n});\n')).toBe(true);
    expect(callsResetModules('// vi.resetModules() must not run here\nexport {};\n')).toBe(false);
  });
});
