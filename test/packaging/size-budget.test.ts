import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import sizeLimitChecks, {
  SIZE_DOOR_SEEDS,
  SIZE_SEED_BASE,
  SIZE_SEED_DATE,
  limitKbFor,
} from '../../.size-limit.js';
import {
  ENTRY_BUDGETS,
  REPOSITORY_ROOT,
  SINGLE_NAME_DOORS,
  allDependencyProblems,
  budgetProblems,
  describeMeasurement,
  measureBudgets,
  moduleGraphOf,
  publishedAssetDoors,
  publishedCodeDoors,
  publishedDoors,
} from '../../tools/verify-package-size.js';
import type { MeasuredEntry } from '../../tools/verify-package-size.js';
import { execFileTree } from '../../tools/exec-tree.js';

/**
 * The door bytes `size-limit` measures live on the built `dist`, keyed by door name.
 *
 * The CLI reads `.size-limit.ts`, bundles each door and gzips it, the same run `pnpm size:check`
 * gates with, so this is the measurement a seed claims to record rather than an approximation of
 * it. A door over its ceiling is written to the report before the CLI exits 1, and that is the
 * case a stale seed produces, so the report is read from either outcome instead of being lost
 * with the exit code.
 */
async function liveDoorBytes(): Promise<ReadonlyMap<string, number | undefined>> {
  // Vitest's `testTimeout` rejects the promise without touching the child, and this one owns a
  // `pnpm -> size-limit -> esbuild` tree, so the guard has to reach every process in it: `execFileTree`
  // stops the group slightly before Vitest gives up, which is what keeps a hung bundler from
  // outliving the run that started it. A breach exits non-zero *after* writing the report, so the
  // status is read rather than thrown.
  const ran = await execFileTree('pnpm', ['exec', 'size-limit', '--json'], {
    cwd: REPOSITORY_ROOT,
    timeoutMs: HANG_GUARD_MS - 5_000,
  });
  if (ran.stdout === '') {
    throw new Error(
      `size-limit wrote no report (exit ${String(ran.code)}): ${ran.stderr.trim().slice(0, 2_000)}`,
    );
  }
  const report = JSON.parse(ran.stdout) as readonly { name: string; size?: number }[];
  return new Map(report.map((door) => [door.name, door.size]));
}

/**
 * The architecture half of the shipped-bytes question: what each door reaches.
 *
 * A ceiling is only worth carrying if a run re-measures against it, so every case here reads the
 * built `dist` a consumer installs rather than a checked-in number. The graph is measured, not
 * bundled: on Hermes every module an entry reaches is instantiated, so the closure is the device
 * cost and an upper bound for a browser bundle.
 *
 * The byte budget for every door is `size-limit`'s (`.size-limit.ts`, `pnpm size:check`), because
 * it is the standard tool for "what does a consumer's bundler ship" and it answers with the
 * bundler's own number. This file keeps the questions that number cannot answer: the module set a
 * door reaches, the YAML parser staying out of the JSON compile path, and the manifest agreeing
 * with what shipped. The two halves are held together below: a door that is not bundled-budgeted
 * must be in the size-limit config, and a door with a graph ceiling must have been re-measured.
 */

/**
 * A hang guard for the two operations that measure shipped bytes, never a latency budget.
 *
 * `measureBudgets` walks and measures every module all four built entries reach: O(build
 * output), not O(fixture). It used to run at module scope, where neither `testTimeout` nor
 * `hookTimeout` bounds it; the hook is where a ceiling can name the operation. The live seed case
 * spawns `size-limit`, which bundles and gzips all 26 doors inside a runner that is also executing
 * the rest of the suite, so it takes the same named ceiling rather than the 5s default: a slow
 * runner must read as a slow runner, not as a stale seed.
 */
const HANG_GUARD_MS = 60_000;

let measured: readonly MeasuredEntry[];
beforeAll(async () => {
  measured = await measureBudgets();
}, HANG_GUARD_MS);

/** The doors `size-limit` budgets, as repository-relative paths. */
const BUDGETED_PATHS: ReadonlySet<string> = new Set(
  sizeLimitChecks.flatMap((check) =>
    check.path === undefined ? [] : Array.isArray(check.path) ? check.path : [check.path],
  ),
);

/** The repository-relative module a door names. */
function doorPath(entry: MeasuredEntry): string {
  return path.posix.join('packages', entry.budget.package, entry.budget.module);
}

