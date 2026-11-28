// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * The translation panel states one completeness count over one source, and lets a person write
 * the missing sentence where it is listed.
 *
 * Adding a language does not make an existing question invalid: the question's default text is
 * still there, and the gap is a row of work. The count is derived from the same catalogue walk the
 * publish gate reads, so writing one row moves both.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

function openTranslations(): HTMLElement {
  const view = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Regional rate lookup' }));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Translations' }));
  return view.container;
}

/** The completeness sentence, e.g. "Translated: 16 of 16". */
function completeness(container: HTMLElement): string {
  return container.querySelector('[data-translation-completeness]')?.textContent?.trim() ?? '';
}

describe('the translation panel', () => {
  it('counts completeness from the catalogue the gate reads, and follows one written row', () => {
    const container = openTranslations();
    expect(completeness(container)).toMatch(/^Translated: \d+ of \d+$/u);
    const complete = completeness(container);
    const panel = container.querySelector('[data-missing-translations]');
    expect(panel?.getAttribute('data-missing-count')).toBe('0');

    // A new language is declared, not invented text: every slot is a row of work.
    const language = screen.getByLabelText('Add a language');
    fireEvent.change(language, { target: { value: 'fr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(completeness(container)).not.toBe(complete);
    expect(panel?.getAttribute('data-missing-count')).not.toBe('0');
    expect(container.querySelectorAll('[data-translation-row]').length).toBeGreaterThan(0);

    // Adding the language did not invalidate a question: every row still has its label.
    for (const row of container.querySelectorAll('[data-question-row]')) {
      expect(row.getAttribute('aria-invalid')).not.toBe('true');
    }

    const first = container.querySelector<HTMLElement>('[data-translation-row]');
    const input = first?.querySelector<HTMLInputElement>('input');
    expect(input).not.toBeNull();
    const before = Number(panel?.getAttribute('data-translated-count'));
    fireEvent.change(input as Element, { target: { value: 'Première phrase' } });
    fireEvent.blur(input as Element);

    expect(Number(panel?.getAttribute('data-translated-count'))).toBe(before + 1);
    expect(completeness(container)).toContain(String(before + 1));
  });
});
