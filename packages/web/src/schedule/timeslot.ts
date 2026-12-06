import { isRecord } from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';
import { durationPhrase } from '../copy.js';
import {
  dateTimeGlue,
  formatCivilDate,
  isCivilDateString,
  isInstantString,
} from '../format/date.js';
import { resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';

/**
 * One offered window, read from the wire's `timeslot` value.
 *
 * The wire proves `start < end`, so the length is the epoch-ms difference and a window that
 * crosses UTC midnight is ordinary rather than malformed. `slotOf` reads the instants' own UTC
 * digits, which `utcRangeLabel` explicitly marks. A host overlay may rebase the minute fields to
 * its service clock and paint `rangeLabel` without that marker.
 */
export interface TimeslotSlot {
  readonly value: TimeslotValue;
  readonly localDate: string;
  /** The clock reading of `start` that `rangeLabel` paints, in minutes after midnight. */
  readonly startMinutes: number;
  /** The clock reading of `end` to paint; below `startMinutes` when the window crosses midnight. */
  readonly endMinutes: number;
  /** The window's real length in minutes, fractional when the instants carry seconds. */
  readonly durationMinutes: number;
  /** The UTC instant `start` names, in epoch milliseconds; the chronological sort key. */
  readonly startEpochMs: number;
}

/** Whether a value is the `{ slotId, localDate, start, end }` record a timeslot carries. */
export function isTimeslotValue(value: unknown): value is TimeslotValue {
  if (!isRecord(value)) return false;
  return (
    typeof value['slotId'] === 'string' &&
    typeof value['localDate'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

/** The UTC clock reading an ISO instant spells, in minutes after midnight, or `undefined`. */
export function clockMinutes(iso: string): number | undefined {
  const match = /T(\d{2}):(\d{2})/u.exec(iso);
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return undefined;
  if (hours > 23 || minutes > 59) return undefined;
  return hours * 60 + minutes;
}

/**
 * One offered window, or `undefined` when the value is not a complete, ordered timeslot.
 *
 * A window is valid when its instants are canonical and `start < end` in epoch milliseconds, so
 * an overnight arrival and one ending at midnight are as ordinary as a same-day morning. The
 * UTC clock readings are presentation only; the length comes from the instants themselves.
 */
export function slotOf(value: unknown): TimeslotSlot | undefined {
  if (!isTimeslotValue(value)) return undefined;
  if (!isCivilDateString(value.localDate)) return undefined;
  if (!isInstantString(value.start) || !isInstantString(value.end)) return undefined;
  const startEpochMs = Date.parse(value.start);
  const endEpochMs = Date.parse(value.end);
  if (!Number.isFinite(startEpochMs) || !Number.isFinite(endEpochMs)) return undefined;
  if (endEpochMs <= startEpochMs) return undefined;
  const startMinutes = clockMinutes(value.start);
  const endMinutes = clockMinutes(value.end);
  if (startMinutes === undefined || endMinutes === undefined) return undefined;
  return {
    value,
    localDate: value.localDate,
    startMinutes,
    endMinutes,
    durationMinutes: (endEpochMs - startEpochMs) / 60_000,
    startEpochMs,
  };
}

/** The civil date of a local `Date`, as the wire's `YYYY-MM-DD`. */
export function civilKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(year)}-${month}-${day}`;
}

/** The local `Date` a civil key names, at noon so a DST boundary cannot move the day. */
export function civilDate(key: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(key);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // `new Date(year, ...)` maps years 0..99 onto 1900..1999, so the components are set on a
  // known instant instead. A date that does not survive the round trip is not a civil day:
  // `2026-02-30` would otherwise silently become 2 March and write a day nobody chose.
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(12, 0, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return undefined;
  }
  return date;
}

/** The host locale's language, or `en` when none is stated. The one resolver normalises it. */
function languageOf(locale: string | undefined): Locale {
  return resolveLocale(locale).language;
}

/**
 * The languages that read a twelve-hour clock in this chrome.
 *
 * The resolver keeps no region, so the clock is one convention per language rather than a
 * per-locale database answer: English and Arabic read a twelve-hour day, and the other seven read
 * a twenty-four hour day. A host that needs a regional convention asks for that locale through
 * its own control, because the shipped table holds the language and not the region.
 */
const HOUR12_LANGUAGES: ReadonlySet<Locale> = new Set<Locale>(['en', 'ar']);

/** Whether a locale conventionally reads a 12-hour clock. */
export function usesHour12(locale: string | undefined): boolean {
  return HOUR12_LANGUAGES.has(languageOf(locale));
}

/**
 * One clock reading in the host locale: `9:00 AM` on a twelve-hour clock, `09:00` otherwise.
 *
 * The words come from the same schedule catalogue the rest of the picker paints, so the clock
 * and the AM/PM toggle cannot disagree and no locale formatter is consulted.
 */
export function timeLabel(minutes: number, locale: string | undefined): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  if (!usesHour12(locale)) {
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }
  const text = scheduleText(locale);
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(hour12)}:${String(minute).padStart(2, '0')} ${hour < 12 ? text.am : text.pm}`;
}

/** One canonical instant's clock, retaining seconds and milliseconds when it carries them. */
function instantTimeLabel(
  iso: string,
  minutes: number,
  locale: string | undefined,
  showSeconds: boolean,
): string {
  const seconds = iso.slice(17, 19);
  const milliseconds = iso.slice(20, 23);
  const clock = timeLabel(minutes, locale);
  if (!showSeconds) return clock;
  const preciseSeconds = `${seconds}${milliseconds === '000' ? '' : `.${milliseconds}`}`;
  if (!usesHour12(locale)) return `${clock}:${preciseSeconds}`;
  const period = clock.lastIndexOf(' ');
  return period === -1
    ? `${clock}:${preciseSeconds}`
    : `${clock.slice(0, period)}:${preciseSeconds}${clock.slice(period)}`;
}

/** A window as `9:00–11:00 AM` (or `09:00–11:00`), never the wire's ISO text. */
export function rangeLabel(slot: TimeslotSlot, locale: string | undefined): string {
  // One precision applies to both ends, so a precise end does not make its start look like a
  // different reading merely because that start happens to carry zero seconds.
  const showSeconds =
    slot.value.start.slice(17, 23) !== '00.000' || slot.value.end.slice(17, 23) !== '00.000';
  return `${instantTimeLabel(slot.value.start, slot.startMinutes, locale, showSeconds)}–${instantTimeLabel(slot.value.end, slot.endMinutes, locale, showSeconds)}`;
}

/**
 * A window as its UTC clock range, marked `UTC` so no reader mistakes the digits for local time.
 *
 * This is the picker's label under a day heading that already names the service date; the full
 * label a read-only readout needs is `utcWindowLabel`.
 */
export function utcRangeLabel(slot: TimeslotSlot, locale: string | undefined): string {
  return `${rangeLabel(slot, locale)} UTC`;
}

/**
 * A window as a localized UTC label: the start instant's UTC date, then its UTC clock range.
 *
 * Used wherever a timeslot has to read as text without a host-supplied service label, such as a
 * read-only binding, a summary cell or an unlabelled option. `localDate` is the service-local
 * civil date, so pairing it with digits marked `UTC` could move the start to a different day.
 * The instant itself supplies the date this fallback needs without a timezone database.
 */
export function utcWindowLabel(slot: TimeslotSlot, locale: string | undefined): string {
  const language = languageOf(locale);
  const range = utcRangeLabel(slot, locale);
  const startDate = slot.value.start.slice(0, 10);
  return isCivilDateString(startDate)
    ? `${formatCivilDate(startDate, language)}${dateTimeGlue(language)}${range}`
    : range;
}

/**
 * The length of a window in the host locale's plural-aware words.
 *
 * The noun table is the catalogue's, so a slot card, a duration readout and a duration control's
 * affix share one vocabulary. The default English answer keeps every existing call site valid.
 */
export function durationLabel(minutes: number, locale?: string): string {
  const language = languageOf(locale);
  // A canonical instant has millisecond precision. Recover that integer before splitting the
  // length so a 30-second booking states seconds rather than rounding up to one minute.
  const milliseconds = Math.max(0, Math.round(minutes * 60_000));
  if (milliseconds === 0) return durationPhrase(0, 'minutes', language);
  const hours = Math.floor(milliseconds / 3_600_000);
  const rest = milliseconds - hours * 3_600_000;
  const wholeMinutes = Math.floor(rest / 60_000);
  const seconds = (rest - wholeMinutes * 60_000) / 1_000;
  const parts: string[] = [];
  if (hours > 0) parts.push(durationPhrase(hours, 'hours', language));
  if (wholeMinutes > 0) parts.push(durationPhrase(wholeMinutes, 'minutes', language));
  if (seconds > 0) parts.push(durationPhrase(seconds, 'seconds', language));
  return parts.join(' ');
}

/** The words a locale needs around the calendar and the slot list. */
export interface ScheduleText {
  readonly previousMonth: string;
  readonly nextMonth: string;
  readonly noTimes: string;
  readonly noAvailability: string;
  readonly chooseDate: string;
  readonly hours: string;
  readonly minutes: string;
  readonly seconds: string;
  readonly increaseSegment: (segment: string) => string;
  readonly decreaseSegment: (segment: string) => string;
  readonly clearTime: string;
  readonly clearSelection: string;
  readonly am: string;
  readonly pm: string;
  readonly unavailable: string;
  readonly loading: string;
  readonly failed: (detail: string) => string;
  readonly retry: string;
  readonly invalidDate: string;
  /** A domain keyed by a value this session may not read: no window can be offered. */
  readonly withheld: string;
  /** An editable timeslot field whose artifact declares no availability source. */
  readonly noSource: string;
  /** The action that asks a paginated domain for its next page. */
  readonly more: string;
}

const TEXT: Readonly<Record<Locale, ScheduleText>> = {
  en: {
    previousMonth: 'Previous month',
    nextMonth: 'Next month',
    hours: 'Hours',
    minutes: 'Minutes',
    seconds: 'Seconds',
    increaseSegment: (segment) => `Increase ${segment}`,
    decreaseSegment: (segment) => `Decrease ${segment}`,
    clearTime: 'Clear time',
    clearSelection: 'Clear selection',
    am: 'AM',
    pm: 'PM',
    chooseDate: 'Choose a date',
    noTimes: 'No times on this day',
    noAvailability: 'No availability is offered',
    unavailable: 'Unavailable',
    loading: 'Loading availability…',
    failed: (detail) => `Availability could not be loaded: ${detail}`,
    retry: 'Try again',
    invalidDate: 'Use YYYY-MM-DD or the date as it is shown.',
    withheld: 'Availability cannot be read in this session',
    noSource: 'This timeslot field has no availability source.',
    more: 'Show more times',
  },
  es: {
    previousMonth: 'Mes anterior',
    nextMonth: 'Mes siguiente',
    hours: 'Horas',
    minutes: 'Minutos',
    seconds: 'Segundos',
    increaseSegment: (segment) => `Aumentar ${segment}`,
    decreaseSegment: (segment) => `Disminuir ${segment}`,
    clearTime: 'Borrar hora',
    clearSelection: 'Borrar selección',
    am: 'a. m.',
    pm: 'p. m.',
    chooseDate: 'Elegir una fecha',
    noTimes: 'No hay horarios este día',
    noAvailability: 'No se ofrece disponibilidad',
    unavailable: 'No disponible',
    loading: 'Cargando disponibilidad…',
    failed: (detail) => `No se pudo cargar la disponibilidad: ${detail}`,
    retry: 'Reintentar',
    invalidDate: 'Usa AAAA-MM-DD o la fecha tal como se muestra.',
    withheld: 'La disponibilidad no se puede leer en esta sesión',
    noSource: 'Este campo de franja horaria no tiene una fuente de disponibilidad.',
    more: 'Mostrar más horarios',
  },
  pt: {
    previousMonth: 'Mês anterior',
    nextMonth: 'Mês seguinte',
    hours: 'Horas',
    minutes: 'Minutos',
    seconds: 'Segundos',
    increaseSegment: (segment) => `Aumentar ${segment}`,
    decreaseSegment: (segment) => `Diminuir ${segment}`,
    clearTime: 'Limpar hora',
    clearSelection: 'Limpar seleção',
    am: 'AM',
    pm: 'PM',
    chooseDate: 'Escolher uma data',
    noTimes: 'Não há horários neste dia',
    noAvailability: 'Não há disponibilidade',
    unavailable: 'Indisponível',
    loading: 'A carregar disponibilidade…',
    failed: (detail) => `Não foi possível carregar a disponibilidade: ${detail}`,
    retry: 'Tentar novamente',
    invalidDate: 'Use AAAA-MM-DD ou a data como é mostrada.',
    withheld: 'A disponibilidade não pode ser lida nesta sessão',
    noSource: 'Este campo de horário não tem uma fonte de disponibilidade.',
    more: 'Mostrar mais horários',
  },
  fr: {
    previousMonth: 'Mois précédent',
    nextMonth: 'Mois suivant',
    hours: 'Heures',
    minutes: 'Minutes',
    seconds: 'Secondes',
    increaseSegment: (segment) => `Augmenter ${segment}`,
    decreaseSegment: (segment) => `Diminuer ${segment}`,
    clearTime: "Effacer l'heure",
    clearSelection: 'Effacer la sélection',
    am: 'AM',
    pm: 'PM',
    chooseDate: 'Choisir une date',
    noTimes: 'Aucun horaire ce jour',
    noAvailability: 'Aucune disponibilité proposée',
    unavailable: 'Indisponible',
    loading: 'Chargement des disponibilités…',
    failed: (detail) => `Les disponibilités n'ont pas pu être chargées : ${detail}`,
    retry: 'Réessayer',
    invalidDate: "Utilisez AAAA-MM-JJ ou la date telle qu'elle est affichée.",
    withheld: 'Les disponibilités ne peuvent pas être lues dans cette session',
    noSource: "Ce champ de créneau n'a pas de source de disponibilité.",
    more: "Afficher plus d'horaires",
  },
  ar: {
    previousMonth: 'الشهر السابق',
    nextMonth: 'الشهر التالي',
    hours: 'الساعات',
    minutes: 'الدقائق',
    seconds: 'الثواني',
    increaseSegment: (segment) => `زيادة ${segment}`,
    decreaseSegment: (segment) => `إنقاص ${segment}`,
    clearTime: 'مسح الوقت',
    clearSelection: 'مسح الاختيار',
    am: 'ص',
    pm: 'م',
    chooseDate: 'اختر تاريخًا',
    noTimes: 'لا توجد أوقات في هذا اليوم',
    noAvailability: 'لا تتوفر أي مواعيد',
    unavailable: 'غير متاح',
    loading: 'جارٍ تحميل المواعيد…',
    failed: (detail) => `تعذّر تحميل المواعيد: ${detail}`,
    retry: 'حاول مرة أخرى',
    invalidDate: 'استخدم YYYY-MM-DD أو التاريخ كما يظهر.',
    withheld: 'لا يمكن قراءة المواعيد في هذه الجلسة',
    noSource: 'لا يحتوي حقل الموعد هذا على مصدر للتوفر.',
    more: 'عرض المزيد من الأوقات',
  },
  de: {
    previousMonth: 'Vorheriger Monat',
    nextMonth: 'Nächster Monat',
    hours: 'Stunden',
    minutes: 'Minuten',
    seconds: 'Sekunden',
    increaseSegment: (segment) => `${segment} erhöhen`,
    decreaseSegment: (segment) => `${segment} verringern`,
    clearTime: 'Uhrzeit löschen',
    clearSelection: 'Auswahl löschen',
    am: 'vorm.',
    pm: 'nachm.',
    chooseDate: 'Datum wählen',
    noTimes: 'An diesem Tag gibt es keine Zeiten',
    noAvailability: 'Es wird keine Verfügbarkeit angeboten',
    unavailable: 'Nicht verfügbar',
    loading: 'Verfügbarkeit wird geladen…',
    failed: (detail) => `Verfügbarkeit konnte nicht geladen werden: ${detail}`,
    retry: 'Erneut versuchen',
    invalidDate: 'Verwenden Sie JJJJ-MM-TT oder das angezeigte Datum.',
    withheld: 'Die Verfügbarkeit kann in dieser Sitzung nicht gelesen werden',
    noSource: 'Dieses Zeitfensterfeld hat keine Verfügbarkeitsquelle.',
    more: 'Weitere Zeiten anzeigen',
  },
  it: {
    previousMonth: 'Mese precedente',
    nextMonth: 'Mese successivo',
    hours: 'Ore',
    minutes: 'Minuti',
    seconds: 'Secondi',
    increaseSegment: (segment) => `Aumenta ${segment}`,
    decreaseSegment: (segment) => `Diminuisci ${segment}`,
    clearTime: 'Cancella ora',
    clearSelection: 'Cancella selezione',
    am: 'AM',
    pm: 'PM',
    chooseDate: 'Scegli una data',
    noTimes: 'Nessun orario in questo giorno',
    noAvailability: 'Nessuna disponibilità offerta',
    unavailable: 'Non disponibile',
    loading: 'Caricamento disponibilità…',
    failed: (detail) => `Impossibile caricare la disponibilità: ${detail}`,
    retry: 'Riprova',
    invalidDate: 'Usa AAAA-MM-GG o la data come viene mostrata.',
    withheld: 'La disponibilità non può essere letta in questa sessione',
    noSource: 'Questo campo di fascia oraria non ha una fonte di disponibilità.',
    more: 'Mostra più orari',
  },
  ru: {
    previousMonth: 'Предыдущий месяц',
    nextMonth: 'Следующий месяц',
    hours: 'Часы',
    minutes: 'Минуты',
    seconds: 'Секунды',
    increaseSegment: (segment) => `Увеличить: ${segment}`,
    decreaseSegment: (segment) => `Уменьшить: ${segment}`,
    clearTime: 'Очистить время',
    clearSelection: 'Сбросить выбор',
    am: 'AM',
    pm: 'PM',
    chooseDate: 'Выберите дату',
    noTimes: 'В этот день нет доступного времени',
    noAvailability: 'Доступность не предложена',
    unavailable: 'Недоступно',
    loading: 'Загрузка доступности…',
    failed: (detail) => `Не удалось загрузить доступность: ${detail}`,
    retry: 'Повторить',
    invalidDate: 'Используйте ГГГГ-ММ-ДД или дату в показанном виде.',
    withheld: 'Доступность нельзя прочитать в этой сессии',
    noSource: 'У этого поля временного интервала нет источника доступности.',
    more: 'Показать больше времени',
  },
  zh: {
    previousMonth: '上个月',
    nextMonth: '下个月',
    hours: '小时',
    minutes: '分钟',
    seconds: '秒',
    increaseSegment: (segment) => `增加${segment}`,
    decreaseSegment: (segment) => `减少${segment}`,
    clearTime: '清除时间',
    clearSelection: '清除选择',
    am: '上午',
    pm: '下午',
    chooseDate: '选择日期',
    noTimes: '这一天没有可用的时间',
    noAvailability: '没有提供可用时段',
    unavailable: '不可用',
    loading: '正在加载可用时段…',
    failed: (detail) => `无法加载可用时段：${detail}`,
    retry: '重试',
    invalidDate: '请使用 YYYY-MM-DD 或显示的日期格式。',
    withheld: '本次会话无法读取可用时段',
    noSource: '此时段字段没有可用时段来源。',
    more: '显示更多时段',
  },
};

/** The locale's schedule words, falling back to English for a language not carried. */
export function scheduleText(locale: string | undefined): ScheduleText {
  return TEXT[languageOf(locale)];
}