describe('published entry graph', () => {
  it('holds every graph ceiling this tool still owns', () => {
    // Only the Node bin has one: a bundler cannot measure it, so its measured closure is pinned
    // here. The failure arm states the current value, the ceiling and the overage.
    expect(budgetProblems(measured)).toEqual([]);
  });

  it('budgets every door this tool does not ceiling in the size-limit config', () => {
    // One authority for the byte budget and one for the graph. A door that is neither is a door
    // nobody pays attention to; a door that is both would drift as two numbers.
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

    // Forward direction: every published code door (including runtime/testing, axiom, and native)
    // is measured in ENTRY_BUDGETS and budgeted by either a graph ceiling or size-limit.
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

    // Reverse direction: every budgeted door in `.size-limit.ts` exists in a published export map
    // (or is one of the explicit single-name entries), and every budgeted JS entry is measured.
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

    // Every measured entry in ENTRY_BUDGETS is either a published code door or a single-name entry.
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

  it('anchors every ceiling it still holds to a measured value within the 3% headroom policy', () => {
    // The policy is 3% headroom. A ceiling far above the measurement would pass today and hide a
    // real regression tomorrow, so the gap is bounded to the stated 3% policy here.
    const ceilinged = measured.filter(
      (entry) => entry.budget.ceilingRaw !== undefined && entry.budget.ceilingGzip !== undefined,
    );
    expect(ceilinged.length).toBeGreaterThan(0);
    for (const entry of ceilinged) {
      const ceilingRaw = entry.budget.ceilingRaw ?? 0;
      const ceilingGzip = entry.budget.ceilingGzip ?? 0;
      const rawSlack = Math.max(1024, Math.ceil(entry.raw * 0.03));
      const gzipSlack = Math.max(1024, Math.ceil(entry.gzip * 0.03));
      expect(ceilingRaw - entry.raw).toBeLessThanOrEqual(rawSlack);
      expect(ceilingGzip - entry.gzip).toBeLessThanOrEqual(gzipSlack);
    }
  });

  it('derives every .size-limit.ts ceiling from its recorded measuredBytes seed at +3% headroom', () => {
    expect(SIZE_SEED_BASE).toMatch(/^[0-9a-f]{7,40}$/u);
    expect(SIZE_SEED_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(SIZE_DOOR_SEEDS).toHaveLength(sizeLimitChecks.length);
    for (const seed of SIZE_DOOR_SEEDS) {
      expect(seed.measuredBytes, `${seed.name} measuredBytes`).toBeGreaterThan(0);
      expect(
        seed.limitKb,
        `${seed.name} limitKb must equal measuredBytes * 1.03 rounded up to 0.1 kB`,
      ).toBe(limitKbFor(seed.measuredBytes));
    }
  });

  it(
    'records a seed within 1% of what the door measures live',
    async () => {
      // A stale seed and its derived ceiling are self-consistent, so the derivation case above
      // cannot catch one; this case can. A seed that has drifted from the built `dist` past 1%
      // has spent the 3% tripwire on work its measurement never saw, so the policy in
      // `.size-limit.ts` applies: re-measure, update `measuredBytes` and `limitKb`, and state the
      // reason in the re-seed history.
      const live = await liveDoorBytes();
      expect(live).toHaveLength(SIZE_DOOR_SEEDS.length);
      for (const seed of SIZE_DOOR_SEEDS) {
        const measured = live.get(seed.name);
        expect(measured, `${seed.name} is missing from the size-limit report`).toBeDefined();
        expect(
          measured,
          `${seed.name} measuredBytes ${seed.measuredBytes} is stale against the live ${measured} B; re-measure per the policy in .size-limit.ts`,
        ).toBeGreaterThanOrEqual(Math.round(seed.measuredBytes * 0.99));
        expect(
          measured,
          `${seed.name} live ${measured} B exceeds the seed band (measuredBytes ${seed.measuredBytes}); re-measure per the policy in .size-limit.ts`,
        ).toBeLessThanOrEqual(Math.round(seed.measuredBytes * 1.01));
      }
    },
    HANG_GUARD_MS,
  );
});

describe('shipped dependency graph', () => {
  it('declares every module a shipped file imports, and imports every dependency it declares', async () => {
    expect(await allDependencyProblems()).toEqual([]);
  });

  it('keeps the YAML parser out of the JSON compile graph', async () => {
    // The public door still exports `compileYaml`; the parser it needs lives in `compile-yaml.js`
    // so a caller that imports `compile` alone never instantiates it. A fold back into
    // `compile.ts` would show up here before it showed up in a consumer's bundle.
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
