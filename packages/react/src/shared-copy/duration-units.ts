import type { DurationUnit } from '@azx-pbc/axiom-runtime';
import type { CopyLocale } from './locales.js';

/**
 * Localized duration unit labels for a duration control's visible affix, keyed by wire unit code.
 *
 * These are the words a unit affix shows: a bare unit name, not a count, so they carry no plural
 * forms and no numeral.
 */
export const DURATION_UNIT_LABELS: Readonly<
  Record<CopyLocale, Readonly<Record<DurationUnit, string>>>
> = Object.freeze({
  en: Object.freeze({ hours: 'hours', minutes: 'minutes', seconds: 'seconds' }),
  es: Object.freeze({ hours: 'horas', minutes: 'minutos', seconds: 'segundos' }),
  pt: Object.freeze({ hours: 'horas', minutes: 'minutos', seconds: 'segundos' }),
  fr: Object.freeze({ hours: 'heures', minutes: 'minutes', seconds: 'secondes' }),
  ar: Object.freeze({ hours: 'ساعات', minutes: 'دقائق', seconds: 'ثوانٍ' }),
  de: Object.freeze({ hours: 'Stunden', minutes: 'Minuten', seconds: 'Sekunden' }),
  it: Object.freeze({ hours: 'ore', minutes: 'minuti', seconds: 'secondi' }),
  ru: Object.freeze({ hours: 'часы', minutes: 'минуты', seconds: 'секунды' }),
  zh: Object.freeze({ hours: '小时', minutes: '分钟', seconds: '秒' }),
});
