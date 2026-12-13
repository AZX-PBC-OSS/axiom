import { createContext, useContext } from 'react';
import type { Context } from 'react';
import {
  formatTimeslotClockMinutes,
  renderValueText,
  useTimeslotClockProjector,
  validateTimeslotClockProjection,
} from '@azx-pbc/axiom-react';
import {
  countForm,
  countedText,
  createMediaConstraint,
  sharedFormCopy,
} from '@azx-pbc/axiom-react/copy';
import type {
  MediaConstraint,
  MediaConstraintFormatters,
  PluralForms,
  RestatedBufferReason,
  SharedFormCopy,
} from '@azx-pbc/axiom-react/copy';
import type { TimeslotClockProjector, ValueDisplay } from '@azx-pbc/axiom-react';
import {
  DECIMAL_TEXT_PATTERN,
  INSTANT_PATTERN,
  MEDIA_EXTENSION_TYPES,
  isDurationUnit,
  isRecord,
  isTimeslotValue,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { DurationUnit, Primitive } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { OfflineRefusal, PublishRefusal } from '@azx-pbc/axiom-runtime/cache';
import { hostCopyLocale } from './locale.js';
import type { HostCopyLocale } from './locale.js';
import { isWireArray } from './wire-value.js';

/**
 * The host's copy for the failures an artifact states no message key for.
 *
 * The runtime and the bindings deliberately invent no i18n key for `required`, `invalid-value`,
 * `access` or a refused screen, because an artifact that never declared one cannot be given one
 * here. A host must therefore supply the words — and must supply them *per locale*, or a Spanish
 * form shows a Spanish label inside an English sentence. This module is that host: one small
 * catalogue for the nine locales the shipped copy carries, and an English default for a locale it
 * has not been given.
 *
 * The sentences a browser and a device both state are composed from `@azx-pbc/axiom-react/copy`,
 * so a translation is written once and `test/a11y/copy-parity.test.ts` holds this catalogue to
 * the reference renderer's for every shared key. This example owns what only its surfaces say:
 * offered-option search, the wizard footer, the instant and time formats its confirmation panel
 * states, and the offline draft cache's sentences, together with the `display` port, which this
 * bundle writes without `Intl`. `HostCopy` is what a control reads.
 */
export interface HostCopy extends SharedFormCopy {
  /** A captured media value outside its declared type or byte bound. */
  readonly mediaConstraint: MediaConstraint;
  /** Accessible label for a combobox option search input. */
  readonly searchOptions: (label: string) => string;
  /** A host option source whose prerequisite fields have not been answered yet. */
  readonly optionsNeedDependencies: (labels: readonly string[]) => string;
  /** The wizard button that moves to the previous visible step. */
  readonly stepPrevious: () => string;
  /** The wizard button that moves to the next visible step. */
  readonly stepNext: () => string;
  /** Clears a recorded coordinate value. */
  readonly positionClear: (label: string) => string;
  /** Format hint when a local time entry cannot be parsed. */
  readonly timeFormat: () => string;
  /** Format hint when a UTC instant entry cannot be parsed. */
  readonly instantFormat: () => string;
  /**
   * A block-severity screen that did not pass.
   *
   * Native-only: see the module docblock. The Web renderer states the screen's own message key;
   * this example states the screen id because it carries no artifact catalogue.
   */
  readonly screenUnavailable: (screenId: string) => string;
  /** The locale text for a value whose canonical spelling is not display text. */
  readonly display: ValueDisplay;
  /** The cached form's loading line, shown before the artifact is admitted. */
  readonly cacheLoading: () => string;
  /** The title shown when the cached copy cannot be opened at all. */
  readonly cacheOpenFailed: () => string;
  /** The sentence for a generic open failure, naming no code and no digest. */
  readonly cacheOpenFailedDetail: () => string;
  /**
   * A replacement store that could not take over, stated over the form it left standing.
   *
   * It is not `cacheOpenFailed`: the form is open and the answers are on screen, so the sentence
   * says the store could not be reopened and that nothing typed was lost. The retry control sits
   * beside it, so the sentence itself does not ask for one.
   */
  readonly cacheReopenFailed: () => string;
  /** The title shown when the offline gate refuses the held copy. */
  readonly cacheOffline: () => string;
  /** The retry control on the failed and refused branches. */
  readonly cacheRetry: () => string;
  /** The cached form's submit control. */
  readonly cacheSubmit: () => string;
  /** A submit whose queue, draft or report write was refused; input stays on screen. */
  readonly cacheSubmitWriteFailed: () => string;
  /** A submit the form's own validation blocks. */
  readonly cacheSubmitInvalid: () => string;
  /** A submission the device stored and will send when it is back online. */
  readonly cacheSavedQueued: () => string;
  /** A submission that was already stored, and will send when back online. */
  readonly cacheSavedExisting: () => string;
  /** The title of the saved-answers choice offered before the form mounts. */
  readonly cacheDraftTitle: () => string;
  /** The saved-answers choice, naming when the draft was kept. */
  readonly cacheDraftBody: (updatedAt: string) => string;
  /** The control that resumes the saved answers. */
  readonly cacheDraftResume: () => string;
  /** The control that discards the saved answers and starts fresh. */
  readonly cacheDraftDiscard: () => string;
  /**
   * A discard the store refused, so the saved answers are still on the device.
   *
   * It is not the submit-write sentence: nothing was submitted, and the work at risk is the
   * answers the reader asked to delete rather than the ones on screen.
   */
  readonly cacheDraftDiscardFailed: () => string;
  /**
   * The store could not answer whether saved answers exist, so the screen offers a retry.
   *
   * Opening an empty form here would overwrite them on the next submit, so the screen says the
   * answers could not be read rather than quietly treating them as absent.
   */
  readonly cacheDraftReadFailed: () => string;
  /** One offline-gate refusal, with per-reason action language and no code. */
  readonly cacheRefusal: (refusal: OfflineRefusal) => string;
  /** One publish refusal, with per-reason action language and no digest. */
  readonly cachePublishRefusal: (refusal: PublishRefusal) => string;
}

/** The sentences only this renderer states, which its per-locale tables must therefore cover. */
type OwnedHostCopy = Omit<HostCopy, keyof SharedFormCopy | 'mediaConstraint' | 'display'>;

/** The published spelling of the reasons this renderer restates through the buffer door. */
export type ExtraBufferReason = RestatedBufferReason;

export type { BufferParams } from '@azx-pbc/axiom-react/copy';

/**
 * The four formatters a media constraint sentence reads, from this renderer's own tables.
 *
 * The byte table is the one the capture panel's file line reads, and the media-type table is the
 * one a declaration and a refusal both name a type from, so a constraint sentence cannot disagree
 * with the control that produced it.
 */
const MEDIA_FORMATTERS: MediaConstraintFormatters = Object.freeze({
  formatBytes: bytesText,
  mediaTypeName: mediaTypeNameIn,
  mediaTypePlural: mediaTypePluralIn,
  mediaTypeSeparator: mediaSeparatorIn,
});

/** The words a locale uses for a boolean. */
const YES_NO: Readonly<Record<HostCopyLocale, { readonly yes: string; readonly no: string }>> = {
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

/** The punctuation that separates the members of a list in each catalogue. */
const LIST_SEPARATOR: Readonly<Record<HostCopyLocale, string>> = {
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

/** The marks one locale prints between digits, and when it starts grouping (CLDR 48). */
interface NumberMechanics {
  readonly group: string;
  readonly decimal: string;
  readonly minimumGroupingDigits: 1 | 2;
}

const NUMBER_MECHANICS: Readonly<Record<HostCopyLocale, NumberMechanics>> = Object.freeze({
  en: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  es: { group: '.', decimal: ',', minimumGroupingDigits: 2 },
  fr: { group: '\u202F', decimal: ',', minimumGroupingDigits: 1 },
  de: { group: '.', decimal: ',', minimumGroupingDigits: 1 },
  ru: { group: '\u00A0', decimal: ',', minimumGroupingDigits: 1 },
  it: { group: '.', decimal: ',', minimumGroupingDigits: 2 },
  zh: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  ar: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  pt: { group: '.', decimal: ',', minimumGroupingDigits: 1 },
});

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

function groupCanonicalNumericText(text: string, locale: HostCopyLocale): string {
  const marks = NUMBER_MECHANICS[locale];
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const grouped = groupWhole(whole, marks.group, marks.minimumGroupingDigits);
  const sign = negative ? '-' : '';
  const decimal = fraction === '' ? '' : `${marks.decimal}${fraction}`;
  return `${sign}${grouped}${decimal}`;
}

function formatNumericText(text: string, locale: HostCopyLocale): string {
  if (isDecimalText(text) || isCanonicalMoneyAmount(text)) {
    return groupCanonicalNumericText(text, locale);
  }
  return text;
}

/** Formatting-context wide month names matching `@azx-pbc/axiom-web` (`date-fns` tables). */
const MONTH_NAMES: Readonly<Record<Exclude<HostCopyLocale, 'zh'>, readonly string[]>> =
  Object.freeze({
    en: [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ],
    es: [
      'enero',
      'febrero',
      'marzo',
      'abril',
      'mayo',
      'junio',
      'julio',
      'agosto',
      'septiembre',
      'octubre',
      'noviembre',
      'diciembre',
    ],
    pt: [
      'janeiro',
      'fevereiro',
      'março',
      'abril',
      'maio',
      'junho',
      'julho',
      'agosto',
      'setembro',
      'outubro',
      'novembro',
      'dezembro',
    ],
    fr: [
      'janvier',
      'février',
      'mars',
      'avril',
      'mai',
      'juin',
      'juillet',
      'août',
      'septembre',
      'octobre',
      'novembre',
      'décembre',
    ],
    ar: [
      'يناير',
      'فبراير',
      'مارس',
      'أبريل',
      'مايو',
      'يونيو',
      'يوليو',
      'أغسطس',
      'سبتمبر',
      'أكتوبر',
      'نوفمبر',
      'ديسمبر',
    ],
    de: [
      'Januar',
      'Februar',
      'März',
      'April',
      'Mai',
      'Juni',
      'Juli',
      'August',
      'September',
      'Oktober',
      'November',
      'Dezember',
    ],
    it: [
      'gennaio',
      'febbraio',
      'marzo',
      'aprile',
      'maggio',
      'giugno',
      'luglio',
      'agosto',
      'settembre',
      'ottobre',
      'novembre',
      'dicembre',
    ],
    ru: [
      'января',
      'февраля',
      'марта',
      'апреля',
      'мая',
      'июня',
      'июля',
      'августа',
      'сентября',
      'октября',
      'ноября',
      'декабря',
    ],
  });

const INSTANT_DATE_TIME_GLUE: Readonly<Record<HostCopyLocale, string>> = Object.freeze({
  en: ', ',
  es: ', ',
  fr: ', ',
  de: ', ',
  ru: ', ',
  it: ', ',
  zh: ' ',
  ar: '، ',
  pt: ', ',
});

function formatDateParts(locale: HostCopyLocale, year: number, month: number, day: number): string {
  const paddedYear = String(year).padStart(4, '0');
  if (locale === 'zh') {
    return `${paddedYear}年${String(month)}月${String(day)}日`;
  }
  const monthText = MONTH_NAMES[locale][month - 1] ?? String(month);
  switch (locale) {
    case 'es':
    case 'pt':
      return `${String(day)} de ${monthText} de ${paddedYear}`;
    case 'de':
      return `${String(day)}. ${monthText} ${paddedYear}`;
    case 'en':
    case 'fr':
    case 'ru':
    case 'it':
    case 'ar':
      return `${String(day)} ${monthText} ${paddedYear}`;
  }
}

function isCivilDateText(value: string): boolean {
  return tryParsePlainDate(value) !== undefined;
}

function isInstantText(value: string): boolean {
  return INSTANT_PATTERN.test(value) && tryParsePlainDate(value.slice(0, 10)) !== undefined;
}

function formatCivilDate(date: string, locale: HostCopyLocale): string {
  return formatDateParts(
    locale,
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

function formatInstantText(instant: string, locale: HostCopyLocale): string {
  const dateText = formatDateParts(
    locale,
    Number(instant.slice(0, 4)),
    Number(instant.slice(5, 7)),
    Number(instant.slice(8, 10)),
  );
  return `${dateText}${INSTANT_DATE_TIME_GLUE[locale]}${instantClock(instant)} UTC`;
}

const DRAFT_UTC_INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/u;

/** Formats a draft timestamp (canonical or whole-second ISO UTC instant, or civil date) in locale text. */
function formatDraftTimestamp(updatedAt: string, locale: HostCopyLocale): string {
  if (
    DRAFT_UTC_INSTANT_PATTERN.test(updatedAt) &&
    tryParsePlainDate(updatedAt.slice(0, 10)) !== undefined
  ) {
    return formatInstantText(updatedAt, locale);
  }
  if (isCivilDateText(updatedAt)) {
    return formatCivilDate(updatedAt, locale);
  }
  return updatedAt;
}

/** Localized plural forms for duration units, matching `@azx-pbc/axiom-web`. */
const DURATION_UNIT_FORMS: Readonly<
  Record<HostCopyLocale, Readonly<Record<DurationUnit, PluralForms>>>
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

function quantityTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
): string | undefined {
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string' || typeof unit !== 'string') return undefined;
  return `${formatNumericText(amount, locale)} ${unit}`;
}

function durationTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
): string | undefined {
  const amount = value['amount'];
  const unit = value['unit'];
  if (typeof amount !== 'number' || !Number.isFinite(amount) || !isDurationUnit(unit)) {
    return undefined;
  }
  const noun = countForm(locale, amount, DURATION_UNIT_FORMS[locale][unit]);
  if (locale === 'ar' && cardinalCategory(locale, amount) === 'two') {
    return noun;
  }
  return `${formatNumericText(String(amount), locale)} ${noun}`;
}

/** How a list of records reads when no entry has a scalar spelling of its own. */
const ROW_NOUNS: Readonly<Record<HostCopyLocale, PluralForms>> = Object.freeze({
  en: { one: 'row', other: 'rows' },
  es: { one: 'fila', other: 'filas' },
  pt: { one: 'linha', other: 'linhas' },
  fr: { one: 'ligne', other: 'lignes' },
  ar: { zero: 'صفوف', one: 'صف', two: 'صفان', few: 'صفوف', many: 'صفًا', other: 'صف' },
  de: { one: 'Zeile', other: 'Zeilen' },
  it: { one: 'riga', other: 'righe' },
  ru: { one: 'строка', few: 'строки', many: 'строк', other: 'строк' },
  zh: { other: '行' },
});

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

/** CLDR 48 currency mark placement and spacing per locale, matching `@azx-pbc/axiom-web`. */
const MONEY_MARK: Readonly<
  Record<HostCopyLocale, { readonly side: 'before' | 'after'; readonly gap: string }>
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

/** The metre symbol one catalogue prints beside a coordinate accuracy radius. */
const METRE_SYMBOL: Readonly<Record<HostCopyLocale, string>> = Object.freeze({
  en: 'm',
  es: 'm',
  pt: 'm',
  fr: 'm',
  ar: 'م',
  de: 'm',
  it: 'm',
  ru: 'м',
  zh: '米',
});

function moneyText(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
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
  const amount = groupCanonicalNumericText(canonical, locale);
  const sign = amount.startsWith('-') ? '-' : '';
  const unsigned = sign === '' ? amount : amount.slice(1);
  const symbol = CURRENCY_SYMBOLS.get(currency);
  const { side, gap } = MONEY_MARK[locale];
  const mark = symbol ?? currency;
  const space = symbol === undefined ? '\u00A0' : gap;
  const placed = side === 'before' ? `${mark}${space}${unsigned}` : `${unsigned}${space}${mark}`;
  return `${sign}${placed}`;
}

function addressTextFor(
  locale: HostCopyLocale,
  value: Readonly<Record<string, unknown>>,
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
  return parts.filter((part) => part !== '').join(LIST_SEPARATOR[locale]);
}

function coordinateTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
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

/**
 * The short display name for one media type from the closed table, or empty text when unknown.
 *
 * Mirrors `@azx-pbc/axiom-web`'s `mediaTypeShortName`: raw MIME strings and unknown subtypes are
 * never echoed to the reader.
 */
function friendlyMediaType(mime: string): string {
  const named = namedMediaType(mime);
  if (named === undefined) return '';
  return named.shortName ?? named.name;
}

/**
 * Formats a captured `media_ref` as `<name> · <type> · <size>` (omitting absent members).
 *
 * The wire `id` is an internal storage handle, never a human-facing label, so unnamed references
 * state their friendly type and localized size rather than leaking `id`.
 */
function mediaRefTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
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
    typeof byteSize === 'number' && Number.isFinite(byteSize) ? bytesText(byteSize, locale) : '';
  const line = [name, type, size].filter((part) => part !== '').join(' · ');
  return line === '' ? MEDIA_NOUNS[locale].file : line;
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
  projectTimeslot?: TimeslotClockProjector,
): string | undefined {
  if (!isTimeslotValue(value)) return undefined;
  const { start, end } = value;
  const showSeconds = start.slice(17, 23) !== '00.000' || end.slice(17, 23) !== '00.000';
  if (projectTimeslot !== undefined) {
    const raw = projectTimeslot(value);
    if (raw !== undefined) {
      const projected = validateTimeslotClockProjection(raw);
      const dateText = formatCivilDate(projected.localDate, locale);
      const startText = timeslotInstantClock(start, projected.startMinutes, locale, showSeconds);
      const endText = timeslotInstantClock(end, projected.endMinutes, locale, showSeconds);
      const suffix = projected.zoneLabel === undefined ? '' : ` ${projected.zoneLabel}`;
      return `${dateText}${INSTANT_DATE_TIME_GLUE[locale]}${startText}–${endText}${suffix}`;
    }
  }
  const startMinutes = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16));
  const endMinutes = Number(end.slice(11, 13)) * 60 + Number(end.slice(14, 16));
  return `${formatCivilDate(start.slice(0, 10), locale)}${INSTANT_DATE_TIME_GLUE[locale]}${timeslotInstantClock(start, startMinutes, locale, showSeconds)}–${timeslotInstantClock(end, endMinutes, locale, showSeconds)} UTC`;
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
  primitive?: Primitive,
  projectTimeslot?: TimeslotClockProjector,
): string | undefined {
  return (
    moneyText(value, locale) ??
    addressTextFor(locale, value) ??
    coordinateTextFor(value, locale) ??
    quantityTextFor(value, locale) ??
    durationTextFor(value, locale) ??
    mediaRefTextFor(value, locale, primitive) ??
    signatureRefTextFor(value, sharedFormCopy(locale).signed, primitive) ??
    timeslotTextFor(value, locale, projectTimeslot)
  );
}

