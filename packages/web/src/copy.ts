import { createContext, useContext } from 'react';
import type { Context } from 'react';
import { renderValueText, useTimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  countForm,
  countedText,
  createMediaConstraint,
  resolveCopyLocale,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy';
import type {
  MediaConstraint,
  MediaConstraintFormatters,
  PluralForms,
  SharedFormCopy,
} from '@azx-pbc/axiom-react/copy';
import { isDurationUnit, isRecord } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import type { TimeslotClockProjector, ValueDisplay } from '@azx-pbc/axiom-react';
import type { DurationUnit, Primitive } from '@azx-pbc/axiom-runtime';
import { COUNTRY_NAMES } from './format/country-names.js';
import type { CountryLocale } from './format/country-names.js';
import { formatBytes } from './format/bytes.js';
import {
  formatCivilDate,
  formatInstant,
  isCivilDateString,
  isInstantString,
} from './format/date.js';
import { DEFAULT_DIGIT_POLICY } from './format/digits.js';
import { LOCALES, resolveLocale } from './format/locale.js';
import type { Locale } from './format/locale.js';
import {
  mediaTypeNameIn,
  mediaTypePluralIn,
  mediaTypeSeparatorIn,
  mediaTypeShortName,
} from './format/media-type.js';
import { isCanonicalMoneyText } from './format/money.js';
import { formatDecimal, groupCanonicalNumericText, isDecimalString } from './format/number.js';
import {
  projectTimeslotSlot,
  projectedWindowLabel,
  slotOf,
  utcWindowLabel,
} from './schedule/clock.js';
import { isWireArray } from './wire-value.js';

/**
 * The host's copy for the failures an artifact states no message key for.
 *
 * The runtime and the bindings deliberately invent no i18n key for `required`, `invalid-value`,
 * `access` or a refused screen, because an artifact that never declared one cannot be given one
 * here. A host must therefore supply the words — and must supply them *per locale*, or a Spanish
 * form shows a Spanish label inside an English sentence. This module is that host: one catalogue
 * for each of the nine shipped locales, and an English default for a tag outside them.
 *
 * The two ports below follow the same rule. A buffered entry refuses with a stable reason key,
 * which the host translates here; and a boolean or a list has no locale-neutral spelling, so the
 * host supplies the text through `display`, which the provider receives as `valueDisplay`.
 *
 * Every sentence a browser and a device both state is composed from `@azx-pbc/axiom-react/copy`
 * rather than restated here, so the two catalogues cannot drift and a translation is written once.
 * `FormCopy` is therefore the shared sentences extended with what only a browser states: a
 * dropdown's placeholder and combobox hint, a country list's names, the summary's heading and
 * tallies, the readout's unit affixes, and the `display` port, which writes a value in the
 * reader's own numeric and date marks.
 */
export interface FormCopy extends SharedFormCopy {
  /** A selected value a domain refuses when the summary cannot name the field it belongs to. */
  readonly invalidSelection: () => string;
  /** The withheld value itself, announced beside the host's visible stand-in. */
  readonly withheldValue: () => string;
  /**
   * A blocking fact the form is not painting yet, because the user has not supplied what would
   * make it answerable. It is a count, not a failure sentence, so it accuses nobody.
   */
  readonly unanswered: (count: number) => string;
  /** The quiet heading above the painted failure list. */
  readonly summaryHeading: () => string;
  /** A captured media value outside its declared type or byte bound. */
  readonly mediaConstraint: MediaConstraint;
  /**
   * What one media type is called in a sentence: `JPEG`, `a ZIP file`, never `image/jpeg`.
   *
   * A declaration and a file both state a wire spelling, and neither is a word a person reads.
   * The port is on the catalogue so a host can name a type its own product vocabulary knows.
   */
  readonly mediaTypeName: (mediaType: string) => string;
  /** A file larger than the declared `maxBytes`; the sizes are host-formatted. */
  readonly mediaTooLarge: (size: string, limit: string) => string;
  /** A host storage refusal where the file's size is not known. */
  readonly mediaServerRefused: () => string;
  /** A row's group name: its position and, when it holds one, its natural key. */
  readonly rowHeading: (position: number, key: string) => string;
  /** A write the session refused, stated beside the control whose value was left unchanged. */
  readonly writeRefused: () => string;
  /** The picker's placeholder that adds an item to the ranking. */
  readonly rankAdd: () => string;
  /** An empty ranking's instruction. */
  readonly rankEmpty: () => string;
  /** The add picker's name: the field it belongs to, then the action it offers. */
  readonly rankAddTo: (label: string) => string;
  /** The polite announcement after a removal, and how many entries remain. */
  readonly rankRemoved: (label: string, remaining: number) => string;
  /**
   * The two halves of a quantity's accessible name.
   *
   * A quantity is one measurement in two controls — the amount and its unit — so each states
   * which half it is, joined to the field's own label. Two controls with one name would make a
   * reader's "Amount" and "Unit" indistinguishable.
   */
  readonly quantityAmount: (label: string) => string;
  readonly quantityUnit: (label: string) => string;
  /** The stepper buttons of a whole-number quantity. */
  readonly quantityStep: (label: string, direction: 'increase' | 'decrease') => string;
  /** The percentage sign a percentage entry shows beside its amount. */
  readonly percentageSign: () => string;
  /** The country picker's "no choice" entry. */
  readonly addressCountryPlaceholder: () => string;
  /** A member control's scope, appended to its own visible label for assistive technology. */
  readonly memberScope: (label: string) => string;
  /**
   * The localised name of an ISO 3166-1 alpha-2 code, or the code itself when the platform's CLDR
   * data does not name it. The control never prints a bare code as though it were a country.
   */
  readonly countryName: (code: string) => string;
  readonly positionAccuracyLabel: () => string;
  readonly positionCapturedAtLabel: () => string;
  readonly positionMetres: (metres: string) => string;
  readonly positionCapturedAt: (iso: string) => string;
  /** The locale text for a value whose canonical spelling is not display text. */
  readonly display: ValueDisplay;
  /** The "no choice" entry of a choice picker, which clears the answer. */
  readonly selectPlaceholder: () => string;
  /** The freeform tags rule, and the count it announces when entries commit. */
  readonly freeformTagsHint: () => string;
  readonly freeformTagsCount: (count: number) => string;
  /**
   * The marker appended to an option the declaration still offers but no longer recommends.
   *
   * A deprecated option stays selectable, so the marker is text rather than a disabled state:
   * the visible label and the screen reader hear the same words.
   */
  readonly deprecatedSuffix: () => string;
  /**
   * The one sentence a filtering combobox states about its own contract: typing narrows the
   * list and Enter chooses the highlighted option, where a native select commits on selection.
   */
  readonly comboboxHint: () => string;
}

/** The sentences only this renderer states, which its per-locale tables must therefore cover. */
type OwnedFormCopy = Omit<FormCopy, keyof SharedFormCopy | 'mediaConstraint' | 'display'>;

/**
 * The four formatters a media constraint sentence reads, from this renderer's own tables.
 *
 * `formatBytes` is the same table the capture panel's file line reads, and the media-type table is
 * the one a declaration and a refusal both name a type from, so a constraint sentence cannot
 * disagree with the control that produced it.
 */
const MEDIA_FORMATTERS: MediaConstraintFormatters = Object.freeze({
  formatBytes,
  mediaTypeName: mediaTypeNameIn,
  mediaTypePlural: mediaTypePluralIn,
  mediaTypeSeparator: mediaTypeSeparatorIn,
});

/** The words a locale uses for a boolean. */
const YES_NO: Readonly<Record<CountryLocale, { readonly yes: string; readonly no: string }>> = {
  en: { yes: 'Yes', no: 'No' },
  es: { yes: 'Sí', no: 'No' },
  pt: { yes: 'Sim', no: 'Não' },
  fr: { yes: 'Oui', no: 'Non' },
  ar: { yes: 'نعم', no: 'لا' },
  de: { yes: 'Ja', no: 'Nein' },
  it: { yes: 'sì', no: 'no' },
  ru: { yes: 'да', no: 'нет' },
  zh: { yes: '是', no: '否' },
};

/**
 * How a list of records reads when no entry has a scalar spelling of its own.
 *
 * A summary card that lists a row array has no text for each row: a row is a record, and a
 * record's neutral spelling is nothing. Joining those blanks with a comma renders a separator
 * between nothing, so the count in the host's own words is the honest summary. The noun is
 * selected by the runtime's CLDR category, because Russian needs three forms and Chinese needs
 * one frame for every count. A category a language does not use repeats the form it does use.
 */
const ROW_NOUNS: Readonly<Record<CountryLocale, Readonly<Record<PluralCategory, string>>>> = {
  en: { zero: 'rows', one: 'row', two: 'rows', few: 'rows', many: 'rows', other: 'rows' },
  es: { zero: 'filas', one: 'fila', two: 'filas', few: 'filas', many: 'filas', other: 'filas' },
  pt: {
    zero: 'linhas',
    one: 'linha',
    two: 'linhas',
    few: 'linhas',
    many: 'linhas',
    other: 'linhas',
  },
  fr: {
    zero: 'lignes',
    one: 'ligne',
    two: 'lignes',
    few: 'lignes',
    many: 'lignes',
    other: 'lignes',
  },
  // The standalone summary names a count, so Arabic's dual is the nominative `صفان`; a phrase
  // governed by a preposition takes the oblique `صفين`, which the frames that need it state.
  // The many arm is the singular accusative of 11-99 and the other arm the singular of 100+.
  ar: { zero: 'صفوف', one: 'صف', two: 'صفان', few: 'صفوف', many: 'صفًا', other: 'صف' },
  de: {
    zero: 'Zeilen',
    one: 'Zeile',
    two: 'Zeilen',
    few: 'Zeilen',
    many: 'Zeilen',
    other: 'Zeilen',
  },
  it: { zero: 'righe', one: 'riga', two: 'righe', few: 'righe', many: 'righe', other: 'righe' },
  ru: { zero: 'строк', one: 'строка', two: 'строки', few: 'строки', many: 'строк', other: 'строк' },
  zh: { zero: '行', one: '行', two: '行', few: '行', many: '行', other: '行' },
};

/**
 * The mark a catalogue knows for one currency.
 *
 * A code that is absent is printed as the code itself beside the amount, so an ISO currency the
 * table has no mark for stays legible rather than disappearing. Placement is `MONEY_MARK`'s
 * business; this is only the mark.
 */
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

/**
 * Where a locale writes the currency mark, and the gap before it, in CLDR 48's own spelling.
 *
 * Authored from CLDR 48 through Node 26.13.0's ICU, the same source and version as the country
 * names, so the shipped path calls no `Intl`. English and Chinese write the mark first with no
 * gap, Portuguese writes it first after a no-break space, and the other six write it last after
 * one. Arabic's pattern also states a leading right-to-left mark; the renderer isolates the value
 * instead, so the table carries placement and nothing invisible.
 */
const MONEY_MARK: Readonly<
  Record<CountryLocale, { readonly side: 'before' | 'after'; readonly gap: string }>
> = Object.freeze({
  en: { side: 'before', gap: '' },
  zh: { side: 'before', gap: '' },
  pt: { side: 'before', gap: '\u00A0' },
  es: { side: 'after', gap: '\u00A0' },
  fr: { side: 'after', gap: '\u00A0' },
  ar: { side: 'after', gap: '\u00A0' },
  de: { side: 'after', gap: '\u00A0' },
  it: { side: 'after', gap: '\u00A0' },
  ru: { side: 'after', gap: '\u00A0' },
});

/**
 * A money value as a person reads it: `$120.00`, `1234,00 €` or `€ 1.234,00`, and `AUD` beside
 * the amount when the catalogue knows no mark. The scale places the fraction and is never
 * printed; the currency is stated once.
 *
 * The amount is grouped by the vendored number table, not by a hand-written comma: German and
 * Russian write `1.234,00` and `1 234,00`, while Spanish and Italian leave a four-digit integer
 * ungrouped (`1234,00 €`) and group from five (`12.345,00 €`); an English grouping would state
 * the wrong number to the reader. Only the integer part is grouped; the fraction keeps its
 * declared scale. The sign leads the whole value in every locale, so a negative prefix currency
 * is `-$1.00`, never `$-1.00`.
 */
function moneyText(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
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
  const amount = groupCanonicalNumericText(canonical, locale, DEFAULT_DIGIT_POLICY);
  const sign = amount.startsWith('-') ? '-' : '';
  const unsigned = sign === '' ? amount : amount.slice(1);
  const symbol = CURRENCY_SYMBOLS.get(currency);
  const { side, gap } = MONEY_MARK[locale];
  const mark = symbol ?? currency;
  // A code is a word, not a mark: CLDR separates it from the digits in every locale, including
  // the two whose symbol sits flush against them.
  const space = symbol === undefined ? '\u00A0' : gap;
  const placed = side === 'before' ? `${mark}${space}${unsigned}` : `${unsigned}${space}${mark}`;
  return `${sign}${placed}`;
}

/**
 * The localised name of an alpha-2 code, from the vendored CLDR table.
 *
 * The table is committed data, not a platform query: a device's ICU release would decide the
 * words, so two hosts could paint different country names for the same record. A code the table
 * does not carry is painted as its code rather than guessed.
 */
function countryNameFor(locale: CountryLocale, code: string): string {
  if (!/^[A-Z]{2}$/u.test(code)) return code;
  return COUNTRY_NAMES[locale][code] ?? code;
}

/**
 * An address as a person reads it, for a read-only value or a summary.
 *
 * The members are joined in postal order (lines, city, region, postal code, country), and the
 * country is its localised name, not the wire's code. A postal code a country never issued is
 * no segment at all; a postal code that is present but not text is a malformed record, which
 * answers `undefined` rather than a coerced display. A record that is not a complete address
 * answers `undefined`, so the generic renderer keeps the value it knows rather than this
 * guessing at a half-shaped record.
 */
function addressTextFor(
  locale: CountryLocale,
  value: Readonly<Record<string, unknown>>,
): string | undefined {
  const line1 = value['line1'];
  const city = value['city'];
  const country = value['country'];
  if (typeof line1 !== 'string' || typeof city !== 'string' || typeof country !== 'string') {
    return undefined;
  }
  const postalCode = value['postalCode'];
  if (postalCode !== undefined && typeof postalCode !== 'string') return undefined;
  const parts = [line1];
  const line2 = value['line2'];
  if (typeof line2 === 'string') parts.push(line2);
  parts.push(city);
  const region = value['region'];
  if (typeof region === 'string') parts.push(region);
  if (postalCode !== undefined) parts.push(postalCode);
  parts.push(countryNameFor(locale, country));
  return parts.filter((part) => part !== '').join(LIST_SEPARATOR[locale]);
}

/**
 * The metre symbol one catalogue already prints, shared by the radius and the reading.
 *
 * Russian and Arabic write their own letter and Chinese its own character; the other six keep the
 * international `m`. `positionMetres` and a captured coordinate state the same unit, so they read
 * one table rather than two spellings that could drift.
 */
const METRE_SYMBOL: Readonly<Record<CountryLocale, string>> = {
  en: 'm',
  es: 'm',
  pt: 'm',
  fr: 'm',
  ar: 'م',
  de: 'm',
  it: 'm',
  ru: 'м',
  zh: '米',
};

/** The punctuation that separates the members of a list in each catalogue. */
const LIST_SEPARATOR: Readonly<Record<CountryLocale, string>> = {
  en: ', ',
  es: ', ',
  pt: ', ',
  fr: ', ',
  ar: '، ',
  de: ', ',
  it: ', ',
  ru: ', ',
  zh: '、',
};

/** The list separator for a locale tag, defaulting to English outside the nine shipped locales. */
export function listSeparatorFor(locale: string | undefined): string {
  return LIST_SEPARATOR[resolveLocale(locale).language];
}

/**
 * CLDR plural forms for each duration unit, used when formatting a decided `{ amount, unit }`
 * duration in a summary readout or read-only display.
 */
const DURATION_UNIT_FORMS: Readonly<
  Record<CountryLocale, Readonly<Record<DurationUnit, PluralForms>>>
> = Object.freeze({
  en: Object.freeze({
    hours: { one: 'hour', other: 'hours' },
    minutes: { one: 'minute', other: 'minutes' },
    seconds: { one: 'second', other: 'seconds' },
  }),
  es: Object.freeze({
    hours: { one: 'hora', other: 'horas' },
    minutes: { one: 'minuto', other: 'minutos' },
    seconds: { one: 'segundo', other: 'segundos' },
  }),
  pt: Object.freeze({
    hours: { one: 'hora', other: 'horas' },
    minutes: { one: 'minuto', other: 'minutos' },
    seconds: { one: 'segundo', other: 'segundos' },
  }),
  fr: Object.freeze({
    hours: { one: 'heure', other: 'heures' },
    minutes: { one: 'minute', other: 'minutes' },
    seconds: { one: 'seconde', other: 'secondes' },
  }),
  ar: Object.freeze({
    hours: { zero: 'ساعات', one: 'ساعة', two: 'ساعتان', few: 'ساعات', many: 'ساعة', other: 'ساعة' },
    minutes: {
      zero: 'دقائق',
      one: 'دقيقة',
      two: 'دقيقتان',
      few: 'دقائق',
      many: 'دقيقة',
      other: 'دقيقة',
    },
    seconds: {
      zero: 'ثوانٍ',
      one: 'ثانية',
      two: 'ثانيتان',
      few: 'ثوانٍ',
      many: 'ثانية',
      other: 'ثانية',
    },
  }),
  de: Object.freeze({
    hours: { one: 'Stunde', other: 'Stunden' },
    minutes: { one: 'Minute', other: 'Minuten' },
    seconds: { one: 'Sekunde', other: 'Sekunden' },
  }),
  it: Object.freeze({
    hours: { one: 'ora', other: 'ore' },
    minutes: { one: 'minuto', other: 'minuti' },
    seconds: { one: 'secondo', other: 'secondi' },
  }),
  ru: Object.freeze({
    hours: { one: 'час', few: 'часа', many: 'часов', other: 'часов' },
    minutes: { one: 'минута', few: 'минуты', many: 'минут', other: 'минут' },
    seconds: { one: 'секунда', few: 'секунды', many: 'секунд', other: 'секунд' },
  }),
  zh: Object.freeze({
    hours: { other: '小时' },
    minutes: { other: '分钟' },
    seconds: { other: '秒' },
  }),
});

/** Canonical numeric text formatted in the locale's marks, leaving non-canonical text unchanged. */
function formatNumericText(text: string, locale: CountryLocale): string {
  if (isDecimalString(text)) return formatDecimal(text, locale);
  if (isCanonicalMoneyText(text)) {
    return groupCanonicalNumericText(text, locale, DEFAULT_DIGIT_POLICY);
  }
  return text;
}

/** A coordinate accuracy radius formatted in the locale's marks with its metre symbol. */
function positionMetresFor(locale: CountryLocale, metres: string): string {
  return `${formatNumericText(metres, locale)} ${METRE_SYMBOL[locale]}`;
}

/** A measured quantity `{ value, unit }` formatted in the locale's numeric marks. */
function quantityTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
): string | undefined {
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string' || typeof unit !== 'string') return undefined;
  return `${formatNumericText(amount, locale)} ${unit}`;
}

