import type { HostAbortSignal } from './host.js';

/** The cancellable controller one native capture hands its host. */
interface HostAbortController {
  readonly signal: HostAbortSignal;
  abort: () => void;
}

/** The outcome of asking the host runtime for a capture cancellation controller. */
export type HostAbortControllerResult =
  | { readonly outcome: 'ready'; readonly controller: HostAbortController }
  | { readonly outcome: 'unavailable' };

/**
 * The platform's `AbortController`, which React Native provides but a bare Hermes runtime need not.
 *
 * Declared here rather than imported so the renderer keeps its ES2022 floor and no DOM types: the
 * value is the platform's own object, never a hand-rolled stand-in for it.
 */
declare const AbortController: (new () => HostAbortController) | undefined;

/**
 * The controller a host capture request carries its signal from, or an unavailable outcome when
 * the runtime provides no `AbortController`.
 *
 * A device without `AbortController` cannot cancel a capture, so callers refuse before the host
 * opens a scanner, camera or permission sheet rather than launching foreground work nothing can
 * stop.
 */
export function createHostAbortController(): HostAbortControllerResult {
  if (typeof AbortController !== 'function') {
    return { outcome: 'unavailable' };
  }
  return { outcome: 'ready', controller: new AbortController() };
}
