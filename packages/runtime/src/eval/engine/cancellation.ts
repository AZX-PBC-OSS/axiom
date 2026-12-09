import type { CancellationPort, CancellationSignal, HostAbortSignal } from './ports.js';

/** Structural view of a host platform's `AbortController`, avoiding ambient DOM globals. */
interface PlatformAbortController {
  readonly signal: HostAbortSignal;
  abort(): void;
}

/**
 * The platform's `AbortController`, which browsers, Node and React Native provide but a bare
 * Hermes runtime need not. Declared locally rather than imported so the runtime keeps its ES2022
 * floor with `types: []` and no ambient host types leak into shipped declarations.
 */
declare const AbortController: (new () => PlatformAbortController) | undefined;

function isHostAbortSignal(value: unknown): value is HostAbortSignal {
  if (typeof value !== 'object' || value === null) return false;
  return (
    typeof Reflect.get(value, 'aborted') === 'boolean' &&
    typeof Reflect.get(value, 'addEventListener') === 'function' &&
    typeof Reflect.get(value, 'removeEventListener') === 'function'
  );
}

function isPlatformAbortController(value: unknown): value is PlatformAbortController {
  if (typeof value !== 'object' || value === null) return false;
  return (
    typeof Reflect.get(value, 'abort') === 'function' &&
    isHostAbortSignal(Reflect.get(value, 'signal'))
  );
}

/**
 * Instantiates the host platform's real `AbortController` when `AbortController` is available on
 * the host, or returns `undefined` on a bare Hermes host without one. Never constructs a fake
 * wrapper object: host cancellation APIs require a genuine platform `AbortSignal`.
 */
function createPlatformAbortController(): PlatformAbortController | undefined {
  if (typeof AbortController !== 'function') return undefined;
  try {
    const instance: unknown = new AbortController();
    return isPlatformAbortController(instance) ? instance : undefined;
  } catch {
    return undefined;
  }
}

/** One signal's abort state, optional real platform controller, and listeners waiting for it. */
interface Controller {
  aborted: boolean;
  readonly platform: PlatformAbortController | undefined;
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
    // Abort the backing platform controller first so both `signal.aborted` and
    // `signal.abortSignal?.aborted` are already true inside every `onAbort` callback.
    try {
      controller.platform?.abort();
    } finally {
      for (const listener of pending) listener();
    }
  };

  return {
    begin(): CancellationSignal {
      const previous = current;
      const platform = createPlatformAbortController();
      const controller: Controller = { aborted: false, platform, listeners: new Set() };
      // Publish the new current before notifying the old one. If an abort listener begins
      // reentrantly, that newer call aborts this one and remains current instead of being
      // overwritten when this outer call resumes.
      current = controller;
      if (previous !== undefined) abort(previous);
      return {
        get aborted(): boolean {
          return controller.aborted;
        },
        ...(platform === undefined ? {} : { abortSignal: platform.signal }),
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