/** A decided duration `{ amount, unit }` formatted with the locale's numeric marks and plural noun. */
function durationTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
): string | undefined {
  const amount = value['amount'];
  const unit = value['unit'];
  if (typeof amount !== 'number' || !Number.isFinite(amount) || !isDurationUnit(unit)) {
    return undefined;
  }
  return durationPhrase(amount, unit, locale);
}

/**
 * A measured span in a locale's plural-aware words.
 *
 * A decided `{ amount, unit }` readout and a schedule window's length are the same vocabulary,
 * so both compose this one function rather than keeping a second noun table. Arabic's dual
 * already means two, so it states no numeral before the noun; every other category keeps one.
 */
export function durationPhrase(amount: number, unit: DurationUnit, locale: Locale): string {
  const noun = countForm(locale, amount, DURATION_UNIT_FORMS[locale][unit]);
  return locale === 'ar' && cardinalCategory(locale, amount) === 'two'
    ? noun
    : `${formatNumericText(String(amount), locale)} ${noun}`;
}

/** A coordinate as a person reads it: the pair, and its accuracy radius when one was captured. */
function coordinateTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
): string | undefined {
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  if (typeof latitude !== 'string' || typeof longitude !== 'string') return undefined;
  const pair = `${latitude}${LIST_SEPARATOR[locale]}${longitude}`;
  const accuracy = value['accuracy'];
  return typeof accuracy === 'string'
    ? `${pair} ±${formatNumericText(accuracy, locale)} ${METRE_SYMBOL[locale]}`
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

/** Whether a record matches the wire shape of a `timeslot` value (`{ slotId, localDate, start, end }`). */
function isTimeslotRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof value['localDate'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

/** A captured `media_ref` as a person reads it: display name, friendly type and localized size, never storage id. */
function mediaRefTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
  primitive?: Primitive,
): string | undefined {
  if (primitive !== 'media_ref' && !isMediaRefRecord(value)) return undefined;
  const rawName = value['name'];
  const rawFilename = value['filename'];
  const name =
    typeof rawName === 'string' ? rawName : typeof rawFilename === 'string' ? rawFilename : '';
  const mime = typeof value['mime'] === 'string' ? value['mime'] : '';
  const bytes = value['byteSize'];
  const size =
    typeof bytes === 'number' && Number.isFinite(bytes) ? formatBytes(bytes, locale) : '';
  return [name, mediaTypeShortName(mime), size].filter((part) => part !== '').join(' · ');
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

/** Formats one structured wire record (money, address, coordinate, quantity, duration, media_ref, or signature_ref). */
function structuredRecordText(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
  primitive?: Primitive,
): string | undefined {
  return (
    moneyText(value, locale) ??
    addressTextFor(locale, value) ??
    coordinateTextFor(value, locale) ??
    quantityTextFor(value, locale) ??
    durationTextFor(value, locale) ??
    mediaRefTextFor(value, locale, primitive) ??
    signatureRefTextFor(value, sharedFormCopy(locale).signed, primitive)
  );
}

const SHIPPED_FORM_DISPLAYS: WeakSet<ValueDisplay> = new WeakSet();
const SHIPPED_DISPLAY_PROJECTORS: WeakMap<ValueDisplay, TimeslotClockProjector> = new WeakMap();

/** Whether a display callback is one of this module's shipped `formCopy(locale).display` ports. */
export function isShippedFormDisplay(display: ValueDisplay): boolean {
  return SHIPPED_FORM_DISPLAYS.has(display);
}

/** The `TimeslotClockProjector` bound to a shipped `formCopy(locale, projector).display`, if any. */
export function projectorOfFormDisplay(
  display: ValueDisplay | undefined,
): TimeslotClockProjector | undefined {
  return display === undefined ? undefined : SHIPPED_DISPLAY_PROJECTORS.get(display);
}

function displayFor(locale: CountryLocale, projectTimeslot?: TimeslotClockProjector): ValueDisplay {
  const words = YES_NO[locale];
  const nouns = ROW_NOUNS[locale];
  const display: ValueDisplay = (value, primitive, itemPrimitive) => {
    if (isRecord(value) && primitive !== 'record') {
      if (projectTimeslot !== undefined && (primitive === undefined || primitive === 'timeslot')) {
        const slot = slotOf(value);
        if (slot !== undefined) {
          const projected = projectTimeslotSlot(slot, projectTimeslot);
          return projected === undefined
            ? utcWindowLabel(slot, locale)
            : projectedWindowLabel(projected, locale);
        }
      }
      const structured = structuredRecordText(value, locale, primitive);
      if (structured !== undefined) return structured;
    }
    if (typeof value === 'string') {
      // When the binding's primitive is known, only format strings whose primitive calls for
      // locale formatting; a plain string such as "2026" or "1234567" is never re-grouped.
      if (primitive === 'decimal') {
        return isDecimalString(value) ? formatDecimal(value, locale) : undefined;
      }
      if (primitive === 'date') {
        return isCivilDateString(value) ? formatCivilDate(value, locale) : undefined;
      }
      if (primitive === 'instant') {
        return isInstantString(value) ? formatInstant(value, locale) : undefined;
      }
      if (primitive !== undefined) return undefined;
      // Untyped call (summary readout or direct `display` call): civil dates and UTC instants have
      // unambiguous syntax, and a string carrying a fractional point is a decimal rather than a
      // year or identifier such as "2026".
      if (isCivilDateString(value)) return formatCivilDate(value, locale);
      if (isInstantString(value)) return formatInstant(value, locale);
      if (value.includes('.') && isDecimalString(value)) return formatDecimal(value, locale);
      return undefined;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      const text = String(value);
      if (isDecimalString(text)) return formatDecimal(text, locale);
    }
    if (typeof value === 'boolean') return value ? words.yes : words.no;
    if (isWireArray(value)) {
      // A declared repeating-record array (`itemPrimitive === 'record'`) always summarizes as a
      // row count, the empty array included: zero rows is what the count frame's zero category
      // exists to state, and the undecided dash would read as a value that does not exist. An
      // untyped array keeps the older shapes: it summarizes as rows only when it has entries and
      // none of them is a structured value (money[], quantity[], duration[], address[],
      // coordinate[], media_ref[], signature_ref[], and timeslot[] format per item instead of
      // summarizing).
      const isRowArray =
        itemPrimitive === 'record'
          ? value.every(isRecord)
          : itemPrimitive === undefined &&
            value.length > 0 &&
            value.every(
              (entry) =>
                isRecord(entry) &&
                !isMediaRefRecord(entry) &&
                !isSignatureRefRecord(entry) &&
                !isTimeslotRecord(entry) &&
                structuredRecordText(entry, locale) === undefined,
            );
      if (isRowArray) {
        return countedText(locale, value.length, nouns);
      }
      return value
        .map((entry) =>
          entry === null
            ? ''
            : (display(entry, itemPrimitive) ?? renderValueText(entry, undefined, itemPrimitive)),
        )
        .join(LIST_SEPARATOR[locale]);
    }
    return undefined;
  };
  SHIPPED_FORM_DISPLAYS.add(display);
  if (projectTimeslot !== undefined) {
    SHIPPED_DISPLAY_PROJECTORS.set(display, projectTimeslot);
  }
  return display;
}

/**
 * The locales this catalogue carries: the chrome's own locale list, and nothing else.
 *
 * `formCopy` answers English for a locale not named here, so the list is the difference between
 * "translated" and "fell back". It is `LOCALES` itself rather than a second hand-listed copy, so
 * a locale the format tables gain is a locale this catalogue carries, and a divergence between
 * the two cannot compile. It is exported because the parity gate cannot enumerate a private
 * table: the check that every locale is complete reads this list, and the generated region
 * table's list against it.
 */
export const FORM_COPY_LOCALES: typeof LOCALES = LOCALES;

/** One locale the catalogue carries. */
export type FormCopyLocale = (typeof FORM_COPY_LOCALES)[number];

/** The catalogue's own spelling of a locale tag, or `undefined` when it is not carried. */
export function shippedLocale(tag: string | undefined): FormCopyLocale | undefined {
  return resolveCopyLocale(tag);
}

const OWNED: Readonly<Record<FormCopyLocale, OwnedFormCopy>> = {
  en: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('en', mediaType),
    invalidSelection: () => 'One of your answers is no longer available. Pick another.',
    withheldValue: () => 'The server did not send this value.',
    unanswered: (count) =>
      countForm('en', count, {
        one: `${String(count)} item is not answered yet.`,
        other: `${String(count)} items are not answered yet.`,
      }),
    summaryHeading: () => 'Check these answers',
    mediaTooLarge: (size, limit) => `This file is ${size}; the limit is ${limit}.`,
    mediaServerRefused: () => 'The server refused this file.',
    rowHeading: (position, key) =>
      key === '' ? `Row ${String(position)}` : `Row ${String(position)}: ${key}`,
    writeRefused: () => 'The change was not saved. The value is unchanged.',
    rankAdd: () => 'Add an option…',
    rankEmpty: () => 'Choose an option to rank.',
    rankAddTo: (label) => `Add an option to ${label}`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} removed. No options remain.`
        : countForm('en', remaining, {
            one: `${label} removed. ${String(remaining)} option remains.`,
            other: `${label} removed. ${String(remaining)} options remain.`,
          }),
    quantityAmount: (label) => `${label}, amount`,
    quantityUnit: (label) => `${label}, unit`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Increase ${label}` : `Decrease ${label}`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => 'Choose a country…',
    memberScope: (label) => `in ${label}`,
    countryName: (code) => countryNameFor('en', code),
    positionAccuracyLabel: () => 'Accuracy',
    positionCapturedAtLabel: () => 'Captured',
    positionMetres: (metres) => positionMetresFor('en', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'en'),
    selectPlaceholder: () => 'Choose an option…',
    freeformTagsHint: () => 'Separate entries with commas.',
    freeformTagsCount: (count) =>
      countForm('en', count, {
        one: `${String(count)} entry.`,
        other: `${String(count)} entries.`,
      }),
    deprecatedSuffix: () => ' (no longer recommended)',
    comboboxHint: () =>
      'Type to narrow the list, then press Enter to choose the highlighted option.',
  },
  es: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('es', mediaType),
    invalidSelection: () => 'Ya no se ofrece un valor seleccionado',
    withheldValue: () => 'El valor está oculto.',
    unanswered: (count) =>
      countForm('es', count, {
        one: `${String(count)} elemento aún no está respondido.`,
        other: `${String(count)} elementos aún no están respondidos.`,
      }),
    summaryHeading: () => 'Revisa el formulario',
    mediaTooLarge: (size, limit) => `El archivo pesa ${size}; el límite es ${limit}.`,
    mediaServerRefused: () => 'El servidor rechazó el archivo.',
    rowHeading: (position, key) =>
      key === '' ? `Fila ${String(position)}` : `Fila ${String(position)}: ${key}`,
    writeRefused: () => 'Ese cambio se rechazó y el valor quedó como estaba.',
    rankAdd: () => 'Añadir una opción…',
    rankEmpty: () => 'Elige una opción para ordenar.',
    rankAddTo: (label) => `${label}: añadir una opción`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} eliminado. No quedan opciones.`
        : countForm('es', remaining, {
            one: `${label} eliminado. Queda ${String(remaining)} opción.`,
            other: `${label} eliminado. Quedan ${String(remaining)} opciones.`,
          }),
    quantityAmount: (label) => `${label}: importe`,
    quantityUnit: (label) => `${label}: unidad`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label} en uno` : `Disminuir ${label} en uno`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => 'Elige un país…',
    memberScope: (label) => `en ${label}`,
    countryName: (code) => countryNameFor('es', code),
    positionAccuracyLabel: () => 'Precisión',
    positionCapturedAtLabel: () => 'Capturada',
    positionMetres: (metres) => positionMetresFor('es', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'es'),
    selectPlaceholder: () => 'Elige una opción…',
    freeformTagsHint: () => 'Separa las entradas con comas.',
    freeformTagsCount: (count) =>
      countForm('es', count, {
        one: `${String(count)} entrada.`,
        other: `${String(count)} entradas.`,
      }),
    deprecatedSuffix: () => ' (obsoleta)',
    comboboxHint: () =>
      'Escribe para acotar la lista y pulsa Intro para elegir la opción resaltada.',
  },
  pt: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('pt', mediaType),
    invalidSelection: () => 'Um valor selecionado já não é oferecido',
    withheldValue: () => 'O valor está oculto.',
    unanswered: (count) =>
      countForm('pt', count, {
        one: `${String(count)} item ainda não foi respondido.`,
        other: `${String(count)} itens ainda não foram respondidos.`,
      }),
    summaryHeading: () => 'Verifique o formulário',
    mediaTooLarge: (size, limit) => `O ficheiro tem ${size}; o limite é ${limit}.`,
    mediaServerRefused: () => 'O servidor recusou o ficheiro.',
    rowHeading: (position, key) =>
      key === '' ? `Linha ${String(position)}` : `Linha ${String(position)}: ${key}`,
    writeRefused: () => 'Essa alteração foi recusada e o valor ficou como estava.',
    rankAdd: () => 'Adicionar uma opção…',
    rankEmpty: () => 'Escolhe uma opção para ordenar.',
    rankAddTo: (label) => `${label}: adicionar uma opção`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} removido. Não restam opções.`
        : countForm('pt', remaining, {
            one: `${label} removido. Resta ${String(remaining)} opção.`,
            other: `${label} removido. Restam ${String(remaining)} opções.`,
          }),
    quantityAmount: (label) => `${label}: valor`,
    quantityUnit: (label) => `${label}: unidade`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label} em um` : `Diminuir ${label} em um`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => 'Escolhe um país…',
    memberScope: (label) => `em ${label}`,
    countryName: (code) => countryNameFor('pt', code),
    positionAccuracyLabel: () => 'Precisão',
    positionCapturedAtLabel: () => 'Capturada',
    positionMetres: (metres) => positionMetresFor('pt', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'pt'),
    selectPlaceholder: () => 'Escolhe uma opção…',
    freeformTagsHint: () => 'Separa as entradas com vírgulas.',
    freeformTagsCount: (count) =>
      countForm('pt', count, {
        one: `${String(count)} entrada.`,
        other: `${String(count)} entradas.`,
      }),
    deprecatedSuffix: () => ' (obsoleta)',
    comboboxHint: () =>
      'Escreve para reduzir a lista e prime Enter para escolher a opção destacada.',
  },
  ar: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('ar', mediaType),
    invalidSelection: () => 'لم تعد القيمة المحددة معروضة',
    withheldValue: () => 'القيمة محجوبة.',
    unanswered: (count) =>
      countForm('ar', count, {
        // The element is the subject of the clause, so the dual is `عنصران`.
        zero: `${String(count)} عناصر لم تُجب بعد.`,
        one: 'عنصر واحد لم يُجب بعد.',
        two: 'عنصران لم يُجبا بعد.',
        few: `${String(count)} عناصر لم تُجب بعد.`,
        many: `${String(count)} عنصرًا لم يُجب بعد.`,
        other: `${String(count)} عنصر لم يُجب بعد.`,
      }),
    summaryHeading: () => 'يرجى مراجعة النموذج',
    mediaTooLarge: (size, limit) => `حجم الملف ${size}؛ الحد ${limit}.`,
    mediaServerRefused: () => 'رفض الخادم هذا الملف.',
    rowHeading: (position, key) =>
      key === '' ? `الصف ${String(position)}` : `الصف ${String(position)}: ${key}`,
    writeRefused: () => 'رُفض هذا التغيير وبقيت القيمة كما كانت.',
    rankAdd: () => 'إضافة خيار…',
    rankEmpty: () => 'اختر خيارًا للترتيب.',
    rankAddTo: (label) => `${label}: إضافة خيار`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `تمت إزالة ${label}. لم تبقَ خيارات.`
        : countForm('ar', remaining, {
            // The option is the nominative subject of `بقي`, so the dual is `خياران`.
            one: `تمت إزالة ${label}. بقي خيار واحد.`,
            two: `تمت إزالة ${label}. بقي خياران.`,
            few: `تمت إزالة ${label}. بقي ${String(remaining)} خيارات.`,
            many: `تمت إزالة ${label}. بقي ${String(remaining)} خيارًا.`,
            other: `تمت إزالة ${label}. بقي ${String(remaining)} خيار.`,
          }),
    quantityAmount: (label) => `${label}: المبلغ`,
    quantityUnit: (label) => `${label}: الوحدة`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `زيادة ${label} بمقدار واحد` : `إنقاص ${label} بمقدار واحد`,
    percentageSign: () => '٪',
    addressCountryPlaceholder: () => 'اختر دولة…',
    memberScope: (label) => `في ${label}`,
    countryName: (code) => countryNameFor('ar', code),
    positionAccuracyLabel: () => 'الدقة',
    positionCapturedAtLabel: () => 'تم الالتقاط',
    positionMetres: (metres) => positionMetresFor('ar', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'ar'),
    selectPlaceholder: () => 'اختر خيارًا…',
    freeformTagsHint: () => 'افصل بين الإدخالات بفواصل.',
    freeformTagsCount: (count) =>
      countForm('ar', count, {
        // A count standing alone states the nominative dual `إدخالان`.
        zero: `${String(count)} إدخالات.`,
        one: 'إدخال واحد.',
        two: 'إدخالان.',
        few: `${String(count)} إدخالات.`,
        many: `${String(count)} إدخالًا.`,
        other: `${String(count)} إدخال.`,
      }),
    deprecatedSuffix: () => ' (مهملة)',
    comboboxHint: () => 'اكتب لتضييق القائمة ثم اضغط Enter لاختيار الخيار المميز.',
  },
  fr: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('fr', mediaType),
    invalidSelection: () => "Une valeur sélectionnée n'est plus proposée",
    withheldValue: () => 'La valeur est masquée.',
    unanswered: (count) =>
      countForm('fr', count, {
        one: `${String(count)} élément n'a pas encore de réponse.`,
        other: `${String(count)} éléments n'ont pas encore de réponse.`,
      }),
    summaryHeading: () => 'Vérifiez le formulaire',
    mediaTooLarge: (size, limit) => `Ce fichier pèse ${size} ; la limite est ${limit}.`,
    mediaServerRefused: () => 'Le serveur a refusé ce fichier.',
    rowHeading: (position, key) =>
      key === '' ? `Ligne ${String(position)}` : `Ligne ${String(position)} : ${key}`,
    writeRefused: () => 'Cette modification a été refusée et la valeur est restée inchangée.',
    rankAdd: () => 'Ajouter une option…',
    rankEmpty: () => 'Choisissez une option à classer.',
    rankAddTo: (label) => `${label} : ajouter une option`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} retiré. Aucune option ne reste.`
        : countForm('fr', remaining, {
            one: `${label} retiré. ${String(remaining)} option reste.`,
            other: `${label} retiré. ${String(remaining)} options restent.`,
          }),
    quantityAmount: (label) => `${label} : montant`,
    quantityUnit: (label) => `${label} : unité`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Augmenter ${label} de un` : `Diminuer ${label} de un`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => 'Choisissez un pays…',
    memberScope: (label) => `dans ${label}`,
    countryName: (code) => countryNameFor('fr', code),
    positionAccuracyLabel: () => 'Précision',
    positionCapturedAtLabel: () => 'Capturée',
    positionMetres: (metres) => positionMetresFor('fr', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'fr'),
    selectPlaceholder: () => 'Choisissez une option…',
    freeformTagsHint: () => 'Séparez les entrées par des virgules.',
    freeformTagsCount: (count) =>
      countForm('fr', count, {
        one: `${String(count)} entrée.`,
        other: `${String(count)} entrées.`,
      }),
    deprecatedSuffix: () => ' (obsolète)',
    comboboxHint: () =>
      'Tapez pour réduire la liste, puis appuyez sur Entrée pour choisir l’option surlignée.',
  },
  de: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('de', mediaType),
    invalidSelection: () => 'Ein ausgewählter Wert wird nicht mehr angeboten',
    withheldValue: () => 'Der Wert wird zurückgehalten.',
    unanswered: (count) =>
      countForm('de', count, {
        one: `${String(count)} Eintrag ist noch nicht beantwortet.`,
        other: `${String(count)} Einträge sind noch nicht beantwortet.`,
      }),
    summaryHeading: () => 'Bitte prüfen Sie das Formular',
    mediaTooLarge: (size, limit) => `Diese Datei ist ${size} groß; zulässig sind ${limit}.`,
    mediaServerRefused: () => 'Der Server hat diese Datei abgelehnt.',
    rowHeading: (position, key) =>
      key === '' ? `Zeile ${String(position)}` : `Zeile ${String(position)}: ${key}`,
    writeRefused: () => 'Diese Änderung wurde abgelehnt, und der Wert ist unverändert geblieben.',
    rankAdd: () => 'Option hinzufügen…',
    rankEmpty: () => 'Wählen Sie eine Option zum Sortieren.',
    rankAddTo: (label) => `${label}: Option hinzufügen`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} entfernt. Die Reihenfolge ist leer.`
        : countForm('de', remaining, {
            one: `${label} entfernt. Es bleibt ${String(remaining)} Option.`,
            other: `${label} entfernt. Es bleiben ${String(remaining)} Optionen.`,
          }),
    quantityAmount: (label) => `${label}: Wert`,
    quantityUnit: (label) => `${label}: Einheit`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `${label} um eins erhöhen` : `${label} um eins verringern`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => 'Land auswählen…',
    memberScope: (label) => `im Feld ${label}`,
    countryName: (code) => countryNameFor('de', code),
    positionAccuracyLabel: () => 'Genauigkeit',
    positionCapturedAtLabel: () => 'Erfasst',
    positionMetres: (metres) => positionMetresFor('de', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'de'),
    selectPlaceholder: () => 'Option wählen…',
    freeformTagsHint: () => 'Trennen Sie Einträge durch Kommas.',
    freeformTagsCount: (count) =>
      countForm('de', count, {
        one: `${String(count)} Eintrag.`,
        other: `${String(count)} Einträge.`,
      }),
    deprecatedSuffix: () => ' (veraltet)',
    comboboxHint: () =>
      'Geben Sie Text ein, um die Liste einzugrenzen, und drücken Sie dann die Eingabetaste, um die markierte Option zu wählen.',
  },
  it: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('it', mediaType),
    invalidSelection: () => 'Un valore selezionato non è più tra le opzioni',
    withheldValue: () => 'Il valore è trattenuto.',
    unanswered: (count) =>
      countForm('it', count, {
        one: `${String(count)} elemento senza risposta.`,
        other: `${String(count)} elementi senza risposta.`,
      }),
    summaryHeading: () => 'Controlla il modulo',
    mediaTooLarge: (size, limit) => `Questo file è ${size}; il limite è ${limit}.`,
    mediaServerRefused: () => 'Il server ha rifiutato questo file.',
    rowHeading: (position, key) =>
      key === '' ? `Riga ${String(position)}` : `Riga ${String(position)}: ${key}`,
    writeRefused: () => "La modifica è stata rifiutata e il valore è rimasto com'era.",
    rankAdd: () => "Aggiungi un'opzione…",
    rankEmpty: () => "Scegli un'opzione da ordinare.",
    rankAddTo: (label) => `${label}: aggiungi un'opzione`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `Rimosso: ${label}. L'ordine è vuoto.`
        : countForm('it', remaining, {
            one: `Rimosso: ${label}. Resta ${String(remaining)} opzione.`,
            other: `Rimosso: ${label}. Restano ${String(remaining)} opzioni.`,
          }),
    quantityAmount: (label) => `${label}: valore`,
    quantityUnit: (label) => `${label}: unità`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Aumenta ${label} di uno` : `Riduci ${label} di uno`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => 'Scegli un paese…',
    memberScope: (label) => `nel campo ${label}`,
    countryName: (code) => countryNameFor('it', code),
    positionAccuracyLabel: () => 'Precisione',
    positionCapturedAtLabel: () => 'Rilevata',
    positionMetres: (metres) => positionMetresFor('it', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'it'),
    selectPlaceholder: () => "Scegli un'opzione…",
    freeformTagsHint: () => 'Separa le voci con le virgole.',
    freeformTagsCount: (count) =>
      countForm('it', count, {
        one: `${String(count)} voce.`,
        other: `${String(count)} voci.`,
      }),
    deprecatedSuffix: () => ' (in disuso)',
    comboboxHint: () =>
      "Digita per restringere la lista, poi premi Invio per scegliere l'opzione evidenziata.",
  },
  ru: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('ru', mediaType),
    invalidSelection: () => 'Выбранное значение больше не предлагается',
    withheldValue: () => 'Значение не передано.',
    unanswered: (count) =>
      countForm('ru', count, {
        one: `Без ответа: ${String(count)} пункт.`,
        few: `Без ответа: ${String(count)} пункта.`,
        many: `Без ответа: ${String(count)} пунктов.`,
        other: `Без ответа: ${String(count)} пунктов.`,
      }),
    summaryHeading: () => 'Проверьте форму',
    mediaTooLarge: (size, limit) => `Размер файла: ${size}; предел: ${limit}.`,
    mediaServerRefused: () => 'Сервер отклонил этот файл.',
    rowHeading: (position, key) =>
      key === '' ? `Строка ${String(position)}` : `Строка ${String(position)}: ${key}`,
    writeRefused: () => 'Изменение отклонено, значение осталось прежним.',
    rankAdd: () => 'Добавить вариант…',
    rankEmpty: () => 'Выберите вариант для упорядочивания.',
    rankAddTo: (label) => `${label}: добавить вариант`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `Удалено: ${label}. Список пуст.`
        : countForm('ru', remaining, {
            one: `Удалено: ${label}. Остался ${String(remaining)} вариант.`,
            few: `Удалено: ${label}. Осталось ${String(remaining)} варианта.`,
            many: `Удалено: ${label}. Осталось ${String(remaining)} вариантов.`,
            other: `Удалено: ${label}. Осталось ${String(remaining)} вариантов.`,
          }),
    quantityAmount: (label) => `${label}: количество`,
    quantityUnit: (label) => `${label}: единица`,
    quantityStep: (label, direction) =>
      direction === 'increase'
        ? `Увеличить на единицу: ${label}`
        : `Уменьшить на единицу: ${label}`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => 'Выберите страну…',
    memberScope: (label) => `в поле «${label}»`,
    countryName: (code) => countryNameFor('ru', code),
    positionAccuracyLabel: () => 'Точность',
    positionCapturedAtLabel: () => 'Получено',
    positionMetres: (metres) => positionMetresFor('ru', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'ru'),
    selectPlaceholder: () => 'Выберите вариант…',
    freeformTagsHint: () => 'Разделяйте элементы запятыми.',
    freeformTagsCount: (count) =>
      countForm('ru', count, {
        one: `${String(count)} элемент.`,
        few: `${String(count)} элемента.`,
        many: `${String(count)} элементов.`,
        other: `${String(count)} элементов.`,
      }),
    deprecatedSuffix: () => ' (устарело)',
    comboboxHint: () =>
      'Введите текст, чтобы сузить список, затем нажмите Enter, чтобы выбрать выделенный вариант.',
  },
  zh: {
    mediaTypeName: (mediaType) => mediaTypeNameIn('zh', mediaType),
    invalidSelection: () => '已选的值不再提供',
    withheldValue: () => '该值未提供。',
    unanswered: (count) => countForm('zh', count, { other: `还有 ${String(count)} 项未回答。` }),
    summaryHeading: () => '请检查表单',
    mediaTooLarge: (size, limit) => `该文件为 ${size}，上限为 ${limit}。`,
    mediaServerRefused: () => '服务器已拒绝该文件。',
    rowHeading: (position, key) =>
      key === '' ? `第 ${String(position)} 行` : `第 ${String(position)} 行：${key}`,
    writeRefused: () => '该修改已被拒绝，值保持原样。',
    rankAdd: () => '添加选项……',
    rankEmpty: () => '请选择一个选项进行排序。',
    rankAddTo: (label) => `${label}：添加选项`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `已移除${label}，列表为空。`
        : countForm('zh', remaining, {
            other: `已移除${label}，还剩 ${String(remaining)} 个选项。`,
          }),
    quantityAmount: (label) => `${label}：数量`,
    quantityUnit: (label) => `${label}：单位`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `${label}加一` : `${label}减一`,
    percentageSign: () => '%',
    addressCountryPlaceholder: () => '请选择国家……',
    memberScope: (label) => `所属：${label}`,
    countryName: (code) => countryNameFor('zh', code),
    positionAccuracyLabel: () => '精度',
    positionCapturedAtLabel: () => '获取时间',
    positionMetres: (metres) => positionMetresFor('zh', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'zh'),
    selectPlaceholder: () => '请选择一个选项……',
    freeformTagsHint: () => '多个条目请用英文逗号分隔。',
    freeformTagsCount: (count) => countForm('zh', count, { other: `${String(count)} 条。` }),
    deprecatedSuffix: () => '（已弃用）',
    comboboxHint: () => '输入文字可缩小列表范围，然后按 Enter 键选择高亮选项。',
  },
};

