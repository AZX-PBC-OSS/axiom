import { describe, expect, it } from 'vitest';
import { CONTROLS } from '@azx-pbc/axiom-runtime';
import {
  CONTROL_FIXTURES,
  READ_ONLY_CAPTURE_FIXTURES,
  admittedControls,
} from './control-fixtures.js';

/**
 * The review surface's control table must cover the runtime's closed tuple exactly.
 *
 * The DOM-contract gate's table is inside `packages/web/src/__tests__`, which no package door
 * exposes, so this copy is what the stories read. This test is the guard that a control added
 * to `CONTROLS` cannot quietly disappear from the review surface; the public-surface finding is
 * recorded in the storybook README rather than fixed by importing a test helper.
 */
describe('the storybook control table', () => {
  it('names every control exactly once', () => {
    expect(Object.keys(CONTROL_FIXTURES).sort()).toEqual([...CONTROLS].sort());
  });

  it('has a writable declaration or a stated read-only capability answer for every control', () => {
    const admitted = new Set(admittedControls().map(([control]) => control));
    const readOnly = new Set(Object.keys(READ_ONLY_CAPTURE_FIXTURES));
    const uncovered = CONTROLS.filter(
      (control) => !admitted.has(control) && !readOnly.has(control),
    );
    expect(uncovered).toEqual([]);
  });

  it('states the primitive each capture control paints', () => {
    expect(READ_ONLY_CAPTURE_FIXTURES.media_capture?.primitive).toBe('media_ref');
    expect(READ_ONLY_CAPTURE_FIXTURES.signature_capture?.primitive).toBe('signature_ref');
  });
});
