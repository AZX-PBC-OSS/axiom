import { useContext } from 'react';
import { useOptionalFormValueDisplay } from '@azx-pbc/axiom-react';
import type { ValueDisplay } from '@azx-pbc/axiom-react';
import { isTimeslotValue } from '@azx-pbc/axiom-runtime';
import { hostCopy } from './copy/catalogue.js';
import { HostCopyContext, isDefaultHostCopy, useHostCopy, useLocale } from './copy/context.js';

/**
 * The display port the device paints a control's value or an offered option with.
 *
 * The provider's `valueDisplay` is the host's own formatter, so it answers first: a host that
 * states a zone-aware service label there must not also have to clone `HostCopyContext` to have it
 * honoured. `HostCopy.display` is the same host's catalogue and answers next, so a value the port
 * does not format still reads in the host's locale rather than as its canonical spelling. When the
 * provider formatter is the active base catalogue's own `display`, whether explicit or resolved
 * through `LocaleContext`, its projected catalogue answers instead; otherwise that unprojected
 * port would win before the projection could run.
 *
 * The port is read optionally because this hook also paints a host-built readout through the public
 * `LayoutTree`, which need not sit inside a form session. There the catalogue answers alone rather
 * than the missing provider throwing out of render.
 *
 * Unlike `@azx-pbc/axiom-web`'s `useValueDisplay`, no UTC window is layered beneath the catalogue:
 * `HostCopy.display` already words a timeslot, because the device holds neither a zone database
 * nor `Intl` to turn one instant into the service's clock. Summary readouts carry no declaration,
 * so a valid slot supplies the primitive their host formatter needs, exactly as on Web.
 */
export function useHostValueDisplay(): ValueDisplay {
  const formDisplay = useOptionalFormValueDisplay();
  const provided = useContext(HostCopyContext);
  const locale = useLocale();
  const copy = useHostCopy();
  const base = isDefaultHostCopy(provided) ? hostCopy(locale) : provided;
  const isBaseCopyDisplay = formDisplay === base.display && copy !== base;
  return (value, primitive, itemPrimitive) => {
    const displayPrimitive = primitive ?? (isTimeslotValue(value) ? 'timeslot' : undefined);
    const formText = isBaseCopyDisplay
      ? undefined
      : formDisplay?.(value, displayPrimitive, itemPrimitive);
    return formText ?? copy.display(value, displayPrimitive, itemPrimitive);
  };
}
