import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeDefer } from '../defer.js';

describe('nativeDefer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('invokes the callback once after the requested delay', () => {
    const callback = vi.fn<() => void>();
    nativeDefer(callback, 250);

    vi.advanceTimersByTime(249);
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('cancels the pending wait when its release function is called', () => {
    const callback = vi.fn<() => void>();
    const cancel = nativeDefer(callback, 250);

    vi.advanceTimersByTime(100);
    cancel();
    vi.advanceTimersByTime(500);
    expect(callback).not.toHaveBeenCalled();
  });
});