/**
 * The host's display text for booleans, lists, decimals, money amounts, addresses, coordinates,
 * quantities, durations, timeslots, dates, UTC instants, and row-array counts, without touching
 * `Intl`.
 *
 * Plain string primitives (such as a year `"2026"` or reference `"1234567"`) are never re-grouped.
 */
function displayFor(
  locale: HostCopyLocale,
  projectTimeslot?: TimeslotClockProjector,
): ValueDisplay {
  const words = YES_NO[locale];
  const separator = LIST_SEPARATOR[locale];
  const nouns = ROW_NOUNS[locale];
  const display: ValueDisplay = (value, primitive, itemPrimitive) => {
    if (isRecord(value) && primitive !== 'record') {
      const structured = structuredRecordText(value, locale, primitive, projectTimeslot);
      if (structured !== undefined) return structured;
    }
    if (typeof value === 'string') {
      if (primitive === 'decimal') {
        return isDecimalText(value) ? groupCanonicalNumericText(value, locale) : undefined;
      }
      if (primitive === 'date') {
        return isCivilDateText(value) ? formatCivilDate(value, locale) : undefined;
      }
      if (primitive === 'instant') {
        return isInstantText(value) ? formatInstantText(value, locale) : undefined;
      }
      if (primitive !== undefined) return undefined;
      if (isCivilDateText(value)) return formatCivilDate(value, locale);
      if (isInstantText(value)) return formatInstantText(value, locale);
      if (value.includes('.') && isDecimalText(value)) {
        return groupCanonicalNumericText(value, locale);
      }
      return undefined;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      const text = String(value);
      if (isDecimalText(text)) return groupCanonicalNumericText(text, locale);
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
                structuredRecordText(entry, locale) === undefined,
            ));
      if (isRowArray) {
        return countedText(locale, value.length, nouns);
      }
      return value
        .map((entry) =>
          entry === null
            ? ''
            : (display(entry, itemPrimitive) ?? renderValueText(entry, undefined, itemPrimitive)),
        )
        .join(separator);
    }
    return undefined;
  };
  return display;
}

