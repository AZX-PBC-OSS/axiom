import { fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

/**
 * One pointer-drawn stroke, shared by the suites that prove what a drawn signature does.
 *
 * `signature_pad` throttles pointer moves against `Date.now()` over its configured window and
 * drops a move that arrives inside it, so a stroke has to advance the clock between moves.
 * Advancing the caller's fake timers is that step; it keeps both signature suites on one
 * deterministic gesture rather than one sleeping on the wall clock and the other counting
 * milliseconds. The caller
 * installs `vi.useFakeTimers()` and restores real timers once the stroke is done.
 */

/** One move per step, so the path is longer than the pad's minimum stroke length. */
const STROKE_STEP_MS = 20;
const STROKE_POINTS = [30, 50, 70, 90] as const;
const STROKE_END = 90;

/** Gives the canvas the pointer capture a browser provides and jsdom does not. */
function makeDrawable(canvas: HTMLCanvasElement): void {
  Object.defineProperty(canvas, 'setPointerCapture', {
    configurable: true,
    value: () => undefined,
  });
  Object.defineProperty(canvas, 'releasePointerCapture', {
    configurable: true,
    value: () => undefined,
  });
  Object.defineProperty(canvas, 'hasPointerCapture', { configurable: true, value: () => false });
}

/**
 * Draws one stroke the pad records as a signature.
 *
 * Requires `vi.useFakeTimers()`: against a real clock the moves arrive inside the pad's throttle
 * window and are dropped, so the pad would hold a single point instead of a path.
 */
export function drawSignatureStroke(canvas: HTMLCanvasElement): void {
  if (!vi.isFakeTimers()) {
    throw new Error('drawSignatureStroke advances fake timers: call vi.useFakeTimers() first');
  }
  makeDrawable(canvas);
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, buttons: 1 });
  for (const step of STROKE_POINTS) {
    vi.advanceTimersByTime(STROKE_STEP_MS);
    fireEvent.pointerMove(canvas, { clientX: step, clientY: step, pointerId: 1, buttons: 1 });
  }
  fireEvent.pointerUp(canvas, {
    clientX: STROKE_END,
    clientY: STROKE_END,
    pointerId: 1,
    buttons: 0,
  });
}
