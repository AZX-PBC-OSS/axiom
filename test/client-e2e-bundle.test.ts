import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { canonicalizeRestricted, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { buildClientReplay, CLIENT_BUNDLE_PATH } from '../tools/build-client-e2e.js';
import type { ClientBundleBuild } from '../tools/build-client-e2e.js';

/**
 * The device lane's Node leg.
 *
 * `tools/hermes-ci.sh` runs the same bundle on Hermes V1 in CI; this test runs it here, on Node,
 * and compares each printed report with the fixture's committed vector. Hermes being
 * source-built and Linux-only is the one surface this host cannot execute — the bundle, the
 * admission gate and the evaluator are the same bytes the CI lane compiles to `.hbc`.
 *
 * The fixture order is read from one list rather than from the app's module, so this test
 * asserts what the device prints and not a second copy of the app's wiring.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const FIXTURES = [
  'signup',
  'scheduling',
  'home-inspection',
  'request-info',
  'laptop',
  'car',
  'home-upgrade',
  'access-handover',
  'barcode-entry',
] as const;

async function expectedLines(): Promise<readonly string[]> {
  const lines: string[] = [];
  for (const name of FIXTURES) {
    const source = parseRestrictedJson(
      await readFile(
        path.join(repoRoot, 'spec/corpus/business-process', name, 'vector.json'),
        'utf8',
      ),
    );
    if (typeof source !== 'object' || source === null) {
      throw new Error(`${name}/vector.json is not an object`);
    }
    const expectedReport = (source as { readonly expectedReport?: unknown }).expectedReport;
    if (typeof expectedReport !== 'object' || expectedReport === null) {
      throw new Error(`${name}/vector.json declares no expectedReport`);
    }
    lines.push(`${name} ${canonicalizeRestricted(expectedReport)}`);
  }
  return lines;
}

/**
 * A hang guard for the one tsdown build, never a latency budget.
 *
 * The bundle is built once for all three cases: rebuilding it per case would rewrite the same
 * fixed `dist/client-e2e.js` three times and could race the Hermes lane, which reads that path.
 */
const HANG_GUARD_MS = 120_000;

/** The one build every case reads; a `dist` path shared with `tools/hermes-ci.sh`. */
let built: ClientBundleBuild;

beforeAll(async () => {
  built = await buildClientReplay(repoRoot);
}, HANG_GUARD_MS);

describe('the client replay bundle', () => {
  it('is compiler-free and prints the committed report for every fixture', async () => {
    expect(built.bundlePath).toBe(path.join(repoRoot, CLIENT_BUNDLE_PATH));

    const run = spawnSync(process.execPath, [built.bundlePath], { encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trimEnd().split('\n')).toEqual(await expectedLines());
  });

  it('carries no compiler module and no reference the target cannot serve', async () => {
    const text = await readFile(built.bundlePath, 'utf8');
    expect(text.includes('@azx-pbc/axiom-compiler')).toBe(false);
    expect(text.includes('packages/compiler/')).toBe(false);
    expect(text.includes('EXPR_SOURCE_NOT_COMPILED')).toBe(false);
  });

  it('carries only the runtime, its declared dependencies, the replay and the fixtures', async () => {
    const text = await readFile(built.bundlePath, 'utf8');
    // tsdown labels each inlined module with its path, so the labels are the bundle's graph:
    // a dependency inlined without being named here is a module this lane would run.
    const modules = [...text.matchAll(/^\/\/ (\S+)$/gm)].map((match) => match[1] ?? '');
    const allowed = [
      'packages/runtime/dist/',
      'node_modules/.pnpm/decimal.js@',
      'node_modules/.pnpm/@noble+hashes@',
      // The bundler's own inline helpers: a namespace import (`import * as`) is built with
      // `__exportAll`, which is code the bundle carries, not a module it loads.
      '\\0rolldown/runtime.js',
      // The application's own admission gate and evaluator, bundled as they are, and the
      // replay module that drives them: the lane executes the code the device runs.
      'examples/mobile-rn-expo/src/',
      'examples/mobile-rn-expo/e2e/',
      // The committed fixtures, inlined as the modules Metro ships.
      'spec/corpus/business-process/',
      'dist/client-e2e-entry.ts',
    ];
    const unexpected = modules.filter(
      (module) => !allowed.some((prefix) => module.startsWith(prefix)),
    );

    expect(unexpected).toEqual([]);
    expect(modules.some((module) => module.startsWith('packages/runtime/dist/'))).toBe(true);
    expect(modules.some((module) => module.startsWith('examples/mobile-rn-expo/e2e/'))).toBe(true);
  });
});
