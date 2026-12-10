import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import semver from 'semver';
import { describe, expect, it } from 'vitest';
import {
  changelogProblems,
  checkoutProblems,
  preflight,
  readReleasePackages,
  releaseProblems,
  versionOfTag,
} from '../../tools/release-preflight.js';
import type { ReleasePackage } from '../../tools/release-preflight.js';
import { ROOT } from './support.js';

/**
 * Release preflight behavioural tests (`tools/release-preflight.ts`).
 *
 * Verifies tag parsing, lockstep version parity, topological dependency ordering, and changelog /
 * runtime version consistency without coupling to workflow YAML layout.
 */
describe('the preflight refuses a tag the packages cannot honour', () => {
  const packages = readReleasePackages(ROOT);
  const version = packages[0]?.version ?? '';

  it('accepts the tag that names the version the tree holds', () => {
    expect(versionOfTag(`v${version}`)).toBe(version);
    expect(releaseProblems(`v${version}`, packages)).toEqual([]);
    expect(preflight(ROOT, `v${version}`).problems).toEqual([]);
    expect(preflight(ROOT, `v${version}`).message).toBe(
      `release: v${version} is the version all ${String(packages.length)} packages publish, in dependency order`,
    );
  });

  it('rejects a tag that is not v<semver>', () => {
    expect(versionOfTag(version)).toBeUndefined();
    expect(releaseProblems(version, packages)).toEqual([
      `release tag "${version}" is not v<semver>`,
    ]);
  });

  it('planted version mismatch: one package at another version refuses the whole release', () => {
    const otherVersion = version === '9.9.9' ? '9.9.8' : '9.9.9';
    const mismatched: readonly ReleasePackage[] = packages.map((entry) =>
      entry.directory === 'compiler' ? { ...entry, version: otherVersion } : entry,
    );
    const versions = [version, otherVersion].sort().join(', ');

    expect(releaseProblems(`v${version}`, mismatched)).toEqual([
      `the packages disagree on the version: ${versions}`,
      `packages/compiler is ${otherVersion} but the tag is v${version}`,
    ]);
  });

  it('planted order: a package published before its workspace dependency is refused', () => {
    expect(releaseProblems(`v${version}`, [...packages].reverse())).toEqual([
      'packages/axiom depends on packages/react, which would publish after it',
      'packages/axiom depends on packages/runtime, which would publish after it',
      'packages/form-builder depends on packages/builder, which would publish after it',
      'packages/form-builder depends on packages/compiler, which would publish after it',
      'packages/form-builder depends on packages/runtime, which would publish after it',
      'packages/native depends on packages/react, which would publish after it',
      'packages/native depends on packages/runtime, which would publish after it',
      'packages/web depends on packages/react, which would publish after it',
      'packages/web depends on packages/runtime, which would publish after it',
      'packages/builder depends on packages/compiler, which would publish after it',
      'packages/builder depends on packages/runtime, which would publish after it',
      'packages/react depends on packages/runtime, which would publish after it',
      'packages/compiler depends on packages/runtime, which would publish after it',
    ]);
  });

  it('planted partial set: a release of three packages is refused', () => {
    expect(releaseProblems(`v${version}`, packages.slice(0, 3))).toEqual([
      `expected ${String(packages.length)} publishable packages, read 3`,
    ]);
  });

  it.each(['v01.2.3', 'v0.0.1-01', 'v0.0.1-alpha..1', 'v1.2.3+meta', 'v0.0', 'v0.0.1-'])(
    'refuses the tag-shaped non-semver version %s',
    (tag) => {
      expect(versionOfTag(tag)).toBeUndefined();
      expect(releaseProblems(tag, packages)).toEqual([`release tag "${tag}" is not v<semver>`]);
    },
  );

  it.each([
    ['v0.0.2', '0.0.2'],
    ['v1.2.3-rc.1', '1.2.3-rc.1'],
  ])('accepts the semver release version %s', (tag, expected) => {
    expect(versionOfTag(tag)).toBe(expected);
  });

  it('lets semver decide the grammar, including the canonical-form difference it reports', () => {
    expect(semver.valid('1.2.3+meta')).toBe('1.2.3');
    expect(versionOfTag('v1.2.3+meta')).toBeUndefined();
    expect(semver.valid('0.0.1')).toBe('0.0.1');
    expect(versionOfTag('v0.0.1')).toBe('0.0.1');
  });
});