/** The byte base this module's sizes use: 1000, not 1024, matching `@azx-pbc/axiom-web`. */
const BYTE_BASE = 1000;

interface ByteUnits {
  readonly b: string;
  readonly scaled: readonly [string, string, string, string];
}

const LATIN_BYTE_UNITS: ByteUnits = Object.freeze({
  b: 'B',
  scaled: ['KB', 'MB', 'GB', 'TB'] as const,
});

/** Byte-size unit symbols across all nine shipped locales, matching `@azx-pbc/axiom-web`. */
const BYTE_UNITS: Readonly<Record<HostCopyLocale, ByteUnits>> = Object.freeze({
  en: LATIN_BYTE_UNITS,
  es: LATIN_BYTE_UNITS,
  pt: LATIN_BYTE_UNITS,
  de: LATIN_BYTE_UNITS,
  it: LATIN_BYTE_UNITS,
  fr: Object.freeze({ b: 'o', scaled: ['ko', 'Mo', 'Go', 'To'] as const }),
  ru: Object.freeze({ b: 'Б', scaled: ['КБ', 'МБ', 'ГБ', 'ТБ'] as const }),
  ar: Object.freeze({
    b: 'بايت',
    scaled: ['كيلوبايت', 'ميغابايت', 'غيغابايت', 'تيرابايت'] as const,
  }),
  zh: Object.freeze({ b: '字节', scaled: ['KB', 'MB', 'GB', 'TB'] as const }),
});

/**
 * A byte count as the size a sentence states, in the locale's marks and unit symbols.
 *
 * The bound and the offending size pass through the same function, which is what makes
 * `Photo is 12 MB; the limit is 5 MB` compare two sizes rather than two integer byte counts.
 * Scales from B through TB (base 1000), promotes 999.95 rounding carries into the next unit, and
 * returns empty text for negative or non-finite counts, matching `@azx-pbc/axiom-web`.
 */
function bytesText(bytes: number, locale: HostCopyLocale): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const units = BYTE_UNITS[locale];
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
  const text = groupCanonicalNumericText(canonical, locale);
  return `${text} ${unit}`;
}

/**
 * The locales this catalogue carries, in the order the tables state them.
 *
 * It is the same order and set as `@azx-pbc/axiom-web`'s `FORM_COPY_LOCALES`; the parity gate holds
 * the two lists equal, so a locale the reference renderer carries and this example does not is a
 * failing case rather than a silent English fallback. The tuple and the tag resolver that reads it
 * live in `locale.ts`, because the confirmation panel's chrome is keyed by the same nine.
 */
export { HOST_COPY_LOCALES } from './locale.js';
export type { HostCopyLocale } from './locale.js';

/*
 * Media types as words, mirroring `@azx-pbc/axiom-web`'s `format/media-type` door.
 *
 * A native bundle must not carry the DOM renderer, so this table is duplicated rather than
 * imported. It is one of the two formatters `createMediaConstraint` binds the shared constraint
 * sentence to, and `test/a11y/copy-parity.test.ts` holds the resulting sentences equal to the
 * reference's in every locale, which is what keeps the two copies one decision.
 */

type MediaNoun = 'image' | 'audio' | 'video' | 'file';

interface MediaTypeName {
  readonly name: string;
  /** The badge/line label when it differs from the sentence name (for example `TXT` vs `plain-text`). */
  readonly shortName?: string;
  readonly noun: MediaNoun;
}

const MEDIA_TYPES: ReadonlyMap<string, MediaTypeName> = new Map<string, MediaTypeName>([
  ['image/jpeg', { name: 'JPEG', noun: 'image' }],
  ['image/jpg', { name: 'JPEG', noun: 'image' }],
  ['image/png', { name: 'PNG', noun: 'image' }],
  ['image/gif', { name: 'GIF', noun: 'image' }],
  ['image/webp', { name: 'WebP', noun: 'image' }],
  ['image/heic', { name: 'HEIC', noun: 'image' }],
  ['image/heif', { name: 'HEIF', noun: 'image' }],
  ['image/svg+xml', { name: 'SVG', noun: 'image' }],
  ['image/bmp', { name: 'BMP', noun: 'image' }],
  ['image/tiff', { name: 'TIFF', noun: 'image' }],
  ['image/avif', { name: 'AVIF', noun: 'image' }],
  ['audio/mpeg', { name: 'MP3', noun: 'audio' }],
  ['audio/aac', { name: 'AAC', noun: 'audio' }],
  ['audio/mp4', { name: 'M4A', noun: 'audio' }],
  ['audio/ogg', { name: 'Ogg', noun: 'audio' }],
  ['audio/opus', { name: 'Opus', noun: 'audio' }],
  ['audio/wav', { name: 'WAV', noun: 'audio' }],
  ['audio/x-wav', { name: 'WAV', noun: 'audio' }],
  ['audio/webm', { name: 'WebM', noun: 'audio' }],
  ['audio/flac', { name: 'FLAC', noun: 'audio' }],
  ['video/mp4', { name: 'MP4', noun: 'video' }],
  ['video/webm', { name: 'WebM', noun: 'video' }],
  ['video/quicktime', { name: 'QuickTime', noun: 'video' }],
  ['video/ogg', { name: 'Ogg', noun: 'video' }],
  ['application/pdf', { name: 'PDF', noun: 'file' }],
  ['application/zip', { name: 'ZIP', noun: 'file' }],
  ['application/json', { name: 'JSON', noun: 'file' }],
  ['application/xml', { name: 'XML', noun: 'file' }],
  ['text/plain', { name: 'plain-text', shortName: 'TXT', noun: 'file' }],
  ['text/csv', { name: 'CSV', noun: 'file' }],
  ['application/msword', { name: 'Word', noun: 'file' }],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    { name: 'Word', noun: 'file' },
  ],
  ['application/vnd.ms-excel', { name: 'Excel', noun: 'file' }],
  [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    { name: 'Excel', noun: 'file' },
  ],
  ['application/octet-stream', { name: 'binary', shortName: 'Binary', noun: 'file' }],
]);

interface NounWords {
  readonly image: string;
  readonly imagePlural: string;
  readonly audio: string;
  readonly audioPlural: string;
  readonly video: string;
  readonly videoPlural: string;
  readonly file: string;
  readonly filePlural: string;
}

