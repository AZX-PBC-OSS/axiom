import { describe, expect, it } from 'vitest';
import { HOST_COPY_LOCALES } from '@azx-pbc/axiom-native/copy';
import { configuratorCopy } from '../configurator-copy.js';
import type { NativeConfiguratorCopy } from '../configurator-copy.js';

/**
 * The confirmation surface's own nine-locale words.
 *
 * The panel's other sentences belong to the document and arrive through its message catalogue,
 * so these are the only words a locale changes. A table that answered English in one locale would
 * paint a half-translated panel beside a fully translated form, which is what this asserts
 * against.
 */

/** Every text sentence the interface states, named by the field that holds it. */
const TEXT_KEYS = [
  'verdict',
  'ready',
  'blocked',
  'undetermined',
  'whyBlocked',
  'nothingBlocks',
  'alternatives',
  'confirmTitle',
  'reason',
  'effect',
  'writes',
  'recompute',
  'adds',
  'clears',
  'pendingServer',
  'pendingDevice',
  'keep',
  'apply',
  'cancel',
  'noChange',
] as const satisfies readonly (keyof Omit<NativeConfiguratorCopy, 'blocker' | 'refused'>)[];

/** Every blocker arm the table states, read from the English record's own keys. */
const BLOCKER_ARMS = Object.keys(
  configuratorCopy('en').blocker,
) as readonly (keyof NativeConfiguratorCopy['blocker'])[];

describe('the confirmation surface copy', () => {
  it('states every sentence and every blocker arm in all nine locales', () => {
    for (const locale of HOST_COPY_LOCALES) {
      const copy = configuratorCopy(locale);
      for (const key of TEXT_KEYS) {
        expect(copy[key].length, `${locale}:${key}`).toBeGreaterThan(0);
      }
      expect(copy.refused().length, `${locale}:refused`).toBeGreaterThan(0);
      expect(Object.keys(copy.blocker), `${locale} blocker arms`).toEqual(BLOCKER_ARMS);
      for (const arm of BLOCKER_ARMS) {
        expect(copy.blocker[arm].length).toBeGreaterThan(0);
      }
    }
  });

  it('translates every sentence in every locale it carries', () => {
    const english = configuratorCopy('en');
    for (const locale of HOST_COPY_LOCALES) {
      if (locale === 'en') continue;
      const copy = configuratorCopy(locale);
      for (const key of TEXT_KEYS) {
        expect(copy[key] === english[key], `${locale}:${key} is the English sentence`).toBe(false);
      }
      expect(copy.refused() === english.refused(), `${locale}:refused is English`).toBe(false);
      for (const arm of BLOCKER_ARMS) {
        expect(
          copy.blocker[arm] === english.blocker[arm],
          `${locale}:${arm} is the English sentence`,
        ).toBe(false);
      }
    }
  });

  it.each([
    ['PT', 'pt'],
    ['es_MX', 'es'],
    ['  ru  ', 'ru'],
    ['zh-Hans', 'zh'],
  ] as const)('reads %s as the shipped %s catalogue', (tag, locale) => {
    expect(configuratorCopy(tag)).toBe(configuratorCopy(locale));
  });

  it('answers English for a tag no catalogue carries', () => {
    expect(configuratorCopy(undefined)).toBe(configuratorCopy('en'));
    expect(configuratorCopy('ja')).toBe(configuratorCopy('en'));
    expect(configuratorCopy('')).toBe(configuratorCopy('en'));
  });
});
