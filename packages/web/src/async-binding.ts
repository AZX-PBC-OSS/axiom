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
 * A field can stay mounted while reset replaces its writer. Mount state alone cannot tell a
 * completion from the old record apart from the new one, so a writer change advances the epoch
 * and restores the control's resting state. Unmount cleanup does the same, and StrictMode's
 * effect replay re-arms the mount guard for the real mount.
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
