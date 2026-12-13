import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { formCopy as ar } from './ar.js';
import { formCopy as de } from './de.js';
import { formCopy as en } from './en.js';
import { formCopy as es } from './es.js';
import { formCopy as fr } from './fr.js';
import { formCopy as it } from './it.js';
import { formCopy as pt } from './pt.js';
import { formCopy as ru } from './ru.js';
import { shippedLocale } from './core.js';
import type { FormCopy, FormCopyLocale } from './core.js';
import { formCopy as zh } from './zh.js';

/**
 * The nine shipped catalogues, addressed by a host tag.
 *
 * A page that resolves its language at runtime takes this door and pays for every language; a
 * page that already knows its language takes the per-locale door instead. The dispatcher holds
 * no table of its own: each entry is the locale door's own `formCopy`, so the aggregate answer
 * and the single-locale answer are one object, not two catalogues that must be kept equal.
 */
const CATALOGUE: Readonly<
  Record<FormCopyLocale, (projectTimeslot?: TimeslotClockProjector) => FormCopy>
> = Object.freeze({
  en,
  es,
  pt,
  fr,
  ar,
  de,
  it,
  ru,
  zh,
});

/**
 * The published spelling of the host copy for one locale, falling back to English for a locale it
 * does not carry.
 *
 * When `projectTimeslot` is absent, the answer is the locale door's module-static singleton with
 * zero allocation. When `projectTimeslot` is provided, the answer is the door's copy projected
 * onto that clock and cached per projector, so a page recomposing its tree does not compose a
 * catalogue on every render.
 */
export function formCopy(locale?: string, projectTimeslot?: TimeslotClockProjector): FormCopy {
  const baseLocale: FormCopyLocale = shippedLocale(locale) ?? 'en';
  return CATALOGUE[baseLocale](projectTimeslot);
}