const MEDIA_NOUNS: Readonly<Record<HostCopyLocale, NounWords>> = {
  en: {
    image: 'image',
    imagePlural: 'images',
    audio: 'audio file',
    audioPlural: 'audio files',
    video: 'video',
    videoPlural: 'videos',
    file: 'file',
    filePlural: 'files',
  },
  es: {
    image: 'imagen',
    imagePlural: 'imágenes',
    audio: 'archivo de audio',
    audioPlural: 'archivos de audio',
    video: 'vídeo',
    videoPlural: 'vídeos',
    file: 'archivo',
    filePlural: 'archivos',
  },
  pt: {
    image: 'imagem',
    imagePlural: 'imagens',
    audio: 'ficheiro de áudio',
    audioPlural: 'ficheiros de áudio',
    video: 'vídeo',
    videoPlural: 'vídeos',
    file: 'ficheiro',
    filePlural: 'ficheiros',
  },
  fr: {
    image: 'image',
    imagePlural: 'images',
    audio: 'fichier audio',
    audioPlural: 'fichiers audio',
    video: 'vidéo',
    videoPlural: 'vidéos',
    file: 'fichier',
    filePlural: 'fichiers',
  },
  ar: {
    image: 'صورة',
    imagePlural: 'صور',
    audio: 'ملف صوتي',
    audioPlural: 'ملفات صوتية',
    video: 'فيديو',
    videoPlural: 'مقاطع فيديو',
    file: 'ملف',
    filePlural: 'ملفات',
  },
  de: {
    image: 'Bild',
    imagePlural: 'Bilder',
    audio: 'Audiodatei',
    audioPlural: 'Audiodateien',
    video: 'Video',
    videoPlural: 'Videos',
    file: 'Datei',
    filePlural: 'Dateien',
  },
  it: {
    image: 'immagine',
    imagePlural: 'immagini',
    audio: 'file audio',
    audioPlural: 'file audio',
    video: 'video',
    videoPlural: 'video',
    file: 'file',
    filePlural: 'file',
  },
  ru: {
    image: 'изображение',
    imagePlural: 'изображения',
    audio: 'аудиофайл',
    audioPlural: 'аудиофайлы',
    video: 'видео',
    videoPlural: 'видеофайлы',
    file: 'файл',
    filePlural: 'файлы',
  },
  zh: {
    image: '图片',
    imagePlural: '图片',
    audio: '音频文件',
    audioPlural: '音频文件',
    video: '视频',
    videoPlural: '视频',
    file: '文件',
    filePlural: '文件',
  },
};

const UNKNOWN_TYPE: Readonly<
  Record<HostCopyLocale, { readonly one: string; readonly many: string }>
> = {
  en: {
    one: 'a type this field does not take',
    many: 'other file types',
  },
  es: {
    one: 'un tipo que este campo no admite',
    many: 'otros tipos de archivo',
  },
  pt: {
    one: 'um tipo que este campo não aceita',
    many: 'outros tipos de ficheiro',
  },
  fr: {
    one: "un type que ce champ n'accepte pas",
    many: "d'autres types de fichier",
  },
  ar: {
    one: 'نوع لا يقبله هذا الحقل',
    many: 'أنواع ملفات أخرى',
  },
  de: {
    one: 'ein Typ, den dieses Feld nicht annimmt',
    many: 'andere Dateitypen',
  },
  it: {
    one: 'un tipo che questo campo non accetta',
    many: 'altri tipi di file',
  },
  ru: {
    one: 'тип, который это поле не принимает',
    many: 'другие типы файлов',
  },
  zh: {
    one: '此字段不接受的文件类型',
    many: '其他文件类型',
  },
};

const MEDIA_GENDER: Readonly<Record<HostCopyLocale, Readonly<Record<MediaNoun, 'f' | 'm' | 'n'>>>> =
  {
    en: { image: 'n', audio: 'n', video: 'n', file: 'n' },
    es: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    pt: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    fr: { image: 'f', audio: 'm', video: 'f', file: 'm' },
    ar: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    de: { image: 'n', audio: 'f', video: 'n', file: 'f' },
    it: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    ru: { image: 'n', audio: 'm', video: 'n', file: 'm' },
    zh: { image: 'n', audio: 'n', video: 'n', file: 'n' },
  };

function mediaTypeOf(entry: string): string {
  const trimmed = entry.trim().toLowerCase();
  const base = (trimmed.split(';')[0] ?? '').trim();
  return base.startsWith('.') ? (MEDIA_EXTENSION_TYPES.get(base) ?? '') : base;
}

/**
 * The English type names that are read as letters rather than as a word.
 *
 * Every one begins with a letter whose spoken name starts with a vowel sound (`em`, `es`, `ex`),
 * so the sentence needs `an`. The list is closed because the table it describes is: an
 * orthographic rule over capitalized names cannot tell a spelled initialism (`MP3`) from an
 * acronym a reader says as a word (`FLAC`, `WAV`, `ZIP`), and calling `an FLAC audio file` is
 * the defect such a rule produces. A name this set does not carry takes the article its first
 * letter asks for.
 */
const LETTER_READ_NAMES: ReadonlySet<string> = new Set(['M4A', 'MP3', 'MP4', 'SVG', 'XML']);

function namedMediaType(entry: string): MediaTypeName | undefined {
  const type = mediaTypeOf(entry);
  return type === '' ? undefined : MEDIA_TYPES.get(type);
}

function mediaArticle(locale: HostCopyLocale, noun: MediaNoun, name: string): string {
  switch (locale) {
    case 'en':
      // A vowel letter is a vowel sound here (`an Opus`, `an AVIF`); the closed set is what names
      // the letters whose written form does not show the sound.
      return /^[aeiou]/iu.test(name) || LETTER_READ_NAMES.has(name) ? 'an' : 'a';
    case 'es':
      return MEDIA_GENDER.es[noun] === 'f' ? 'una' : 'un';
    case 'pt':
      return MEDIA_GENDER.pt[noun] === 'f' ? 'uma' : 'um';
    case 'fr':
      return MEDIA_GENDER.fr[noun] === 'f' ? 'une' : 'un';
    case 'de':
      return MEDIA_GENDER.de[noun] === 'f' ? 'eine' : 'ein';
    case 'it':
      return MEDIA_GENDER.it[noun] === 'f' ? 'una' : 'un';
    case 'ar':
    case 'ru':
    case 'zh':
      return '';
  }
}

function mediaNameFirst(locale: HostCopyLocale): boolean {
  return locale === 'en' || locale === 'zh';
}

function mediaTypeNameIn(locale: HostCopyLocale, mediaType: string): string {
  const named = namedMediaType(mediaType);
  if (named === undefined) return UNKNOWN_TYPE[locale].one;
  const noun = MEDIA_NOUNS[locale][named.noun];
  const article = mediaArticle(locale, named.noun, named.name);
  if (mediaNameFirst(locale)) {
    return article === '' ? `${named.name} ${noun}` : `${article} ${named.name} ${noun}`;
  }
  if (locale === 'de') return `${article} ${named.name}-${noun}`;
  if (locale === 'it' && article === 'una' && /^[aeiou]/iu.test(noun)) {
    return `un'${noun} ${named.name}`;
  }
  return article === '' ? `${noun} ${named.name}` : `${article} ${noun} ${named.name}`;
}

function mediaPluralOf(locale: HostCopyLocale, noun: MediaNoun): string {
  switch (noun) {
    case 'image':
      return MEDIA_NOUNS[locale].imagePlural;
    case 'audio':
      return MEDIA_NOUNS[locale].audioPlural;
    case 'video':
      return MEDIA_NOUNS[locale].videoPlural;
    case 'file':
      return MEDIA_NOUNS[locale].filePlural;
  }
}

function mediaTypePluralIn(locale: HostCopyLocale, mediaType: string): string {
  const named = namedMediaType(mediaType);
  if (named === undefined) return UNKNOWN_TYPE[locale].many;
  const noun = mediaPluralOf(locale, named.noun);
  if (mediaNameFirst(locale)) return `${named.name} ${noun}`;
  if (locale === 'de') return `${named.name}-${noun}`;
  return `${noun} ${named.name}`;
}

function mediaSeparatorIn(locale: HostCopyLocale): string {
  switch (locale) {
    case 'en':
      return ' or ';
    case 'es':
      return ' o ';
    case 'pt':
      return ' ou ';
    case 'fr':
      return ' ou ';
    case 'ar':
      return ' أو ';
    case 'de':
      return ' oder ';
    case 'it':
      return ' o ';
    case 'ru':
      return ' или ';
    case 'zh':
      return '或';
  }
}

