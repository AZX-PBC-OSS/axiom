import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPOSITORY_ROOT, moduleGraphOf } from '../../tools/verify-package-size.js';

/**
 * What a door's module closure actually is on a device, which is the question the graph tool
 * answers for the Hermes cost.
 *
 * `tools/verify-package-size.ts` states the claim these cases hold it to: every module the entry
 * reaches is instantiated and parsed on Hermes, so the closure is the device cost and an upper
 * bound for the browser. Two consequences follow and are enforced here:
 *
 * 1. A door that imports another workspace package reaches that package's modules too. Metro
 *    resolves the bare specifier and instantiates the whole graph behind it, so a closure that
 *    stops at the package boundary is a lower bound, not the device cost.
 * 2. Build-time documentation tools stay off the root device door. The built-in documentation
 *    registry and the documentation-example parser/evaluator both ride on
 *    `@azx-pbc/axiom-runtime/docs`, never on `.`.
 */

/** The modules of one door's measured closure, as repository-relative paths. */
async function closureOf(
  packageDirectory: string,
  entryModule: string,
): Promise<readonly string[]> {
  return moduleGraphOf(REPOSITORY_ROOT, path.join('packages', packageDirectory), entryModule);
}

describe('the device closure a published door promises', () => {
  // V8 coverage instrumentation multiplies the graph walk's cost, so the bound is the loaded-lane
  // figure, not the bare run's, and the two independent walks overlap instead of queueing.
  it('reaches the workspace package its entry imports', { timeout: 15_000 }, async () => {
    // `packages/compiler/dist/cli.js` imports `@azx-pbc/axiom-runtime`, `.../lookup` and
    // `.../messages/categories`; `packages/react/dist/index.js` imports
    // `@azx-pbc/axiom-runtime`. Each closure must cross the workspace boundary.
    const [compilerGraph, reactGraph] = await Promise.all([
      closureOf('compiler', 'dist/cli.js'),
      closureOf('react', 'dist/index.js'),
    ]);
    const closures = [
      { packageDirectory: 'compiler', entryModule: 'dist/cli.js', graph: compilerGraph },
      { packageDirectory: 'react', entryModule: 'dist/index.js', graph: reactGraph },
    ] as const;
    for (const { packageDirectory, entryModule, graph } of closures) {
      const foreign = graph.filter((file) => !file.includes(`/packages/${packageDirectory}/`));
      expect(
        foreign,
        `the ${packageDirectory}/${entryModule} closure is confined to its own package, so it is ` +
          `not the graph a device instantiates`,
      ).not.toEqual([]);
    }
  });

  it('keeps the documentation example parser off the root device door', async () => {
    // Reference machinery for build-time doc tools (`expr/builtin-docs.ts` and
    // `expr/example-expression.ts`) rides on `@azx-pbc/axiom-runtime/docs`, never on `.`.
    const graph = await closureOf('runtime', 'dist/index.js');
    const example = graph.filter((file) => file.includes('expr/example-expression'));
    expect(
      example,
      `the runtime root closure carries the documentation example parser: ${example.join(', ')}`,
    ).toEqual([]);
  });
});
