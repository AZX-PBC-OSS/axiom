import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROOT, manifestAt } from './support.js';

/**
 * The adoption ladder, built as five consumers.
 *
 * `docs/architecture/adoption-ladder.md` makes one promise: a consumer at level n imports that
 * level and the levels below it, installs only those packages, and ships only their code. This
 * gate is that promise executed. Every sample is read from the page — the page and the gate cannot
 * drift — written into a temporary consumer, and built with Vite against the workspace packages
 * resolved through their `exports` maps, exactly as a host would resolve them.
 *
 * The emitted JavaScript and its source map are the assembly record. A package name in minified
 * bytes would be a lucky string, not evidence; a source-map `sources` entry names the module that
 * went in, so presence and absence are read there. Every file is also searched as text, because a
 * leaked specifier or a `--ax-` token is a byte a bundler shipped whatever the map says.
 *
 * A ceiling is only worth carrying when a run re-measures it, so each bundle's minified byte count
 * is compared with `ladder-baseline.json` and a level that grows by more than 10% fails. The
 * baseline is seeded deliberately with `AXIOM_LADDER_BASELINE=write`; a missing row is a failure,
 * never a silent pass.
 *
 * The 0.0.1 baseline was re-seeded five times, each deliberately recorded below.
 *
 * 1. The runtime gained the submission authority surface (signature verification, held values, the
 *    dataset allow-list) and the ten new expression built-ins: L0 grew 16.8%, L1-L4 under 4%.
 * 2. The compiler gained the compile-time value analysis: constant folding, the interval domain,
 *    capture-avoiding substitution of pure computed fields, the closed-option, table, step and
 *    rule reference checks, and the late-bound domain codes. L1 grew 14.9% to 595.3 KiB, which is
 *    the pass itself; L2-L4 moved under 1.5%. L0 *shrank* 9.2% to 314.1 KiB because the same work
 *    removed duplicated derivations from the runtime (`wireEquals`, the second value-domain
 *    readers, `SET_MEMBER_PRIMITIVES`).
 * 3. The configurator surface landed after the first release: the compiler gained a `validate`
 *    rule's alternatives, a declared option's availability, reason and alternatives, the member
 *    pass that carries them, and the field-expression walk the submission door and the dataset
 *    pins share. L1 grew 10.3% to 656.5 KiB, which is that pass; L0, L2, L3 and L4 moved under
 *    2.6%.
 * 4. The configurator's runtime half and the locale work landed after that seed: option
 *    availability decided once per record, the access-filtered alternatives, propose with its
 *    candidate delta, access-relative readiness on the delivery projection, the nine copy
 *    catalogues with their country and date tables, and the date and time pickers that read
 *    them. L0 322.1 to 356.4 KiB, L1 656.5 to 666.5, L2 591.7 to 660.7, L4 591.7 to 660.6, and
 *    L3 905.2 to 1148.9, which is the two levels below it plus the reference renderer that
 *    carries the locale tables. The same movement is recorded per door in `.size-limit.ts`, where
 *    `web-root` and `react-root` were re-seeded as each landed.
 * 5. Final pre-release re-seed measured on the 0.0.1 release tree (commit `7f46668`, 2026-11-27)
 *    after all 0.0.1 hardening and adoption fixes landed (all levels within +3.9% of seed #4):
 *    L0 379,173 bytes (370.3 KiB), L1 700,076 bytes (683.7 KiB), L2 702,826 bytes (686.4 KiB),
 *    L3 1,218,942 bytes (1190.4 KiB), and L4 702,775 bytes (686.3 KiB).
 *
 * A future growth over 10% from these numbers is a regression rather than a feature.
 *
 * L3 is the published reference web renderer, `@azx-pbc/axiom-web`. Its sample is a consumer
 * that imports the renderer, the bindings and the runtime and paints a form; the build proves the
 * renderer carries no build-time package. The L4 *batteries* claim remains pending while the meta
 * package is runtime plus bindings only, but the L4 composition itself is asserted, because the
 * package exists and must never grow a build-time dependency while it waits.
 */