/**
 * One locale's catalogue: the shared sentences, this renderer's media constraint sentence, the
 * display port, and the sentences only a browser states.
 *
 * The order is the contract a reader relies on: `mediaConstraint` and `display` shadow nothing
 * shared, and the owned sentences are spread last so each key is stated once. The catalogue is
 * built once at module scope, so `formCopy(locale)` returns the same object on every call and its
 * shared members are the shared table's own function references.
 */
function composedCopy(locale: FormCopyLocale): FormCopy {
  return {
    ...sharedFormCopy(locale),
    mediaConstraint: createMediaConstraint(locale, MEDIA_FORMATTERS),
    display: displayFor(locale),
    ...OWNED[locale],
  };
}

const CATALOGUE: Readonly<Record<FormCopyLocale, FormCopy>> = {
  en: composedCopy('en'),
  es: composedCopy('es'),
  pt: composedCopy('pt'),
  ar: composedCopy('ar'),
  fr: composedCopy('fr'),
  de: composedCopy('de'),
  it: composedCopy('it'),
  ru: composedCopy('ru'),
  zh: composedCopy('zh'),
};

const SHIPPED_UNPROJECTED_COPIES: WeakMap<FormCopy, Locale> = new WeakMap(
  LOCALES.map((locale) => [CATALOGUE[locale], locale] as const),
);

