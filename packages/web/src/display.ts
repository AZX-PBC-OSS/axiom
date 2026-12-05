import { useContext } from 'react';
import type { OptionItem } from '@azx-pbc/axiom-runtime';
import type { RenderTranslate, ValueDisplay } from '@azx-pbc/axiom-react';
import { FormCopyContext } from './copy.js';
import type { FormCopy } from './copy.js';
import { useLocale } from './host.js';
import { slotOf, utcWindowLabel } from './schedule/timeslot.js';

/** The reason a host page refuses one offered option, in the host's own words when it states one. */
export function unavailableOptionReason(
  item: OptionItem,
  label: string,
  translate: RenderTranslate | undefined,
  copy: FormCopy,
): string | undefined {
  if (item.available !== false) return undefined;
  if (item.unavailableMessageKey !== undefined && translate !== undefined) {
    return translate(item.unavailableMessageKey, item.unavailableParams);
  }
  return copy.unavailableOption(label);
}

/**
 * The display port the reference renderer paints a value with.
 *
 * `FormCopy.display` deliberately answers nothing for a timeslot: the model states that the
 * service-local window is a host commitment, the copy-parity gate holds web and native to the same
 * sentences, and a host overlay is expected to supply its own service label. A timeslot that no
 * host labelled still has to read as a time rather than as the wire's two ISO instants, so this
 * port layers one answer beneath the host's: the localized UTC window, clearly marked `UTC`.
 *
 * The layering is the settled label order in one place. The host's own answer wins whenever it
 * gives one; otherwise a `timeslot` value, and only a `timeslot` value, is named by its instants.
 * A declared record whose members happen to spell a slot is not a timeslot and is left alone.
 */
export function useValueDisplay(): ValueDisplay {
  const copy = useContext(FormCopyContext);
  const locale = useLocale();
  return (value, primitive, itemPrimitive) => {
    // Native options and computed readouts do not carry a declaration into this port. A valid
    // slot supplies the primitive their host formatter needs, rather than silently skipping a
    // `display(value, 'timeslot')` answer and falling through to the UTC label.
    const slot = primitive === undefined || primitive === 'timeslot' ? slotOf(value) : undefined;
    const displayPrimitive = primitive ?? (slot === undefined ? undefined : 'timeslot');
    const answer = copy.display(value, displayPrimitive, itemPrimitive);
    if (answer !== undefined) return answer;
    return slot === undefined ? undefined : utcWindowLabel(slot, locale);
  };
}