const DOCUMENT = 'docs/architecture/adoption-ladder.md';
const BASELINE = 'test/packaging/ladder-baseline.json';
const BASELINE_ABSOLUTE = path.join(ROOT, BASELINE);
const WRITE_BASELINE = process.env['AXIOM_LADDER_BASELINE'] === 'write';

/** The levels whose samples this file builds, plus the pending L3 the page documents. */
const LEVELS = ['l0', 'l1', 'l2', 'l3', 'l4'] as const;
type Level = (typeof LEVELS)[number];
type SampleLevel = Level | 'l3';

/** A hang guard for four Vite builds, never a latency budget. */
const BUILD_GUARD_MS = 180_000;

/** One compile-checked sample, as the page states it. */
interface Sample {
  readonly level: SampleLevel;
  readonly extension: 'ts' | 'tsx';
  readonly source: string;
}

/** One level's emitted bundle, read as the assembly record and as bytes. */
interface Measured {
  readonly level: SampleLevel;
  readonly bytes: number;
  readonly files: readonly string[];
  /** Every module the source maps record. */
  readonly sources: readonly string[];
  /** Every emitted non-map file, plus every map, concatenated for a byte search. */
  readonly text: string;
}

/** The baseline a level's size is held to. */
interface Baseline {
  readonly maxGrowthPercent: number;
  readonly levels: Readonly<Record<string, number>>;
}

/** The fences this page marks as executable; a language fence without a level is prose. */
const LADDER_FENCE = /```(ts|tsx) ladder-(l[0-4])\n([\s\S]*?)```/g;

function isLevel(value: string): value is SampleLevel {
  return value === 'l0' || value === 'l1' || value === 'l2' || value === 'l3' || value === 'l4';
}

/** Every `ladder-*` fence the page carries, keyed by level. */
function samplesFromDocument(): ReadonlyMap<SampleLevel, Sample> {
  const text = readFileSync(path.join(ROOT, DOCUMENT), 'utf8');
  const samples = new Map<SampleLevel, Sample>();
  for (const match of text.matchAll(LADDER_FENCE)) {
    const [, extension, level, source] = match;
    if (extension === undefined || level === undefined || source === undefined) continue;
    if (!isLevel(level)) continue;
    if (samples.has(level)) throw new Error(`${DOCUMENT} declares ${level} more than once`);
    if (extension !== 'ts' && extension !== 'tsx') continue;
    samples.set(level, { level, extension, source });
  }
  return samples;
}

/** The module names a source map records, without trusting a minifier's formatting. */
function mapSources(mapText: string): readonly string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(mapText);
  } catch {
    throw new Error('a Vite build emitted a source map that is not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('a Vite build emitted a source map that is not an object');
  }
  const sources = (parsed as Readonly<Record<string, unknown>>)['sources'];
  if (!Array.isArray(sources)) {
    throw new Error('a Vite build emitted a source map with no `sources` list');
  }
  return sources.flatMap((source) => (typeof source === 'string' ? [source] : []));
}

/** Every file under one directory, recursively. */
function filesUnder(directory: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(file));
    else found.push(file);
  }
  return found.sort();
}

/** One level's bundle: built, then read as bytes and as an assembly record. */
async function measure(directory: string, sample: Sample): Promise<Measured> {
  const entry = path.join(directory, `entry-${sample.level}.${sample.extension}`);
  const outDir = path.join(directory, `out-${sample.level}`);
  writeFileSync(entry, sample.source, 'utf8');

  await build({
    configFile: false,
    root: directory,
    logLevel: 'silent',
    esbuild: { jsx: 'automatic' },
    build: {
      outDir,
      emptyOutDir: true,
      minify: true,
      sourcemap: true,
      target: 'es2024',
      lib: { entry, formats: ['es'], fileName: 'bundle' },
    },
  });

  const files = filesUnder(outDir);
  const scripts = files.filter((file) => file.endsWith('.js') && !file.endsWith('.map'));
  const maps = files.filter((file) => file.endsWith('.map'));
  if (scripts.length === 0) throw new Error(`the ${sample.level} build emitted no JavaScript`);

  const sources = maps.flatMap((file) => mapSources(readFileSync(file, 'utf8')));
  const text = files.map((file) => readFileSync(file, 'utf8')).join('\n');
  const bytes = scripts.reduce((total, file) => total + Buffer.byteLength(readFileSync(file)), 0);
  return { level: sample.level, bytes, files, sources, text };
}

