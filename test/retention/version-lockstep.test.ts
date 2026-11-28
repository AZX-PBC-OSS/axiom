import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AXIOM_VERSION } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * The release's version rules are facts a script can check, not prose in `versioning.md`.
 *
 * `docs/integration/versioning.md` says a release is all seven packages at one version, that
 * `AXIOM_VERSION` is the constant the compiler stamps and the runtime reports, and that a release
 * has a changelog entry. Each of those is asserted here against the file that owns it: a manifest
 * bumped alone, a constant that drifted from its manifest, or a tag with no changelog heading is a
 * red test rather than a reviewer's memory.
 */

const ROOT = path.resolve(import.meta.dirname, '../..');

/** Every published package directory; the release preflight's own list is asserted to match it. */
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

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8');
}

function readJson(relative: string): unknown {
  return JSON.parse(readText(relative));
}

function manifestVersion(relative: string): string {
  const parsed = readJson(relative);
  if (!isRecord(parsed) || typeof parsed['version'] !== 'string') {
    throw new Error(`${relative} states no version`);
  }
  return parsed['version'];
}

describe('the release version is one number in every place that states it', () => {
  it('states one version across the seven manifests, the root manifest and release-please', () => {
    const versions = DIRECTORIES.map((directory) =>
      manifestVersion(`packages/${directory}/package.json`),
    );
    expect(new Set(versions)).toEqual(new Set([AXIOM_VERSION]));
    expect(manifestVersion('package.json')).toBe(AXIOM_VERSION);

    const releasePlease = readJson('.release-please-manifest.json');
    expect(isRecord(releasePlease) && releasePlease['.']).toBe(AXIOM_VERSION);
  });

  it('keeps AXIOM_VERSION a literal the release tooling can rewrite', () => {
    // release-please updates the constant through its generic marker, so the marker and the value
    // are both required: losing either makes the next release publish a runtime that reports a
    // version its own manifest does not carry.
    const source = readText('packages/runtime/src/version.ts');
    expect(source).toContain(`AXIOM_VERSION = '${AXIOM_VERSION}'`);
    expect(source).toContain('x-release-please-version');
  });

  it('names all seven packages in the release-please file list, so no bump lands alone', () => {
    const config = readJson('release-please-config.json');
    if (!isRecord(config) || !isRecord(config['packages']) || !isRecord(config['packages']['.'])) {
      throw new Error('release-please-config.json states no root package');
    }
    const root = config['packages']['.'];
    if (!isRecord(root) || !Array.isArray(root['extra-files'])) {
      throw new Error('release-please-config.json states no extra-files');
    }
    const files = root['extra-files'].flatMap((entry) =>
      isRecord(entry) && entry['type'] === 'json' && typeof entry['path'] === 'string'
        ? [entry['path']]
        : [],
    );
    expect([...files].sort()).toEqual(
      DIRECTORIES.map((directory) => `packages/${directory}/package.json`).sort(),
    );
  });
});

describe('the changelog names the version this checkout would release', () => {
  it('has a heading for AXIOM_VERSION, not a heading for some earlier release', () => {
    const changelog = readText('CHANGELOG.md');
    // The heading shape release-please writes: `## <version> — <date>`. The date is not asserted;
    // a release date is a calendar fact, and pinning it here would fail every later release.
    const heading = new RegExp(
      `^## ${AXIOM_VERSION.replaceAll('.', '\\.')} — \\d{4}-\\d{2}-\\d{2}$`,
      'm',
    );
    expect(changelog).toMatch(heading);
    // The newest heading is the version being released: a newer version above it would mean the
    // changelog has already moved past the manifests, which is the drift this catches.
    const headings = [...changelog.matchAll(/^## (\d+\.\d+\.\d+)/gm)].map((match) => match[1]);
    expect(headings[0]).toBe(AXIOM_VERSION);
  });

  it('records the language version in the Expr changelog’s policy', () => {
    // `exprVersion` has its own record; the policy it states and the ledger's v1 entry must not
    // disagree about which version is current.
    const exprChangelog = readText('docs/expr/CHANGELOG.md');
    expect(exprChangelog).toContain('`1` is the current version');
  });
});
