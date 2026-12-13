import {
  formatTimeslotClockMinutes,
  renderValueText,
  validateTimeslotClockProjection,
} from '@azx-pbc/axiom-react';
import type { TimeslotClockProjector, ValueDisplay } from '@azx-pbc/axiom-react';
import type { SharedFormCopy } from '@azx-pbc/axiom-react/copy';
import { countForm, countedText } from '@azx-pbc/axiom-react/copy/mechanics';
import type { PluralForms } from '@azx-pbc/axiom-react/copy/mechanics';
import {
  DECIMAL_TEXT_PATTERN,
  INSTANT_PATTERN,
  isDurationUnit,
  isRecord,
  isTimeslotValue,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { DurationUnit, Primitive } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { HostCopyLocale } from '../locale.js';
import { isWireArray } from '../wire-value.js';
import { friendlyMediaType } from './media.js';
import type { MediaWords } from './media.js';

/**
 * How one language writes a value: its marks, its month names, and the words a count selects.
 *
 * This module is the value-formatting engine the catalogue composes. It is parameterized by one
 * language's `DisplayWords` rather than reading a nine-locale table, so a single-locale copy door
 * carries that language's marks and no other's. Nothing here touches `Intl`: the tables are the
 * contract and the same bytes render on Node, in a browser and on Hermes.
 */

/** The marks one locale prints between digits, and when it starts grouping (CLDR 48). */
export interface NumericWords {
  readonly group: string;
  readonly decimal: string;
  readonly minimumGroupingDigits: 1 | 2;
}

/** Where one locale places a currency mark beside the amount, and the gap it leaves. */
interface MoneyWords {
  readonly side: 'before' | 'after';
  readonly gap: string;
}

/** The byte-size unit symbols one language prints, base 1000 and matching `@azx-pbc/axiom-web`. */
export interface ByteUnits {
  readonly b: string;
  readonly scaled: readonly [string, string, string, string];
}

/** The unit symbols the languages that use Latin `B`/`KB` share. */
export const LATIN_BYTE_UNITS: ByteUnits = Object.freeze({
  b: 'B',
  scaled: ['KB', 'MB', 'GB', 'TB'] as const,
});

/**
 * How one language writes a civil date.
 *
 * `named` states the twelve month names and the layout that reads them; `cjk` states a date in
 * digits and marks (`2026年3月4日`) and reads no month table at all. `dateTimeGlue` is what the
 * language places between a date and the clock that follows it in an instant or a timeslot.
 */
export type DateWords =
  | {
      readonly kind: 'named';
      readonly months: readonly string[];
      readonly style: 'day-month-year' | 'day-de-month-de-year' | 'day-dot-month-year';
      readonly dateTimeGlue: string;
    }
  | { readonly kind: 'cjk'; readonly dateTimeGlue: string };

/**
 * One language's value vocabulary.
 *
 * Everything the `display` port needs to spell a value is here, so the port and the media
 * constraint sentence built beside it read one object rather than two tables that must agree.
 */
export interface DisplayWords {
  /** The word this language answers a boolean with. */
  readonly yes: string;
  readonly no: string;
  /** What separates the members of a list, in a display list and in an address alike. */
  readonly listSeparator: string;
  readonly numeric: NumericWords;
  readonly date: DateWords;
  /** The unit names a duration reads (`2 hours`, `2 часа`). */
  readonly durationUnits: Readonly<Record<DurationUnit, PluralForms>>;
  /** The noun a list of unspellable records is counted with (`3 rows`). */
  readonly rowNouns: PluralForms;
  readonly money: MoneyWords;
  /** The metre symbol beside a coordinate accuracy radius. */
  readonly metreSymbol: string;
  readonly byteUnits: ByteUnits;
}

function isDecimalText(value: string): boolean {
  return value !== '-0' && DECIMAL_TEXT_PATTERN.test(value);
}

function isCanonicalMoneyAmount(value: string): boolean {
  return /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value) && value !== '-0';
}

function groupWhole(digits: string, mark: string, minimumGroupingDigits: 1 | 2): string {
  if (digits.length < 3 + minimumGroupingDigits) return digits;
  let grouped = '';
  for (let end = digits.length; end > 0; end -= 3) {
    const start = Math.max(0, end - 3);
    const chunk = digits.slice(start, end);
    grouped = grouped === '' ? chunk : `${chunk}${mark}${grouped}`;
  }
  return grouped;
}

