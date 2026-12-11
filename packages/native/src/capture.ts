import type { HostAbortController, HostAbortControllerResult } from '@azx-pbc/axiom-react';
import type { HostAbortSignal } from './host.js';

/**
 * The platform's `AbortController`, which React Native provides but a bare Hermes runtime need not.
 *
 * Declared here rather than imported so the renderer keeps its ES2022 floor and no DOM types: the
 * value is the platform's own object, never a hand-rolled stand-in for it.
 */
declare const AbortController: (new () => HostAbortController<HostAbortSignal>) | undefined;

/**
 * The controller a host capture request carries its signal from, or an unavailable outcome when
 * the runtime provides no `AbortController`.
 *
 * A device without `AbortController` cannot cancel a capture, so callers refuse before the host
 * opens a scanner, camera or permission sheet rather than launching foreground work nothing can
 * stop.
 */
export function createHostAbortController(): HostAbortControllerResult<HostAbortSignal> {
  if (typeof AbortController !== 'function') {
    return { outcome: 'unavailable' };
  }
  return { outcome: 'ready', controller: new AbortController() };
}
