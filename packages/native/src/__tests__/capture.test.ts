import { describe, expect, it, vi } from 'vitest';
import { createHostAbortController } from '../capture.js';

/**
 * The controller a native capture hands its host.
 *
 * The renderer compiles with no ambient host types, so the signal it passes is typed structurally.
 * The value itself must still be the platform's own `AbortSignal`: a host passes it to `fetch` or
 * a native module, and a hand-rolled stand-in would not be one of those.
 */

describe('the native capture abort controller', () => {
  it('hands the host the platform signal and notifies its abort listeners once', () => {
    const created = createHostAbortController();
    expect(created.outcome).toBe('ready');
    if (created.outcome !== 'ready') return;
    const { controller } = created;
    expect(controller.signal).toBeInstanceOf(AbortSignal);
    expect(controller.signal.aborted).toBe(false);

    const listener = vi.fn<() => void>();
    controller.signal.addEventListener('abort', listener);
    controller.abort();

    expect(controller.signal.aborted).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reports unavailable when the runtime cannot cancel a capture', () => {
    // Hermes is the renderer's target, not a guarantee of the controller: a runtime without one
    // reports unavailable so callers refuse before opening a camera, scanner or permission sheet.
    vi.stubGlobal('AbortController', undefined);
    try {
      expect(createHostAbortController()).toEqual({ outcome: 'unavailable' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