/** A canonical numeric text in one language's marks (`1234.5` -> `1.234,5`). */
function groupCanonicalNumericText(text: string, words: NumericWords): string {
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const grouped = groupWhole(whole, words.group, words.minimumGroupingDigits);
  const sign = negative ? '-' : '';
  const decimal = fraction === '' ? '' : `${words.decimal}${fraction}`;
  return `${sign}${grouped}${decimal}`;
}

function formatNumericText(text: string, words: NumericWords): string {
  if (isDecimalText(text) || isCanonicalMoneyAmount(text)) {
    return groupCanonicalNumericText(text, words);
  }
  return text;
}

/**
 * A byte count as the size a sentence states, in the locale's marks and unit symbols.
 *
 * The bound and the offending size pass through the same function, which is what makes
 * `Photo is 12 MB; the limit is 5 MB` compare two sizes rather than two integer byte counts.
 * Scales from B through TB (base 1000), promotes 999.95 rounding carries into the next unit, and
 * returns empty text for negative or non-finite counts, matching `@azx-pbc/axiom-web`.
 */
export function bytesText(bytes: number, numeric: NumericWords, units: ByteUnits): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  let value = bytes;
  let unitIndex = 0;
  while (unitIndex < units.scaled.length && value >= BYTE_BASE) {
    value /= BYTE_BASE;
    unitIndex += 1;
  }
  let rounded = Math.round(value * 10) / 10;
  // Rounding can carry 999.95 into the next unit. Promote that carry before rendering so the
  // reader never sees 1,000 of a unit when the larger unit states the same size more clearly.
  if (rounded >= BYTE_BASE && unitIndex < units.scaled.length) {
    rounded /= BYTE_BASE;
    unitIndex += 1;
  }
  const unit =
    unitIndex === 0
      ? units.b
      : (units.scaled[unitIndex - 1] ?? units.scaled[units.scaled.length - 1]);
  const canonical = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const text = groupCanonicalNumericText(canonical, numeric);
  return `${text} ${unit}`;
}

/** The byte base this module's sizes use: 1000, not 1024, matching `@azx-pbc/axiom-web`. */
const BYTE_BASE = 1000;

function formatDateParts(words: DateWords, year: number, month: number, day: number): string {
  const paddedYear = String(year).padStart(4, '0');
  switch (words.kind) {
    case 'cjk':
      return `${paddedYear}年${String(month)}月${String(day)}日`;
    case 'named': {
      const monthText = words.months[month - 1] ?? String(month);
      switch (words.style) {
        case 'day-de-month-de-year':
          return `${String(day)} de ${monthText} de ${paddedYear}`;
        case 'day-dot-month-year':
          return `${String(day)}. ${monthText} ${paddedYear}`;
        case 'day-month-year':
          return `${String(day)} ${monthText} ${paddedYear}`;
      }
    }
  }
}

function isCivilDateText(value: string): boolean {
  return tryParsePlainDate(value) !== undefined;
}

function isInstantText(value: string): boolean {
  return INSTANT_PATTERN.test(value) && tryParsePlainDate(value.slice(0, 10)) !== undefined;
}

function formatCivilDate(date: string, words: DateWords): string {
  return formatDateParts(
    words,
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)),
    Number(date.slice(8, 10)),
  );
}

/** The clock a canonical instant states, dropping the seconds a whole minute does not need. */
function instantClock(instant: string): string {
  const clock = instant.slice(11, 16);
  return instant.slice(17, 19) === '00' ? clock : `${clock}:${instant.slice(17, 19)}`;
}

function formatInstantText(instant: string, words: DateWords): string {
  return `${formatCivilDate(instant.slice(0, 10), words)}${words.dateTimeGlue}${instantClock(instant)} UTC`;
}

const DRAFT_UTC_INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/u;

/** Formats a draft timestamp (canonical or whole-second ISO UTC instant, or civil date) in locale text. */
export function draftTimestampText(updatedAt: string, words: DateWords): string {
  if (
    DRAFT_UTC_INSTANT_PATTERN.test(updatedAt) &&
    tryParsePlainDate(updatedAt.slice(0, 10)) !== undefined
  ) {
    return formatInstantText(updatedAt, words);
  }
  if (isCivilDateText(updatedAt)) {
    return formatCivilDate(updatedAt, words);
  }
  return updatedAt;
}

function quantityTextFor(
  value: Readonly<Record<string, unknown>>,
  words: DisplayWords,
): string | undefined {
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string' || typeof unit !== 'string') return undefined;
  return `${formatNumericText(amount, words.numeric)} ${unit}`;
}

function durationTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
  words: DisplayWords,
): string | undefined {
  const amount = value['amount'];
  const unit = value['unit'];
  if (typeof amount !== 'number' || !Number.isFinite(amount) || !isDurationUnit(unit)) {
    return undefined;
  }
  const noun = countForm(locale, amount, words.durationUnits[unit]);
  if (locale === 'ar' && cardinalCategory(locale, amount) === 'two') {
    return noun;
  }
  return `${formatNumericText(String(amount), words.numeric)} ${noun}`;
}

/** Currency symbols shared with `@azx-pbc/axiom-web`; unknown codes print beside the amount. */
const CURRENCY_SYMBOLS: ReadonlyMap<string, string> = new Map<string, string>([
  ['USD', '$'],
  ['AUD', '$'],
  ['CAD', '$'],
  ['NZD', '$'],
  ['SGD', '$'],
  ['HKD', '$'],
  ['EUR', '€'],
  ['GBP', '£'],
  ['JPY', '¥'],
  ['CNY', '¥'],
  ['INR', '₹'],
]);

function moneyText(
  value: Readonly<Record<string, unknown>>,
  words: DisplayWords,
): string | undefined {
  const minor = value['minor'];
  const currency = value['currency'];
  const scale = value['scale'];
  if (typeof minor !== 'string' || typeof currency !== 'string' || typeof scale !== 'number') {
    return undefined;
  }
  const negative = minor.startsWith('-');
  const digits = (negative ? minor.slice(1) : minor).padStart(scale + 1, '0');
  const whole = scale === 0 ? digits : digits.slice(0, digits.length - scale);
  const fraction = scale === 0 ? '' : `.${digits.slice(digits.length - scale)}`;
  const canonical = `${negative ? '-' : ''}${whole}${fraction}`;
  const amount = groupCanonicalNumericText(canonical, words.numeric);
  const sign = amount.startsWith('-') ? '-' : '';
  const unsigned = sign === '' ? amount : amount.slice(1);
  const symbol = CURRENCY_SYMBOLS.get(currency);
  const { side, gap } = words.money;
  const mark = symbol ?? currency;
  const space = symbol === undefined ? '\u00A0' : gap;
  const placed = side === 'before' ? `${mark}${space}${unsigned}` : `${unsigned}${space}${mark}`;
  return `${sign}${placed}`;
}

function addressTextFor(
  value: Readonly<Record<string, unknown>>,
  words: DisplayWords,
): string | undefined {
  const line1 = value['line1'];
  const city = value['city'];
  const country = value['country'];
  if (typeof line1 !== 'string' || typeof city !== 'string' || typeof country !== 'string') {
    return undefined;
  }
  // A postal code a country never issued is no segment at all; a present one that is not text
  // is a malformed record, so the port refuses it rather than coercing a display.
  const postalCode = value['postalCode'];
  if (postalCode !== undefined && typeof postalCode !== 'string') return undefined;
  const parts = [line1];
  const line2 = value['line2'];
  if (typeof line2 === 'string') parts.push(line2);
  parts.push(city);
  const region = value['region'];
  if (typeof region === 'string') parts.push(region);
  if (postalCode !== undefined) parts.push(postalCode);
  parts.push(country);
  return parts.filter((part) => part !== '').join(words.listSeparator);
}

function coordinateTextFor(
  value: Readonly<Record<string, unknown>>,
  words: DisplayWords,
): string | undefined {
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  if (typeof latitude !== 'string' || typeof longitude !== 'string') return undefined;
  const pair = `${latitude}${words.listSeparator}${longitude}`;
  const accuracy = value['accuracy'];
  return typeof accuracy === 'string'
    ? `${pair} ±${formatNumericText(accuracy, words.numeric)} ${words.metreSymbol}`
    : pair;
}

/** Whether a record matches the wire shape of a captured `media_ref` value. */
function isMediaRefRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof value['id'] === 'string' &&
    typeof value['mime'] === 'string' &&
    typeof value['byteSize'] === 'number' &&
    typeof value['sha256'] === 'string'
  );
}

/**
 * Formats a captured `media_ref` as `<name> · <type> · <size>` (omitting absent members).
 *
 * The wire `id` is an internal storage handle, never a human-facing label, so unnamed references
 * state their friendly type and localized size rather than leaking `id`.
 */
