// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * A first edition publishes, and the blank form answers a language honestly.
 *
 * The Studio compares a draft against the revision its host serves. A form the host has never
 * published — the blank start, or a restored draft that did not build when the session opened —
 * has no such revision. That absence is the first edition rather than a failed comparison: the
 * gate's other answers are the whole question, exactly as `publishFrom` already reads an absent
 * diff when the button is pressed.
 *
 * The blank form is also the one document no command can declare a language on: every admissible
 * form holds at least one question, so the prerequisite is the panel's own sentence rather than
 * the structural refusal the store would state for the whole change.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Activates one page tab. Radix listens for the press, not the click alone. */
function openTab(name: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === name,
  );
  expect(tab, `the page has no ${name} tab`).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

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

describe('adding a language to the blank form', () => {
  it('states the prerequisite, then declares the language once the form holds a question', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Start blank' }));
    openTab('Translations');

    const language = screen.getByLabelText('Add a language');
    fireEvent.change(language, { target: { value: 'es' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    // The panel states its own prerequisite, visible and tied to the field an author typed in.
    const panel = container.querySelector('[data-missing-translations]');
    expect(panel?.textContent).toContain('Add a question first');
    expect(language.getAttribute('aria-invalid')).toBe('true');
    expect(language.getAttribute('aria-describedby')).toContain('studio-add-language-error');
    // Nothing was dispatched, so no unrelated refusal is standing over the draft.
    expect(container.querySelector('[data-refusal="draft"]')).toBeNull();
    // The tag the author typed stays put for the second attempt.
    expect((language as HTMLInputElement).value).toBe('es');

    openTab('Questions');
    fireEvent.click(document.querySelector('[data-tray-item="short_text"]') as Element);
    openTab('Translations');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    // The declaration landed, and the preview offers the language it names.
    expect(container.querySelector('[data-language="es"]')).not.toBeNull();
    expect((language as HTMLInputElement).value).toBe('');
    openTab('Preview');
    expect(screen.getByRole('navigation', { name: 'Language' }).textContent).toContain('es');
  });
});
