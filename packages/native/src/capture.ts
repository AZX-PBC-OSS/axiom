import type { HostAbortSignal } from './host.js';

/** The cancellable controller one native capture hands its host. */
export interface HostAbortController {
  readonly signal: HostAbortSignal;
  abort: () => void;
}

/**
 * The platform's `AbortController`, which React Native provides but a bare Hermes runtime need not.
 *
 * Declared here rather than imported so the renderer keeps its ES2022 floor and no DOM types: the
 * value is the platform's own object, never a hand-rolled stand-in for it.
 */
declare const AbortController: (new () => HostAbortController) | undefined;

/**
 * The controller a host capture request carries its signal from.
 *
 * A device without `AbortController` cannot cancel a capture, so this refuses before the host
 * opens a scanner, camera or permission sheet rather than launching foreground work nothing can
 * stop. The caller states the failure, so the device never silently opens uncancellable UI.
 */
export function createHostAbortController(): HostAbortController {
  if (typeof AbortController !== 'function') {
    throw new Error(
      'This device cannot cancel a capture: AbortController is unavailable on its runtime.',
    );
  }
  return new AbortController();
}
