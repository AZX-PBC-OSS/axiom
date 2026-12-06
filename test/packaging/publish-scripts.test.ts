import { describe, expect, it } from 'vitest';
import { PACKAGE_DIRECTORIES, manifestOf } from './support.js';
import type { PackageDirectory } from './support.js';

/**
 * The publish-surface check every package runs, and that every package declares it.
 *
 * The root `packages:check` lane runs `pnpm -r --if-present run check:publish`. `--if-present`
 * silently skips a package that has lost the script, so a typo that removed one package's row
 * would leave that tarball unchecked and the lane green. Holding every row to a pinned command is
 * what keeps that failure loud: a package cannot drift from the others, and cannot quietly lose
 * its check.
 *
 * The command is pinned per package rather than once, because one package publishes an asset
 * beside its module. `attw` type-checks entry points, and a stylesheet has no types to check:
 * `--exclude-entrypoints ./styles.css` says so explicitly, so the code door is still checked while
 * the asset door is named rather than silently failing resolution. The table is exhaustive over the
 * published directories, so a package added without a row fails here.
 */

const ATTW = 'publint && attw --pack . --profile esm-only';

/** The exact check each published package runs. */
const EXPECTED_CHECK: Readonly<Record<PackageDirectory, string>> = {
  runtime: ATTW,
  compiler: ATTW,
  react: ATTW,
  builder: ATTW,
  web: `${ATTW} --exclude-entrypoints ./styles.css ./tokens.css`,
  native: ATTW,
  'form-builder': `${ATTW} --exclude-entrypoints ./styles.css ./rules.css`,
  axiom: ATTW,
};

describe('the publish check', () => {
  it('is the pinned command in every package, so no package is skipped', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      expect(manifestOf(directory).scripts?.['check:publish'], directory).toBe(
        EXPECTED_CHECK[directory],
      );
    }
  });

  it('states a row for every published package, and no row for a package that is not one', () => {
    expect(Object.keys(EXPECTED_CHECK).sort()).toEqual([...PACKAGE_DIRECTORIES].sort());
  });

  it('only the packages with asset doors exclude one, and each names its doors', () => {
    const excluding = Object.entries(EXPECTED_CHECK).filter(([, command]) =>
      command.includes('--exclude-entrypoints'),
    );

    expect(excluding).toEqual([
      ['web', `${ATTW} --exclude-entrypoints ./styles.css ./tokens.css`],
      ['form-builder', `${ATTW} --exclude-entrypoints ./styles.css ./rules.css`],
    ]);
    expect(Object.keys(manifestOf('form-builder').exports ?? {}).sort()).toEqual(
      ['./package.json', './rules.css', './styles.css', '.'].sort(),
    );
    expect(Object.keys(manifestOf('web').exports ?? {}).sort()).toEqual(
      ['./package.json', './format', './styles.css', './tokens.css', '.'].sort(),
    );
  });
});
