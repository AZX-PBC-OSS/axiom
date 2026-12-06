// @vitest-environment jsdom
import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { holdInvalidMarks, releaseInvalidMarks } from '../render/invalid-marks.js';

/**
 * The claim bookkeeping behind the summary's `aria-invalid` marks.
 *
 * A page can paint more than one issue list over one form session: the announcement, and a count
 * chip beside it. Both name the same controls, so the rule that matters is that neither list can
 * take a mark off a control the other still states. The module is internal to the adapter and has
 * no React in it, so the bookkeeping is tested here rather than through a second mounted summary
 * that would only reproduce it.
 */

afterEach(() => {
  releaseInvalidMarks(CHIP);
  releaseInvalidMarks(SUMMARY);
  document.body.replaceChildren();
});

/** One control a list may name, painted the way a binding paints it. */
function control(id: string, announced: string | null): HTMLElement {
  const element = document.createElement('input');
  element.id = id;
  if (announced !== null) element.setAttribute('aria-invalid', announced);
  document.body.append(element);
  return element;
}

const CHIP = Symbol('chip');
const SUMMARY = Symbol('summary');

describe('the marks two lists hold on one control', () => {
  it('keeps the mark while the other list still names the control', () => {
    const input = control('fnote', 'false');
    holdInvalidMarks(CHIP, ['fnote']);
    holdInvalidMarks(SUMMARY, ['fnote']);
    expect(input.getAttribute('aria-invalid')).toBe('true');

    releaseInvalidMarks(CHIP);

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('data-summary-invalid')).toBe('');

    releaseInvalidMarks(SUMMARY);

    // The binding's own answer is what remains, not a missing attribute.
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.getAttribute('data-summary-invalid')).toBeNull();
  });

  it('gives the attribute back exactly as the binding stated it', () => {
    const input = control('fnote', 'true');
    holdInvalidMarks(SUMMARY, ['fnote']);

    releaseInvalidMarks(SUMMARY);

    // A binding that was already announcing a failure keeps announcing it.
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('data-summary-invalid')).toBeNull();
  });

  it('removes the mark when the binding had no answer of its own', () => {
    const input = control('fnote', null);
    holdInvalidMarks(SUMMARY, ['fnote']);
    expect(input.getAttribute('aria-invalid')).toBe('true');

    releaseInvalidMarks(SUMMARY);

    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('data-summary-invalid')).toBeNull();
  });

  it('shares one claim when a wrapper and its control are named by different ids', () => {
    const input = control('fcontrol', 'false');
    const wrapper = document.createElement('div');
    wrapper.id = 'fwrapper';
    input.before(wrapper);
    wrapper.append(input);

    holdInvalidMarks(CHIP, ['fwrapper']);
    holdInvalidMarks(SUMMARY, ['fcontrol']);
    releaseInvalidMarks(CHIP);

    expect(input.getAttribute('aria-invalid')).toBe('true');

    releaseInvalidMarks(SUMMARY);

    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('keeps the list mark over a binding repaint and restores the latest answer', async () => {
    const input = control('fnote', 'false');
    holdInvalidMarks(SUMMARY, ['fnote']);

    input.setAttribute('aria-invalid', 'false');

    await waitFor(() => {
      expect(input.getAttribute('aria-invalid')).toBe('true');
    });
    releaseInvalidMarks(SUMMARY);
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('drops only the names a list stops stating', () => {
    const kept = control('fkept', 'false');
    const dropped = control('fdropped', 'false');
    holdInvalidMarks(SUMMARY, ['fkept', 'fdropped']);

    holdInvalidMarks(SUMMARY, ['fkept']);

    expect(kept.getAttribute('aria-invalid')).toBe('true');
    expect(dropped.getAttribute('aria-invalid')).toBe('false');
  });
});