const OWNED: Readonly<Record<HostCopyLocale, OwnedHostCopy>> = {
  en: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Complete the required earlier fields to see options.'
        : `Answer ${labels.join(LIST_SEPARATOR.en)} first to see options.`,
    screenUnavailable: (_screenId) =>
      'This form cannot be submitted yet. One of its checks could not be decided, so try again when the connection returns.',
    positionClear: (label) => `Clear ${label}`,
    searchOptions: (label) => `Search ${label}`,
    stepPrevious: () => 'Previous',
    stepNext: () => 'Next',
    timeFormat: () => 'Use the format HH:MM or HH:MM:SS.',
    instantFormat: () => 'Use the format YYYY-MM-DDTHH:mm:ss.sssZ.',
    cacheLoading: () => 'Opening the cached form…',
    cacheOpenFailed: () => 'This form cannot be opened from the cache.',
    cacheOpenFailedDetail: () =>
      'The saved copy could not be read. Try again, and check for an update if it keeps failing.',
    cacheReopenFailed: () =>
      'The cache could not be reopened. Your answers are still on this screen.',
    cacheOffline: () => 'This form cannot be opened offline.',
    cacheRetry: () => 'Try again',
    cacheSubmit: () => 'Submit',
    cacheSubmitWriteFailed: () =>
      'The cache refused the write. Your answers are still on this screen, so try again.',
    cacheSubmitInvalid: () =>
      'The form could not be submitted. Check the highlighted fields and try again.',
    cacheSavedQueued: () => 'Saved on this device. It will send when you are back online.',
    cacheSavedExisting: () =>
      'This was already saved on this device. It will send when you are back online.',
    cacheDraftTitle: () => 'Resume your saved answers?',
    cacheDraftBody: (updatedAt) =>
      `You have saved answers from ${formatDraftTimestamp(updatedAt, 'en')}. You can resume them or start fresh.`,
    cacheDraftResume: () => 'Resume saved answers',
    cacheDraftDiscard: () => 'Start fresh',
    cacheDraftDiscardFailed: () =>
      'Your saved answers could not be deleted. They are still on this device, so try again.',
    cacheDraftReadFailed: () =>
      'Your saved answers could not be read. Nothing was replaced on this device, so try again.',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'The saved form does not match the expected copy. Check for an update and try again.';
        case 'no_record_date':
          return 'This form needs a record date to open offline. Open it with a date set.';
        case 'table_digest_missing':
          return 'A table this form needs cannot be verified on this device. Check for an update and try again.';
        case 'table_digest_mismatch':
          return 'A saved table does not match the form that pins it. Check for an update and try again.';
        case 'table_missing':
          return 'A table this form needs is not saved on this device yet. Check for an update and try again.';
        case 'table_stale':
          return 'A saved table is out of date for this record. Check for an update and try again.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'The saved form does not match the expected copy, so it was not installed. Check for an update and try again.';
        case 'artifact_conflict':
          return 'A different copy of this form is already saved on this device. Check for an update and try again.';
        case 'dataset_digest_mismatch':
          return 'A table does not match the form that pins it, so nothing was installed. Check for an update and try again.';
        case 'dataset_conflict':
          return 'A different copy of a table is already saved on this device. Check for an update and try again.';
        case 'dataset_unpinned':
          return 'The update carries a table this form does not use, so nothing was installed. Check for an update and try again.';
      }
    },
  },
  es: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Completa los campos previos necesarios para ver las opciones.'
        : `Responde primero a ${labels.join(LIST_SEPARATOR.es)} para ver las opciones.`,
    screenUnavailable: (screenId) => `Este formulario no se puede enviar (${screenId}).`,
    positionClear: (label) => `Borrar ${label}`,
    searchOptions: (label) => `Buscar en ${label}`,
    stepPrevious: () => 'Anterior',
    stepNext: () => 'Siguiente',
    timeFormat: () => 'Usa el formato HH:MM o HH:MM:SS.',
    instantFormat: () => 'Usa el formato AAAA-MM-DDTHH:mm:ss.sssZ.',
    cacheLoading: () => 'Abriendo el formulario guardado…',
    cacheOpenFailed: () => 'Este formulario no se puede abrir desde la memoria.',
    cacheOpenFailedDetail: () =>
      'La copia guardada no se pudo leer. Inténtalo de nuevo y busca una actualización si sigue fallando.',
    cacheReopenFailed: () =>
      'No se pudo volver a abrir la memoria. Tus respuestas siguen en esta pantalla.',
    cacheOffline: () => 'Este formulario no se puede abrir sin conexión.',
    cacheRetry: () => 'Reintentar',
    cacheSubmit: () => 'Enviar',
    cacheSubmitWriteFailed: () =>
      'La memoria rechazó el guardado. Tus respuestas siguen en esta pantalla, así que inténtalo de nuevo.',
    cacheSubmitInvalid: () =>
      'El formulario no se pudo enviar. Revisa los campos marcados e inténtalo de nuevo.',
    cacheSavedQueued: () =>
      'Guardado en este dispositivo. Se enviará cuando vuelvas a tener conexión.',
    cacheSavedExisting: () =>
      'Esto ya estaba guardado en este dispositivo. Se enviará cuando vuelvas a tener conexión.',
    cacheDraftTitle: () => '¿Quieres continuar con tus respuestas guardadas?',
    cacheDraftBody: (updatedAt) =>
      `Tienes respuestas guardadas de ${formatDraftTimestamp(updatedAt, 'es')}. Puedes continuar con ellas o empezar de nuevo.`,
    cacheDraftResume: () => 'Continuar con las respuestas guardadas',
    cacheDraftDiscard: () => 'Empezar de nuevo',
    cacheDraftDiscardFailed: () =>
      'No se pudieron borrar tus respuestas guardadas. Siguen en este dispositivo, así que inténtalo de nuevo.',
    cacheDraftReadFailed: () =>
      'No se pudieron leer tus respuestas guardadas. No se reemplazó nada en este dispositivo, así que inténtalo de nuevo.',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'El formulario guardado no coincide con la copia esperada. Busca una actualización e inténtalo de nuevo.';
        case 'no_record_date':
          return 'Este formulario necesita una fecha de registro para abrirse sin conexión. Ábrelo con una fecha indicada.';
        case 'table_digest_missing':
          return 'Una tabla que este formulario necesita no se puede verificar en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'table_digest_mismatch':
          return 'Una tabla guardada no coincide con el formulario que la usa. Busca una actualización e inténtalo de nuevo.';
        case 'table_missing':
          return 'Una tabla que este formulario necesita aún no está guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'table_stale':
          return 'Una tabla guardada está desactualizada para este registro. Busca una actualización e inténtalo de nuevo.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'El formulario guardado no coincide con la copia esperada, así que no se instaló. Busca una actualización e inténtalo de nuevo.';
        case 'artifact_conflict':
          return 'Ya hay otra copia de este formulario guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'dataset_digest_mismatch':
          return 'Una tabla no coincide con el formulario que la usa, así que no se instaló nada. Busca una actualización e inténtalo de nuevo.';
        case 'dataset_conflict':
          return 'Ya hay otra copia de una tabla guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'dataset_unpinned':
          return 'La actualización trae una tabla que este formulario no usa, así que no se instaló nada. Busca una actualización e inténtalo de nuevo.';
      }
    },
  },
  pt: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Preenche os campos anteriores necessários para ver as opções.'
        : `Responde primeiro a ${labels.join(LIST_SEPARATOR.pt)} para ver as opções.`,
    screenUnavailable: (screenId) => `Este formulário não pode ser submetido (${screenId}).`,
    positionClear: (label) => `Limpar ${label}`,
    searchOptions: (label) => `Pesquisar em ${label}`,
    stepPrevious: () => 'Anterior',
    stepNext: () => 'Seguinte',
    timeFormat: () => 'Usa o formato HH:MM ou HH:MM:SS.',
    instantFormat: () => 'Usa o formato AAAA-MM-DDTHH:mm:ss.sssZ.',
    cacheLoading: () => 'A abrir o formulário guardado…',
    cacheOpenFailed: () => 'Este formulário não pode ser aberto a partir da memória.',
    cacheOpenFailedDetail: () =>
      'A cópia guardada não pôde ser lida. Tenta de novo e procura uma atualização se continuar a falhar.',
    cacheReopenFailed: () =>
      'Não foi possível reabrir a memória. As tuas respostas continuam neste ecrã.',
    cacheOffline: () => 'Este formulário não pode ser aberto sem ligação.',
    cacheRetry: () => 'Tentar de novo',
    cacheSubmit: () => 'Enviar',
    cacheSubmitWriteFailed: () =>
      'A memória recusou o guardado. As tuas respostas continuam neste ecrã, por isso tenta de novo.',
    cacheSubmitInvalid: () =>
      'O formulário não pôde ser enviado. Revê os campos assinalados e tenta de novo.',
    cacheSavedQueued: () =>
      'Guardado neste dispositivo. Será enviado quando voltares a ter ligação.',
    cacheSavedExisting: () =>
      'Isto já estava guardado neste dispositivo. Será enviado quando voltares a ter ligação.',
    cacheDraftTitle: () => 'Queres continuar com as tuas respostas guardadas?',
    cacheDraftBody: (updatedAt) =>
      `Tens respostas guardadas de ${formatDraftTimestamp(updatedAt, 'pt')}. Podes continuar com elas ou começar de novo.`,
    cacheDraftResume: () => 'Continuar com as respostas guardadas',
    cacheDraftDiscard: () => 'Começar de novo',
    cacheDraftDiscardFailed: () =>
      'Não foi possível apagar as tuas respostas guardadas. Continuam neste dispositivo, por isso tenta de novo.',
    cacheDraftReadFailed: () =>
      'Não foi possível ler as tuas respostas guardadas. Nada foi substituído neste dispositivo, por isso tenta de novo.',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'O formulário guardado não corresponde à cópia esperada. Procura uma atualização e tenta de novo.';
        case 'no_record_date':
          return 'Este formulário precisa de uma data de registo para abrir sem ligação. Abre-o com uma data indicada.';
        case 'table_digest_missing':
          return 'Uma tabela de que este formulário precisa não pode ser verificada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'table_digest_mismatch':
          return 'Uma tabela guardada não corresponde ao formulário que a usa. Procura uma atualização e tenta de novo.';
        case 'table_missing':
          return 'Uma tabela de que este formulário precisa ainda não está guardada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'table_stale':
          return 'Uma tabela guardada está desatualizada para este registo. Procura uma atualização e tenta de novo.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'O formulário guardado não corresponde à cópia esperada, por isso não foi instalado. Procura uma atualização e tenta de novo.';
        case 'artifact_conflict':
          return 'Já existe outra cópia deste formulário guardada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'dataset_digest_mismatch':
          return 'Uma tabela não corresponde ao formulário que a usa, por isso nada foi instalado. Procura uma atualização e tenta de novo.';
        case 'dataset_conflict':
          return 'Já existe outra cópia de uma tabela guardada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'dataset_unpinned':
          return 'A atualização traz uma tabela que este formulário não usa, por isso nada foi instalado. Procura uma atualização e tenta de novo.';
      }
    },
  },
  ar: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'أكمل الحقول السابقة المطلوبة لعرض الخيارات.'
        : `أجب عن ${labels.join(LIST_SEPARATOR.ar)} أولًا لعرض الخيارات.`,
    screenUnavailable: (screenId) => `لا يمكن إرسال هذا النموذج (${screenId}).`,
    positionClear: (label) => `مسح ${label}`,
    searchOptions: (label) => `البحث في ${label}`,
    stepPrevious: () => 'السابق',
    stepNext: () => 'التالي',
    timeFormat: () => 'استخدم الصيغة HH:MM أو HH:MM:SS.',
    instantFormat: () => 'استخدم الصيغة YYYY-MM-DDTHH:mm:ss.sssZ.',
    cacheLoading: () => 'جارٍ فتح النموذج المحفوظ…',
    cacheOpenFailed: () => 'تعذّر فتح هذا النموذج من الذاكرة.',
    cacheOpenFailedDetail: () =>
      'تعذّرت قراءة النسخة المحفوظة. حاول مجددًا، وابحث عن تحديث إذا استمر الفشل.',
    cacheReopenFailed: () => 'تعذّرت إعادة فتح الذاكرة. إجاباتك ما زالت على هذه الشاشة.',
    cacheOffline: () => 'تعذّر فتح هذا النموذج دون اتصال.',
    cacheRetry: () => 'حاول مجددًا',
    cacheSubmit: () => 'إرسال',
    cacheSubmitWriteFailed: () =>
      'رفضت الذاكرة الحفظ. إجاباتك ما زالت على هذه الشاشة، لذا حاول مجددًا.',
    cacheSubmitInvalid: () => 'تعذّر إرسال النموذج. راجع الحقول المميزة وحاول مجددًا.',
    cacheSavedQueued: () => 'تم الحفظ على هذا الجهاز. سيتم الإرسال عند عودة الاتصال.',
    cacheSavedExisting: () => 'هذا محفوظ مسبقًا على هذا الجهاز. سيتم الإرسال عند عودة الاتصال.',
    cacheDraftTitle: () => 'هل تريد متابعة إجاباتك المحفوظة؟',
    cacheDraftBody: (updatedAt) =>
      `لديك إجابات محفوظة من ${formatDraftTimestamp(updatedAt, 'ar')}. يمكنك متابعتها أو البدء من جديد.`,
    cacheDraftResume: () => 'متابعة الإجابات المحفوظة',
    cacheDraftDiscard: () => 'البدء من جديد',
    cacheDraftDiscardFailed: () =>
      'تعذّر حذف إجاباتك المحفوظة. ما زالت على هذا الجهاز، فحاول مجددًا.',
    cacheDraftReadFailed: () =>
      'تعذّرت قراءة إجاباتك المحفوظة. لم يُستبدل شيء على هذا الجهاز، فحاول مجددًا.',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'النموذج المحفوظ لا يطابق النسخة المتوقعة. ابحث عن تحديث وحاول مجددًا.';
        case 'no_record_date':
          return 'يحتاج هذا النموذج إلى تاريخ سجل ليُفتح دون اتصال. افتحه مع تحديد تاريخ.';
        case 'table_digest_missing':
          return 'تعذّر التحقق من جدول يحتاجه هذا النموذج على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'table_digest_mismatch':
          return 'جدول محفوظ لا يطابق النموذج الذي يستخدمه. ابحث عن تحديث وحاول مجددًا.';
        case 'table_missing':
          return 'جدول يحتاجه هذا النموذج غير محفوظ بعد على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'table_stale':
          return 'جدول محفوظ قديم بالنسبة لهذا السجل. ابحث عن تحديث وحاول مجددًا.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'النسخة المحفوظة لا تطابق النسخة المتوقعة، لذلك لم يتم التثبيت. ابحث عن تحديث وحاول مجددًا.';
        case 'artifact_conflict':
          return 'توجد مسبقًا نسخة مختلفة من هذا النموذج على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'dataset_digest_mismatch':
          return 'جدول لا يطابق النموذج الذي يستخدمه، لذلك لم يتم تثبيت شيء. ابحث عن تحديث وحاول مجددًا.';
        case 'dataset_conflict':
          return 'توجد مسبقًا نسخة مختلفة من جدول على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'dataset_unpinned':
          return 'يحمل التحديث جدولًا لا يستخدمه هذا النموذج، لذلك لم يتم تثبيت شيء. ابحث عن تحديث وحاول مجددًا.';
      }
    },
  },
  fr: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Renseignez d’abord les champs préalables pour afficher les options.'
        : `Renseignez d’abord ${labels.join(LIST_SEPARATOR.fr)} pour afficher les options.`,
    screenUnavailable: (screenId) => `Ce formulaire ne peut pas être envoyé (${screenId}).`,
    positionClear: (label) => `Effacer ${label}`,
    searchOptions: (label) => `Rechercher dans ${label}`,
    stepPrevious: () => 'Précédent',
    stepNext: () => 'Suivant',
    timeFormat: () => 'Utilisez le format HH:MM ou HH:MM:SS.',
    instantFormat: () => 'Utilisez le format AAAA-MM-JJTHH:mm:ss.sssZ.',
    cacheLoading: () => 'Ouverture du formulaire enregistré…',
    cacheOpenFailed: () => 'Ce formulaire ne peut pas être ouvert depuis la mémoire.',
    cacheOpenFailedDetail: () =>
      "La copie enregistrée n'a pas pu être lue. Réessayez, et cherchez une mise à jour si cela persiste.",
    cacheReopenFailed: () =>
      "La mémoire n'a pas pu être rouverte. Vos réponses sont toujours sur cet écran.",
    cacheOffline: () => 'Ce formulaire ne peut pas être ouvert hors connexion.',
    cacheRetry: () => 'Réessayer',
    cacheSubmit: () => 'Envoyer',
    cacheSubmitWriteFailed: () =>
      "La mémoire a refusé l'enregistrement. Vos réponses sont toujours sur cet écran, alors réessayez.",
    cacheSubmitInvalid: () =>
      'Le formulaire a été bloqué. Vérifiez les champs signalés et réessayez.',
    cacheSavedQueued: () => 'Enregistré sur cet appareil. Il sera envoyé à votre retour en ligne.',
    cacheSavedExisting: () =>
      'Ceci était déjà enregistré sur cet appareil. Il sera envoyé à votre retour en ligne.',
    cacheDraftTitle: () => 'Reprendre vos réponses enregistrées ?',
    cacheDraftBody: (updatedAt) =>
      `Vous avez des réponses enregistrées du ${formatDraftTimestamp(updatedAt, 'fr')}. Vous pouvez les reprendre ou recommencer.`,
    cacheDraftResume: () => 'Reprendre les réponses enregistrées',
    cacheDraftDiscard: () => 'Recommencer',
    cacheDraftDiscardFailed: () =>
      "Vos réponses enregistrées n'ont pas pu être supprimées. Elles sont toujours sur cet appareil, alors réessayez.",
    cacheDraftReadFailed: () =>
      "Vos réponses enregistrées n'ont pas pu être lues. Rien n'a été remplacé sur cet appareil, alors réessayez.",
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'Le formulaire enregistré ne correspond pas à la copie attendue. Cherchez une mise à jour et réessayez.';
        case 'no_record_date':
          return "Ce formulaire a besoin d'une date d'enregistrement pour s'ouvrir hors connexion. Ouvrez-le avec une date renseignée.";
        case 'table_digest_missing':
          return 'Un tableau dont ce formulaire a besoin ne peut pas être vérifié sur cet appareil. Cherchez une mise à jour et réessayez.';
        case 'table_digest_mismatch':
          return "Un tableau enregistré ne correspond pas au formulaire qui l'utilise. Cherchez une mise à jour et réessayez.";
        case 'table_missing':
          return "Un tableau dont ce formulaire a besoin n'est pas encore enregistré sur cet appareil. Cherchez une mise à jour et réessayez.";
        case 'table_stale':
          return 'Un tableau enregistré est périmé pour cet enregistrement. Cherchez une mise à jour et réessayez.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return "Le formulaire enregistré ne correspond pas à la copie attendue, donc il n'a pas été installé. Cherchez une mise à jour et réessayez.";
        case 'artifact_conflict':
          return 'Une autre copie de ce formulaire est déjà enregistrée sur cet appareil. Cherchez une mise à jour et réessayez.';
        case 'dataset_digest_mismatch':
          return "Un tableau ne correspond pas au formulaire qui l'utilise, donc rien n'a été installé. Cherchez une mise à jour et réessayez.";
        case 'dataset_conflict':
          return "Une autre copie d'un tableau est déjà enregistrée sur cet appareil. Cherchez une mise à jour et réessayez.";
        case 'dataset_unpinned':
          return "La mise à jour apporte un tableau que ce formulaire n'utilise pas, donc rien n'a été installé. Cherchez une mise à jour et réessayez.";
      }
    },
  },
  de: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Füllen Sie zuerst die erforderlichen vorherigen Felder aus, um Optionen anzuzeigen.'
        : `Beantworten Sie zuerst ${labels.join(LIST_SEPARATOR.de)}, um Optionen anzuzeigen.`,
    screenUnavailable: (screenId) => `Dieses Formular kann nicht abgesendet werden (${screenId}).`,
    positionClear: (label) => `${label} löschen`,
    searchOptions: (label) => `${label} durchsuchen`,
    stepPrevious: () => 'Zurück',
    stepNext: () => 'Weiter',
    timeFormat: () => 'Verwenden Sie das Format HH:MM oder HH:MM:SS.',
    instantFormat: () => 'Verwenden Sie das Format JJJJ-MM-TTTHH:mm:ss.sssZ.',
    cacheLoading: () => 'Das gespeicherte Formular wird geöffnet…',
    cacheOpenFailed: () => 'Dieses Formular kann nicht aus dem lokalen Speicher geöffnet werden.',
    cacheOpenFailedDetail: () =>
      'Die gespeicherte Kopie konnte nicht gelesen werden. Versuchen Sie es erneut und suchen Sie nach einer Aktualisierung, wenn es weiter fehlschlägt.',
    cacheReopenFailed: () =>
      'Der lokale Speicher konnte nicht erneut geöffnet werden. Ihre Antworten bleiben auf diesem Bildschirm.',
    cacheOffline: () => 'Dieses Formular kann offline nicht geöffnet werden.',
    cacheRetry: () => 'Erneut versuchen',
    cacheSubmit: () => 'Absenden',
    cacheSubmitWriteFailed: () =>
      'Der lokale Speicher hat das Schreiben abgelehnt. Ihre Antworten bleiben auf diesem Bildschirm; versuchen Sie es erneut.',
    cacheSubmitInvalid: () =>
      'Das Formular konnte nicht abgesendet werden. Prüfen Sie die markierten Felder und versuchen Sie es erneut.',
    cacheSavedQueued: () =>
      'Auf diesem Gerät gespeichert. Es wird gesendet, sobald Sie wieder online sind.',
    cacheSavedExisting: () =>
      'Dies war bereits auf diesem Gerät gespeichert. Es wird gesendet, sobald Sie wieder online sind.',
    cacheDraftTitle: () => 'Gespeicherte Antworten fortsetzen?',
    cacheDraftBody: (updatedAt) =>
      `Sie haben gespeicherte Antworten vom ${formatDraftTimestamp(updatedAt, 'de')}. Sie können sie fortsetzen oder neu beginnen.`,
    cacheDraftResume: () => 'Gespeicherte Antworten fortsetzen',
    cacheDraftDiscard: () => 'Neu beginnen',
    cacheDraftDiscardFailed: () =>
      'Ihre gespeicherten Antworten konnten nicht gelöscht werden. Sie liegen weiterhin auf diesem Gerät; versuchen Sie es erneut.',
    cacheDraftReadFailed: () =>
      'Ihre gespeicherten Antworten konnten nicht gelesen werden. Auf diesem Gerät wurde nichts ersetzt; versuchen Sie es erneut.',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'Das gespeicherte Formular stimmt nicht mit der erwarteten Kopie überein. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'no_record_date':
          return 'Dieses Formular benötigt ein Datensatzdatum, um offline geöffnet werden zu können. Öffnen Sie es mit einem gesetzten Datum.';
        case 'table_digest_missing':
          return 'Eine Tabelle, die dieses Formular benötigt, kann auf diesem Gerät nicht geprüft werden. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'table_digest_mismatch':
          return 'Eine gespeicherte Tabelle stimmt nicht mit dem Formular überein, das sie bindet. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'table_missing':
          return 'Eine Tabelle, die dieses Formular benötigt, ist auf diesem Gerät noch nicht gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'table_stale':
          return 'Eine gespeicherte Tabelle ist für diesen Datensatz veraltet. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'Das gespeicherte Formular stimmt nicht mit der erwarteten Kopie überein, daher wurde es nicht installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'artifact_conflict':
          return 'Eine andere Kopie dieses Formulars ist bereits auf diesem Gerät gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'dataset_digest_mismatch':
          return 'Eine Tabelle stimmt nicht mit dem Formular überein, das sie bindet, daher wurde nichts installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'dataset_conflict':
          return 'Eine andere Kopie einer Tabelle ist bereits auf diesem Gerät gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'dataset_unpinned':
          return 'Die Aktualisierung enthält eine Tabelle, die dieses Formular nicht verwendet, daher wurde nichts installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      }
    },
  },
  it: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Compila prima i campi precedenti necessari per vedere le opzioni.'
        : `Rispondi prima a ${labels.join(LIST_SEPARATOR.it)} per vedere le opzioni.`,
    screenUnavailable: (screenId) => `Questo modulo non può essere inviato (${screenId}).`,
    positionClear: (label) => `Cancella ${label}`,
    searchOptions: (label) => `Cerca in ${label}`,
    stepPrevious: () => 'Precedente',
    stepNext: () => 'Avanti',
    timeFormat: () => 'Usa il formato HH:MM o HH:MM:SS.',
    instantFormat: () => 'Usa il formato AAAA-MM-GGTHH:mm:ss.sssZ.',
    cacheLoading: () => 'Apertura del modulo salvato…',
    cacheOpenFailed: () => "Questo modulo non può essere aperto dall'archivio locale.",
    cacheOpenFailedDetail: () =>
      'Non è stato possibile leggere la copia salvata. Riprova e cerca un aggiornamento se il problema continua.',
    cacheReopenFailed: () =>
      "Non è stato possibile riaprire l'archivio locale. Le tue risposte sono ancora su questa schermata.",
    cacheOffline: () => 'Questo modulo non può essere aperto senza connessione.',
    cacheRetry: () => 'Riprova',
    cacheSubmit: () => 'Invia',
    cacheSubmitWriteFailed: () =>
      "L'archivio locale ha rifiutato il salvataggio. Le tue risposte sono ancora su questa schermata, quindi riprova.",
    cacheSubmitInvalid: () =>
      'Il modulo non è stato inviato. Controlla i campi evidenziati e riprova.',
    cacheSavedQueued: () => 'Salvato su questo dispositivo. Sarà inviato quando torni online.',
    cacheSavedExisting: () =>
      'Era già salvato su questo dispositivo. Sarà inviato quando torni online.',
    cacheDraftTitle: () => 'Riprendere le risposte salvate?',
    cacheDraftBody: (updatedAt) =>
      `Hai risposte salvate del ${formatDraftTimestamp(updatedAt, 'it')}. Puoi riprenderle o ricominciare.`,
    cacheDraftResume: () => 'Riprendi le risposte salvate',
    cacheDraftDiscard: () => 'Ricomincia',
    cacheDraftDiscardFailed: () =>
      'Non è stato possibile eliminare le tue risposte salvate. Sono ancora su questo dispositivo, quindi riprova.',
    cacheDraftReadFailed: () =>
      'Non è stato possibile leggere le tue risposte salvate. Nulla è stato sostituito su questo dispositivo, quindi riprova.',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'Il modulo salvato non corrisponde alla copia prevista. Cerca un aggiornamento e riprova.';
        case 'no_record_date':
          return 'Questo modulo richiede una data di registrazione per aprirsi offline. Aprilo dopo aver impostato una data.';
        case 'table_digest_missing':
          return 'Una tabella necessaria a questo modulo non può essere verificata su questo dispositivo. Cerca un aggiornamento e riprova.';
        case 'table_digest_mismatch':
          return 'Una tabella salvata non corrisponde al modulo che la usa. Cerca un aggiornamento e riprova.';
        case 'table_missing':
          return 'Una tabella necessaria a questo modulo non è ancora salvata su questo dispositivo. Cerca un aggiornamento e riprova.';
        case 'table_stale':
          return 'Una tabella salvata non è aggiornata per questa registrazione. Cerca un aggiornamento e riprova.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'Il modulo salvato non corrisponde alla copia prevista, quindi non è stato installato. Cerca un aggiornamento e riprova.';
        case 'artifact_conflict':
          return "Un'altra copia di questo modulo è già salvata su questo dispositivo. Cerca un aggiornamento e riprova.";
        case 'dataset_digest_mismatch':
          return 'Una tabella non corrisponde al modulo che la usa, quindi non è stato installato nulla. Cerca un aggiornamento e riprova.';
        case 'dataset_conflict':
          return "Un'altra copia di una tabella è già salvata su questo dispositivo. Cerca un aggiornamento e riprova.";
        case 'dataset_unpinned':
          return "L'aggiornamento contiene una tabella che questo modulo non usa, quindi non è stato installato nulla. Cerca un aggiornamento e riprova.";
      }
    },
  },
  ru: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Сначала заполните необходимые предыдущие поля, чтобы увидеть варианты.'
        : `Сначала заполните ${labels.join(LIST_SEPARATOR.ru)}, чтобы увидеть варианты.`,
    screenUnavailable: (screenId) => `Эту форму нельзя отправить (${screenId}).`,
    positionClear: (label) => `Очистить: ${label}`,
    searchOptions: (label) => `Поиск: ${label}`,
    stepPrevious: () => 'Назад',
    stepNext: () => 'Далее',
    timeFormat: () => 'Используйте формат ЧЧ:ММ или ЧЧ:ММ:СС.',
    instantFormat: () => 'Используйте формат ГГГГ-ММ-ДДTЧЧ:мм:сс.сссZ.',
    cacheLoading: () => 'Открываем сохранённую форму…',
    cacheOpenFailed: () => 'Эту форму нельзя открыть из локального хранилища.',
    cacheOpenFailedDetail: () =>
      'Не удалось прочитать сохранённую копию. Повторите попытку и проверьте наличие обновлений, если ошибка останется.',
    cacheReopenFailed: () =>
      'Не удалось снова открыть локальное хранилище. Ваши ответы остаются на этом экране.',
    cacheOffline: () => 'Эту форму нельзя открыть без сети.',
    cacheRetry: () => 'Повторить',
    cacheSubmit: () => 'Отправить',
    cacheSubmitWriteFailed: () =>
      'Локальное хранилище отказало в записи. Ваши ответы остаются на этом экране, поэтому повторите попытку.',
    cacheSubmitInvalid: () =>
      'Форму не удалось отправить. Проверьте отмеченные поля и повторите попытку.',
    cacheSavedQueued: () => 'Сохранено на этом устройстве. Отправим, когда появится связь.',
    cacheSavedExisting: () =>
      'Это уже было сохранено на этом устройстве. Отправим, когда появится связь.',
    cacheDraftTitle: () => 'Продолжить сохранённые ответы?',
    cacheDraftBody: (updatedAt) =>
      `У вас есть сохранённые ответы от ${formatDraftTimestamp(updatedAt, 'ru')}. Их можно продолжить или начать заново.`,
    cacheDraftResume: () => 'Продолжить сохранённые ответы',
    cacheDraftDiscard: () => 'Начать заново',
    cacheDraftDiscardFailed: () =>
      'Не удалось удалить сохранённые ответы. Они остаются на этом устройстве, поэтому повторите попытку.',
    cacheDraftReadFailed: () =>
      'Не удалось прочитать сохранённые ответы. На этом устройстве ничего не заменено, поэтому повторите попытку.',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'Сохранённая форма не совпадает с ожидаемой копией. Проверьте наличие обновлений и повторите попытку.';
        case 'no_record_date':
          return 'Этой форме нужна дата записи, чтобы открыться без сети. Откройте её с указанной датой.';
        case 'table_digest_missing':
          return 'Таблицу, которая нужна этой форме, нельзя проверить на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
        case 'table_digest_mismatch':
          return 'Сохранённая таблица не совпадает с формой, которая её использует. Проверьте наличие обновлений и повторите попытку.';
        case 'table_missing':
          return 'Таблица, которая нужна этой форме, ещё не сохранена на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
        case 'table_stale':
          return 'Сохранённая таблица устарела для этой записи. Проверьте наличие обновлений и повторите попытку.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'Сохранённая форма не совпадает с ожидаемой копией, поэтому не установлена. Проверьте наличие обновлений и повторите попытку.';
        case 'artifact_conflict':
          return 'Другая копия этой формы уже сохранена на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
        case 'dataset_digest_mismatch':
          return 'Таблица не совпадает с формой, которая её использует, поэтому ничего не установлено. Проверьте наличие обновлений и повторите попытку.';
        case 'dataset_conflict':
          return 'Другая копия таблицы уже сохранена на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
        case 'dataset_unpinned':
          return 'Обновление содержит таблицу, которую эта форма не использует, поэтому ничего не установлено. Проверьте наличие обновлений и повторите попытку.';
      }
    },
  },
  zh: {
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? '请先填写所需的前置字段以查看选项。'
        : `请先填写${labels.join(LIST_SEPARATOR.zh)}以查看选项。`,
    screenUnavailable: (screenId) => `无法提交此表单（${screenId}）。`,
    positionClear: (label) => `清除${label}`,
    searchOptions: (label) => `搜索${label}`,
    stepPrevious: () => '上一步',
    stepNext: () => '下一步',
    timeFormat: () => '请使用 HH:MM 或 HH:MM:SS 的格式。',
    instantFormat: () => '请使用 YYYY-MM-DDTHH:mm:ss.sssZ 的格式。',
    cacheLoading: () => '正在打开已保存的表单……',
    cacheOpenFailed: () => '无法从本地存储打开此表单。',
    cacheOpenFailedDetail: () => '无法读取已保存的副本。请重试；如果仍然失败，请检查更新。',
    cacheReopenFailed: () => '无法重新打开本地存储。你的回答仍在此屏幕上。',
    cacheOffline: () => '无法离线打开此表单。',
    cacheRetry: () => '重试',
    cacheSubmit: () => '提交',
    cacheSubmitWriteFailed: () => '本地存储拒绝写入。你的回答仍在此屏幕上，请重试。',
    cacheSubmitInvalid: () => '表单无法提交。请检查标记的字段并重试。',
    cacheSavedQueued: () => '已保存到此设备，网络恢复后发送。',
    cacheSavedExisting: () => '此内容之前已保存到此设备，网络恢复后发送。',
    cacheDraftTitle: () => '继续已保存的回答？',
    cacheDraftBody: (updatedAt) =>
      `你在 ${formatDraftTimestamp(updatedAt, 'zh')} 保存过回答。可以继续，也可以重新开始。`,
    cacheDraftResume: () => '继续已保存的回答',
    cacheDraftDiscard: () => '重新开始',
    cacheDraftDiscardFailed: () => '无法删除已保存的回答。它们仍在此设备上，请重试。',
    cacheDraftReadFailed: () => '无法读取已保存的回答。此设备上的内容未被替换，请重试。',
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return '已保存的表单与预期副本不一致。请检查更新并重试。';
        case 'no_record_date':
          return '此表单需要记录日期才能离线打开。请在设置日期后打开。';
        case 'table_digest_missing':
          return '此表单需要的表格无法在此设备上验证。请检查更新并重试。';
        case 'table_digest_mismatch':
          return '已保存的表格与此表单不一致。请检查更新并重试。';
        case 'table_missing':
          return '此表单需要的表格尚未保存到此设备。请检查更新并重试。';
        case 'table_stale':
          return '已保存的表格对此记录已过期。请检查更新并重试。';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return '已保存的表单与预期副本不一致，因此未安装。请检查更新并重试。';
        case 'artifact_conflict':
          return '此设备上已存在另一个表单副本。请检查更新并重试。';
        case 'dataset_digest_mismatch':
          return '表格与此表单不一致，因此未安装任何内容。请检查更新并重试。';
        case 'dataset_conflict':
          return '此设备上已存在另一个表格副本。请检查更新并重试。';
        case 'dataset_unpinned':
          return '更新包含此表单未使用的表格，因此未安装任何内容。请检查更新并重试。';
      }
    },
  },
};