interface CheckoutFixture {
  readonly root: string;
  readonly write: (relative: string, text: string) => void;
  readonly cleanup: () => void;
}

function checkoutFixture(): CheckoutFixture {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-preflight-'));
  return {
    root,
    write: (relative, text) => {
      const file = path.join(root, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function versionSource(version: string): string {
  return `/** The version the Axiom packages publish at. */\nexport const AXIOM_VERSION = '${version}'; // x-release-please-version\n`;
}

describe('the preflight refuses a release record it cannot read unambiguously', () => {
  it('accepts one changelog entry for the version and the runtime constant that reports it', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '# Changelog\n\n## 0.0.1 — 2026-11-24\n\n- the release.\n');
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.1'));

      expect(checkoutProblems(fixture.root, 'v0.0.1')).toEqual([]);
    } finally {
      fixture.cleanup();
    }
  });

  it('planted duplicate: two headings for one version are refused, naming both lines', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write(
        'CHANGELOG.md',
        [
          '# Changelog',
          '',
          '## 0.0.1 — 2026-11-24',
          '',
          '### Added',
          '',
          '- the curated prose.',
          '',
          '## [0.0.1](https://example.invalid/compare/v0.0.0...v0.0.1) (2026-11-24)',
        ].join('\n'),
      );
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.1'));

      expect(changelogProblems(fixture.root, 'v0.0.1')).toEqual([
        'CHANGELOG.md records 0.0.1 on lines 3 and 9; one version has one entry, so more than one record of the upload is refused',
      ]);
      expect(checkoutProblems(fixture.root, 'v0.0.1')).toEqual(
        changelogProblems(fixture.root, 'v0.0.1'),
      );
    } finally {
      fixture.cleanup();
    }
  });

  it('counts only the headings that name this release, and lists every duplicate line', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write(
        'CHANGELOG.md',
        [
          '## 0.0.1 — 2026-11-24',
          '## 0.0.10 — 2026-12-01',
          '## [0.0.1](https://example.invalid) (2026-11-24)',
          '## 0.0.1',
        ].join('\n'),
      );
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.1'));

      expect(changelogProblems(fixture.root, 'v0.0.1')).toEqual([
        'CHANGELOG.md records 0.0.1 on lines 1, 3 and 4; one version has one entry, so more than one record of the upload is refused',
      ]);
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses a changelog that omits the release version', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '# Changelog\n\n## 0.0.1 — 2026-11-24\n');
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.2'));

      expect(changelogProblems(fixture.root, 'v0.0.2')).toEqual([
        'CHANGELOG.md has no "## 0.0.2" heading, so the release would ship without a record of what changed',
      ]);
    } finally {
      fixture.cleanup();
    }
  });

  it.each([
    ['an as const wrapper', "export const AXIOM_VERSION = '0.0.1' as const;\n"],
    ['a satisfies wrapper', "export const AXIOM_VERSION = '0.0.1' satisfies string;\n"],
    ['a type assertion wrapper', "export const AXIOM_VERSION = <string>'0.0.1';\n"],
  ])('reads the runtime version through %s', (_name, source) => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '# Changelog\n\n## 0.0.1 — 2026-11-24\n');
      fixture.write('packages/runtime/src/version.ts', source);

      expect(checkoutProblems(fixture.root, 'v0.0.1')).toEqual([]);
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses a version source it cannot parse', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '# Changelog\n\n## 0.0.1 — 2026-11-24\n');
      fixture.write('packages/runtime/src/version.ts', 'export const AXIOM_VERSION = ;\n');

      expect(checkoutProblems(fixture.root, 'v0.0.1')).toEqual([
        expect.stringContaining(
          'packages/runtime/src/version.ts cannot be parsed, so the version the runtime reports cannot be read:',
        ),
      ]);
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses a runtime AXIOM_VERSION constant that disagrees with the release tag', () => {
    const fixture = checkoutFixture();
    try {
      fixture.write('CHANGELOG.md', '# Changelog\n\n## 0.0.2 — 2026-11-24\n');
      fixture.write('packages/runtime/src/version.ts', versionSource('0.0.1'));

      expect(checkoutProblems(fixture.root, 'v0.0.2')).toEqual([
        'packages/runtime/src/version.ts reports 0.0.1 but the tag releases 0.0.2; the published runtime would name a version its own package does not carry',
      ]);
    } finally {
      fixture.cleanup();
    }
  });
});
