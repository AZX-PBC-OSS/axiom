import { useContext } from 'react';
import type { OptionItem } from '@azx-pbc/axiom-runtime';
import {
  renderValueText,
  translateMessage,
  useFormValueDisplay,
  useTimeslotClockProjector,
} from '@azx-pbc/axiom-react';
import type { RenderTranslate, ValueDisplay } from '@azx-pbc/axiom-react';
import { isShippedFormDisplay, listSeparatorFor, localeOfFormCopy } from './copy/core.js';
import type { FormCopy } from './copy/core.js';
import { FormCopyContext } from './copy/context.js';
import { useLocale } from './host.js';
import { isWireArray } from './wire-value.js';
import {
  projectTimeslotSlot,
  projectedWindowLabel,
  slotOf,
  utcWindowLabel,
} from './schedule/timeslot.js';

/** The reason a host page refuses one offered option, in the host's own words when it states one. */
export function unavailableOptionReason(
  item: OptionItem,
  label: string,
  translate: RenderTranslate | undefined,
  copy: FormCopy,
): string | undefined {
  if (item.available !== false) return undefined;
  if (item.unavailableMessageKey !== undefined && translate !== undefined) {
    return translateMessage(
      translate,
      item.unavailableMessageKey,
      item.unavailableParams,
      undefined,
      copy.withheldMessage,
    );
  }
  return copy.unavailableOption(label);
}

/** Whether a value is a non-empty array whose entries are all valid timeslot records. */
export function isTimeslotListValue(value: unknown): boolean {
  return (
    Array.isArray(value) && value.length > 0 && value.every((entry) => slotOf(entry) !== undefined)
  );
}

/**
 * The display port the reference renderer paints a value with.
 *
 * The provider's `valueDisplay` is the host's own formatter, so it answers first: a host that
 * states a zone-aware service label there must not also have to clone `FormCopyContext` to have
 * it honoured. `FormCopy.display` is the same host's shipped catalogue and answers next.
 *
 * `FormCopy.display` (without a projector) deliberately answers nothing for a timeslot: the model
 * states that the service-local window is a host commitment, the copy-parity gate holds web and
 * native to the same sentences, and a host overlay is expected to supply its own service label or
 * `projectTimeslot`. When the enclosing provider supplies `projectTimeslot`, a timeslot not
 * already formatted by a custom host `valueDisplay` or `FormCopy.display` is projected into the
 * host clock; when the projector returns `undefined` (or none is installed), the fallback is the
 * localized UTC window, clearly marked `UTC`.
 *
 * The layering is the settled label order in one place. Each host answer wins wherever one
 * exists; otherwise a `timeslot` value, and only a `timeslot` value, is named by its instants.
 * A declared record whose members happen to spell a slot is not a timeslot and is left alone.
 */
export function useValueDisplay(): ValueDisplay {
  const formDisplay = useFormValueDisplay();
  const copy = useContext(FormCopyContext);
  const locale = useLocale();
  const effectiveLocale = locale ?? localeOfFormCopy(copy);
  const projectTimeslot = useTimeslotClockProjector();
  const separator = listSeparatorFor(effectiveLocale);
  const formatSingle: ValueDisplay = (value, primitive, itemPrimitive) => {
    // An untyped summary readout carries no declaration into this port. A valid slot supplies
    // the primitive its host formatter needs, rather than silently skipping a
    // `display(value, 'timeslot')` answer and falling through to the UTC label.
    const slot = primitive === undefined || primitive === 'timeslot' ? slotOf(value) : undefined;
    const displayPrimitive = primitive ?? (slot === undefined ? undefined : 'timeslot');
    const answer =
      formDisplay?.(value, displayPrimitive, itemPrimitive) ??
      copy.display(value, displayPrimitive, itemPrimitive);
    if (answer !== undefined) return answer;
    if (slot === undefined) return undefined;
    const projected = projectTimeslotSlot(slot, projectTimeslot);
    return projected === undefined
      ? utcWindowLabel(slot, effectiveLocale)
      : projectedWindowLabel(projected, effectiveLocale);
  };
  return (value, primitive, itemPrimitive) => {
    if (isWireArray(value)) {
      const isTimeslotList =
        itemPrimitive === 'timeslot' || (itemPrimitive === undefined && isTimeslotListValue(value));
      if (isTimeslotList) {
        // The shipped `FormCopy.display` catalogue intentionally leaves unprojected timeslots to
        // the projector/UTC fallback below; skip its generic array loop when forwarded as
        // `FormProvider.valueDisplay`.
        const listAnswer =
          formDisplay === undefined || isShippedFormDisplay(formDisplay)
            ? undefined
            : formDisplay(value, primitive, itemPrimitive);
        if (listAnswer !== undefined) return listAnswer;
        return value
          .map((entry) =>
            entry === null
              ? ''
              : (formatSingle(entry, 'timeslot') ?? renderValueText(entry, undefined, 'timeslot')),
          )
          .join(separator);
      }
    }
    return formatSingle(value, primitive, itemPrimitive);
  };
}
