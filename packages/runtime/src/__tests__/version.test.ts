import { describe, expect, it } from 'vitest';
import { compareVersions, isVersionText } from '../version.js';

/**
 * The release-version grammar and precedence the artifact producer stamp is admitted by.
 *
 * A host never calls this comparator: the runtime receipt does, and it is exported to this module
 * rather than the package entry so a second skew policy cannot be invented beside it. The table
 * is the semver precedence rule stated once, including the prerelease identifiers a release
 * candidate uses; a malformed value is `undefined`, which the receipt turns into a refusal.
 */

describe('isVersionText', () => {
  it.each([
    '0.0.1',
    '1.2.3',
    '10.20.30',
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-0.3.7',
    '1.0.0+build.11',
    '1.0.0-rc.1+build.2',
  ])('admits %s', (text) => {
    expect(isVersionText(text)).toBe(true);
  });

  it.each([
    '1',
    '1.2',
    '1.2.3.4',
    '01.2.3',
    '1.02.3',
    '1.2.03',
    '-1.2.3',
    '1.2.3-',
    '1.2.3-01',
    '1.2.3+',
    'v1.2.3',
    '999999999999999999999.0.0',
  ])('refuses %s', (text) => {
    expect(isVersionText(text)).toBe(false);
  });
});

describe('compareVersions', () => {
  it.each([
    ['1.2.3', '1.2.3', 0],
    ['1.2.4', '1.2.3', 1],
    ['1.2.3', '1.2.4', -1],
    ['1.3.0', '1.2.9', 1],
    ['2.0.0', '1.9.9', 1],
    ['1.0.0-alpha', '1.0.0', -1],
    ['1.0.0', '1.0.0-alpha', 1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['1.0.0-alpha.1', '1.0.0-alpha.beta', -1],
    ['1.0.0-alpha.beta', '1.0.0-beta', -1],
    ['1.0.0-beta', '1.0.0-beta.2', -1],
    ['1.0.0-beta.2', '1.0.0-beta.11', -1],
    ['1.0.0-rc.1', '1.0.0', -1],
    ['1.0.0+build.1', '1.0.0', 0],
    ['1.0.0+build.1', '1.0.0+build.2', 0],
  ] as const)('orders %s against %s as %i', (left, right, expected) => {
    expect(compareVersions(left, right)).toBe(expected);
  });

  it('answers undefined when either side is not a release version', () => {
    expect(compareVersions('1.2', '1.2.3')).toBeUndefined();
    expect(compareVersions('1.2.3', 'nope')).toBeUndefined();
  });
});
