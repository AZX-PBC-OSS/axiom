import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AXIOM_VERSION } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { readReleasePackages, releaseProblems } from '../../tools/release-preflight.js';

/**
 * The published packages are one release: one version, one licence, one Node floor.
 *
 * The assertions read the files that own each fact — the package manifests, the root manifest, the
 * release-please manifest and its config — rather than restating them. The lockstep is proved in
 * both directions: every manifest equals the one `AXIOM_VERSION` the runtime reports, and the
 * release preflight refuses a planted bump that landed on one package alone.
 *
 * `git grep` is not the proof: it finds text, not the agreement between a version, the file
 * release-please updates and the constant the runtime reads. These assertions name the shared
 * source and the lockstep script the release lane runs.
 */

const ROOT = path.resolve(import.meta.dirname, '../..');
const DIRECTORIES = [
  'runtime',
  'compiler',
  'react',
  'web',
  'native',
  'builder',
  'form-builder',
  'axiom',
] as const;

interface Manifest {
  readonly version?: string;
  readonly license?: string;
  readonly engines?: { readonly node?: string };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8');
}

function readJson(relative: string): unknown {
  return JSON.parse(readText(relative));
}

function manifest(relative: string): Manifest {
  const parsed = readJson(relative);
  if (!isRecord(parsed)) throw new Error(`${relative} is not an object`);
  return parsed;
}

describe('the published packages form one release', () => {
  it('state the one version the runtime reports', () => {
    const versions = DIRECTORIES.map(
      (directory) => manifest(`packages/${directory}/package.json`).version,
    );
    expect(new Set(versions)).toEqual(new Set([AXIOM_VERSION]));
    expect(manifest('package.json').version).toBe(AXIOM_VERSION);

    const releasePlease = readJson('.release-please-manifest.json');
    expect(isRecord(releasePlease) && releasePlease['.']).toBe(AXIOM_VERSION);
  });

  it('state one licence, and ship the root licence text', () => {
    const licences = DIRECTORIES.map(
      (directory) => manifest(`packages/${directory}/package.json`).license,
    );
    expect(new Set(licences)).toEqual(new Set(['MIT']));
    expect(manifest('package.json').license).toBe('MIT');

    const rootLicence = readText('LICENSE');
    for (const directory of DIRECTORIES) {
      expect(readText(`packages/${directory}/LICENSE`), directory).toBe(rootLicence);
    }
  });

  it('state one Node floor', () => {
    const floors = DIRECTORIES.map(
      (directory) => manifest(`packages/${directory}/package.json`).engines?.node,
    );
    expect(new Set(floors)).toEqual(new Set(['>=24']));
  });

  it('bump on one package only through the release-please file list that names all of them', () => {
    const config = readJson('release-please-config.json');
    if (!isRecord(config)) {
      throw new Error('release-please-config.json is not an object');
    }
    const packages = config['packages'];
    if (!isRecord(packages)) {
      throw new Error('release-please-config.json states no packages');
    }
    const root = packages['.'];
    if (!isRecord(root) || !Array.isArray(root['extra-files'])) {
      throw new Error('release-please-config.json states no extra-files for the root package');
    }
    const extraFiles: readonly unknown[] = root['extra-files'];
    const jsonPaths = extraFiles.flatMap((entry) =>
      isRecord(entry) && entry['type'] === 'json' && typeof entry['path'] === 'string'
        ? [`${entry['path']}#${String(entry['jsonpath'])}`]
        : [],
    );
    expect(jsonPaths.sort()).toEqual(
      DIRECTORIES.map((directory) => `packages/${directory}/package.json#$.version`).sort(),
    );
    // The runtime's `AXIOM_VERSION` is the shared source the compiler stamps and the receipt
    // compares; release-please must update it in the same PR, via its generic marker.
    expect(
      extraFiles.some(
        (entry) =>
          isRecord(entry) &&
          entry['type'] === 'generic' &&
          entry['path'] === 'packages/runtime/src/version.ts',
      ),
    ).toBe(true);
    const versionSource = readText('packages/runtime/src/version.ts');
    expect(versionSource).toContain('x-release-please-version');
    expect(versionSource).toContain(`AXIOM_VERSION = '${AXIOM_VERSION}'`);
  });

  it('refuses a release whose bump landed on one package alone', () => {
    const packages = readReleasePackages(ROOT);
    expect(packages.map((entry) => entry.version)).toEqual(DIRECTORIES.map(() => AXIOM_VERSION));
    const bumped = packages.map((entry) =>
      entry.directory === 'compiler' ? { ...entry, version: '9.9.9' } : entry,
    );
    const problems = releaseProblems(`v${AXIOM_VERSION}`, bumped);
    expect(problems).toContain(`packages/compiler is 9.9.9 but the tag is v${AXIOM_VERSION}`);
    expect(
      problems.some((problem) => problem.startsWith('the packages disagree on the version:')),
    ).toBe(true);
  });
});
