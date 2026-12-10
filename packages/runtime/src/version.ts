/**
 * The release version this build reports, and the comparison an artifact's producer stamp is
 * admitted by.
 *
 * `AXIOM_VERSION` is the version all eight packages publish at. It lives in source rather than
 * being read from `package.json` because the runtime ships to browsers and Hermes: neither has a
 * filesystem to read a manifest from, and a build-time define would make the published tarball's
 * version depend on which bundler assembled it. The value is kept equal to all eight manifests by
 * release-please's generic `extra-files` updater (the `x-release-please-version` marker below), and
 * `tools/release-preflight.ts` refuses a release whose constant disagrees with the tag.
 *
 * `compareVersions` is hand-rolled rather than delegating to `semver`, which is a root
 * devDependency: the runtime's device bundle may not grow a dependency that is not already one of
 * its three (§ Dependencies: buy before build). The grammar is the subset a release version uses:
 * the three numeric components, an optional prerelease and ignored build metadata, and a value
 * outside it is refused by the caller rather than coerced.
 */

/** The version all eight Axiom packages publish at. */
export const AXIOM_VERSION = '0.0.16'; // x-release-please-version

/** A parsed release version. `prerelease` is empty for a final release. */
interface ParsedVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
}

/**
 * A semantic version's text.
 *
 * Numeric components carry no leading zero, which is what makes the comparison total once each
 * component has been read as a number. Build metadata is accepted and discarded because semver
 * precedence ignores it.
 */
const VERSION_PATTERN =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function parseVersion(text: string): ParsedVersion | undefined {
  const match = VERSION_PATTERN.exec(text);
  if (match === null) return undefined;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  // A component beyond the safe integer range is not a version this repository produces, and
  // reading it as an imprecise number could make two different versions compare equal.
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return undefined;
  }
  const prerelease = match[4] === undefined ? [] : match[4].split('.');
  // A numeric prerelease identifier carries no leading zero, so `1.0.0-01` is not a version
  // semver precedence orders. The pattern admits the characters; this is the rule it cannot.
  for (const identifier of prerelease) {
    if (/^[0-9]+$/.test(identifier) && identifier.length > 1 && identifier.startsWith('0')) {
      return undefined;
    }
  }
  return { major, minor, patch, prerelease };
}

/** Whether `text` is a release version, as an artifact's producer stamp must be. */
export function isVersionText(text: string): boolean {
  return parseVersion(text) !== undefined;
}

/**
 * Semver precedence between two prerelease identifier lists.
 *
 * A numeric identifier is always lower than an alphanumeric one, numeric identifiers compare as
 * numbers, alphanumeric identifiers compare by ASCII code point, and a shorter list that is a
 * prefix of a longer one sorts first.
 */
function comparePrerelease(left: readonly string[], right: readonly string[]): number {
  if (left.length === 0 && right.length === 0) return 0;
  // A final release outranks any prerelease of the same numeric triple.
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined) continue;
    const aNumeric = /^[0-9]+$/.test(a);
    const bNumeric = /^[0-9]+$/.test(b);
    if (aNumeric && bNumeric) {
      // Numeric identifiers carry no leading zero, so the longer text is the larger number and
      // equal-length texts compare as integers. Reading them through `Number` would compare two
      // identifiers beyond the safe range imprecisely.
      if (a.length !== b.length) return a.length < b.length ? -1 : 1;
      if (a !== b) return a < b ? -1 : 1;
      continue;
    }
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    if (a !== b) return a < b ? -1 : 1;
  }
  return left.length === right.length ? 0 : left.length < right.length ? -1 : 1;
}

/**
 * The semver precedence of `left` against `right`: negative when `left` is older, zero when they
 * are the same release, positive when it is newer, and `undefined` when either is not a version.
 *
 * The undefined arm exists so a malformed producer stamp is a refusal at the boundary rather than
 * a comparison that happens to fall one way.
 */
export function compareVersions(left: string, right: string): number | undefined {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (a === undefined || b === undefined) return undefined;
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return comparePrerelease(a.prerelease, b.prerelease);
}
