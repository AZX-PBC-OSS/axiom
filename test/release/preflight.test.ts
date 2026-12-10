import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  RELEASE_DIRECTORIES,
  changelogProblems,
  lockstepProblems,
  releaseProblems,
  reportedVersionProblems,
  versionOfTag,
} from '../../tools/release-preflight.js';
import type { ReleasePackage } from '../../tools/release-preflight.js';

/**
 * The release preflight's refusals, planted against a synthetic checkout.
 *
 * `publish.yml` runs the same functions against the real tree, where an empty problem list is the
 * only state that permits an upload. These cases build a minimal checkout that is releasable,
 * then move one fact at a time: a tag semver does not canonicalise to, a bump that landed on one
 * package, a changelog with no entry or two, a runtime constant that reports another version, and
 * a package set that disagrees about its licence, Node floor or bump list.
 */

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
    `# Changelog\n\n## ${VERSION} — 2026-01-01\n`,
    'utf8',
  );
  return root;
}

describe('the tag a release runs for', () => {
  it.each([
    ['v1.2.3', '1.2.3'],
    ['1.2.3', undefined],
    ['v01.2.3', undefined],
    ['v1.2.3-01', undefined],
    ['v1.2.3+build', undefined],
    ['v1.2.3-rc.1', '1.2.3-rc.1'],
  ])('%s names %s', (tag, version) => {
    expect(versionOfTag(tag)).toBe(version);
  });
});

describe('one release across the package set', () => {
  it('accepts packages that state the tag version in dependency order', () => {
    expect(releaseProblems(`v${VERSION}`, packages())).toEqual([]);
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
  it('accepts the changelog entry and the runtime constant the tag names', async () => {
    const root = await fixture();
    expect(changelogProblems(root, `v${VERSION}`)).toEqual([]);
    expect(reportedVersionProblems(root, `v${VERSION}`)).toEqual([]);
    expect(lockstepProblems(root)).toEqual([]);
  });

  it('refuses a changelog with no entry for the release', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'CHANGELOG.md'),
      '# Changelog\n\n## 1.2.2 — 2026-01-01\n',
      'utf8',
    );
    expect(changelogProblems(root, `v${VERSION}`)).toEqual([
      `CHANGELOG.md has no "## ${VERSION}" heading, so the release would ship without a record of what changed`,
    ]);
  });

  it('refuses two entries for one version and names both lines', async () => {
    const root = await fixture();
    await writeFile(
      path.join(root, 'CHANGELOG.md'),
      `# Changelog\n\n## ${VERSION} — 2026-01-01\n\n## [${VERSION}](https://example.test) (2026-01-01)\n`,
      'utf8',
    );
    expect(changelogProblems(root, `v${VERSION}`)[0]).toContain('records 1.2.3 on lines 3 and 5');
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
