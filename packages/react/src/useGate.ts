import { useCallback, useSyncExternalStore } from 'react';
import type { GateView } from './store/gates.js';
import { useFormSession } from './useField.js';

/**
 * One gate's state: the named gate, or the artifact's primary gate when none is named.
 *
 * The verdict is the derived state's own fold — `status`, `outcome` and the items it decided —
 * so a badge cannot disagree with what a submission will face. `open` is a display
 * convenience, never the decision: a host gates on `useFormState().verdict`, which weighs this
 * gate together with the report and readiness, and the server decides again (`[ACCESS-7.1.1]`).
 *
 * A field set that declares no gate and names none answers `undefined` rather than inventing
 * an open one. A gate a host names but the artifact does not declare is refused, because the
 * call states which gate it means.
 */
export function useGate(gateId?: string): GateView | undefined {
  const { store, candidate } = useFormSession('useGate');
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeLayout(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(
    (): GateView | undefined =>
      store.gateView(store.isCurrentCandidate(candidate) ? candidate : undefined, gateId),
    [store, candidate, gateId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