/** Whether a module, package directory or literal appears anywhere in one level's output. */
function mentions(measured: Measured, needle: string): boolean {
  return (
    measured.sources.some((source) => source.includes(needle)) || measured.text.includes(needle)
  );
}

/** Every needle one level's output carries, with the evidence that carried it. */
function leaks(measured: Measured, forbidden: readonly string[]): readonly string[] {
  const found: string[] = [];
  for (const needle of forbidden) {
    if (measured.sources.some((source) => source.includes(needle))) {
      found.push(`${needle} (source map)`);
    } else if (measured.text.includes(needle)) {
      found.push(`${needle} (emitted bytes)`);
    }
  }
  return found;
}

/** Every needle one level's output must carry, none of which may be missing. */
function missing(measured: Measured, required: readonly string[]): readonly string[] {
  return required.filter((needle) => !mentions(measured, needle));
}

/**
 * The modules a consumer at one level may not ship.
 *
 * Each entry is a package path and, where it differs, the pnpm store spelling the source map uses.
 * The list is closed on purpose: a level that acquires a new dependency must name it in the
 * sample's allow-list, so an unreviewed package cannot arrive as a transitive detail.
 */
const FORBIDDEN: Readonly<Record<Level, readonly string[]>> = {
  l0: [
    '@azx-pbc/axiom-react',
    'packages/react/',
    '.pnpm/react@',
    'node_modules/react/',
    'react-dom',
    'react/jsx-runtime',
    '@azx-pbc/axiom-compiler',
    'packages/compiler/',
    '@azx-pbc/axiom-builder',
    'packages/builder/',
    '@azx-pbc/axiom-form-builder',
    'packages/form-builder/',
    '@azx-pbc/axiom-ui',
    'packages/ui/',
    '@azx-pbc/axiom-web',
    'packages/web/',
    'packages/axiom/',
    '@radix-ui/',
    '.pnpm/@radix-ui',
    'lucide-react',
    'lucide',
    '--ax-',
    '--ui-',
  ],
  l1: [
    '@azx-pbc/axiom-react',
    'packages/react/',
    '.pnpm/react@',
    'node_modules/react/',
    'react-dom',
    'react/jsx-runtime',
    '@azx-pbc/axiom-builder',
    'packages/builder/',
    '@azx-pbc/axiom-form-builder',
    'packages/form-builder/',
    '@azx-pbc/axiom-ui',
    'packages/ui/',
    '@azx-pbc/axiom-web',
    'packages/web/',
    'packages/axiom/',
    '@radix-ui/',
    '.pnpm/@radix-ui',
    'lucide',
    '--ax-',
    '--ui-',
  ],
  l2: [
    '@azx-pbc/axiom-compiler',
    'packages/compiler/',
    '@azx-pbc/axiom-builder',
    'packages/builder/',
    '@azx-pbc/axiom-form-builder',
    'packages/form-builder/',
    '@azx-pbc/axiom-ui',
    'packages/ui/',
    '@azx-pbc/axiom-web',
    'packages/web/',
    'packages/axiom/',
    '@radix-ui/',
    '.pnpm/@radix-ui',
    'lucide-react',
    'lucide',
    '--ax-',
    '--ui-',
  ],
  l3: [
    '@azx-pbc/axiom-compiler',
    'packages/compiler/',
    '@azx-pbc/axiom-builder',
    'packages/builder/',
    '@azx-pbc/axiom-form-builder',
    'packages/form-builder/',
    'packages/axiom/',
    '@radix-ui/',
    '.pnpm/@radix-ui',
    'lucide-react',
    'lucide',
    '@mantine/',
  ],
  l4: [
    '@azx-pbc/axiom-compiler',
    'packages/compiler/',
    '@azx-pbc/axiom-builder',
    'packages/builder/',
    '@azx-pbc/axiom-form-builder',
    'packages/form-builder/',
    '@radix-ui/',
    '.pnpm/@radix-ui',
    'lucide-react',
    'lucide',
  ],
};

