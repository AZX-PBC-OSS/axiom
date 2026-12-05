import { useLayoutEffect, useRef } from 'react';

/** One asynchronous interaction's ownership of a field binding. */
export interface BindingAttempt {
  /** Starts a new interaction, retiring every earlier one. */
  readonly begin: () => number;
  /** Whether an answer still belongs to the mounted binding and session that asked for it. */
  readonly owns: (attempt: number) => boolean;
}

/**
 * Owns the asynchronous work one binding starts.
 *
 * A control can stay mounted while a `reset()` replaces the record it is bound to. Mount state
 * alone cannot tell a completion started for the old record from one started for the new, so a
 * writer change advances the epoch and calls `retire`, which restores the control's resting state.
 * Unmount cleanup advances it too, so a capture or a scan that settles after the control is gone
 * writes nothing, and StrictMode's effect replay re-arms the mount guard for the real mount.
 *
 * `begin()` returns the epoch an interaction owns; a completion calls `owns(epoch)` *before* it
 * writes anything and drops the answer when that is false. Both the success and the failure arm
 * of a promise need the check: a stale rejection logged as the current session failing is the
 * same misattribution as stale data.
 *
 * The hook reads and writes refs only in layout effects and in the returned callbacks, never
 * during render, so it is safe for automatic memoisation.
 */
export function useBindingAttempt(writer: unknown, retire: () => void): BindingAttempt {
  const epoch = useRef(0);
  const mounted = useRef(true);
  const previousWriter = useRef(writer);
  const retireRef = useRef(retire);
  useLayoutEffect(() => {
    retireRef.current = retire;
  });
  useLayoutEffect(() => {
    if (previousWriter.current === writer) return;
    previousWriter.current = writer;
    epoch.current += 1;
    retireRef.current();
  }, [writer]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epoch.current += 1;
    };
  }, []);
  return {
    begin: () => {
      epoch.current += 1;
      return epoch.current;
    },
    owns: (attempt) => mounted.current && attempt === epoch.current,
  };
}
