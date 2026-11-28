import type { CancellationPort, CancellationSignal } from './ports.js';

/** One signal's abort state and the listeners waiting for it. */
interface Controller {
  aborted: boolean;
  readonly listeners: Set<() => void>;
}

/**
 * The default cancellation port: one request at a time, the previous one cancelled first.
 *
 * A host may supply its own structural port — a browser wrapping `AbortController`, a native
 * host its own primitive — and the page machine cannot tell the difference. The default is
 * here rather than in a binding so a Node caller, a test and a device all exercise one
 * mechanism, and so `begin()` states the precedence rule exactly once: beginning a request
 * makes every earlier one stale.
 */
export function createCancellationPort(): CancellationPort {
  let current: Controller | undefined;

  const abort = (controller: Controller): void => {
    if (controller.aborted) return;
    controller.aborted = true;
    // Collected before any runs, because a listener may release itself or begin the next
    // request from inside the notification.
    const pending = [...controller.listeners];
    controller.listeners.clear();
    for (const listener of pending) listener();
  };

  return {
    begin(): CancellationSignal {
      const previous = current;
      const controller: Controller = { aborted: false, listeners: new Set() };
      // Publish the new current before notifying the old one. If an abort listener begins
      // reentrantly, that newer call aborts this one and remains current instead of being
      // overwritten when this outer call resumes.
      current = controller;
      if (previous !== undefined) abort(previous);
      return {
        get aborted(): boolean {
          return controller.aborted;
        },
        onAbort(listener: () => void): () => void {
          if (controller.aborted) {
            listener();
            return (): void => {};
          }
          controller.listeners.add(listener);
          return (): void => {
            controller.listeners.delete(listener);
          };
        },
        abort(): void {
          if (current === controller) current = undefined;
          abort(controller);
        },
      };
    },
  };
}