const PROJECTED_FORM_COPY: WeakMap<TimeslotClockProjector, Map<Locale, FormCopy>> = new WeakMap();
const SHIPPED_COPY_PROJECTORS: WeakMap<FormCopy, TimeslotClockProjector> = new WeakMap();

/** The shipped locale of an unprojected `formCopy(locale)` singleton, or `undefined`. */
export function shippedLocaleOfFormCopy(copy: FormCopy): Locale | undefined {
  return SHIPPED_UNPROJECTED_COPIES.get(copy);
}

/** The `TimeslotClockProjector` bound to a shipped `formCopy(locale, projector)` instance, if any. */
export function projectorOfFormCopy(copy: FormCopy): TimeslotClockProjector | undefined {
  return SHIPPED_COPY_PROJECTORS.get(copy);
}

/**
 * The published spelling of the host copy for one locale, falling back to English for a locale it
 * does not carry.
 *
 * When `projectTimeslot` is absent, returns the module-static locale singleton with zero
 * allocation. When `projectTimeslot` is provided, caches at most one projected `FormCopy` per
 * shipped locale per live projector in a `WeakMap` and never caches individual slot results.
 */
export function formCopy(locale?: string, projectTimeslot?: TimeslotClockProjector): FormCopy {
  const baseLocale: Locale = shippedLocale(locale) ?? 'en';
  const base = CATALOGUE[baseLocale];
  if (projectTimeslot === undefined) return base;
  let byLocale = PROJECTED_FORM_COPY.get(projectTimeslot);
  if (byLocale === undefined) {
    byLocale = new Map();
    PROJECTED_FORM_COPY.set(projectTimeslot, byLocale);
  }
  const cached = byLocale.get(baseLocale);
  if (cached !== undefined) return cached;
  const projected: FormCopy = {
    ...base,
    display: displayFor(baseLocale, projectTimeslot),
  };
  byLocale.set(baseLocale, projected);
  SHIPPED_COPY_PROJECTORS.set(projected, projectTimeslot);
  return projected;
}

/** The name the earlier reference adapter used; `FormCopy` is the published spelling. */
export type HostCopy = FormCopy;

/** The copy the rendered tree reads; the page supplies the provider for the selected locale. */
export const FormCopyContext: Context<FormCopy> = createContext<FormCopy>(formCopy(undefined));

/**
 * The copy in force for the tree, under the published name.
 *
 * When the enclosing provider supplies `projectTimeslot` and the active `FormCopyContext` is an
 * unprojected shipped catalogue singleton, upgrades it to the WeakMap-cached projected copy so
 * `copy.display` honours the session's display clock without clobbering custom host catalogues.
 */
export function useFormCopy(): FormCopy {
  const copy = useContext(FormCopyContext);
  const projectTimeslot = useTimeslotClockProjector();
  if (projectTimeslot === undefined) return copy;
  const baseLocale = SHIPPED_UNPROJECTED_COPIES.get(copy);
  return baseLocale === undefined ? copy : formCopy(baseLocale, projectTimeslot);
}

/** The host copy in force for the tree being rendered. */
export function useHostCopy(): FormCopy {
  return useFormCopy();
}
