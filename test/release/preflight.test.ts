import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import semver from 'semver';
import { afterAll, describe, expect, it } from 'vitest';
import {
  RELEASE_DIRECTORIES,
  changelogProblems,
  checkoutProblems,
  lockstepProblems,
  preflight,
  readReleasePackages,
  releaseProblems,
  reportedVersionProblems,
  versionOfTag,
} from '../../tools/release-preflight.js';
import type { ReleasePackage } from '../../tools/release-preflight.js';

/**
 * The release preflight's contracts, verified against synthetic checkouts and the real entry point.
 *
 * `publish.yml` runs these functions against the repository checkout, where an empty problem list
 * is the only state that permits an upload. These cases build a minimal releasable checkout and
 * move one fact at a time (tag grammar, partial package set, version mismatch, publish order,
 * changelog entries, runtime version constant wrappers and parse failures, licence, Node floor,
 * and release-please bump coverage), and verify the real workspace passes `preflight`.
 */

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

/** Every synthetic root this file created, removed once its cases have run. */
const roots: string[] = [];

afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

const VERSION = '1.2.3';

/** One package's manifest as the preflight reads it, for the pure refusal cases. */
function packages(override: Partial<ReleasePackage> = {}): readonly ReleasePackage[] {
  return RELEASE_DIRECTORIES.map((directory) => ({
    directory,
    version: VERSION,
    workspaceDependencies: [],
    ...(directory === override.directory ? override : {}),
  }));
}

/** A checkout the preflight accepts, before one fact in it is moved. */
async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-release-'));
  roots.push(root);
  await writeFile(path.join(root, 'LICENSE'), 'MIT\n', 'utf8');
  await writeFile(
    path.join(root, 'package.json'),
    `${JSON.stringify({ version: VERSION, license: 'MIT' }, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(root, '.release-please-manifest.json'),
    `${JSON.stringify({ '.': VERSION }, null, 2)}\n`,
    'utf8',
  );
  for (const directory of RELEASE_DIRECTORIES) {
    await mkdir(path.join(root, 'packages', directory), { recursive: true });
    await writeFile(path.join(root, 'packages', directory, 'LICENSE'), 'MIT\n', 'utf8');
    await writeFile(
      path.join(root, 'packages', directory, 'package.json'),
      `${JSON.stringify({ version: VERSION, license: 'MIT', engines: { node: '>=24' } }, null, 2)}\n`,
      'utf8',
    );
  }
  await mkdir(path.join(root, 'packages/runtime/src'), { recursive: true });
  await writeFile(
    path.join(root, 'packages/runtime/src/version.ts'),
    `export const AXIOM_VERSION = '${VERSION}'; // x-release-please-version\n`,
    'utf8',
  );
  await writeFile(
    path.join(root, 'release-please-config.json'),
    `${JSON.stringify(
      {
        packages: {
          '.': {
            'extra-files': [
              ...RELEASE_DIRECTORIES.map((directory) => ({
                type: 'json',
                path: `packages/${directory}/package.json`,
                jsonpath: '$.version',
              })),
              { type: 'generic', path: 'packages/runtime/src/version.ts' },
            ],
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  await writeFile(
    path.join(root, 'CHANGELOG.md'),
    `# Changelog\n\n## ${VERSION} - 2026-01-01\n`,
    'utf8',
  );
  return root;
}

describe('the tag a release runs for', () => {
  it.each([
    ['v1.2.3', '1.2.3'],
    ['v0.0.2', '0.0.2'],
    ['v1.2.3-rc.1', '1.2.3-rc.1'],
    ['1.2.3', undefined],
    ['v01.2.3', undefined],
    ['v1.2.3-01', undefined],
    ['v0.0.1-alpha..1', undefined],
    ['v1.2.3+build', undefined],
    ['v0.0', undefined],
    ['v0.0.1-', undefined],
  ])('%s names %s', (tag, version) => {
    expect(versionOfTag(tag)).toBe(version);
  });

  it('refuses non-canonical tags even when semver.valid normalizes them', () => {
    expect(semver.valid('1.2.3+meta')).toBe('1.2.3');
    expect(versionOfTag('v1.2.3+meta')).toBeUndefined();
    expect(releaseProblems('v1.2.3+meta', packages())).toEqual([
      'release tag "v1.2.3+meta" is not v<semver>',
    ]);
  });
});

