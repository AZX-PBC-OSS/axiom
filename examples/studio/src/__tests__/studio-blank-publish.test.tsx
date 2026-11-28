// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * A first edition publishes.
 *
 * The Studio compares a draft against the revision its host serves. A form the host has never
 * published — the blank start, or a restored draft that did not build when the session opened —
 * has no such revision. That absence is the first edition rather than a failed comparison: the
 * gate's other answers are the whole question, exactly as `publishFrom` already reads an absent
 * diff when the button is pressed.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

describe('publishing a form with no published version', () => {
  it('enables Publish once the blank form holds a question', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Start blank' }));
    fireEvent.click(document.querySelector('[data-tray-item="short_text"]') as Element);

    const action = container.querySelector('[data-publish-action]');
    expect(action).not.toBeNull();
    expect(action).toHaveProperty('disabled', false);
    // The header's readiness state is the same conjunction the action is: an absent comparison
    // is not the arm that blocks it.
    expect(container.querySelector('[data-readiness]')?.getAttribute('data-readiness')).toBe(
      'ready',
    );

    // The panel states the same verdict as the action: a missing comparison is described by the
    // revision row, never painted as the reason the form cannot publish.
    const verdict = container.querySelector('[data-publish]');
    expect(verdict?.getAttribute('data-publish')).toBe('ready');
    expect(container.querySelector('[data-check="revision"]')?.getAttribute('data-state')).toBe(
      'pass',
    );
  });
});
