import { describe, expect, it } from 'vitest';
import { publishedAssetDoors } from '../../tools/verify-package-size.js';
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
 * The command is pinned per package rather than once, because a package can publish an asset
 * beside its module. `attw` type-checks entry points, and a stylesheet has no types to check:
 * `--exclude-entrypoints ./styles.css` says so explicitly, so the code doors are still checked
 * while the asset door is named rather than silently failing resolution. The table is exhaustive
 * over the published directories, so a package added without a row fails here, and the doors each
 * row excludes are read from the manifests rather than restated, so a package that adds or drops a
 * stylesheet door cannot leave its exclusion list behind.
 */

const ATTW = 'publint && attw --pack . --profile esm-only';

/** The `attw` flag a package with asset doors names them with. */
const EXCLUDE_FLAG = '--exclude-entrypoints';

/** The sorted entry points one publish check hands to `attw --exclude-entrypoints`. */
function namedExclusions(command: string): readonly string[] {
  const at = command.indexOf(EXCLUDE_FLAG);
  if (at < 0) return [];
  const named = command.slice(at + EXCLUDE_FLAG.length).trim();
  return named === '' ? [] : named.split(/\s+/).sort();
}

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

  it('names exactly the asset doors the package publishes, and none without one', () => {
    const assetsByPackage = new Map<string, string[]>();
    for (const door of publishedAssetDoors()) {
      const doors = assetsByPackage.get(door.package) ?? [];
      doors.push(door.exportKey);
      assetsByPackage.set(door.package, doors);
    }

    for (const directory of PACKAGE_DIRECTORIES) {
      expect(namedExclusions(EXPECTED_CHECK[directory]), directory).toEqual(
        [...(assetsByPackage.get(directory) ?? [])].sort(),
      );
    }
  });
});
