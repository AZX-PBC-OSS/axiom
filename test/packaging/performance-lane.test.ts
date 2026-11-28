import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../vitest.config.js';
import performanceConfig from '../../vitest.performance.config.js';

/**
 * A ceiling file may not name a command that does not run it.
 *
 * `test/performance/*.smoke.test.ts` assert wall clocks and process memory, so the default suite
 * excludes the whole glob (`vitest.config.ts`) and `vitest.performance.config.ts` collects it
 * alone. `pnpm perf` runs the cliff-only release gate (`cliff.smoke.test.ts`), and `pnpm perf:all`
 * runs all five `*.smoke.test.ts` files on a quiet host. Every smoke file header must name a real
 * command that collects it so no ceiling file is mislabelled or left undocumented.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const MANUAL_CLAIM = /`pnpm perf`/u;
const ALL_CLAIM = /`pnpm perf:all`/u;

/** The root manifest's `scripts`, read from disk so the assertion is about the shipped command. */
function scripts(): Readonly<Record<string, string>> {
  const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('package.json is not a JSON object');
  }
  const found = (parsed as Readonly<Record<string, unknown>>)['scripts'];
  if (typeof found !== 'object' || found === null || Array.isArray(found)) {
    throw new Error('package.json declares no scripts');
  }
  return Object.fromEntries(
    Object.entries(found as Readonly<Record<string, unknown>>).flatMap(([name, value]) =>
      typeof value === 'string' ? [[name, value]] : [],
    ),
  );
}

/** Every ceiling file the performance project collects, relative to the repository root. */
function ceilingFiles(): readonly string[] {
  const include = performanceConfig.test?.include ?? [];
  if (include.length !== 1) throw new Error('the performance project must state one include glob');
  return readdirSync(path.join(ROOT, 'test', 'performance'))
    .filter((file) => file.endsWith('.smoke.test.ts'))
    .map((file) => `test/performance/${file}`)
    .sort();
}

/** The paths one script hands to `vitest` as positional file filters. */
function fileFilters(command: string): readonly string[] {
  return command
    .split(/\s+/)
    .filter((token) => token !== '' && !token.startsWith('-'))
    .slice(3)
    .filter((token) => /^(?:\.\/)?(?:test|packages|examples)\//.test(token));
}

/** The ceiling files whose own header states that `pnpm perf` runs them. */
function filesClaimingPerf(): readonly string[] {
  return ceilingFiles().filter((file) =>
    MANUAL_CLAIM.test(readFileSync(path.join(ROOT, file), 'utf8')),
  );
}

describe('the performance ceiling lane', () => {
  it('runs every ceiling file whose header says it does', () => {
    const command = scripts()['perf'];
    if (command === undefined) throw new Error('package.json declares no `perf` script');
    expect(command).toContain('vitest.performance.config.ts');

    // A positional path is a filter: vitest collects the project and runs only that file.
    const filters = fileFilters(command);
    const claimed = filesClaimingPerf();
    const unrun =
      filters.length === 0
        ? []
        : claimed.filter((file) => !filters.some((filter) => file.endsWith(filter)));

    expect(unrun).toEqual([]);
  });

  it('collects the ceiling files at all, so the check above is not vacuous', () => {
    expect(config.test?.exclude).toContain('test/performance/**/*.smoke.test.ts');
    expect(ceilingFiles().length).toBeGreaterThan(1);
  });

  it('wires `perf:all` with no file filter and documents a runnable command in every smoke file header', () => {
    const command = scripts()['perf:all'];
    if (command === undefined) throw new Error('package.json declares no `perf:all` script');
    expect(command).toContain('vitest.performance.config.ts');
    expect(fileFilters(command)).toEqual([]);

    const undocumented = ceilingFiles().filter((file) => {
      const text = readFileSync(path.join(ROOT, file), 'utf8');
      return !MANUAL_CLAIM.test(text) && !ALL_CLAIM.test(text);
    });
    expect(undocumented).toEqual([]);
  });
});
