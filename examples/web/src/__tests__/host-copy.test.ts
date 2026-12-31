import { describe, expect, it } from 'vitest';
import { formCopy } from '@azx-pbc/axiom-web';
import type { CompiledMessageEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { artifactHeading, chromeFor, hostCopyWithDisplay, submitFailureCopy } from '../host-copy';

/**
 * The host chrome selects its plural branch from the vendored CLDR registry.
 *
 * The artifact's own messages render through `formatCatalogueMessage`, which reads the
 * registry and never the device. These cases hold the chrome beside it: the same count in
 * the same locale must take the same branch in both places, including the locales where a
 * two branch `count === 1` test is wrong (French puts 0 in `one`, Portuguese puts 0 in
 * `one`, and Arabic names six forms).
 */

/** A document with no fields, for the values whose text is a table lookup rather than a key. */
const DISPLAY_ARTIFACT: CompiledSchema = {
  schemaId: 'host_copy_display',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [],
};

/** The value shapes the host display hands to the shipped table. */
const MONEY_VALUE = { minor: '123400', currency: 'USD', scale: 2 };
const CIVIL_DATE = '2026-09-01';
/** A service day's first window: 08:00–10:00 service time, stated as the wire's UTC instants. */
const TIMESLOT_VALUE = {
  slotId: 'slot_1',
  localDate: '2026-09-01',
  start: '2026-09-01T09:00:00.000Z',
  end: '2026-09-01T11:00:00.000Z',
};
/** A 22:00–00:00 service window whose UTC range runs from 23:00Z into the next UTC day. */
const OVERNIGHT_VALUE = {
  slotId: 'slot_2',
  localDate: '2026-09-02',
  start: '2026-09-02T23:00:00.000Z',
  end: '2026-09-03T01:00:00.000Z',
};
/** A 21:00–23:00 service window whose UTC range ends exactly at 00:00Z. */
const MIDNIGHT_ENDING_VALUE = {
  slotId: 'slot_3',
  localDate: '2026-09-02',
  start: '2026-09-02T22:00:00.000Z',
  end: '2026-09-03T00:00:00.000Z',
};

describe('the English chrome', () => {
  it('names one issue and counts the rest', () => {
    const chrome = chromeFor('en');
    expect(chrome.issues(1)).toBe('1 issue');
    expect(chrome.issues(0)).toBe('0 issues');
    expect(chrome.issues(2)).toBe('2 issues');
    expect(chrome.items(1)).toBe('1 item');
    expect(chrome.items(2)).toBe('2 items');
    expect(chrome.pending(1)).toBe('Waiting for the server · 1 check');
    expect(chrome.pending(4)).toBe('Waiting for the server · 4 checks');
    expect(chrome.blockingLead(1)).toBe('1 blocking reason');
    expect(chrome.blockingLead(3)).toBe('3 blocking reasons');
  });

  it('carries the issue count into the blocked sentences', () => {
    const chrome = chromeFor('en');
    expect(chrome.stepBlocked(1)).toBe('1 issue on this page; resolve them to continue.');
    expect(chrome.submitBlocked(2)).toBe('2 issues in this record; resolve them to submit.');
  });

  it('describes a disabled Submit while a signature is still being saved', () => {
    expect(chromeFor('en').submitApplyingSignature).toBe(
      'The signature is still being saved. Wait for it to finish before submitting.',
    );
  });
});

describe('the French chrome', () => {
  it('puts zero in the singular, as the registry does', () => {
    const chrome = chromeFor('fr');
    expect(chrome.issues(0)).toBe('0 problème');
    expect(chrome.issues(1)).toBe('1 problème');
    expect(chrome.issues(2)).toBe('2 problèmes');
    expect(chrome.items(0)).toBe('0 élément');
    expect(chrome.pending(0)).toBe('En attente du serveur · 0 vérification');
    expect(chrome.blockingLead(0)).toBe('0 raison de blocage');
  });
});

describe('the Portuguese chrome', () => {
  it('puts zero in the singular, as the registry does', () => {
    const chrome = chromeFor('pt');
    expect(chrome.issues(0)).toBe('0 problema');
    expect(chrome.issues(1)).toBe('1 problema');
    expect(chrome.issues(2)).toBe('2 problemas');
    expect(chrome.items(0)).toBe('0 item');
    expect(chrome.pending(2)).toBe('A aguardar o servidor · 2 verificações');
  });
});

describe('the Spanish chrome', () => {
  it('renders the million branch with the same spelling as the plural', () => {
    const chrome = chromeFor('es');
    expect(chrome.issues(1)).toBe('1 problema');
    expect(chrome.issues(2)).toBe('2 problemas');
    expect(chrome.issues(1_000_000)).toBe('1000000 problemas');
    expect(chrome.pending(1)).toBe('Esperando al servidor · 1 comprobación');
    expect(chrome.blockingLead(1)).toBe('1 motivo de bloqueo');
  });
});

describe('the Arabic chrome', () => {
  it.each([
    [0, 'لا مشكلات'],
    [1, 'مشكلة واحدة'],
    [2, 'مشكلتان'],
    [3, '3 مشكلات'],
    [11, '11 مشكلة'],
    [100, '100 مشكلة'],
  ])('names %d issues as %j', (count, expected) => {
    expect(chromeFor('ar').issues(count)).toBe(expected);
  });

  it.each([
    [0, 'لا عناصر'],
    [1, 'عنصر واحد'],
    [2, 'عنصران'],
    [4, '4 عناصر'],
    [12, '12 عنصر'],
    [100, '100 عنصر'],
  ])('names %d items as %j', (count, expected) => {
    expect(chromeFor('ar').items(count)).toBe(expected);
  });

  it.each([
    [0, 'بانتظار الخادم · لا فحوص'],
    [1, 'بانتظار الخادم · فحص واحد'],
    [2, 'بانتظار الخادم · فحصان'],
    [5, 'بانتظار الخادم · 5 فحوص'],
    [11, 'بانتظار الخادم · 11 فحص'],
  ])('names %d pending checks as %j', (count, expected) => {
    expect(chromeFor('ar').pending(count)).toBe(expected);
  });

  it.each([
    [0, 'لا أسباب حجب'],
    [1, '1 سبب حجب'],
    [2, 'سببا حجب'],
    [3, '3 أسباب حجب'],
    [11, '11 سبب حجب'],
  ])('names %d blocking reasons as %j', (count, expected) => {
    expect(chromeFor('ar').blockingLead(count)).toBe(expected);
  });

  it('carries the dual into the blocked sentence', () => {
    expect(chromeFor('ar').stepBlocked(2)).toBe('مشكلتان في هذه الصفحة؛ عالجها للمتابعة.');
  });
});

describe('resolving the chrome locale', () => {
  it('answers a regional request with its declared language', () => {
    expect(chromeFor('fr-CA').issues(0)).toBe('0 problème');
    expect(chromeFor('ar-EG').issues(2)).toBe('مشكلتان');
    expect(chromeFor('en-AU').issues(1)).toBe('1 issue');
  });

  it('answers a regional Portuguese request with the Portuguese chrome', () => {
    expect(chromeFor('pt-PT').issues(0)).toBe('0 problema');
    expect(chromeFor('PT-br').issues(0)).toBe('0 problema');
  });

  it('answers a carried script tag with its language, and an unknown one with the default', () => {
    expect(chromeFor('zh-Hant-TW').issues(1)).toBe('1 个问题');
    expect(chromeFor('de').issues(1)).toBe('1 Problem');
    expect(chromeFor('ja').issues(1)).toBe('1 issue');
    expect(chromeFor(undefined).issues(1)).toBe('1 issue');
  });

  it('answers an underscore tag and an untrimmed tag with the language it names', () => {
    for (const tag of ['pt_BR', 'PT', ' pt_BR ']) {
      expect(chromeFor(tag).issues(0), tag).toBe('0 problema');
      expect(chromeFor(tag).submit, tag).toBe('Enviar');
    }
  });

  it('resolves the host copy through the same resolver as the chrome', () => {
    for (const tag of ['pt_BR', 'PT', ' pt_BR ']) {
      expect(hostCopyWithDisplay(tag, DISPLAY_ARTIFACT).display(true), tag).toBe('Sim');
    }
  });
});

describe('the sentence a submission failure states', () => {
  it('reads the refusal in every locale, and carries no diagnostic', () => {
    for (const locale of ['en', 'es', 'ar']) {
      const chrome = chromeFor(locale);
      expect(submitFailureCopy({ kind: 'refused' }, chrome), locale).toEqual({
        text: chrome.submitRefused,
        detail: undefined,
      });
    }
  });

  it('states a transport fault in the locale\u2019s own words and keeps the diagnostic apart', () => {
    const chrome = chromeFor('es');
    expect(
      submitFailureCopy({ kind: 'failed', detail: 'the server answered 503' }, chrome),
    ).toEqual({ text: chrome.submitFailedFallback, detail: 'the server answered 503' });
    // The reader never reads the diagnostic: the two halves are separate fields, so a host that
    // paints the text cannot paint the diagnostic by accident.
    expect(chrome.submitFailedFallback).not.toContain('503');
  });

  it('states a fault with no detail as the same sentence', () => {
    const chrome = chromeFor('fr');
    expect(submitFailureCopy({ kind: 'failed' }, chrome)).toEqual({
      text: chrome.submitFailedFallback,
      detail: undefined,
    });
  });
});

const COLOR_ARTIFACT: CompiledSchema = {
  schemaId: 'host_copy_option_labels',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_color',
      primitive: 'string',
      control: 'select',
      options: [{ code: 'red', labelKey: 'option.red' }],
    },
  ],
  messages: {
    'option.red': {
      en: { source: 'Red', locale: 'en', nodes: [{ kind: 'content', value: 'Red' }] },
      fr: { source: 'Rouge', locale: 'fr', nodes: [{ kind: 'content', value: 'Rouge' }] },
    },
  },
};

