import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { hostCopy as ar } from './ar.js';
import { hostCopy as de } from './de.js';
import { hostCopy as en } from './en.js';
import { hostCopy as es } from './es.js';
import type { HostCopy } from './core.js';
import { hostCopy as fr } from './fr.js';
import { hostCopy as it } from './it.js';
import { hostCopyLocale } from '../locale.js';
import type { HostCopyLocale } from '../locale.js';
import { hostCopy as pt } from './pt.js';
import { hostCopy as ru } from './ru.js';
import { hostCopy as zh } from './zh.js';

/**
 * The nine shipped catalogues, addressed by a host tag.
 *
 * A host that resolves its language at runtime takes the aggregate `./copy` door and pays for
 * every language; a host that already knows its language takes `./copy/<locale>` instead. The
 * dispatcher holds no table of its own: each entry is the locale door's own `hostCopy`, so the
 * aggregate answer and the single-locale answer are one object, not two catalogues that must be
 * kept equal.
 */
const CATALOGUE: Readonly<
  Record<HostCopyLocale, (projectTimeslot?: TimeslotClockProjector) => HostCopy>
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
 * onto that clock and cached per projector, so a tree that recomposes does not compose a
 * catalogue on every render.
 */
export function hostCopy(locale?: string, projectTimeslot?: TimeslotClockProjector): HostCopy {
  const baseLocale: HostCopyLocale = locale === undefined ? 'en' : (hostCopyLocale(locale) ?? 'en');
  return CATALOGUE[baseLocale](projectTimeslot);
}
