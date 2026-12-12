import { createMediaConstraint as ar } from './ar.js';
import { createMediaConstraint as de } from './de.js';
import { createMediaConstraint as en } from './en.js';
import { createMediaConstraint as es } from './es.js';
import { createMediaConstraint as fr } from './fr.js';
import { createMediaConstraint as it } from './it.js';
import type { CopyLocale } from './locales.js';
import type { MediaConstraint, MediaConstraintFormatters } from './media-constraint-core.js';
import { createMediaConstraint as pt } from './pt.js';
import { createMediaConstraint as ru } from './ru.js';
import { createMediaConstraint as zh } from './zh.js';

export type { MediaConstraint, MediaConstraintFormatters } from './media-constraint-core.js';

/**
 * The nine locale sentences, assembled once when the module is first read.
 *
 * Each locale module states its own frames beside the words it writes them in, so a translation
 * is one file. This table is the locale-parameterised shape the aggregate door publishes; a
 * renderer that states one language imports that language's door and never reads this one.
 */
const CONSTRAINTS: Readonly<
  Record<CopyLocale, (formatters: MediaConstraintFormatters) => MediaConstraint>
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
 * One locale's `mediaConstraint` sentence, bound to the formatters its renderer supplies.
 *
 * A renderer calls this once per locale while it builds its catalogue, so the sentence is a
 * closure over the locale and the tables rather than a lookup on every refusal.
 */
export function createMediaConstraint(
  locale: CopyLocale,
  formatters: MediaConstraintFormatters,
): MediaConstraint {
  return CONSTRAINTS[locale](formatters);
}