describe('one release across the package set', () => {
  it('accepts packages that state the tag version in dependency order', () => {
    expect(releaseProblems(`v${VERSION}`, packages())).toEqual([]);
  });

  it('accepts the real repository manifests at their current lockstep version', () => {
    const realPackages = readReleasePackages(REPO_ROOT);
    const currentVersion = realPackages[0]?.version ?? '';
    expect(currentVersion).not.toBe('');

    const result = preflight(REPO_ROOT, `v${currentVersion}`);
    expect(result.problems).toEqual([]);
    expect(result.message).toBe(
      `release: v${currentVersion} is the version all ${String(realPackages.length)} packages publish, in dependency order`,
    );

    // Reversing the publish order must report every workspace dependency edge in the real graph.
    const reversed = [...realPackages].reverse();
    const expectedEdges = reversed.flatMap((entry) =>
      entry.workspaceDependencies.map(
        (dependency) =>
          `packages/${entry.directory} depends on packages/${dependency}, which would publish after it`,
      ),
    );
    expect(expectedEdges.length).toBeGreaterThan(0);
    expect(releaseProblems(`v${currentVersion}`, reversed)).toEqual(expectedEdges);
  });

  it('refuses a partial package set', () => {
    expect(releaseProblems(`v${VERSION}`, packages().slice(0, 3))).toEqual([
      `expected ${String(RELEASE_DIRECTORIES.length)} publishable packages, read 3`,
    ]);
  });

  it('refuses a bump that landed on one package alone', () => {
    const problems = releaseProblems(
      `v${VERSION}`,
      packages({ directory: 'compiler', version: '9.9.9' }),
    );
    expect(problems).toContain(`packages/compiler is 9.9.9 but the tag is v${VERSION}`);
    expect(
      problems.some((problem) => problem.startsWith('the packages disagree on the version')),
    ).toBe(true);
  });

  it('refuses a package that publishes after a sibling it imports', () => {
    const ordered = RELEASE_DIRECTORIES.map((directory) => ({
      directory,
      version: VERSION,
      workspaceDependencies: directory === 'runtime' ? ['axiom'] : [],
    }));
    expect(releaseProblems(`v${VERSION}`, ordered)).toEqual([
      'packages/runtime depends on packages/axiom, which would publish after it',
    ]);
  });
});

