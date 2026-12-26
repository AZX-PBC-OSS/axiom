import { useCallback, useSyncExternalStore } from 'react';
import type { SessionPublish } from './form-store.js';
import { useFormSession } from './useField.js';

/**
 * The session's last committed-state publish snapshot.
 *
 * Subscribes to every committed-state publish with the same cadence as `FormProvider.onPublish`,
 * and returns a snapshot whose `sequence` increases once per publish and whose `trace` describes
 * what that publish delivered. The snapshot keeps its identity between publishes and is replaced
 * on every publish, so `useSyncExternalStore` re-renders only when a publish lands. Summary-only
 * `publishForm()` notifications are not publishes and do not advance it; the sequence starts at 0
 * before the first publish and stays monotonic across `reset()`.
 */
export function useSessionPublish(): SessionPublish {
  const { store } = useFormSession('useSessionPublish');
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribePublish(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback((): SessionPublish => store.getPublish(), [store]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
