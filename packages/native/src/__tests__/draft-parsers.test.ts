import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  civilFromDays,
  formatClockTime,
  formatPlainDate,
  parseClockTime,
  parseInstant,
} from '@azx-pbc/axiom-runtime';
import {
  isInstantPrefix,
  isTimePrefix,
  parseCoordinateMember,
  parseInstantDraft,
  parseTimeDraft,
} from '../draft-parsers.js';

/**
 * Unit and property verification for the native renderer's buffered draft parsers.
 *
 * Every prefix classifier is tethered directly to `@azx-pbc/axiom-runtime`'s `parseClockTime` and
 * `parseInstant` contracts so valid runtime values are always reachable character by character and
 * every accepted value round-trips through the runtime parser.
 */

const clockTimeArb = fc.record({
  hours: fc.integer({ min: 0, max: 23 }),
  minutes: fc.integer({ min: 0, max: 59 }),
  seconds: fc.integer({ min: 0, max: 59 }),
});

/** Valid civil dates across 0000-01-01..9999-12-31, generated via civil day count to include leap days. */
const instantPartsArb = fc.record({
  days: fc.integer({ min: -719_528, max: 2_932_896 }),
  hours: fc.integer({ min: 0, max: 23 }),
  minutes: fc.integer({ min: 0, max: 59 }),
  seconds: fc.integer({ min: 0, max: 59 }),
  millis: fc.integer({ min: 0, max: 999 }),
});

const pad2 = (value: number): string => String(value).padStart(2, '0');
const pad3 = (value: number): string => String(value).padStart(3, '0');

describe('time draft parser tethered to runtime parseClockTime', () => {
  it('accepts every proper prefix of any valid HH:MM or HH:MM:SS time and round-trips complete values', () => {
    fc.assert(
      fc.property(clockTimeArb, fc.boolean(), (time, includeZeroSeconds) => {
        const spelling =
          time.seconds === 0 && !includeZeroSeconds
            ? `${pad2(time.hours)}:${pad2(time.minutes)}`
            : `${pad2(time.hours)}:${pad2(time.minutes)}:${pad2(time.seconds)}`;
        for (let len = 1; len < spelling.length; len += 1) {
          const prefix = spelling.slice(0, len);
          const parsed = parseTimeDraft(prefix);
          expect(parsed.kind === 'partial' || parsed.kind === 'value').toBe(true);
          expect(isTimePrefix(prefix)).toBe(true);
        }
        const full = parseTimeDraft(spelling);
        expect(full).toEqual({ kind: 'value', value: formatClockTime(time) });
        if (full.kind === 'value') {
          expect(parseClockTime(full.value)).toEqual(time);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('never emits a value that runtime parseClockTime refuses', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 16 }), (raw) => {
        const parsed = parseTimeDraft(raw);
        if (parsed.kind === 'value') {
          expect(() => parseClockTime(parsed.value)).not.toThrow();
        }
      }),
      { numRuns: 300 },
    );
  });

  it.each(['24:00', '25:99', '12:60', '12:00:60', '9:30', '09:30:000', 'ab:cd'])(
    'refuses invalid time spelling %s',
    (invalid) => {
      expect(parseTimeDraft(invalid)).toEqual({ kind: 'invalid' });
    },
  );
});

describe('instant draft parser tethered to runtime parseInstant', () => {
  it('accepts every proper prefix of canonical and whole-second UTC instants and round-trips complete values', () => {
    fc.assert(
      fc.property(instantPartsArb, fc.boolean(), (parts, wholeSecond) => {
        const date = formatPlainDate(civilFromDays(parts.days));
        const clock = `${pad2(parts.hours)}:${pad2(parts.minutes)}:${pad2(parts.seconds)}`;
        const canonical = `${date}T${clock}.${pad3(wholeSecond ? 0 : parts.millis)}Z`;
        const spelling = wholeSecond ? `${date}T${clock}Z` : canonical;

        for (let len = 1; len < spelling.length; len += 1) {
          const prefix = spelling.slice(0, len);
          expect(isInstantPrefix(prefix)).toBe(true);
          expect(parseInstantDraft(prefix)).toEqual({ kind: 'partial' });
        }

        const full = parseInstantDraft(spelling);
        expect(full).toEqual({ kind: 'value', value: canonical });
        if (full.kind === 'value') {
          expect(parseInstant(full.value)).toBe(canonical);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('never emits a value that runtime parseInstant refuses', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (raw) => {
        const parsed = parseInstantDraft(raw);
        if (parsed.kind === 'value') {
          expect(parseInstant(parsed.value)).toBe(parsed.value);
        }
      }),
      { numRuns: 300 },
    );
  });

  it.each([
    '2026-02-30T09:30:00.000Z',
    '2026-02-30T09:30:00Z',
    '2025-02-29T12:00:00.000Z',
    '2026-04-31T00:00:00.000Z',
    '2026-13-01T00:00:00.000Z',
    '2026-09-01T24:00:00.000Z',
    '2026-09-01T09:30:00+02:00',
  ])('refuses invalid calendar or non-UTC instant %s', (invalid) => {
    expect(parseInstantDraft(invalid)).toEqual({ kind: 'invalid' });
  });

  it('accepts leap day 2024-02-29 and normalises whole-second Z spelling to .000Z', () => {
    expect(parseInstantDraft('2024-02-29T09:30:00Z')).toEqual({
      kind: 'value',
      value: '2024-02-29T09:30:00.000Z',
    });
  });
});

describe('coordinate member decimal parser', () => {
  it.each(['-', '+', '.', '-.', '+.', '-0', '12.', '-12.', '+12.', '-0.'])(
    'treats %s as a partial draft during entry',
    (partial) => {
      expect(parseCoordinateMember(partial, '-90', '90')).toEqual({ kind: 'partial' });
    },
  );

  it.each([
    ['51.50', '51.5'],
    ['.5', '0.5'],
    ['-.5', '-0.5'],
    ['+12.50', '12.5'],
    ['0051.5', '51.5'],
    ['0.0', '0'],
    ['-90', '-90'],
    ['90', '90'],
  ] as const)('canonicalises lenient decimal %s to %s', (raw, expected) => {
    expect(parseCoordinateMember(raw, '-90', '90')).toEqual({ kind: 'value', value: expected });
  });

  it.each([
    ['95', '-90', '90'],
    ['-90.0000000000000000001', '-90', '90'],
    ['90.0000000000000000001', '-90', '90'],
    ['180.0000000000000000001', '-180', '180'],
    ['-181', '-180', '180'],
  ] as const)('reports out-of-range exact decimal %s for [%s, %s]', (raw, low, high) => {
    expect(parseCoordinateMember(raw, low, high)).toEqual({ kind: 'range' });
  });

  it.each(['1e3', 'abc', '1.2.3', '--1', '51,5'])('refuses non-decimal %s', (invalid) => {
    expect(parseCoordinateMember(invalid, '-90', '90')).toEqual({ kind: 'invalid' });
  });
});
