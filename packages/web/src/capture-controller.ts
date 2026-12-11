import type { HostAbortControllerResult } from '@azx-pbc/axiom-react';

/**
 * The cancellation controller one browser capture hands its host.
 *
 * The outcome is a tagged result rather than a bare controller because the shared hook also
 * serves Hermes, where a bare runtime need not provide `AbortController` at all. A browser always
 * does, so this door is always ready and the platform's own signal is what the host receives.
 */
export function browserCaptureController(): HostAbortControllerResult<AbortSignal> {
  return { outcome: 'ready', controller: new AbortController() };
}
