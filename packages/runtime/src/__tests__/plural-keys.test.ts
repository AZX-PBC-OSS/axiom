import * as cardinalRules from 'make-plural/cardinals';
import { describe, expect, it } from 'vitest';
import { AxiomError } from '../model/errors.js';
import { localeKeys, resolveLocaleEntry, unresolvedLocale } from '../expr/plural-keys.js';

/**
 * The locale resolution both `make-plural` registries share, read from source because no entry
 * publishes it: the device's rules and the compiler's category lists each resolve a tag through
 * this module, and the two must answer for the same locale.
 *
 * The inherited-member cases are pinned against a plain object rather than through `formatMessage`
 * because the two shapes a registry arrives in disagree. Node hands a module namespace, whose
 * prototype is null, so `registry['toString']` is `undefined` and an unguarded read is harmless; a
 * bundler inlines the same module into an object literal with `Object.prototype`, where the read
 * resolves. Only the second shape can render a message differently from the first, and no test
 * running in Node can observe it through the published entry — so the resolver is held to the
 * bundled shape directly.
 */

/** The spellings every JavaScript object carries without declaring them. */
const INHERITED = ['toString', 'valueOf', 'constructor', 'hasOwnProperty', '__proto__'] as const;

describe('locale key order', () => {
  it('looks a tag up under its own spelling and then its language', () => {
    expect(localeKeys('pt-PT')).toEqual(['pt_PT', 'pt']);
    expect(localeKeys('kok-Latn')).toEqual(['kok_Latn', 'kok']);
  });

  it('gives a bare language one key', () => {
    expect(localeKeys('en')).toEqual(['en']);
  });
});

describe('locale resolution', () => {
  it('takes the full tag before the language subtag', () => {
    const registry: Readonly<Record<string, string>> = { pt: 'language', pt_PT: 'full' };
    expect(resolveLocaleEntry(registry, 'pt-PT')).toEqual({ key: 'pt_PT', entry: 'full' });
    expect(resolveLocaleEntry(registry, 'pt-BR')).toEqual({ key: 'pt', entry: 'language' });
  });

  it('reports no entry for a locale the registry does not carry', () => {
    expect(resolveLocaleEntry({ en: 'rule' }, 'tlh')).toBeUndefined();
    expect(resolveLocaleEntry({}, 'en')).toBeUndefined();
  });

  it('answers alike for the registry shape a bundler produces and the shape Node produces', () => {
    // An object literal carries `Object.prototype`; a namespace carries none. One resolver reads
    // both, on the device and in the compiler, so an inherited spelling must resolve in neither.
    const bundled: Readonly<Record<string, string>> = { en: 'rule' };
    const plain: Record<string, string> = { en: 'rule' };
    Object.setPrototypeOf(plain, null);
    const namespace: Readonly<Record<string, string>> = plain;
    for (const spelling of INHERITED) {
      expect(resolveLocaleEntry(bundled, spelling), spelling).toBeUndefined();
      expect(resolveLocaleEntry(namespace, spelling), spelling).toBeUndefined();
    }
  });

  it('still resolves the registry the renderer reads', () => {
    expect(resolveLocaleEntry(cardinalRules, 'en-AU')?.key).toBe('en');
    expect(resolveLocaleEntry(cardinalRules, 'pt-PT')?.key).toBe('pt_PT');
    expect(resolveLocaleEntry(cardinalRules, 'tlh')).toBeUndefined();
  });

  it('names the locale it carries no rules for', () => {
    const refusal = unresolvedLocale('tlh');
    expect(refusal).toBeInstanceOf(AxiomError);
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.message).toContain('tlh');
  });
});
