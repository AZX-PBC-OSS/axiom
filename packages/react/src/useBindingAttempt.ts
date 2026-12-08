import { useLayoutEffect, useRef } from 'react';

/** One asynchronous interaction's ownership of a field binding. */
export interface BindingAttempt {
  /**
   * Starts a new interaction, retiring and aborting every earlier one.
   *
   * `onAbort` is the host-facing half of cancellation: a control registers the closure that
   * dismisses its capture UI, and the hook calls it when the attempt stops belonging to the
   * mounted binding. It is optional because an interaction with nothing to cancel still needs an
   * epoch.
   */
  readonly begin: (onAbort?: () => void) => number;
  /** Whether an answer still belongs to the mounted binding and session that asked for it. */
  readonly owns: (attempt: number) => boolean;
  /**
   * Releases `attempt`'s abort callback after a normal settlement, without invoking it.
   *
   * A settled interaction has nothing left to cancel, so holding its controller would only keep
   * the host's signal and listeners alive. A stale attempt releases nothing: the epoch check keeps
   * it from clearing a newer attempt's callback.
   */
  readonly finish: (attempt: number) => void;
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
 * The same three exits abort the host work an attempt registered. A capture is host code that may
 * be holding a camera, a scanner or a permission sheet open, and the answer it would return is
 * already dropped, so the host is told to stop before that answer arrives: a superseding `begin`
 * aborts the previous attempt, a writer change aborts it after `retire` has restored the resting
 * state, and unmount aborts it without retiring, because leaving the screen is not a session reset.
 * Normal settlement releases the callback through `finish` instead, so a later unmount does not
 * abort a capture that already finished.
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
  const abortRef = useRef<(() => void) | undefined>(undefined);
  const previousWriter = useRef(writer);
  const retireRef = useRef(retire);
  useLayoutEffect(() => {
    retireRef.current = retire;
  });
  useLayoutEffect(() => {
    if (previousWriter.current === writer) return;
    previousWriter.current = writer;
    epoch.current += 1;
    const abort = abortRef.current;
    abortRef.current = undefined;
    retireRef.current();
    abort?.();
  }, [writer]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epoch.current += 1;
      const abort = abortRef.current;
      abortRef.current = undefined;
      abort?.();
    };
  }, []);
  return {
    begin: (onAbort) => {
      epoch.current += 1;
      // The epoch is snapshotted before anything can run: an abort listener that begins a newer
      // interaction re-enters here, and the outer call must not adopt the epoch it installed.
      const attempt = epoch.current;
      const previous = abortRef.current;
      abortRef.current = onAbort;
      // Publish the new callback before notifying the old one, so a re-entrant `begin` from
      // inside an abort listener remains the current attempt instead of being overwritten.
      previous?.();
      return attempt;
    },
    owns: (attempt) => mounted.current && attempt === epoch.current,
    finish: (attempt) => {
      if (attempt !== epoch.current) return;
      abortRef.current = undefined;
    },
  };
}