/**
 * One locale's catalogue: the shared sentences, this renderer's media constraint sentence, the
 * display port, and the sentences only a device states.
 *
 * The order is the contract a reader relies on: `mediaConstraint` and `display` shadow nothing
 * shared, and the owned sentences are spread last so each key is stated once. The catalogue is
 * built once at module scope, so `hostCopy(locale)` returns the same object on every call and its
 * shared members are the shared table's own function references.
 */
function composedCopy(locale: HostCopyLocale): HostCopy {
  return {
    ...sharedFormCopy(locale),
    mediaConstraint: createMediaConstraint(locale, MEDIA_FORMATTERS),
    display: displayFor(locale),
    ...OWNED[locale],
  };
}

const CATALOGUE: Readonly<Record<HostCopyLocale, HostCopy>> = {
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

const PROJECTED_CATALOGUES = new WeakMap<TimeslotClockProjector, Map<HostCopyLocale, HostCopy>>();

/**
 * The host copy for one locale, falling back to English for a locale it does not carry.
 *
 * Without a `projectTimeslot` projector, returns the module-static singleton for that locale with
 * zero allocation. With a projector, caches the derived `HostCopy` per `(projector, locale)` pair
 * in a `WeakMap` so live projectors allocate at most nine wrappers and are collected when released.
 */
export function hostCopy(locale?: string, projectTimeslot?: TimeslotClockProjector): HostCopy {
  const resolved: HostCopyLocale = locale === undefined ? 'en' : (hostCopyLocale(locale) ?? 'en');
  if (projectTimeslot === undefined) return CATALOGUE[resolved];
  let byLocale = PROJECTED_CATALOGUES.get(projectTimeslot);
  if (byLocale === undefined) {
    byLocale = new Map<HostCopyLocale, HostCopy>();
    PROJECTED_CATALOGUES.set(projectTimeslot, byLocale);
  }
  const cached = byLocale.get(resolved);
  if (cached !== undefined) return cached;
  const projected: HostCopy = Object.freeze({
    ...CATALOGUE[resolved],
    display: displayFor(resolved, projectTimeslot),
  });
  byLocale.set(resolved, projected);
  return projected;
}

/** Active locale tag for copy auto-localization; `undefined` defaults to English. */
export const LocaleContext: Context<string | undefined> = createContext<string | undefined>(
  undefined,
);

/** The active locale tag from the nearest `LocaleContext.Provider`, or `undefined`. */
export function useLocale(): string | undefined {
  return useContext(LocaleContext);
}

/**
 * Module-private frozen sentinel distinct by identity from `CATALOGUE.en` (`hostCopy('en')`).
 *
 * Keeps `HostCopyContext` backwards-compatible (`Context<HostCopy>`) while letting `useHostCopy()`
 * distinguish an omitted provider (auto-localize via `LocaleContext` + auto-project timeslots via
 * `useTimeslotClockProjector()`) from an explicit `<HostCopyContext.Provider value={hostCopy('en')}>`.
 */
const DEFAULT_HOST_COPY: HostCopy = Object.freeze({ ...CATALOGUE.en });

/** The copy the rendered tree reads; omit a provider to auto-localize from `LocaleContext`. */
export const HostCopyContext: Context<HostCopy> = createContext<HostCopy>(DEFAULT_HOST_COPY);

/** The host copy in force for the tree being rendered. */
export function useHostCopy(): HostCopy {
  const provided = useContext(HostCopyContext);
  const locale = useLocale();
  const projectTimeslot = useTimeslotClockProjector();
  return provided === DEFAULT_HOST_COPY ? hostCopy(locale, projectTimeslot) : provided;
}
