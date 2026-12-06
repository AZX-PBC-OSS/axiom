import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

/**
 * Restores keyboard focus to an async host-action trigger button when its pending disable clears.
 *
 * Disabling a focused trigger while a host action runs causes browsers to drop focus onto
 * `document.body`, and a modal dialog that closes before the host action finishes settling (for
 * example while a signature is bound on the server) cannot return focus to a button that is still
 * disabled. When `pending` returns to `false`, if focus is still stranded on the document rather
 * than on a destination the reader chose, focus returns to the trigger.
 */
export function usePendingTriggerFocus(pending: boolean): RefObject<HTMLButtonElement | null> {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const wasPendingRef = useRef(false);
  useEffect(() => {
    const wasPending = wasPendingRef.current;
    wasPendingRef.current = pending;
    if (!wasPending || pending) return;
    if (typeof document === 'undefined') return;
    const active = document.activeElement;
    const stranded =
      active === null || active === document.body || active === document.documentElement;
    if (!stranded) return;
    const trigger = triggerRef.current;
    if (trigger !== null && trigger.isConnected && !trigger.disabled) {
      trigger.focus();
    }
  }, [pending]);
  return triggerRef;
}