function mediaRefTextFor(
  value: Readonly<Record<string, unknown>>,
  words: DisplayWords,
  media: MediaWords,
  primitive?: Primitive,
): string | undefined {
  if (primitive !== 'media_ref' && !isMediaRefRecord(value)) return undefined;
  const rawName = value['name'];
  const rawFilename = value['filename'];
  const name =
    typeof rawName === 'string' && rawName !== ''
      ? rawName
      : typeof rawFilename === 'string' && rawFilename !== ''
        ? rawFilename
        : '';
  const mime = typeof value['mime'] === 'string' ? value['mime'] : '';
  const type = mime === '' ? '' : friendlyMediaType(mime);
  const byteSize = value['byteSize'];
  const size =
    typeof byteSize === 'number' && Number.isFinite(byteSize)
      ? bytesText(byteSize, words.numeric, words.byteUnits)
      : '';
  const line = [name, type, size].filter((part) => part !== '').join(' · ');
  return line === '' ? media.nouns.file : line;
}

/** Formats one canonical timeslot instant's clock using the shared locale clock convention. */
function timeslotInstantClock(
  iso: string,
  minutes: number,
  locale: HostCopyLocale,
  showSeconds: boolean,
): string {
  if (!showSeconds) return formatTimeslotClockMinutes(minutes, locale);
  return formatTimeslotClockMinutes(
    minutes,
    locale,
    Number(iso.slice(17, 19)),
    Number(iso.slice(20, 23)),
  );
}

/**
 * A timeslot as a projected clock label (when the host installed a `TimeslotClockProjector` that
 * answers for this slot) or a self-consistent UTC label otherwise.
 *
 * Without a projector, `localDate` is the service-local civil date, so pairing it with digits
 * marked `UTC` could shift a cross-midnight slot to a different day. Deriving both the date words
 * and the clock digits from the UTC instants keeps the fallback honest without a timezone
 * database; a host projector supplies its own civil date, minute range, and optional zone label.
 */
function timeslotTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
  words: DisplayWords,
  projectTimeslot?: TimeslotClockProjector,
): string | undefined {
  if (!isTimeslotValue(value)) return undefined;
  const { start, end } = value;
  const showSeconds = start.slice(17, 23) !== '00.000' || end.slice(17, 23) !== '00.000';
  if (projectTimeslot !== undefined) {
    const raw = projectTimeslot(value);
    if (raw !== undefined) {
      const projected = validateTimeslotClockProjection(raw);
      const dateText = formatCivilDate(projected.localDate, words.date);
      const startText = timeslotInstantClock(start, projected.startMinutes, locale, showSeconds);
      const endText = timeslotInstantClock(end, projected.endMinutes, locale, showSeconds);
      const suffix = projected.zoneLabel === undefined ? '' : ` ${projected.zoneLabel}`;
      return `${dateText}${words.date.dateTimeGlue}${startText}–${endText}${suffix}`;
    }
  }
  const startMinutes = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16));
  const endMinutes = Number(end.slice(11, 13)) * 60 + Number(end.slice(14, 16));
  return `${formatCivilDate(start.slice(0, 10), words.date)}${words.date.dateTimeGlue}${timeslotInstantClock(start, startMinutes, locale, showSeconds)}–${timeslotInstantClock(end, endMinutes, locale, showSeconds)} UTC`;
}

/** Reads an own property without consulting the prototype chain. */
function ownMember(value: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

/** Whether a record matches the wire shape of a captured `signature_ref` value. */
function isSignatureRefRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof ownMember(value, 'id') === 'string' &&
    typeof ownMember(value, 'mediaRefId') === 'string' &&
    typeof ownMember(value, 'signerRole') === 'string' &&
    typeof ownMember(value, 'signedAt') === 'string' &&
    typeof ownMember(value, 'dataHash') === 'string'
  );
}

/**
 * Whether a record carries the four members of a timeslot, readable window or not.
 *
 * Deliberately shallower than `isTimeslotValue`: an array of records is excluded from being
 * counted as repeating rows by what the records claim to be, so a slot whose window the device
 * cannot police must still not read as `1 row`. It is left to the per-item display port, which
 * refuses it rather than fabricating prose or counting it as a row.
 */
function isTimeslotRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof value['slotId'] === 'string' &&
    value['slotId'] !== '' &&
    typeof value['localDate'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

/**
 * Formats a captured `signature_ref` through the locale's `signed` formatter.
 *
 * The wire `id` is an internal storage handle and is never output here.
 */
function signatureRefTextFor(
  value: Readonly<Record<string, unknown>>,
  signed: SharedFormCopy['signed'],
  primitive?: Primitive,
): string | undefined {
  if (primitive !== 'signature_ref' && !isSignatureRefRecord(value)) return undefined;
  const rawSignedAt = ownMember(value, 'signedAt');
  const signedAt = typeof rawSignedAt === 'string' && rawSignedAt !== '' ? rawSignedAt : undefined;
  const rawTargets = ownMember(value, 'coveredTargets');
  const covered = Array.isArray(rawTargets) ? rawTargets.length : undefined;
  return signed(signedAt, covered);
}

/** Formats one structured wire record (money, address, coordinate, quantity, duration, media, signature, or timeslot). */
function structuredRecordText(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
  words: DisplayWords,
  media: MediaWords,
  signed: SharedFormCopy['signed'],
  primitive?: Primitive,
  projectTimeslot?: TimeslotClockProjector,
): string | undefined {
  return (
    moneyText(value, words) ??
    addressTextFor(value, words) ??
    coordinateTextFor(value, words) ??
    quantityTextFor(value, words) ??
    durationTextFor(value, locale, words) ??
    mediaRefTextFor(value, words, media, primitive) ??
    signatureRefTextFor(value, signed, primitive) ??
    timeslotTextFor(value, locale, words, projectTimeslot)
  );
}

/**
 * The host's display text for booleans, lists, decimals, money amounts, addresses, coordinates,
 * quantities, durations, timeslots, dates, UTC instants, and row-array counts, without touching
 * `Intl`.
 *
 * Plain string primitives (such as a year `"2026"` or reference `"1234567"`) are never re-grouped.
 * A projected port is rebuilt around the projector, so a timeslot names the host's clock; the
 * base port is the same function with no projector bound.
 */
export function displayFor(
  locale: HostCopyLocale,
  words: DisplayWords,
  media: MediaWords,
  signed: SharedFormCopy['signed'],
  projectTimeslot?: TimeslotClockProjector,
): ValueDisplay {
  const display: ValueDisplay = (value, primitive, itemPrimitive) => {
    if (isRecord(value) && primitive !== 'record') {
      const structured = structuredRecordText(
        value,
        locale,
        words,
        media,
        signed,
        primitive,
        projectTimeslot,
      );
      if (structured !== undefined) return structured;
    }
    if (typeof value === 'string') {
      if (primitive === 'decimal') {
        return isDecimalText(value) ? groupCanonicalNumericText(value, words.numeric) : undefined;
      }
      if (primitive === 'date') {
        return isCivilDateText(value) ? formatCivilDate(value, words.date) : undefined;
      }
      if (primitive === 'instant') {
        return isInstantText(value) ? formatInstantText(value, words.date) : undefined;
      }
      if (primitive !== undefined) return undefined;
      if (isCivilDateText(value)) return formatCivilDate(value, words.date);
      if (isInstantText(value)) return formatInstantText(value, words.date);
      if (value.includes('.') && isDecimalText(value)) {
        return groupCanonicalNumericText(value, words.numeric);
      }
      return undefined;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      const text = String(value);
      if (isDecimalText(text)) return groupCanonicalNumericText(text, words.numeric);
    }
    if (typeof value === 'boolean') return value ? words.yes : words.no;
    if (isWireArray(value)) {
      // A declared repeating-record array (`itemPrimitive === 'record'`) always summarizes as a
      // row count even when row member keys overlap with structured primitives such as duration.
      // Untyped arrays format structured value lists (money[], quantity[], duration[], address[],
      // coordinate[], media_ref[], signature_ref[], and timeslot[]) per item instead of summarizing
      // as rows, so a record this port can spell is never counted as an unreadable row. A record
      // shaped like a timeslot stays one even when its window is unreadable: it is a slot the
      // device cannot police, not a repeating record.
      const isRowArray =
        value.length > 0 &&
        (itemPrimitive === 'record'
          ? value.every(isRecord)
          : itemPrimitive === undefined &&
            value.every(
              (entry) =>
                isRecord(entry) &&
                !isMediaRefRecord(entry) &&
                !isSignatureRefRecord(entry) &&
                !isTimeslotRecord(entry) &&
                structuredRecordText(entry, locale, words, media, signed) === undefined,
            ));
      if (isRowArray) {
        return countedText(locale, value.length, words.rowNouns);
      }
      return value
        .map((entry) =>
          entry === null
            ? ''
            : (display(entry, itemPrimitive) ?? renderValueText(entry, undefined, itemPrimitive)),
        )
        .join(words.listSeparator);
    }
    return undefined;
  };
  return display;
}
