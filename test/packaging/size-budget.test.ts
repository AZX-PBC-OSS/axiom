import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import sizeLimitChecks from '../../.size-limit.js';
import {
  ENTRY_BUDGETS,
  REPOSITORY_ROOT,
  SINGLE_NAME_DOORS,
  allDependencyProblems,
  budgetProblems,
  describeMeasurement,
  measureBudgets,
  measureEntry,
  moduleGraphOf,
  publishedAssetDoors,
  publishedCodeDoors,
  publishedDoors,
} from '../../tools/verify-package-size.js';
import type { MeasuredEntry } from '../../tools/verify-package-size.js';
import { HANG_GUARD_MS } from './support.js';

/**
 * Verifies the published module graph, dependency manifest parity, and `.size-limit.ts` door
 * coverage. Bundle-size ceilings themselves are enforced by `pnpm size:check`.
 */

const MEASURE_TIMEOUT_MS = 60_000;

let measured: readonly MeasuredEntry[];
beforeAll(async () => {
  measured = await measureBudgets();
}, MEASURE_TIMEOUT_MS);

const BUDGETED_PATHS: ReadonlySet<string> = new Set(
  sizeLimitChecks.flatMap((check) =>
    check.path === undefined ? [] : Array.isArray(check.path) ? check.path : [check.path],
  ),
);

function doorPath(entry: MeasuredEntry): string {
  return path.posix.join('packages', entry.budget.package, entry.budget.module);
}

describe('published entry graph', () => {
  it('holds every graph ceiling this tool owns', () => {
    expect(budgetProblems(measured)).toEqual([]);
  });

  it('budgets every door without a graph ceiling in .size-limit.ts', () => {
    for (const entry of measured) {
      const hasCeiling =
        entry.budget.ceilingRaw !== undefined && entry.budget.ceilingGzip !== undefined;
      expect(hasCeiling, `${entry.budget.entry} has a graph ceiling and a size-limit entry`).toBe(
        !BUDGETED_PATHS.has(doorPath(entry)),
      );
    }
  });

  it('enforces bidirectional parity between published package doors, measured closures, and budgeted entries', () => {
    const codeDoors = publishedCodeDoors(REPOSITORY_ROOT);
    const assetDoors = publishedAssetDoors(REPOSITORY_ROOT);
    const allPublishedPaths = new Set(
      publishedDoors(REPOSITORY_ROOT).map((door) =>
        path.posix.join('packages', door.package, door.module),
      ),
    );
    const singleNamePaths = new Set(
      SINGLE_NAME_DOORS.map((door) => path.posix.join('packages', door.package, door.module)),
    );
    const measuredPaths = new Set(measured.map(doorPath));

    expect(codeDoors.some((door) => door.specifier === '@azx-pbc/axiom-runtime/testing')).toBe(
      true,
    );
    expect(codeDoors.some((door) => door.package === 'axiom')).toBe(true);
    expect(codeDoors.some((door) => door.package === 'native')).toBe(true);

    for (const door of codeDoors) {
      const target = path.posix.join('packages', door.package, door.module);
      expect(measuredPaths.has(target), `published code door ${target} is not measured`).toBe(true);
    }

    for (const asset of assetDoors) {
      const target = path.posix.join('packages', asset.package, asset.module);
      expect(BUDGETED_PATHS.has(target), `published asset door ${target} is not budgeted`).toBe(
        true,
      );
    }

    for (const budgetedPath of BUDGETED_PATHS) {
      const isPublished = allPublishedPaths.has(budgetedPath);
      const isSingleName = singleNamePaths.has(budgetedPath);
      expect(
        isPublished || isSingleName,
        `budgeted path ${budgetedPath} is absent from every published package export map`,
      ).toBe(true);
      if (budgetedPath.endsWith('.js')) {
        expect(
          measuredPaths.has(budgetedPath),
          `budgeted JS door ${budgetedPath} is not measured by verify-package-size`,
        ).toBe(true);
      }
    }

    const publishedCodePaths = new Set(
      codeDoors.map((door) => path.posix.join('packages', door.package, door.module)),
    );
    for (const entry of measured) {
      const target = doorPath(entry);
      expect(
        publishedCodePaths.has(target) || singleNamePaths.has(target),
        `measured door ${target} is absent from every published package export/bin map`,
      ).toBe(true);
    }
  });

  it('states the module count, raw bytes and gzip bytes for every door', () => {
    expect(measured).toHaveLength(ENTRY_BUDGETS.length);
    for (const entry of measured) {
      expect(entry.modules.length, `${entry.budget.entry} reaches no module`).toBeGreaterThan(0);
      const line = describeMeasurement(entry);
      expect(line).toContain(entry.budget.entry);
      expect(line).toMatch(/modules/u);
      expect(line).toMatch(/raw/u);
      expect(line).toMatch(/gzip/u);
    }
  });

  it('fails a door that outgrew its ceiling, naming the current value and the overage', () => {
    const budget = ENTRY_BUDGETS.find((entry) => entry.ceilingRaw !== undefined);
    if (budget === undefined) throw new Error('no graph ceiling to test');
    const over: MeasuredEntry = {
      budget: { ...budget, ceilingRaw: 1024, ceilingGzip: 512 },
      modules: [],
      raw: 4096,
      gzip: 2048,
    };
    const problems = budgetProblems([over]);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain(budget.entry);
    expect(problems[0]).toContain('4.0 KiB');
    expect(problems[0]).toContain('1.0 KiB');
    expect(problems[0]).toContain('by 3.0 KiB');
    expect(problems[1]).toContain('gzip');
  });

  it(
    'matches uncached single-entry measurements for both leaf and cross-package doors',
    async () => {
      for (const entryName of ['runtime-evaluate', 'compiler-cli'] as const) {
        const cached = measured.find((entry) => entry.budget.entry === entryName);
        expect(cached, `missing measured entry for ${entryName}`).toBeDefined();
        if (cached === undefined) continue;
        const uncached = await measureEntry(REPOSITORY_ROOT, cached.budget);
        expect(uncached.modules).toEqual(cached.modules);
        expect(uncached.raw).toBe(cached.raw);
        expect(uncached.gzip).toBe(cached.gzip);
      }
    },
    MEASURE_TIMEOUT_MS,
  );
});

describe('shipped dependency graph', () => {
  // Parses every shipped `.js` and `.d.ts` file across all eight packages; under parallel V8
  // coverage instrumentation that full-tree walk can exceed Vitest's 5 s default timeout.
  it(
    'declares every module a shipped file imports, and imports every dependency it declares',
    async () => {
      expect(await allDependencyProblems()).toEqual([]);
    },
    HANG_GUARD_MS,
  );

  it('keeps the YAML parser out of the JSON compile graph', async () => {
    const graph = await moduleGraphOf(
      REPOSITORY_ROOT,
      path.join('packages', 'compiler'),
      'dist/compile.js',
    );
    const relative = graph.map((file) => path.relative(REPOSITORY_ROOT, file));
    expect(relative.some((file) => file.includes('ingest/yaml'))).toBe(false);
    expect(relative.some((file) => file.includes('compile-yaml'))).toBe(false);
  });
});