const TITLE_MESSAGES = {
  en: { source: 'Sign up', locale: 'en', nodes: [{ kind: 'content', value: 'Sign up' }] },
  fr: { source: 'Inscription', locale: 'fr', nodes: [{ kind: 'content', value: 'Inscription' }] },
} satisfies Readonly<Record<string, CompiledMessageEntry>>;

const TITLE_ARTIFACT: CompiledSchema = {
  schemaId: 'host_copy_title',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  titleKey: 'form.title',
  fields: [],
  messages: { 'form.title': TITLE_MESSAGES },
};

const SINGLE_LOCALE_TITLE_ARTIFACT: CompiledSchema = {
  schemaId: 'host_copy_single_title',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['es'],
  defaultLocale: 'es',
  titleKey: 'form.title',
  fields: [],
  messages: {
    'form.title': {
      es: { source: 'Registro', locale: 'es', nodes: [{ kind: 'content', value: 'Registro' }] },
    },
  },
};

describe('the artifact heading', () => {
  it('uses the declared non-default locale title and falls back otherwise', () => {
    expect(artifactHeading(TITLE_ARTIFACT, 'fr-CA', 'Sign-up')).toBe('Inscription');
    expect(artifactHeading(TITLE_ARTIFACT, 'en', 'Sign-up')).toBe('Sign-up');
    expect(artifactHeading(TITLE_ARTIFACT, undefined, 'Sign-up')).toBe('Sign-up');
    expect(artifactHeading(TITLE_ARTIFACT, 'de', 'Sign-up')).toBe('Sign-up');
    expect(artifactHeading(TITLE_ARTIFACT, 'not a locale', 'Sign-up')).toBe('Sign-up');
  });

  it('falls back for a single-locale artifact whatever locale is requested', () => {
    expect(artifactHeading(SINGLE_LOCALE_TITLE_ARTIFACT, 'es', 'Sign-up')).toBe('Sign-up');
    expect(artifactHeading(SINGLE_LOCALE_TITLE_ARTIFACT, 'es-MX', 'Sign-up')).toBe('Sign-up');
    expect(artifactHeading(SINGLE_LOCALE_TITLE_ARTIFACT, 'fr', 'Sign-up')).toBe('Sign-up');
    expect(artifactHeading(SINGLE_LOCALE_TITLE_ARTIFACT, undefined, 'Sign-up')).toBe('Sign-up');
  });

  it('falls back when the artifact carries no title key or usable catalogue entry', () => {
    expect(artifactHeading(DISPLAY_ARTIFACT, 'fr', 'Sign-up')).toBe('Sign-up');
    expect(artifactHeading({ ...TITLE_ARTIFACT, messages: {} }, 'fr', 'Sign-up')).toBe('Sign-up');
    expect(
      artifactHeading(
        { ...TITLE_ARTIFACT, messages: { 'form.title': { en: TITLE_MESSAGES.en } } },
        'fr',
        'Sign-up',
      ),
    ).toBe('Sign-up');
    expect(
      artifactHeading(
        { ...TITLE_ARTIFACT, messages: { 'form.title': { fr: 'Inscription' } } },
        'fr',
        'Sign-up',
      ),
    ).toBe('Sign-up');
  });
});

