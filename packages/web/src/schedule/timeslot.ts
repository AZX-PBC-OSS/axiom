import { isRecord } from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';
import { resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';

/** One offered window, read from the wire's `timeslot` value and the control's option page. */
export interface TimeslotSlot {
  readonly value: TimeslotValue;
  readonly localDate: string;
  readonly startMinutes: number;
  readonly endMinutes: number;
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

/** The minutes after midnight an ISO instant's clock names, or `undefined` for malformed text. */
export function clockMinutes(iso: string): number | undefined {
  const match = /T(\d{2}):(\d{2})/u.exec(iso);
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return undefined;
  if (hours > 23 || minutes > 59) return undefined;
  return hours * 60 + minutes;
}

/** One offered window, or `undefined` when the value is not a complete timeslot. */
export function slotOf(value: unknown): TimeslotSlot | undefined {
  if (!isTimeslotValue(value)) return undefined;
  const start = clockMinutes(value.start);
  const end = clockMinutes(value.end);
  if (start === undefined || end === undefined || end <= start) return undefined;
  return { value, localDate: value.localDate, startMinutes: start, endMinutes: end };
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

/** A window as `9:00–11:00 AM` (or `09:00–11:00`), never the wire's ISO text. */
export function rangeLabel(slot: TimeslotSlot, locale: string | undefined): string {
  return `${timeLabel(slot.startMinutes, locale)}–${timeLabel(slot.endMinutes, locale)}`;
}

/** The duration as text: `2 h`, `1 h 30 min`. */
export function durationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)} min`;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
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
  readonly am: string;
  readonly pm: string;
  readonly unavailable: string;
  readonly loading: string;
  readonly failed: (detail: string) => string;
  readonly retry: string;
  readonly invalidDate: string;
}

const TEXT: Readonly<Record<Locale, ScheduleText>> = {
  en: {
    previousMonth: 'Previous month',
    nextMonth: 'Next month',
    hours: 'Hours',
    minutes: 'Minutes',
    seconds: 'Seconds',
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
  },
  es: {
    previousMonth: 'Mes anterior',
    nextMonth: 'Mes siguiente',
    hours: 'Horas',
    minutes: 'Minutos',
    seconds: 'Segundos',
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
  },
  pt: {
    previousMonth: 'Mês anterior',
    nextMonth: 'Mês seguinte',
    hours: 'Horas',
    minutes: 'Minutos',
    seconds: 'Segundos',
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
  },
  fr: {
    previousMonth: 'Mois précédent',
    nextMonth: 'Mois suivant',
    hours: 'Heures',
    minutes: 'Minutes',
    seconds: 'Secondes',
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
  },
  ar: {
    previousMonth: 'الشهر السابق',
    nextMonth: 'الشهر التالي',
    hours: 'الساعات',
    minutes: 'الدقائق',
    seconds: 'الثواني',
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
  },
  de: {
    previousMonth: 'Vorheriger Monat',
    nextMonth: 'Nächster Monat',
    hours: 'Stunden',
    minutes: 'Minuten',
    seconds: 'Sekunden',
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
  },
  it: {
    previousMonth: 'Mese precedente',
    nextMonth: 'Mese successivo',
    hours: 'Ore',
    minutes: 'Minuti',
    seconds: 'Secondi',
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
  },
  ru: {
    previousMonth: 'Предыдущий месяц',
    nextMonth: 'Следующий месяц',
    hours: 'Часы',
    minutes: 'Минуты',
    seconds: 'Секунды',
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
  },
  zh: {
    previousMonth: '上个月',
    nextMonth: '下个月',
    hours: '小时',
    minutes: '分钟',
    seconds: '秒',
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
  },
};

/** The locale's schedule words, falling back to English for a language not carried. */
export function scheduleText(locale: string | undefined): ScheduleText {
  return TEXT[languageOf(locale)];
}