/** What each level must carry, as the assembly record names it. */
const REQUIRED: Readonly<Record<Level, readonly string[]>> = {
  l0: ['packages/runtime/'],
  l1: ['packages/compiler/', 'packages/runtime/'],
  l2: ['packages/react/', 'packages/runtime/'],
  l3: ['packages/web/', 'packages/react/', 'packages/runtime/'],
  l4: ['packages/react/', 'packages/runtime/'],
};

let samples: ReadonlyMap<SampleLevel, Sample>;
let workspace: string | undefined;
let measured: ReadonlyMap<Level, Measured>;

beforeAll(async () => {
  samples = samplesFromDocument();
  for (const level of LEVELS) {
    if (!samples.has(level)) {
      throw new Error(`${DOCUMENT} declares no \`\`\`ts/tsx ladder-${level} fence to build`);
    }
  }

  // The consumer lives inside the workspace root so a bare specifier resolves through the same
  // symlinks and `exports` maps a host's package manager creates. It is removed after the file.
  workspace = mkdtempSync(path.join(ROOT, '.ladder-'));
  const directory = workspace;
  const results = new Map<Level, Measured>();
  for (const level of LEVELS) {
    const sample = samples.get(level);
    if (sample === undefined) throw new Error(`missing sample ${level}`);
    results.set(level, await measure(directory, sample));
  }
  measured = results;

  const sizes = LEVELS.map(
    (level) =>
      `${level}: ${String(results.get(level)?.bytes ?? 0)} bytes (${((results.get(level)?.bytes ?? 0) / 1024).toFixed(1)} KiB)`,
  );
  console.log(`adoption ladder bundle sizes\n  ${sizes.join('\n  ')}`);
}, BUILD_GUARD_MS);

afterAll(() => {
  if (workspace !== undefined) rmSync(workspace, { recursive: true, force: true });
});

/** One level's measured bundle, or a failure naming the build rather than a bare undefined. */
function at(level: Level): Measured {
  const found = measured.get(level);
  if (found === undefined) throw new Error(`the ${level} bundle was not measured`);
  return found;
}