describe('resolving an option label', () => {
  it('reads the entry the request resolves to, not the requested spelling', () => {
    const french = hostCopyWithDisplay('fr-CA', COLOR_ARTIFACT).display;
    expect(french('red')).toBe('Rouge');
  });

  it('falls back to the document default for a language the catalogue lacks', () => {
    const german = hostCopyWithDisplay('de', COLOR_ARTIFACT).display;
    expect(german('red')).toBe('Red');
  });
});

describe('the host display', () => {
  it.each([
    ['de', '1.234,00\u00A0$'],
    ['ar', '1,234.00\u00A0$'],
  ] as const)('delegates a money value in %s to the shipped table', (locale, expected) => {
    const display = hostCopyWithDisplay(locale, DISPLAY_ARTIFACT).display;
    expect(display(MONEY_VALUE)).toBe(expected);
    expect(display(MONEY_VALUE)).toBe(formCopy(locale).display(MONEY_VALUE));
  });

  it.each([
    ['de', 'Ja, Nein'],
    ['ar', 'نعم، لا'],
  ] as const)('delegates a list in %s to the shipped table', (locale, expected) => {
    const display = hostCopyWithDisplay(locale, DISPLAY_ARTIFACT).display;
    expect(display([true, false])).toBe(expected);
    expect(display([true, false])).toBe(formCopy(locale).display([true, false]));
  });

  it.each([
    ['de', '1. September 2026'],
    ['ar', '1 سبتمبر 2026'],
  ] as const)('delegates a civil date in %s to the shipped table', (locale, expected) => {
    const display = hostCopyWithDisplay(locale, DISPLAY_ARTIFACT).display;
    expect(display(CIVIL_DATE)).toBe(expected);
    expect(display(CIVIL_DATE)).toBe(formCopy(locale).display(CIVIL_DATE));
  });

  it('keeps the host-only option label overlay', () => {
    const display = hostCopyWithDisplay('fr', COLOR_ARTIFACT).display;
    expect(display('red')).toBe('Rouge');
    // The shipped table reads a value, not an artifact message key, so the overlay is still the
    // only reader of an option label.
    expect(formCopy('fr').display('red')).toBeUndefined();
  });

  it.each([
    ['en', '1 September 2026, 8:00 AM–10:00 AM'],
    ['ar', '1 سبتمبر 2026، 8:00 ص–10:00 ص'],
    ['de', '1. September 2026, 08:00–10:00'],
    ['zh', '2026年9月1日 08:00–10:00'],
  ] as const)('labels a service window in %s on the service clock', (locale, expected) => {
    const display = hostCopyWithDisplay(locale, DISPLAY_ARTIFACT).display;
    expect(formCopy(locale).display(TIMESLOT_VALUE)).toBeUndefined();
    expect(display(TIMESLOT_VALUE)).toBe(expected);
  });

  it('reads a window that spans UTC midnight as the service evening it is', () => {
    const display = hostCopyWithDisplay('en', DISPLAY_ARTIFACT).display;
    expect(display(OVERNIGHT_VALUE)).toBe('2 September 2026, 10:00 PM–12:00 AM');
    expect(display(MIDNIGHT_ENDING_VALUE)).toBe('2 September 2026, 9:00 PM–11:00 PM');
  });

  it('keeps a sub-minute window’s precision on the service clock', () => {
    const display = hostCopyWithDisplay('en', DISPLAY_ARTIFACT).display;
    expect(
      display({
        slotId: 'slot_brief',
        localDate: '2026-09-01',
        start: '2026-09-01T09:00:00.000Z',
        end: '2026-09-01T09:00:30.000Z',
      }),
    ).toBe('1 September 2026, 8:00:00 AM–8:00:30 AM');
  });

  it('paints nothing for a window whose instants the wire cannot spell', () => {
    const display = hostCopyWithDisplay('en', DISPLAY_ARTIFACT).display;
    // A local time with no instant, and a day that does not exist: the overlay refuses rather
    // than painting digits its own clock reading cannot stand behind.
    expect(
      display({ localDate: '2026-09-01', start: '2026-09-01T09:00', end: '2026-09-01T11:00' }),
    ).toBeUndefined();
    expect(
      display({
        localDate: '2026-09-01',
        start: '2026-02-30T09:00:00.000Z',
        end: '2026-02-30T11:00:00.000Z',
      }),
    ).toBeUndefined();
  });
});
