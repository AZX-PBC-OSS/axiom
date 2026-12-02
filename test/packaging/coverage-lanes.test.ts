import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import config from '../../vitest.config.js';
import mobileConfig from '../../examples/mobile-rn-expo/vitest.config.mjs';

/**
 * One set of React Native modules, measured by exactly one coverage lane.
 *
 * The Native UI modules import `react-native`, whose Flow syntax only the device lane can execute
 * under its `react-native-web` alias. So the root lane excludes them and the device lane includes
 * them, and the two lists are hand-maintained in different files for different reasons. A module
 * excluded from the root lane without joining the device lane would be measured by neither, and a
 * device-only inclusion would leave the root exclusion incomplete. The sets must therefore be
 * equal, in both directions, before either lane runs.
 *
 * The comparison is a set comparison over the two configurations' own globs, expanded rather than
 * restated, so the authority stays the configuration and not a third list here.
 */

/** A native `dist` module named literally, with no remaining glob metacharacter. */
const LITERAL_NATIVE_MODULE = /^packages\/native\/dist\/([^*]+)\.js$/u;

/** The same module as one lane may spell it, behind an optional directory glob prefix. */
const ANY_PREFIX_NATIVE_MODULE = /^(?:\*\*\/)?packages\/native\/dist\/([^*]+)\.js$/u;

/**
 * The native modules the root lane excludes from coverage.
 *
 * The root exclusion list holds wide patterns too (every package's built JS, the source maps and
 * the generated tables). Only a literal `packages/native/dist/<module>.js` entry states a Native
 * UI module this contract is about, so only those are read.
 */
function rootExcludedNativeModules(): readonly string[] {
  const exclude = config.test?.coverage?.exclude ?? [];
  return exclude
    .flatMap((entry) => (Array.isArray(entry) ? entry : [entry]))
    .flatMap((entry) => {
      const module = LITERAL_NATIVE_MODULE.exec(entry)?.[1];
      return module === undefined ? [] : [module];
    })
    .sort();
}

/** Every alternative of one brace glob, so a single include states many modules. */
function expandBraces(pattern: string): readonly string[] {
  const brace = /\{([^}]*)\}/u.exec(pattern);
  if (brace === null) return [pattern];
  const head = pattern.slice(0, brace.index);
  const tail = pattern.slice(brace.index + brace[0].length);
  return (brace[1] ?? '').split(',').flatMap((part) => expandBraces(`${head}${part}${tail}`));
}

/** The native modules the device lane includes in coverage. */
function deviceIncludedNativeModules(): readonly string[] {
  const include = mobileConfig.test?.coverage?.include ?? [];
  return include
    .flatMap((entry) => expandBraces(entry))
    .flatMap((pattern) => {
      const module = ANY_PREFIX_NATIVE_MODULE.exec(pattern)?.[1];
      return module === undefined ? [] : [module];
    })
    .sort();
}

describe('the native coverage lanes', () => {
  it('excludes from the root lane exactly what the device lane measures', () => {
    const excluded = rootExcludedNativeModules();
    // An empty list would satisfy an equality assertion while measuring nothing in either lane.
    expect(excluded.length).toBeGreaterThan(0);
    expect(deviceIncludedNativeModules()).toEqual(excluded);
  });
});

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('the CI coverage job', () => {
  it('gives the unsharded test-coverage job at least 30 minutes for runner CPU variance', () => {
    // `test-coverage` runs `pnpm coverage` unsharded (workspace build, full isolated root suite,
    // and native suite with V8 instrumentation). A 20-minute ceiling cancels passing runs under
    // GitHub hosted runner CPU variance; 30 minutes preserves a hang bound with headroom.
    const ciPath = path.resolve(import.meta.dirname, '../../.github/workflows/ci.yml');
    const parsed: unknown = parseYaml(readFileSync(ciPath, 'utf8'));
    if (!isRecord(parsed) || !isRecord(parsed['jobs'])) {
      throw new Error('.github/workflows/ci.yml declares no jobs map');
    }
    const job = parsed['jobs']['test-coverage'];
    if (!isRecord(job) || !Array.isArray(job['steps'])) {
      throw new Error('.github/workflows/ci.yml declares no test-coverage job');
    }
    const runsCoverage = job['steps'].some(
      (step) =>
        isRecord(step) && typeof step['run'] === 'string' && step['run'].trim() === 'pnpm coverage',
    );
    expect(runsCoverage).toBe(true);
    expect(typeof job['timeout-minutes']).toBe('number');
    expect(job['timeout-minutes']).toBeGreaterThanOrEqual(30);
  });
});
