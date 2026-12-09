import { useMemo } from 'react';
import { directionOf } from '@azx-pbc/axiom-runtime';
import type { Direction } from '@azx-pbc/axiom-runtime';
import {
  composeMissingArgumentHandlers,
  formatValueFromDisplay,
  hostMessageFormatter,
  messageFormatter,
} from './store/messages.js';
import type {
  FormatValue,
  MessageArgument,
  MessageFormatOptions,
  MessageFormatter,
  MissingMessageArgumentHandler,
} from './store/messages.js';
import { useFormSession } from './useField.js';

/** Optional hook-level configuration for `useFormatMessage`. */
export interface FormatMessageHookOptions {
  readonly onMissingArgument?: MissingMessageArgumentHandler | undefined;
}

/**
 * One message from the artifact's catalogue, rendered with the runtime's own ICU MF1 fold.
 *
 * The locale is the document's own: a message compiled for a catalogue key is rendered under
 * that key's plural rules, and no host locale database is read, so the same record renders the
 * same text on Node, in a browser and on a device whose ICU data differs. A canonical scalar
 * renders as it is; a value whose wire spelling is not display text — a money amount, a date,
 * an instant, a `timeslot`, a percentage — needs the host's formatter, and this hook has none,
 * so that message falls back to its key rather than showing a wire spelling as prose. Use
 * `useFormatMessage` when the host formats those values.
 */
export function useMessage(
  key: string,
  params?: Readonly<Record<string, MessageArgument>>,
  options?: MessageFormatOptions,
): string {
  const { store, candidate } = useFormSession('useMessage');
  return messageFormatter(
    store.presentationFor(candidate),
    undefined,
    undefined,
    store.getCandidateMissingArgumentHandler(candidate),
  )(key, params, options);
}

/**
 * A formatter bound to one artifact and one requested locale, with the host's display port.
 *
 * `formatValue(name, value, descriptor)` answers the text a message interpolates, or
 * `undefined` for a kind this host does not format. When `formatValue` is omitted and the
 * enclosing provider supplies `valueDisplay`, structured arguments (`money`, `date`, `instant`,
 * `timeslot`, `array`, and generic `record`) automatically delegate to
 * `formatValueFromDisplay(valueDisplay)` while canonical scalars preserve ICU `plural`/`select`.
 * An explicit `formatValue` always wins over provider `valueDisplay`.
 *
 * A key the catalogue does not declare renders as the key rather than throwing: this hook is
 * also how a host labels an option a server returned, and one unknown `labelKey` must not
 * crash the render that shows it. `useMessage` stays strict, because it is only ever handed a
 * key the artifact itself declared.
 */
export function useFormatMessage(
  locale?: string,
  formatValue?: FormatValue,
  options?: FormatMessageHookOptions,
): MessageFormatter {
  const { store, candidate } = useFormSession('useFormatMessage');
  // The catalogue is the one this render paints with, so a mount recompiled for another locale
  // hands back a formatter bound to the new words rather than the previous mount's.
  const presentation = store.presentationFor(candidate);
  const providerDisplay = store.getCandidateValueDisplay(candidate);
  const providerMissingHandler = store.getCandidateMissingArgumentHandler(candidate);
  const hookMissingHandler = options?.onMissingArgument;
  return useMemo(() => {
    const effectiveFormatValue =
      formatValue ??
      (providerDisplay === undefined ? undefined : formatValueFromDisplay(providerDisplay));
    const missingHandler = composeMissingArgumentHandlers(
      hookMissingHandler,
      providerMissingHandler,
    );
    return hostMessageFormatter(presentation, locale, effectiveFormatValue, missingHandler);
  }, [
    presentation,
    locale,
    formatValue,
    providerDisplay,
    hookMissingHandler,
    providerMissingHandler,
  ]);
}

/**
 * The text direction of the locale this form renders.
 *
 * `locale` is the host's request, resolved through the artifact's own catalogue exactly as a
 * message is: an undeclared request falls back to the document default, and a single-locale
 * artifact answers its one locale. The answer is the `dir` a host paints on the element that
 * holds the text; the library never mutates `document.documentElement`.
 *
 * Call it beside `useFormatMessage(locale)` so both resolve the request through the same source
 * catalogue. A preview that mixes translated and borrowed messages can still need per-message
 * language attribution. Changing `locale` re-renders the caller and leaves the form session and
 * its values in place. Prefer `useLocaleAttributes` when the host also needs the resolved tag.
 */
export function useDirection(locale?: string): Direction {
  const { store, candidate } = useFormSession('useDirection');
  const presentation = store.presentationFor(candidate);
  const requested = locale ?? presentation.defaultLocale ?? presentation.locales?.[0];
  const resolution = presentation.resolveLocale(requested);
  return directionOf(resolution.ok ? resolution.locale : (requested ?? ''));
}

/**
 * The language and direction of the locale this form renders, resolved together.
 *
 * `lang` is the catalogue key the request resolved to, never the host's spelling, so the
 * language a screen reader voices and the direction the text runs in always describe the
 * same entry: `fr-CA` against an `en` and `fr` catalogue voices `fr` left to right, and
 * `ar-EG` voices `ar` right to left. The resolution is the same one `useDirection` and
 * `formatCatalogueMessage` use, so all three agree. A request no catalogue answers falls back
 * to the request itself for `lang`, the way `useDirection` falls back for `dir`, and the host
 * paints both facts on the element that holds the text.
 */
export interface LocaleAttributes {
  readonly lang: string;
  readonly dir: Direction;
}

export function useLocaleAttributes(locale?: string): LocaleAttributes {
  const { store, candidate } = useFormSession('useLocaleAttributes');
  const presentation = store.presentationFor(candidate);
  const requested = locale ?? presentation.defaultLocale ?? presentation.locales?.[0] ?? 'en';
  const resolution = presentation.resolveLocale(requested);
  const resolved = resolution.ok ? resolution.locale : requested.replaceAll('_', '-');
  return { lang: resolved, dir: directionOf(resolved) };
}
