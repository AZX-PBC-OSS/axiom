import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { parse } from '@babel/parser';
import { describe, expect, it, vi } from 'vitest';
import { REPOSITORY_ROOT } from '../../tools/verify-package-size.js';

/**
 * The `sideEffects` claim each package manifest publishes, checked against the emitted modules
 * rather than trusted.
 *
 * A bundler reads that flag and drops an unused import; if a module nevertheless runs code at
 * import — registers itself in a registry, writes a global, starts a timer — the dropped import
 * was not free and the flag is a lie. So every top-level statement in every shipped module must
 * be a declaration. The one exemption is the compiler's `dist/cli.js`: it is the `axiom-cli`
 * program, reached through `bin` and never through `exports`, and deciding whether it is the
 * program is exactly what it must do at import.
 *
 * A package that ships a stylesheet cannot say `false` truthfully: a CSS import is a side effect
 * by definition, and a bundler told otherwise may drop the sheet. The narrow claim it may publish
 * instead is `["*.css"]` — "no module runs anything, and these are the only files to keep". This
 * file holds that list to what the build emitted, and holds every module behind it to the same
 * silence as a `false` package, so the narrower claim is proven rather than assumed.
 */

const PACKAGES = [
  'runtime',
  'compiler',
  'react',
  'builder',
  'web',
  'native',
  'form-builder',
  'axiom',
] as const;

/** The only non-`false` claim a manifest may publish, and the glob it must state. */
const CSS_ONLY: readonly string[] = ['*.css'];

/**
 * A hang guard for the repository-wide walk, never a latency budget.
 *
 * The case reads and Babel-parses every emitted `.js` under every package `dist` tree, so its
 * cost is O(build output) and grows with the repository, not with the fixture. Under a loaded
 * pool that walk crossed the 5 s default; the assertions are about statement kinds, not elapsed
 * time.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

/** The statement kinds that declare a value and run nothing. */
const DECLARATIONS: ReadonlySet<string> = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ExportDefaultDeclaration',
  'FunctionDeclaration',
  'ClassDeclaration',
  'VariableDeclaration',
  'EmptyStatement',
]);

/** The bin module, which is a program rather than a door. */
const PROGRAM_MODULE = path.join('packages', 'compiler', 'dist', 'cli.js');

async function shippedModules(directory: string): Promise<readonly string[]> {
  const found: string[] = [];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) continue;
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(file);
      else if (entry.name.endsWith('.js')) found.push(file);
    }
  }
  return found.sort();
}

/** The top-level statements in one module that execute something at import. */
function effectsOf(source: string): readonly string[] {
  const ast = parse(source, { sourceType: 'module' });
  const effects: string[] = [];
  for (const statement of ast.program.body) {
    if (DECLARATIONS.has(statement.type)) continue;
    // A directive prologue is a statement whose expression is a string literal; it does not
    // run. Anything else at the top level does.
    const directive =
      statement.type === 'ExpressionStatement' && statement.expression.type === 'StringLiteral';
    if (!directive) effects.push(statement.type);
  }
  return effects;
}

/** Every shipped file under one package's `dist`, by extension. */
async function shippedFiles(directory: string, extension: string): Promise<readonly string[]> {
  const found: string[] = [];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) continue;
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(file);
      else if (entry.name.endsWith(extension)) found.push(file);
    }
  }
  return found.sort();
}

describe('the sideEffects claim', () => {
  it('is `false`, or exactly the stylesheet claim the archive can carry out', async () => {
    for (const packageName of PACKAGES) {
      const manifest = JSON.parse(
        await readFile(path.join(REPOSITORY_ROOT, 'packages', packageName, 'package.json'), 'utf8'),
      ) as { sideEffects?: unknown };
      const where = `packages/${packageName}/package.json`;

      if (manifest.sideEffects === false) continue;
      // A list is only admissible when it is the one pattern a stylesheet actually matches: a
      // package may not name a JavaScript file, an empty list, or another pattern as a side effect.
      expect(manifest.sideEffects, where).toEqual(CSS_ONLY);
      const sheets = await shippedFiles(
        path.join(REPOSITORY_ROOT, 'packages', packageName, 'dist'),
        '.css',
      );
      expect(sheets, `packages/${packageName} names a stylesheet side effect`).not.toEqual([]);
    }
  });

  it('holds for every shipped module except the CLI program', async () => {
    const findings: string[] = [];
    for (const packageName of PACKAGES) {
      for (const module of await shippedModules(
        path.join(REPOSITORY_ROOT, 'packages', packageName, 'dist'),
      )) {
        const relative = path.relative(REPOSITORY_ROOT, module);
        if (relative === PROGRAM_MODULE) continue;
        for (const effect of effectsOf(await readFile(module, 'utf8'))) {
          findings.push(`${relative}: ${effect}`);
        }
      }
    }
    expect(findings).toEqual([]);
  });

  it('finds the one module that is a program, so the exemption is not stale', async () => {
    // If the bin ever stopped executing at import, the exemption would be dead and this test
    // would say so instead of letting the skip hide a claim nobody checks.
    const module = path.join(REPOSITORY_ROOT, PROGRAM_MODULE);
    expect(effectsOf(await readFile(module, 'utf8'))).not.toEqual([]);
  });
});
