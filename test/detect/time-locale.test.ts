import { afterEach, describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  daysBetween,
  formatPlainDate,
  instantToEpochMilliseconds,
  minutesBetweenInstants,
  monthsBetween,
  parseInstant,
  parsePlainDate,
  resolveSchemaLocale,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import { checkReadiness } from '@azx-pbc/axiom-runtime/cache';
import {
  cardinalCategory,
  formatCatalogueMessage,
  formatMessage,
} from '@azx-pbc/axiom-runtime/messages';
import type { CompiledMessage, MessageNode } from '@azx-pbc/axiom-runtime';
import type { LocaleCatalogue, PluralCategory } from '@azx-pbc/axiom-runtime/messages';

/**
 * Detection suite for the date/time-window and plural-selection boundaries.
 *
 * Every assertion states the answer a clause requires, not the shape of the implementation:
 * `EXPR-13.1.1`–`EXPR-13.1.7` for civil dates and instants, `MODEL-2.1.13` for a timeslot,
 * `DATA-2.1.3` for the half-open dataset window, `CANON-5.1.3` for readiness, and
 * `MODEL-6.1.1`–`MODEL-6.1.6` for cardinal selection and catalogue fallback.
 */

afterEach(() => {
  delete process.env['TZ'];
});

/** A civil date literal parsed through the boundary reader. */
const date = (text: string) => parsePlainDate(text);

// ---------------------------------------------------------------------------
// Civil dates: leap day, month end, and year boundaries (EXPR-13.1.2–13.1.4)
// ---------------------------------------------------------------------------

describe('civil-date boundaries', () => {
  it('keeps 29 February a real day only in a Gregorian leap year', () => {
    expect(formatPlainDate(date('2024-02-29'))).toBe('2024-02-29');
    expect(formatPlainDate(date('2000-02-29'))).toBe('2000-02-29');
    // 1900 is divisible by 4 but not a leap year; 2100 likewise.
    expect(() => parsePlainDate('1900-02-29')).toThrow(/civil date/);
    expect(() => parsePlainDate('2100-02-29')).toThrow(/civil date/);
    // 2026 is not a leap year, so 29 February has no successor to normalise into.
    expect(() => parsePlainDate('2026-02-29')).toThrow(/civil date/);
    expect(() => parsePlainDate('2026-02-30')).toThrow(/civil date/);
  });

  it('steps across 29 February by whole civil days', () => {
    expect(formatPlainDate(addDays(date('2024-02-28'), 1))).toBe('2024-02-29');
    expect(formatPlainDate(addDays(date('2024-02-29'), 1))).toBe('2024-03-01');
    expect(formatPlainDate(addDays(date('2024-03-01'), -1))).toBe('2024-02-29');
    expect(formatPlainDate(addDays(date('2026-02-28'), 1))).toBe('2026-03-01');
  });

  it('round-trips the year-zero and 400-year-era leap boundaries', () => {
    // Year 0 is a leap year in the proleptic Gregorian calendar, and 2000-02-29 is the last
    // day of a 400-year era: both are days off-by-one calendars commonly mishandle.
    expect(formatPlainDate(addDays(date('0000-02-28'), 1))).toBe('0000-02-29');
    expect(formatPlainDate(addDays(date('0000-02-29'), 1))).toBe('0000-03-01');
    expect(formatPlainDate(addDays(date('0000-12-31'), 1))).toBe('0001-01-01');
    expect(formatPlainDate(addDays(date('2000-02-29'), -1))).toBe('2000-02-28');
    expect(formatPlainDate(addDays(date('2000-03-01'), -1))).toBe('2000-02-29');
  });

  it('clamps a month shift to the last day of the target month', () => {
    expect(formatPlainDate(addMonths(date('2026-01-31'), 1))).toBe('2026-02-28');
    expect(formatPlainDate(addMonths(date('2024-01-31'), 1))).toBe('2024-02-29');
    expect(formatPlainDate(addMonths(date('2026-03-31'), -1))).toBe('2026-02-28');
    expect(formatPlainDate(addMonths(date('2026-08-31'), 1))).toBe('2026-09-30');
    expect(formatPlainDate(addMonths(date('2025-12-31'), 2))).toBe('2026-02-28');
  });

  it('crosses a year boundary in both directions', () => {
    expect(formatPlainDate(addDays(date('2026-12-31'), 1))).toBe('2027-01-01');
    expect(formatPlainDate(addDays(date('2027-01-01'), -1))).toBe('2026-12-31');
    expect(formatPlainDate(addDays(date('2024-12-31'), 1))).toBe('2025-01-01');
    expect(formatPlainDate(addMonths(date('2026-12-31'), 1))).toBe('2027-01-31');
    expect(formatPlainDate(addMonths(date('2026-01-15'), -1))).toBe('2025-12-15');
    expect(parsePlainDate('9999-12-31')).toEqual({ year: 9999, month: 12, day: 31 });
    expect(() => addDays(date('9999-12-31'), 1)).toThrow(/outside 0\.\.9999/);
  });

  it('truncates signed whole days and months toward zero', () => {
    expect(daysBetween(date('2026-12-31'), date('2027-01-01'))).toBe(1);
    expect(daysBetween(date('2027-01-01'), date('2026-12-31'))).toBe(-1);
    // `[EXPR-13.1.4]`: a month is whole when the clamped shift lands on the target day. Jan 31
    // plus one month is Feb 28 (`[EXPR-13.1.3]`), so the 31st to the month's last day is one
    // month; one day earlier is not. This is the language's rule, not `Temporal.until`'s.
    expect(monthsBetween(date('2026-01-31'), date('2026-02-28'))).toBe(1);
    expect(monthsBetween(date('2026-01-31'), date('2026-02-27'))).toBe(0);
    expect(monthsBetween(date('2026-02-28'), date('2026-01-31'))).toBe(-1);
    expect(monthsBetween(date('2025-12-31'), date('2026-01-30'))).toBe(0);
    expect(monthsBetween(date('2025-12-31'), date('2026-01-31'))).toBe(1);
    expect(monthsBetween(date('2026-02-28'), date('2026-03-31'))).toBe(1);
    expect(monthsBetween(date('2026-04-30'), date('2026-01-31'))).toBe(-3);
  });

  it('is independent of the host time zone', () => {
    // No branch may consult a zone or a clock: the same civil inputs answer the same with the
    // process in a zone that springs forward in March and falls back in November.
    const answers = () =>
      [
        formatPlainDate(addDays(date('2026-03-08'), 1)),
        formatPlainDate(addDays(date('2026-11-01'), 1)),
        formatPlainDate(addMonths(date('2026-01-31'), 1)),
        String(daysBetween(date('2026-03-07'), date('2026-03-09'))),
      ].join('|');
    delete process.env['TZ'];
    const utc = answers();
    process.env['TZ'] = 'America/New_York';
    const newYork = answers();
    process.env['TZ'] = 'Pacific/Kiritimati';
    expect(newYork).toBe(utc);
    expect(answers()).toBe(utc);
  });
});

// ---------------------------------------------------------------------------
// Instants: DST, midnight, and truncation (EXPR-13.1.5)
// ---------------------------------------------------------------------------

describe('instant boundaries', () => {
  it('counts elapsed UTC minutes across a spring-forward and a fall-back', () => {
    // 01:30 EST (06:30Z) to 03:30 EDT (07:30Z): one elapsed hour although the wall clock
    // advances two. A local-time subtraction answers 120 and is wrong.
    expect(minutesBetweenInstants('2026-03-08T06:30:00.000Z', '2026-03-08T07:30:00.000Z')).toBe(60);
    // 01:30 EDT (05:30Z) to 01:30 EST (06:30Z): the wall clock stands still, but an hour
    // elapsed. A local-time subtraction answers 0 and is wrong.
    expect(minutesBetweenInstants('2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z')).toBe(60);
  });

  it('converts midnight of the DST day to the absolute epoch instant', () => {
    expect(instantToEpochMilliseconds('2026-03-08T00:00:00.000Z')).toBe(
      Date.UTC(2026, 2, 8, 0, 0, 0, 0),
    );
    expect(instantToEpochMilliseconds('2026-11-01T00:00:00.000Z')).toBe(
      Date.UTC(2026, 10, 1, 0, 0, 0, 0),
    );
  });

  it('truncates sub-minute differences toward zero, never returning negative zero', () => {
    expect(minutesBetweenInstants('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:59.999Z')).toBe(0);
    const backwards = minutesBetweenInstants(
      '2026-01-01T00:00:59.999Z',
      '2026-01-01T00:00:00.000Z',
    );
    expect(backwards).toBe(0);
    expect(Object.is(backwards, -0)).toBe(false);
    expect(minutesBetweenInstants('2026-01-01T00:00:00.000Z', '2026-01-01T00:01:00.000Z')).toBe(1);
    expect(minutesBetweenInstants('2026-01-01T00:01:00.000Z', '2026-01-01T00:00:00.000Z')).toBe(-1);
  });

  it('refuses a clock field a canonical instant cannot spell, at midnight and after', () => {
    for (const text of [
      '2026-03-08T24:00:00.000Z',
      '2026-03-08T00:60:00.000Z',
      '2026-03-08T00:00:60.000Z',
      '2026-02-29T00:00:00.000Z',
    ]) {
      expect(() => parseInstant(text), text).toThrow(/instant|civil date/);
    }
  });
});

// ---------------------------------------------------------------------------
// Timeslot: midnight and inclusive/exclusive endpoints (MODEL-2.1.13)
// ---------------------------------------------------------------------------

describe('timeslot endpoints', () => {
  const declaration = { primitive: 'timeslot' } as const;
  const slot = (start: string, end: string, localDate = start.slice(0, 10)) => ({
    slotId: 'slot_1',
    localDate,
    start,
    end,
  });

  it('accepts a whole local day that starts and ends at midnight', () => {
    const wholeDay = slot('2026-03-08T00:00:00.000Z', '2026-03-09T00:00:00.000Z', '2026-03-08');
    expect(toWireValue(wholeDay, 'f_slot', declaration)).toEqual(wholeDay);
  });

  it('treats start as inclusive and end as exclusive, so a zero-width slot is refused', () => {
    const start = '2026-03-08T09:00:00.000Z';
    // [start, start) holds no instant and is not a slot.
    expect(() => toWireValue(slot(start, start), 'f_slot', declaration)).toThrow(
      /start must be before .*end/,
    );
    // One millisecond of width is a slot; the end itself is not part of the interval.
    const oneMillisecond = slot(start, '2026-03-08T09:00:00.001Z');
    expect(toWireValue(oneMillisecond, 'f_slot', declaration)).toEqual(oneMillisecond);
    // An end one millisecond before the start is the empty interval the other way round.
    expect(() =>
      toWireValue(slot(start, '2026-03-08T08:59:59.999Z'), 'f_slot', declaration),
    ).toThrow(/start must be before .*end/);
  });

  it('accepts a slot that crosses midnight, month end, and the year end', () => {
    const overnight = slot('2026-12-31T23:00:00.000Z', '2027-01-01T01:00:00.000Z', '2026-12-31');
    expect(toWireValue(overnight, 'f_slot', declaration)).toEqual(overnight);
    const monthEnd = slot('2026-01-31T23:30:00.000Z', '2026-02-01T00:30:00.000Z', '2026-01-31');
    expect(toWireValue(monthEnd, 'f_slot', declaration)).toEqual(monthEnd);
  });

  it('refuses a malformed local date or a non-canonical instant at either endpoint', () => {
    expect(() =>
      toWireValue(
        slot('2026-03-08T09:00:00.000Z', '2026-03-08T10:00:00.000Z', '2026-02-30'),
        'f_slot',
        declaration,
      ),
    ).toThrow(/localDate|civil date/);
    for (const bad of [
      '2026-03-08T24:00:00.000Z',
      '2026-03-08T09:00:00Z',
      '2026-03-08T09:00:00.000+00:00',
    ]) {
      expect(() =>
        toWireValue(slot(bad, '2026-03-09T10:00:00.000Z'), 'f_slot', declaration),
      ).toThrow(/instant/);
    }
  });
});

// ---------------------------------------------------------------------------
// Dataset windows: half-open [effectiveFrom, effectiveTo), across a year end
// ---------------------------------------------------------------------------

describe('dataset date windows', () => {
  const requirement = { artifactId: 't_price', artifactVersion: 3, sha256: 'a'.repeat(64) };
  const held = [
    {
      artifactId: 't_price',
      artifactVersion: 3,
      sha256: 'a'.repeat(64),
      binding: 'data' as const,
      effectiveFrom: '2025-12-01',
      effectiveTo: '2026-02-01',
    },
  ];
  const report = (from: string, to: string) => checkReadiness([requirement], held, { from, to });

  it('covers a required range that crosses the year end', () => {
    expect(report('2025-12-31', '2026-01-01').available).toEqual([requirement]);
    expect(report('2025-12-01', '2026-01-31').available).toEqual([requirement]);
  });

  it('includes effectiveFrom and excludes effectiveTo', () => {
    expect(report('2025-12-01', '2025-12-01').available).toEqual([requirement]);
    expect(report('2026-01-31', '2026-01-31').available).toEqual([requirement]);
    // The end date itself is outside the window.
    expect(report('2026-02-01', '2026-02-01').stale).toEqual([requirement]);
    expect(report('2025-11-30', '2025-12-01').stale).toEqual([requirement]);
  });

  it('covers 29 February for a window that includes the leap day', () => {
    const leap = [
      {
        artifactId: 't_price',
        artifactVersion: 3,
        sha256: 'a'.repeat(64),
        binding: 'data' as const,
        effectiveFrom: '2024-02-29',
        effectiveTo: '2024-03-01',
      },
    ];
    expect(
      checkReadiness([requirement], leap, { from: '2024-02-29', to: '2024-02-29' }).available,
    ).toEqual([requirement]);
    expect(
      checkReadiness([requirement], leap, { from: '2024-03-01', to: '2024-03-01' }).stale,
    ).toEqual([requirement]);
  });
});

// ---------------------------------------------------------------------------
// Plural categories: six forms, decimals, and magnitude (MODEL-6.1.1–6.1.2)
// ---------------------------------------------------------------------------

describe('cardinal plural boundaries', () => {
  /** The CLDR 49 cardinal chart for the locales with more than two categories. */
  const chart: readonly (readonly [string, string | number, PluralCategory])[] = [
    ['ar', 0, 'zero'],
    ['ar', 1, 'one'],
    ['ar', 2, 'two'],
    ['ar', 3, 'few'],
    ['ar', 11, 'many'],
    ['ar', 100, 'other'],
    ['ar', 103, 'few'],
    ['ar', 111, 'many'],
    ['ar', 202, 'other'],
    ['ru', 0, 'many'],
    ['ru', 1, 'one'],
    ['ru', 2, 'few'],
    ['ru', 5, 'many'],
    ['ru', 11, 'many'],
    ['ru', 21, 'one'],
    ['ru', 22, 'few'],
    ['ru', 25, 'many'],
    ['pl', 0, 'many'],
    ['pl', 1, 'one'],
    ['pl', 2, 'few'],
    ['pl', 5, 'many'],
    ['pl', 12, 'many'],
    ['pl', 22, 'few'],
    ['pl', 25, 'many'],
    ['pl', 101, 'many'],
    ['ja', 0, 'other'],
    ['ja', 1, 'other'],
    ['ja', 2, 'other'],
    ['ja', 11, 'other'],
  ];

  it.each(chart)('answers %s for %s as %s', (locale, count, expected) => {
    expect(cardinalCategory(locale, count)).toBe(expected);
  });

  it('reads the visible fraction digits of a decimal operand', () => {
    // CLDR reads `v`, so a trailing zero is not the integer: `1.0` is not `one` where the
    // rule requires v = 0.
    expect(cardinalCategory('en', 1)).toBe('one');
    expect(cardinalCategory('en', '1.0')).toBe('other');
    expect(cardinalCategory('pl', 1)).toBe('one');
    expect(cardinalCategory('pl', '1.0')).toBe('other');
    expect(cardinalCategory('pl', '1.5')).toBe('other');
    expect(cardinalCategory('pl', '2.5')).toBe('other');
    expect(cardinalCategory('ru', '21.0')).toBe('other');
    expect(cardinalCategory('ru', '21')).toBe('one');
    // Arabic's `few` and `many` read the integer part, which `3.0` still has.
    expect(cardinalCategory('ar', '3.0')).toBe('few');
    expect(cardinalCategory('ar', '3.5')).toBe('other');
  });

  it('selects on the magnitude of a negative count', () => {
    expect(cardinalCategory('en', -1)).toBe('one');
    expect(cardinalCategory('ru', -2)).toBe('few');
    expect(cardinalCategory('ru', -5)).toBe('many');
    expect(cardinalCategory('ar', -3)).toBe('few');
    expect(cardinalCategory('pl', '-1.0')).toBe('other');
  });
});

// ---------------------------------------------------------------------------
// Message rendering: offset, translation fallback, and missing entries
// ---------------------------------------------------------------------------

const content = (value: string): MessageNode => ({ kind: 'content', value });

function pluralMessage(
  locale: string,
  offset: number,
  cases: Readonly<Record<string, readonly MessageNode[]>>,
): CompiledMessage {
  return {
    source: '{count, plural, other {#}}',
    locale,
    nodes: [{ kind: 'plural', name: 'count', offset, cases }],
  };
}

describe('plural rendering with a decimal count and an offset', () => {
  it('selects the category of count minus offset, preserving the visible fraction', () => {
    // ICU MF1: `offset:1` selects on 1.0 - 1 = 0.0, and Polish puts 0.0 in `other`. The
    // rendered `#` is the offset-adjusted count, so its visible fraction is `0.0`.
    const message = pluralMessage('pl', 1, {
      one: [content('one ')],
      few: [content('few ')],
      many: [content('many ')],
      other: [{ kind: 'content', value: 'other ' }, { kind: 'pound' }],
    });
    expect(formatMessage(message, 'pl', { count: '1.0' })).toBe('other 0.0');
  });

  it('matches an exact branch on the original decimal amount, before the offset', () => {
    const message = pluralMessage('pl', 1, {
      '=1': [content('exactly one')],
      other: [{ kind: 'pound' }],
    });
    expect(formatMessage(message, 'pl', { count: '1.0' })).toBe('exactly one');
  });
});

describe('catalogue translation fallback', () => {
  const text = (locale: string): CompiledMessage => ({
    source: `${locale} text`,
    locale,
    nodes: [content(`${locale} text`)],
  });
  const complete: LocaleCatalogue = {
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    messages: { greeting: { en: text('en'), fr: text('fr') } },
  };

  it('shows the default locale when the host states none', () => {
    expect(resolveSchemaLocale(complete, undefined)).toEqual({
      ok: true,
      locale: 'en',
      match: 'default',
    });
    expect(formatCatalogueMessage(complete, 'greeting', undefined)).toBe('en text');
  });

  it('falls back to the default for an unsupported tag, unless the caller is strict', () => {
    expect(resolveSchemaLocale(complete, 'de-DE')).toEqual({
      ok: true,
      locale: 'en',
      match: 'default',
    });
    expect(formatCatalogueMessage(complete, 'greeting', 'de-DE')).toBe('en text');
    expect(resolveSchemaLocale(complete, 'de-DE', { strict: true })).toEqual({
      ok: false,
      reason: 'unsupported_tag',
    });
  });

  it('resolves a region to its declared language rather than a sibling region', () => {
    const regions: LocaleCatalogue = {
      locales: ['en-US', 'fr-FR'],
      defaultLocale: 'fr-FR',
      messages: { greeting: { 'en-US': text('en-US'), 'fr-FR': text('fr-FR') } },
    };
    expect(formatCatalogueMessage(regions, 'greeting', 'en-AU')).toBe('fr-FR text');
    expect(formatCatalogueMessage(regions, 'greeting', 'fr-ca')).toBe('fr-FR text');
  });

  it('does not render a missing translation in another locale', () => {
    // MODEL-1.1.6 / MODEL-6.1.4: every entry states every declared locale, and a half-
    // translated entry is a compiler error. The runtime must refuse it, never render the
    // reader a language the catalogue says is not theirs.
    const halfTranslated: LocaleCatalogue = {
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      messages: { greeting: { en: text('en') } },
    };
    expect(() => formatCatalogueMessage(halfTranslated, 'greeting', 'fr')).toThrow(
      /has no `fr` entry/,
    );
    // An unsupported request still falls back to the complete default entry; only a declared
    // locale whose entry is absent is a refusal.
    expect(formatCatalogueMessage(halfTranslated, 'greeting', 'de')).toBe('en text');
  });

  it('answers a single-locale catalogue without pretending the request matched', () => {
    const one: LocaleCatalogue = {
      locales: ['en'],
      defaultLocale: 'en',
      messages: { greeting: { en: text('en') } },
    };
    expect(resolveSchemaLocale(one, 'fr')).toEqual({ ok: true, locale: 'en', match: 'single' });
    expect(formatCatalogueMessage(one, 'greeting', 'fr')).toBe('en text');
  });
});