describe('the checkout one release names', () => {
  it('accepts the changelog entry, runtime constant, and lockstep manifests', async () => {
    const root = await fixture();
    expect(preflight(root, `v${VERSION}`).problems).toEqual([]);
    expect(changelogProblems(root, `v${VERSION}`)).toEqual([]);
    expect(reportedVersionProblems(root, `v${VERSION}`)).toEqual([]);
    expect(checkoutProblems(root, `v${VERSION}`)).toEqual([]);
    expect(lockstepProblems(root)).toEqual([]);
  });

  it('refuses a changelog with no entry for the release', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'CHANGELOG.md'),
      '# Changelog\n\n## 1.2.2 - 2026-01-01\n',
      'utf8',
    );
    expect(changelogProblems(root, `v${VERSION}`)).toEqual([
      `CHANGELOG.md has no "## ${VERSION}" heading, so the release would ship without a record of what changed`,
    ]);
  });

  it('counts only exact version headings and names every duplicate line', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'CHANGELOG.md'),
      [
        `## ${VERSION} - 2026-01-01`,
        `## ${VERSION}0 - 2026-01-02`,
        `## [${VERSION}](https://example.test) (2026-01-01)`,
        `## ${VERSION}`,
      ].join('\n'),
      'utf8',
    );
    const expected = [
      `CHANGELOG.md records ${VERSION} on lines 1, 3 and 4; one version has one entry, so more than one record of the upload is refused`,
    ];
    expect(changelogProblems(root, `v${VERSION}`)).toEqual(expected);
    expect(checkoutProblems(root, `v${VERSION}`)).toEqual(expected);
  });

  it.each([
    ['an as const wrapper', `export const AXIOM_VERSION = '${VERSION}' as const;\n`],
    ['a satisfies wrapper', `export const AXIOM_VERSION = '${VERSION}' satisfies string;\n`],
    ['a type assertion wrapper', `export const AXIOM_VERSION = <string>'${VERSION}';\n`],
  ])('reads the runtime version through %s', async (_name, source) => {
    const root = await fixture();
    await writeFile(path.join(root, 'packages/runtime/src/version.ts'), source, 'utf8');

    expect(checkoutProblems(root, `v${VERSION}`)).toEqual([]);
  });

  it('refuses a runtime version source that cannot be parsed', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'packages/runtime/src/version.ts'),
      'export const AXIOM_VERSION = ;\n',
      'utf8',
    );

    expect(checkoutProblems(root, `v${VERSION}`)).toEqual([
      expect.stringContaining(
        'packages/runtime/src/version.ts cannot be parsed, so the version the runtime reports cannot be read:',
      ),
    ]);
  });

  it('refuses a runtime constant that reports another version', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'packages/runtime/src/version.ts'),
      "export const AXIOM_VERSION = '9.9.9'; // x-release-please-version\n",
      'utf8',
    );
    expect(reportedVersionProblems(root, `v${VERSION}`)).toEqual([
      `packages/runtime/src/version.ts reports 9.9.9 but the tag releases ${VERSION}; the published runtime would name a version its own package does not carry`,
    ]);
  });

  it('refuses a package that left the licence, the Node floor or the bump list', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'packages/compiler/package.json'),
      `${JSON.stringify({ version: VERSION, license: 'Apache-2.0', engines: { node: '>=22' } }, null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      path.join(root, 'release-please-config.json'),
      `${JSON.stringify(
        {
          packages: {
            '.': {
              'extra-files': [
                ...RELEASE_DIRECTORIES.filter((directory) => directory !== 'compiler').map(
                  (directory) => ({
                    type: 'json',
                    path: `packages/${directory}/package.json`,
                    jsonpath: '$.version',
                  }),
                ),
                { type: 'generic', path: 'packages/runtime/src/version.ts' },
              ],
            },
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    const problems = lockstepProblems(root);
    expect(problems).toContain(
      'packages/compiler/package.json declares license "Apache-2.0", not MIT',
    );
    expect(problems).toContain(
      'packages/compiler/package.json declares engines.node ">=22", not ">=24"',
    );
    expect(problems).toContain(
      'release-please-config.json does not bump packages/compiler/package.json#$.version',
    );
  });

  it('refuses a runtime constant release-please cannot rewrite', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'packages/runtime/src/version.ts'),
      `export const AXIOM_VERSION = '${VERSION}';\n`,
      'utf8',
    );
    expect(lockstepProblems(root)).toEqual([
      'packages/runtime/src/version.ts carries no x-release-please-version marker, so the next bump cannot rewrite its constant',
    ]);
  });

  it.each([
    ['package.json', 'the root package version'],
    ['.release-please-manifest.json', 'the release-please manifest version'],
  ])('refuses a mismatch in %s', async (file, label) => {
    const root = await fixture();
    await writeFile(
      path.join(root, file),
      `${JSON.stringify(file === 'package.json' ? { version: '9.9.9', license: 'MIT' } : { '.': '9.9.9' }, null, 2)}\n`,
      'utf8',
    );

    expect(lockstepProblems(root).join('\n')).toContain(`${label} 9.9.9 does not match ${VERSION}`);
  });
});
