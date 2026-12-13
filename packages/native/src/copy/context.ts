import { createContext, useContext } from 'react';
import type { Context } from 'react';
import { useTimeslotClockProjector } from '@azx-pbc/axiom-react';
import { hostCopy } from './catalogue.js';
import { projectShippedHostCopy } from './core.js';
import type { HostCopy } from './core.js';

/**
 * The copy in force for the rendered tree.
 *
 * This module owns the two contexts and the two hooks the package publishes, and the aggregate
 * `./copy` door re-exports them. The contexts live here rather than in the aggregate so a host can
 * mount one language's catalogue from `./copy/<locale>` while the renderer reads the same
 * `HostCopyContext`; the dispatcher the aggregate adds is only what auto-localizes an omitted
 * provider from a tag.
 */

/**
 * Active locale tag for copy auto-localization; `undefined` defaults to English.
 *
 * The tag selects a catalogue only when no `HostCopyContext.Provider` is mounted: an explicit
 * provider states the language it was composed for, and a tag cannot move its words.
 */
export const LocaleContext: Context<string | undefined> = createContext<string | undefined>(
  undefined,
);

/** The active locale tag from the nearest `LocaleContext.Provider`, or `undefined`. */
export function useLocale(): string | undefined {
  return useContext(LocaleContext);
}

/**
 * Module-private frozen sentinel distinct by identity from `hostCopy('en')`.
 *
 * Keeps `HostCopyContext` backwards-compatible (`Context<HostCopy>`) while letting `useHostCopy()`
 * distinguish an omitted provider (auto-localize via `LocaleContext` + auto-project timeslots via
 * `useTimeslotClockProjector()`) from an explicit `<HostCopyContext.Provider value={hostCopy('en')}>`.
 */
const DEFAULT_HOST_COPY: HostCopy = Object.freeze({ ...hostCopy('en') });

/** Whether a context value is the omitted-provider sentinel, for the display-port composition. */
export function isDefaultHostCopy(copy: HostCopy): boolean {
  return copy === DEFAULT_HOST_COPY;
}

/** The copy the rendered tree reads; omit a provider to auto-localize from `LocaleContext`. */
export const HostCopyContext: Context<HostCopy> = createContext<HostCopy>(DEFAULT_HOST_COPY);

/**
 * The host copy in force for the tree being rendered.
 *
 * With no provider, the catalogue is the one `LocaleContext` names, projected onto the session's
 * display clock. An explicit provider states the language, and any catalogue carrying a shipped
 * unprojected `display` port (including `{ ...hostCopy('de'), ... }`) is still upgraded to the
 * session's clock while keeping its spread overrides. A catalogue with a custom `display` port,
 * and one already bound to a clock, are returned exactly as the host wrote them.
 */
export function useHostCopy(): HostCopy {
  const provided = useContext(HostCopyContext);
  const locale = useLocale();
  const projectTimeslot = useTimeslotClockProjector();
  if (provided === DEFAULT_HOST_COPY) return hostCopy(locale, projectTimeslot);
  if (projectTimeslot === undefined) return provided;
  return projectShippedHostCopy(provided, projectTimeslot);
}