function baseline(): Baseline {
  if (!existsSync(BASELINE_ABSOLUTE)) {
    throw new Error(
      `${BASELINE} is missing; seed it with AXIOM_LADDER_BASELINE=write pnpm exec vitest run test/packaging/ladder.test.ts`,
    );
  }
  const parsed: unknown = JSON.parse(readFileSync(BASELINE_ABSOLUTE, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${BASELINE} is not an object`);
  }
  const record = parsed as Readonly<Record<string, unknown>>;
  const maxGrowthPercent = record['maxGrowthPercent'];
  const levels = record['levels'];
  if (typeof maxGrowthPercent !== 'number' || typeof levels !== 'object' || levels === null) {
    throw new Error(`${BASELINE} must state maxGrowthPercent and levels`);
  }
  const values: Record<string, number> = {};
  for (const [level, value] of Object.entries(levels as Readonly<Record<string, unknown>>)) {
    if (typeof value !== 'number') throw new Error(`${BASELINE}: ${level} is not a byte count`);
    values[level] = value;
  }
  return { maxGrowthPercent, levels: values };
}

/** The baseline file this run would write, with one row per measured level. */
function measuredBaseline(): Baseline {
  const levels: Record<string, number> = {};
  for (const level of LEVELS) levels[level] = at(level).bytes;
  return { maxGrowthPercent: 10, levels };
}

describe('the samples on the page compile as consumers', () => {
  it('builds every documented level with Vite and records its size and assembly', () => {
    for (const level of LEVELS) {
      const bundle = at(level);
      expect(bundle.files.length).toBeGreaterThan(0);
      expect(bundle.sources.length).toBeGreaterThan(0);
      expect(bundle.bytes).toBeGreaterThan(0);
    }
  });

  it('names each level’s dependencies in the manifest it ships, and no higher level', () => {
    const workspaceDependencies = (directory: string): readonly string[] => {
      const manifest = manifestAt(`packages/${directory}/package.json`);
      return [
        ...Object.keys(manifest.dependencies ?? {}),
        ...Object.keys(manifest.peerDependencies ?? {}),
      ]
        .filter((name) => name.startsWith('@azx-pbc/'))
        .sort();
    };

    // The engine is the floor: it declares no workspace package at all.
    expect(workspaceDependencies('runtime')).toEqual([]);
    // The build-time compiler and the headless bindings each stand on the runtime alone.
    expect(workspaceDependencies('compiler')).toEqual(['@azx-pbc/axiom-runtime']);
    expect(workspaceDependencies('react')).toEqual(['@azx-pbc/axiom-runtime']);
    // The batteries compose exactly the two levels below it, and never the compiler.
    expect(workspaceDependencies('axiom')).toEqual([
      '@azx-pbc/axiom-react',
      '@azx-pbc/axiom-runtime',
    ]);
  });
});

describe('level 0: the engine alone', () => {
  it('ships the runtime and nothing above it', () => {
    const bundle = at('l0');
    expect(leaks(bundle, FORBIDDEN.l0)).toEqual([]);
    expect(missing(bundle, REQUIRED.l0)).toEqual([]);
  });
});

describe('level 1: compile at build time', () => {
  it('ships the compiler and the runtime, and no React or design system', () => {
    const bundle = at('l1');
    expect(leaks(bundle, FORBIDDEN.l1)).toEqual([]);
    expect(missing(bundle, REQUIRED.l1)).toEqual([]);
  });
});

describe('level 2: the headless bindings', () => {
  it('ships the bindings and the runtime, with no build-time package, UI or token text', () => {
    const bundle = at('l2');
    expect(leaks(bundle, FORBIDDEN.l2)).toEqual([]);
    expect(missing(bundle, REQUIRED.l2)).toEqual([]);
  });
});

describe('level 3: default components', () => {
  it('ships the reference renderer and the levels below it, and no build-time package', () => {
    const bundle = at('l3');
    expect(leaks(bundle, FORBIDDEN.l3)).toEqual([]);
    expect(missing(bundle, REQUIRED.l3)).toEqual([]);
  });
});

describe('level 4: the batteries-included composition', () => {
  it('ships the bindings and the runtime, and never the compiler or the authoring packages', () => {
    const bundle = at('l4');
    expect(leaks(bundle, FORBIDDEN.l4)).toEqual([]);
    expect(missing(bundle, REQUIRED.l4)).toEqual([]);
  });

  it('is pending the default components: the meta package is runtime plus bindings until it re-exports them', () => {
    const bundle = at('l4');
    const shipsDefaultComponents = mentions(bundle, 'packages/web/');
    if (shipsDefaultComponents) {
      expect(missing(bundle, ['packages/web/'])).toEqual([]);
      return;
    }
    console.warn(
      'L4 batteries pending: packages/axiom is runtime plus bindings only until it re-exports the default components and their --ax- token sheet; the default Form and copy catalogue cannot be asserted before the meta package composes them',
    );
    expect(shipsDefaultComponents).toBe(false);
  });
});

describe('the bundle size ceiling', () => {
  it('records every level within 10% of its checked-in baseline, and prints the gap', () => {
    if (WRITE_BASELINE) {
      const next = measuredBaseline();
      writeFileSync(BASELINE_ABSOLUTE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    }

    const checked = baseline();
    const problems: string[] = [];
    for (const level of LEVELS) {
      const current = at(level);
      const previous = checked.levels[level];
      if (previous === undefined) {
        problems.push(`${level}: ${BASELINE} has no row; seed it with AXIOM_LADDER_BASELINE=write`);
        continue;
      }
      const allowed = Math.floor(previous * (1 + checked.maxGrowthPercent / 100));
      if (current.bytes <= allowed) continue;
      const growth = ((current.bytes - previous) / previous) * 100;
      problems.push(
        `${level}: ${String(current.bytes)} bytes against a ${String(previous)}-byte baseline (+${growth.toFixed(1)}%), over the ${String(checked.maxGrowthPercent)}% ceiling (${String(allowed)} bytes)`,
      );
    }
    expect(problems).toEqual([]);
  });
});
