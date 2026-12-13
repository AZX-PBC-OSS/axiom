import { durationPhrase } from '../copy/core.js';
import { resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';

export {
  clockMinutes,
  isTimeslotValue,
  projectTimeslotSlot,
  projectedRangeLabel,
  projectedWindowLabel,
  rangeLabel,
  slotOf,
  timeLabel,
  usesHour12,
  utcRangeLabel,
  utcWindowLabel,
} from './clock.js';
export type { TimeslotSlot } from './clock.js';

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
