import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HANG_GUARD_MS, ROOT } from './support.js';

/**
 * The custom-UI example is the proof that a host can paint an Axiom form with its own library.
 *
 * A proof that lives in prose is a claim. This suite reads the example's manifest, builds the
 * page into a scratch directory the repository's `dist` never sees, and reads the bytes Vite
 * emitted. Three facts have to hold:
 *
 * 1. the manifest depends on the headless bindings and the runtime, and on no Axiom UI package,
 *    no design-system primitive and no icon set;
 * 2. the emitted JavaScript and CSS name no Radix, Lucide, form-builder or Axiom theme token;
 * 3. every `@azx-pbc/` package the module graph actually carries is `axiom-react` or
 *    `axiom-runtime`.
 *
 * The sizes are reported rather than asserted: a number that moves with Mantine's own release
 * is a measurement, not a contract. The contract is that Axiom contributes no CSS and no
 * components to it.
 */

const EXAMPLE_DIR = path.join(ROOT, 'examples/mantine');

interface ExampleManifest {
  readonly name?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

interface BundleFacts {
  readonly jsBytes: number;
  readonly cssBytes: number;
  readonly jsGzipBytes: number;
  readonly cssGzipBytes: number;
  readonly jsFiles: readonly string[];
  readonly cssFiles: readonly string[];
  readonly text: string;
}

const AXIOM_UI_PACKAGES = [
  '@azx-pbc/axiom-form-builder',
  '@azx-pbc/axiom-ui',
  '@azx-pbc/axiom-web',
  '@azx-pbc/example-shared',
] as const;

const FORBIDDEN_PACKAGES = [
  ...AXIOM_UI_PACKAGES,
  '@radix-ui/react-tabs',
  '@radix-ui/react-dropdown-menu',
  '@radix-ui/react-dialog',
  '@radix-ui/react-popover',
  '@radix-ui/react-tooltip',
  '@radix-ui/react-slot',
  'lucide-react',
] as const;

let outDir: string;
let facts: BundleFacts;
let modules: readonly string[];

beforeAll(async () => {
  outDir = mkdtempSync(path.join(tmpdir(), 'axiom-mantine-build-'));
  let modulePaths: string[] = [];
  // The JS API is called from a Vitest process whose `NODE_ENV` is `test`; the CLI sets it to
  // `production` before it loads the config. Stating it here makes the measurement the same
  // build a host ships, not a development variant the test happens to be running inside.
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  const result = await build({
    root: EXAMPLE_DIR,
    configFile: path.join(EXAMPLE_DIR, 'vite.config.ts'),
    // The JS API does not read `NODE_ENV` from the shell the way the `vite` CLI does, so the
    // production mode is stated: a dev React build would make the size a different measurement.
    mode: 'production',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true },
  }).finally(() => {
    if (previousNodeEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = previousNodeEnv;
  });
  // A single output produces one RollupOutput; the module map names every file the bundler
  // read, including a package whose only trace in the text was tree-shaken away.
  if (!Array.isArray(result) && 'output' in result) {
    modulePaths = result.output.flatMap((entry) =>
      entry.type === 'chunk' ? Object.keys(entry.modules) : [],
    );
  }
  modules = modulePaths;
  facts = readBundle(outDir);
}, HANG_GUARD_MS);

afterAll(() => {
  if (outDir !== undefined) rmSync(outDir, { recursive: true, force: true });
});

describe('the custom-UI example depends on the headless layer alone', () => {
  it('names the bindings and the runtime, and no Axiom UI, primitive or icon package', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(EXAMPLE_DIR, 'package.json'), 'utf8'),
    ) as ExampleManifest;
    const dependencies = Object.keys(manifest.dependencies ?? {});
    const declared = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
    };
    const names = Object.keys(declared);

    // The runtime dependency list is the host's shipped graph: the two headless packages must
    // be there, not merely present in the development toolchain.
    expect(dependencies).toContain('@azx-pbc/axiom-react');
    expect(dependencies).toContain('@azx-pbc/axiom-runtime');
    for (const forbidden of FORBIDDEN_PACKAGES) {
      expect(names, `${forbidden} must not be a dependency of the host`).not.toContain(forbidden);
    }
    // A Radix primitive the list above has not caught yet still fails here.
    expect(names.filter((name) => name.startsWith('@radix-ui/'))).toEqual([]);

