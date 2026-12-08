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
    const controller = createHostAbortController();
    expect(controller.signal).toBeInstanceOf(AbortSignal);
    expect(controller.signal.aborted).toBe(false);

    const listener = vi.fn<() => void>();
    controller.signal.addEventListener('abort', listener);
    controller.abort();

    expect(controller.signal.aborted).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('refuses to start a capture the device cannot cancel', () => {
    // Hermes is the renderer's target, not a guarantee of the controller: a runtime without one
    // must refuse before the host opens a camera, scanner or permission sheet.
    vi.stubGlobal('AbortController', undefined);

    expect(() => createHostAbortController()).toThrow(Error);
    expect(() => createHostAbortController()).toThrow(/AbortController/u);
  });
});
