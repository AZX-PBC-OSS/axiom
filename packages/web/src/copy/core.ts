import { renderValueText } from '@azx-pbc/axiom-react';
import type { TimeslotClockProjector, ValueDisplay } from '@azx-pbc/axiom-react';
import type {
  MediaConstraint,
  MediaConstraintFormatters,
  SharedFormCopy,
} from '@azx-pbc/axiom-react/copy';
import { countForm, countedText, resolveCopyLocale } from '@azx-pbc/axiom-react/copy/mechanics';
import type { PluralForms } from '@azx-pbc/axiom-react/copy/mechanics';
import { isDurationUnit, isRecord } from '@azx-pbc/axiom-runtime';
import type { DurationUnit, Primitive } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import type { Locale as DateFnsLocale } from 'date-fns/locale';
import { formatBytes } from '../format/bytes.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  formatCivilDateWith,
  formatInstantWith,
  isCivilDateString,
  isInstantString,
} from '../format/date-core.js';
import { DEFAULT_DIGIT_POLICY } from '../format/digits.js';
import { LOCALES, resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';
import {
  mediaTypeNameIn,
  mediaTypePluralIn,
  mediaTypeSeparatorIn,
  mediaTypeShortName,
} from '../format/media-type.js';
import { isCanonicalMoneyText } from '../format/money.js';
import { formatDecimal, groupCanonicalNumericText, isDecimalString } from '../format/number.js';
import {
  projectedWindowLabelWith,
  projectTimeslotSlot,
  slotOf,
  utcWindowLabelWith,
} from '../schedule/clock-core.js';
import { isWireArray } from '../wire-value.js';

/**
 * The host's copy for the failures an artifact states no message key for.
 *
 * The runtime and the bindings deliberately invent no i18n key for `required`, `invalid-value`,
 * `access` or a refused screen, because an artifact that never declared one cannot be given one
 * here. A host must therefore supply the words, and must supply them *per locale*, or a Spanish
 * form shows a Spanish label inside an English sentence. This module is the machinery that
 * composes those catalogues; each locale's own words sit beside its public door.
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
 *
 * Nothing here reaches the nine-locale copy, calendar or region aggregates. A locale's calendar
 * object and its country names arrive with the catalogue being composed, so a renderer whose copy
 * door states one language reaches one calendar table and one region table rather than nine of each.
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
   * A quantity is one measurement in two controls, the amount and its unit, so each states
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
   * The localised name of an ISO 3166-1 alpha-2 code, or the code itself when the catalogue was
   * composed without a region table. The control never prints a bare code as though it were a
   * country.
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

/** The name the earlier reference adapter used; `FormCopy` is the published spelling. */
export type HostCopy = FormCopy;

/**
 * The sentences only this renderer states, which each locale's own catalogue must therefore cover.
 *
 * The three members excluded here are machine readings of a locale rather than authorship: the
 * media-type name comes from the media table, the country name from the region table the
 * catalogue was composed with, and the metre reading from the number table and metre symbol. The
 * factory states them from `LocaleFormCopySpec`, so a locale cannot spell its own metre unit
 * twice and a catalogue composed without a region table cannot forget to fall back to the code.
 */
export type OwnedFormCopy = Omit<
  FormCopy,
  | keyof SharedFormCopy
  | 'mediaConstraint'
  | 'display'
  | 'mediaTypeName'
  | 'countryName'
  | 'positionMetres'
>;

/** What a host may state when it composes its own catalogue instead of taking a shipped one. */
export interface FormCopyOptions {
  /**
   * The localised names of the ISO 3166-1 alpha-2 codes an address may carry.
   *
   * A form with no address field needs none, so this is the one member a host omits to keep the
   * region table out of its bundle: the returned catalogue then paints a code as its code.
   */
  readonly countryNames?: CountryNames;
}

/** The country-name table of a catalogue composed without one. */
export const NO_COUNTRY_NAMES: CountryNames = Object.freeze({});

/**
 * The four formatters a media constraint sentence reads, from this renderer's own tables.
 *
 * `formatBytes` is the same table the capture panel's file line reads, and the media-type table is
 * the one a declaration and a refusal both name a type from, so a constraint sentence cannot
 * disagree with the control that produced it.
 */
export const MEDIA_FORMATTERS: MediaConstraintFormatters = Object.freeze({
  formatBytes,
  mediaTypeName: mediaTypeNameIn,
  mediaTypePlural: mediaTypePluralIn,
  mediaTypeSeparator: mediaTypeSeparatorIn,
});

/** The words a locale uses for a boolean. */
const YES_NO: Readonly<Record<Locale, { readonly yes: string; readonly no: string }>> = {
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
const ROW_NOUNS: Readonly<Record<Locale, Readonly<Record<PluralCategory, string>>>> = {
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
  Record<Locale, { readonly side: 'before' | 'after'; readonly gap: string }>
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

/** Where a currency's mark sits relative to the amount, and the mark as the entry paints it. */
export interface CurrencyAffix {
  readonly side: 'before' | 'after';
  readonly mark: string;
}

/**
 * The mark one catalogue states for a currency, the side it sits on, and the gap before it.
 *
 * A symbol and a bare code are separated from the digits differently: CLDR writes a code as a
 * word in every locale, including the two whose symbol sits flush against them. That one rule is
 * the reason this function exists; the sentence and the entry's affix both read it rather than
 * each deciding for themselves how a currency is placed.
 */
function currencyPlacement(
  locale: Locale,
  currency: string,
): { readonly side: 'before' | 'after'; readonly mark: string; readonly gap: string } {
  const symbol = CURRENCY_SYMBOLS.get(currency);
  const { side, gap } = MONEY_MARK[locale];
  return { side, mark: symbol ?? currency, gap: symbol === undefined ? '\u00A0' : gap };
}

/**
 * The currency mark and its side for a locale, without composing a catalogue.
 *
 * A money entry paints the mark beside its input rather than in a sentence, so it needs the
 * placement and nothing else. Reading it from a shipped catalogue's `display` would make the
 * entry reach all nine locales' catalogues, so this asks the same `currencyPlacement` the
 * sentence asks and closes the gap into the mark, because the two are painted as separate
 * elements and the amount keeps its own digits.
 */
export function currencyAffixFor(locale: Locale, currency: string): CurrencyAffix {
  const { side, mark, gap } = currencyPlacement(locale, currency);
  return { side, mark: side === 'before' ? `${mark}${gap}` : `${gap}${mark}` };
}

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
function moneyText(value: Readonly<Record<string, unknown>>, locale: Locale): string | undefined {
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
  const { side, mark, gap } = currencyPlacement(locale, currency);
  const placed = side === 'before' ? `${mark}${gap}${unsigned}` : `${unsigned}${gap}${mark}`;
  return `${sign}${placed}`;
}

/**
 * The localised name of an alpha-2 code, from the region table the catalogue was composed with.
 *
 * The table is committed data, not a platform query: a device's ICU release would decide the
 * words, so two hosts could paint different country names for the same record. A code the table
 * does not carry is painted as its code rather than guessed.
 */
function countryNameFor(countryNames: CountryNames, code: string): string {
  if (!/^[A-Z]{2}$/u.test(code)) return code;
  return countryNames[code] ?? code;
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
  locale: Locale,
  countryNames: CountryNames,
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
  parts.push(countryNameFor(countryNames, country));
  return parts.filter((part) => part !== '').join(LIST_SEPARATOR[locale]);
}

/**
 * The metre symbol one catalogue already prints, shared by the radius and the reading.
 *
 * Russian and Arabic write their own letter and Chinese its own character; the other six keep the
 * international `m`. `positionMetres` and a captured coordinate state the same unit, so they read
 * one table rather than two spellings that could drift.
 */
const METRE_SYMBOL: Readonly<Record<Locale, string>> = {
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
const LIST_SEPARATOR: Readonly<Record<Locale, string>> = {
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
const DURATION_UNIT_FORMS: Readonly<Record<Locale, Readonly<Record<DurationUnit, PluralForms>>>> =
  Object.freeze({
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
      hours: {
        zero: 'ساعات',
        one: 'ساعة',
        two: 'ساعتان',
        few: 'ساعات',
        many: 'ساعة',
        other: 'ساعة',
      },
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
function formatNumericText(text: string, locale: Locale): string {
  if (isDecimalString(text)) return formatDecimal(text, locale);
  if (isCanonicalMoneyText(text)) {
    return groupCanonicalNumericText(text, locale, DEFAULT_DIGIT_POLICY);
  }
  return text;
}

/** A coordinate accuracy radius formatted in the locale's marks with its metre symbol. */
function positionMetresFor(locale: Locale, metres: string): string {
  return `${formatNumericText(metres, locale)} ${METRE_SYMBOL[locale]}`;
}

/** A measured quantity `{ value, unit }` formatted in the locale's numeric marks. */
function quantityTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: Locale,
): string | undefined {
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string' || typeof unit !== 'string') return undefined;
  return `${formatNumericText(amount, locale)} ${unit}`;
}

/** A decided duration `{ amount, unit }` formatted with the locale's numeric marks and plural noun. */
function durationTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: Locale,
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
  locale: Locale,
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
  locale: Locale,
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
  locale: Locale,
  countryNames: CountryNames,
  signed: SharedFormCopy['signed'],
  primitive?: Primitive,
): string | undefined {
  return (
    moneyText(value, locale) ??
    addressTextFor(locale, countryNames, value) ??
    coordinateTextFor(value, locale) ??
    quantityTextFor(value, locale) ??
    durationTextFor(value, locale) ??
    mediaRefTextFor(value, locale, primitive) ??
    signatureRefTextFor(value, signed, primitive)
  );
}

const SHIPPED_FORM_DISPLAYS: WeakSet<ValueDisplay> = new WeakSet();
const SHIPPED_DISPLAY_PROJECTORS: WeakMap<ValueDisplay, TimeslotClockProjector> = new WeakMap();

/** Whether a display callback is one of this module's shipped `display` ports. */
export function isShippedFormDisplay(display: ValueDisplay): boolean {
  return SHIPPED_FORM_DISPLAYS.has(display);
}

/** The `TimeslotClockProjector` bound to a shipped projected `display` port, if any. */
export function projectorOfFormDisplay(
  display: ValueDisplay | undefined,
): TimeslotClockProjector | undefined {
  return display === undefined ? undefined : SHIPPED_DISPLAY_PROJECTORS.get(display);
}

/** Everything one locale's catalogue is composed from. */
export interface LocaleFormCopySpec {
  /** The language this catalogue states. */
  readonly locale: Locale;
  /** The `date-fns` calendar this language reads, from the door's own locale module. */
  readonly calendar: DateFnsLocale;
  /** This language's shared sentences, from `@azx-pbc/axiom-react/copy/<locale>`. */
  readonly shared: SharedFormCopy;
  /** This language's media constraint sentence, bound to this renderer's byte and type tables. */
  readonly mediaConstraint: MediaConstraint;
  /** The sentences only this renderer states. */
  readonly owned: OwnedFormCopy;
  /** The names this language paints for ISO 3166-1 alpha-2 codes, or an empty table for none. */
  readonly countryNames: CountryNames;
}

/**
 * A catalogue's `display` port for one locale and calendar.
 *
 * The port is the renderer's one value formatter: it answers a structured record in the words and
 * marks this catalogue states, a canonical scalar in the reader's digits, and a declared record
 * array as a row count. A projected copy rebuilds it with the projector bound, so the string it
 * returns for a timeslot names the host's clock rather than UTC.
 */
function displayFor(
  spec: LocaleFormCopySpec,
  projectTimeslot?: TimeslotClockProjector,
): ValueDisplay {
  const { locale, calendar, countryNames, shared } = spec;
  const words = YES_NO[locale];
  const nouns = ROW_NOUNS[locale];
  const structured = (value: Readonly<Record<string, unknown>>, primitive?: Primitive) =>
    structuredRecordText(value, locale, countryNames, shared.signed, primitive);
  const display: ValueDisplay = (value, primitive, itemPrimitive) => {
    if (isRecord(value) && primitive !== 'record') {
      if (projectTimeslot !== undefined && (primitive === undefined || primitive === 'timeslot')) {
        const slot = slotOf(value);
        if (slot !== undefined) {
          const projected = projectTimeslotSlot(slot, projectTimeslot);
          return projected === undefined
            ? utcWindowLabelWith(slot, locale, calendar)
            : projectedWindowLabelWith(projected, locale, calendar);
        }
      }
      const recordText = structured(value, primitive);
      if (recordText !== undefined) return recordText;
    }
    if (typeof value === 'string') {
      // When the binding's primitive is known, only format strings whose primitive calls for
      // locale formatting; a plain string such as "2026" or "1234567" is never re-grouped.
      if (primitive === 'decimal') {
        return isDecimalString(value) ? formatDecimal(value, locale) : undefined;
      }
      if (primitive === 'date') {
        return isCivilDateString(value) ? formatCivilDateWith(value, calendar) : undefined;
      }
      if (primitive === 'instant') {
        return isInstantString(value) ? formatInstantWith(value, calendar) : undefined;
      }
      if (primitive !== undefined) return undefined;
      // Untyped call (summary readout or direct `display` call): civil dates and UTC instants have
      // unambiguous syntax, and a string carrying a fractional point is a decimal rather than a
      // year or identifier such as "2026".
      if (isCivilDateString(value)) return formatCivilDateWith(value, calendar);
      if (isInstantString(value)) return formatInstantWith(value, calendar);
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
                structured(entry) === undefined,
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

/** What a shipped catalogue was composed for, and how it projects onto a display clock. */
interface FormCopyOrigin {
  /** The language this catalogue states. */
  readonly locale: Locale;
  /**
   * Rebuilds this catalogue's `display` for a projector, or `undefined` on a copy this module
   * already projected, whose port is bound to one clock. A host's own object has no entry here at
   * all, which is what keeps it out of the projection path.
   */
  readonly project: ((projectTimeslot: TimeslotClockProjector) => ValueDisplay) | undefined;
}

const FORM_COPY_ORIGINS: WeakMap<FormCopy, FormCopyOrigin> = new WeakMap();
const FORM_COPY_PROJECTIONS: WeakMap<
  FormCopy,
  WeakMap<TimeslotClockProjector, FormCopy>
> = new WeakMap();
const FORM_COPY_PROJECTORS: WeakMap<FormCopy, TimeslotClockProjector> = new WeakMap();

/**
 * One locale's catalogue, composed from the parts its door states.
 *
 * The result is registered as a base catalogue, so `useFormCopy` recognises it as one this module
 * shipped and can project it onto a provider's display clock. Two calls compose two catalogues:
 * that is what makes `createFormCopy` a fresh copy a host may keep beside the shipped singleton.
 */
export function createLocaleFormCopy(spec: LocaleFormCopySpec): FormCopy {
  const copy: FormCopy = {
    ...spec.shared,
    mediaConstraint: spec.mediaConstraint,
    mediaTypeName: (mediaType) => mediaTypeNameIn(spec.locale, mediaType),
    countryName: (code) => countryNameFor(spec.countryNames, code),
    positionMetres: (metres) => positionMetresFor(spec.locale, metres),
    display: displayFor(spec),
    ...spec.owned,
  };
  FORM_COPY_ORIGINS.set(copy, {
    locale: spec.locale,
    project: (projectTimeslot) => displayFor(spec, projectTimeslot),
  });
  return copy;
}

/**
 * A base catalogue's copy bound to a projector, cached per base and projector.
 *
 * A catalogue the host composed itself is returned untouched: nothing here may replace a host's
 * words or its own `display`. A catalogue that is already projected is returned as it stands, so
 * a copy the page bound to its own clock is not silently rebound to the provider's.
 */
export function projectShippedFormCopy(
  copy: FormCopy,
  projectTimeslot: TimeslotClockProjector,
): FormCopy {
  const origin = FORM_COPY_ORIGINS.get(copy);
  if (origin?.project === undefined) return copy;
  let byProjector = FORM_COPY_PROJECTIONS.get(copy);
  if (byProjector === undefined) {
    byProjector = new WeakMap();
    FORM_COPY_PROJECTIONS.set(copy, byProjector);
  }
  const cached = byProjector.get(projectTimeslot);
  if (cached !== undefined) return cached;
  const projected: FormCopy = { ...copy, display: origin.project(projectTimeslot) };
  FORM_COPY_ORIGINS.set(projected, { locale: origin.locale, project: undefined });
  FORM_COPY_PROJECTORS.set(projected, projectTimeslot);
  byProjector.set(projectTimeslot, projected);
  return projected;
}

/** The `TimeslotClockProjector` bound to a projected shipped catalogue, if any. */
export function projectorOfFormCopy(copy: FormCopy): TimeslotClockProjector | undefined {
  return FORM_COPY_PROJECTORS.get(copy);
}

/**
 * The language a catalogue states: the one its door composed it with, or the one a host's
 * `createFormCopy()` composed it with. `undefined` means nothing here composed it - a host object
 * literal that spread a shipped catalogue, whose language only the host knows.
 */
export function localeOfFormCopy(copy: FormCopy): Locale | undefined {
  return FORM_COPY_ORIGINS.get(copy)?.locale;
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
