import { useCallback, useSyncExternalStore } from 'react';
import type { FormWarning } from './store/warnings.js';
import { useFormSession } from './useField.js';

/**
 * Every visible non-blocking warning (`validate`, `screen`, `gate`) from the session's unsealed
 * derived state.
 *
 * Subscribes to a dedicated change-only channel on the form store so unrelated writes that leave
 * warnings unchanged re-render nothing, and reads unsealed `SessionFormState` so inspecting
 * warnings performs zero SHA-256 report seals.
 */
export function useWarnings(): readonly FormWarning[] {
  const { store, candidate } = useFormSession('useWarnings');
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeWarnings(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(
    (): readonly FormWarning[] =>
      store.isCurrentCandidate(candidate)
        ? store.getCandidateWarnings(candidate)
        : store.getWarnings(),
    [store, candidate],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
