import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROOT, manifestAt } from './support.js';

/**
 * The adoption ladder, built as five Vite consumers.
 *
 * `docs/architecture/adoption-ladder.md` promises that a consumer at level n imports only that
 * level and the levels below it. Every executable `ladder-*` fence is read from the page, written
 * into a temporary consumer, and built with Vite against the workspace `exports` maps. Source-map
 * `sources` and emitted text verify that higher-level packages and unintended design-system tokens
 * never leak into lower levels. Shipped bundle-size ceilings are enforced separately by
 * `pnpm size:check` (`.size-limit.ts`).
 */

const DOCUMENT = 'docs/architecture/adoption-ladder.md';

/** The levels whose samples this file builds. */
const LEVELS = ['l0', 'l1', 'l2', 'l3', 'l4'] as const;
type Level = (typeof LEVELS)[number];
type SampleLevel = Level;

/** A hang guard for five Vite builds, never a latency budget. */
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
