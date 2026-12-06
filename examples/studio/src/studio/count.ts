import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';

/**
 * One count in one language, from the two forms a catalogue states.
 *
 * The category comes from the vendored CLDR registry rather than the host's `Intl`, so the same
 * bytes render on a device, in a browser and in the studio: "1 entries outstanding" is not a
 * sentence in any of them. `{count}` is the only placeholder, because a count sentence states a
 * number and the catalogue states the words around it.
 */
export function counted(locale: string, count: number, one: string, other: string): string {
  const form = cardinalCategory(locale, count) === 'one' ? one : other;
  return form.replace('{count}', String(count));
}
