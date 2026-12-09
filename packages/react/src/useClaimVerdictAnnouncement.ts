import { useCallback } from 'react';
import { useFormSession } from './useField.js';

/**
 * Returns a stable callback that claims one refused-verdict announcement sequence for the session.
 *
 * Returns `true` exactly once per monotonic sequence higher than every sequence claimed so far,
 * advancing the session's high-water mark without publishing and surviving `reset()`. Multiple
 * live regions or remounted responsive summaries sharing a session call this so one refused submit
 * is announced once.
 */
export function useClaimVerdictAnnouncement(): (sequence: number) => boolean {
  const { store } = useFormSession('useClaimVerdictAnnouncement');
  return useCallback(
    (sequence: number): boolean => store.claimVerdictAnnouncement(sequence),
    [store],
  );
}