    console.info(
      `examples/mantine dependencies: ${dependencies.join(', ')}; forbidden packages absent: ${FORBIDDEN_PACKAGES.join(', ')}`,
    );
  });

  it('builds a page whose bytes name no Axiom UI, Radix, Lucide or Axiom theme token', () => {
    expect(facts.jsFiles.length, 'the build emitted no JavaScript').toBeGreaterThan(0);
    expect(facts.cssFiles.length, 'the build emitted no CSS').toBeGreaterThan(0);

    expect(facts.text).not.toMatch(/radix/iu);
    expect(facts.text).not.toMatch(/lucide/iu);
    expect(facts.text).not.toMatch(/axiom-form-builder/u);
    // `--ax-*` is the reference renderer's design-token namespace. The Mantine page has no
    // Axiom stylesheet, so not one of its variables can be in the emitted CSS or JS.
    expect(facts.text).not.toMatch(/--ax-/u);

    console.info(
      `examples/mantine bundle: ${String(facts.jsBytes)} B JavaScript (${String(
        facts.jsGzipBytes,
      )} B gzip) across ${String(facts.jsFiles.length)} ${facts.jsFiles.length === 1 ? 'file' : 'files'}, ${String(
        facts.cssBytes,
      )} B CSS (${String(facts.cssGzipBytes)} B gzip) across ${String(facts.cssFiles.length)} ${facts.cssFiles.length === 1 ? 'file' : 'files'}`,
    );
  });

  it('carries only the two headless Axiom packages in its module graph', () => {
    const markers = new Set<string>();
    for (const match of facts.text.matchAll(/@azx-pbc\/([a-z0-9-]+)/gu)) {
      if (match[1] !== undefined) markers.add(match[1]);
    }
    // Every marker the emitted text names must be one of the headless packages. A build that
    // pulled a renderer would name it here even when the string survived minification.
    for (const marker of markers) {
      expect(['axiom-react', 'axiom-runtime']).toContain(marker);
    }

    console.info(
      `examples/mantine axiom markers: ${[...markers].sort().join(', ') || '(none kept by the minifier)'}`,
    );
    // The text scan is bounded by what the minifier kept. The module map is not: it is the
    // bundler's own list of the files it read, so a transitive import cannot hide from it.
    const packages = new Set<string>();
    for (const modulePath of modules) {
      const axiom = /(?:packages|node_modules\/@azx-pbc)\/([a-z0-9-]+)\//u.exec(modulePath);
      if (axiom?.[1] !== undefined) packages.add(axiom[1]);
    }
    expect(packages.size, 'the module map named no Axiom package').toBeGreaterThan(0);
    for (const name of packages) {
      expect(['react', 'runtime']).toContain(name);
    }
    console.info(
      `examples/mantine Axiom packages in the module graph: ${[...packages].sort().join(', ')}`,
    );
  });
});

/** The gzipped byte count of a group of emitted files, as one served payload. */
function gzipBytes(files: readonly string[]): number {
  return files.reduce((total, file) => total + gzipSync(readFileSync(file)).byteLength, 0);
}

/** Every emitted JavaScript and CSS file, its byte count, and the text they add up to. */
function readBundle(directory: string): BundleFacts {
  // The artifact is the emitted bundle, and the claim is about bytes a host ships: the text of
  // those generated files is the thing under test, not a source structure inferred from it.
  const jsFiles: string[] = [];
  const cssFiles: string[] = [];
  const texts: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.endsWith('.map')) continue;
      if (entry.endsWith('.js')) jsFiles.push(full);
      else if (entry.endsWith('.css')) cssFiles.push(full);
      else continue;
      texts.push(readFileSync(full, 'utf8'));
    }
  };
  walk(directory);
  return {
    jsBytes: jsFiles.reduce((total, file) => total + statSync(file).size, 0),
    cssBytes: cssFiles.reduce((total, file) => total + statSync(file).size, 0),
    jsGzipBytes: gzipBytes(jsFiles),
    cssGzipBytes: gzipBytes(cssFiles),
    jsFiles,
    cssFiles,
    text: texts.join('\n'),
  };
}
