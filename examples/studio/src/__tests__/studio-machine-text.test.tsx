// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * Machine text as a publish decision, through the rendered page.
 *
 * The two paths the product promises are here: the host's waiver is stated as the host's own
 * decision, which this surface does not record, or a person replaces the text, in which case the
 * row stops being machine text at all. A copied row with neither keeps the publish action disabled
 * and the readiness card red.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Opens the two-locale fixture and adds a field whose Spanish text is missing. */
function openWithMissingTranslation(): void {
  render(<App />);
  fireEvent.click(document.querySelector('[data-fixture="lookup_rates"]') as Element);
  fireEvent.click(screen.getByRole('button', { name: /^Short text/ }));
  const rail = screen.getByRole('complementary', { name: 'Selected question' });
  const label = within(rail).getByRole('textbox', { name: /^Question/ });
  fireEvent.change(label, { target: { value: 'Rate note' } });
  fireEvent.blur(label);
  expect(document.querySelector('[data-missing-translations]')).not.toBeNull();
  expect(document.querySelector('[data-outstanding]')?.textContent).not.toBe('');
}

/** Opens one of the page's own sections by the words its tab carries. */
function openPageTab(label: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  expect(tab, `the page has no ${label} tab`).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

/** Writes the default locale's text under the Spanish tag through the host's marked control. */
function copyFromEnglish(): void {
  fireEvent.click(document.querySelector('[data-copy-default]') as Element);
}

/** Opens the translator pane for one question row. */
function openTranslations(fieldId: string): void {
  const row = document.querySelector(`[data-question-row="${fieldId}"] .studio-row__label`);
  expect(row).not.toBeNull();
  fireEvent.click(row as Element);
  const rail = screen.getByRole('complementary', { name: 'Selected question' });
  fireEvent.mouseDown(within(rail).getByRole('tab', { name: 'Translations' }));
}

describe('machine text on the publish evidence', () => {
  it('blocks publish, and states that the waiver is the host decision it does not record', () => {
    openWithMissingTranslation();
    copyFromEnglish();

    const evidence = document.querySelector('[data-machine-evidence]');
    expect(evidence).not.toBeNull();
    expect(evidence?.getAttribute('data-machine-unwaived')).toBe('1');
    expect(document.querySelectorAll('[data-machine-row]')).toHaveLength(1);
    expect(document.querySelector('[data-check="machine"]')?.getAttribute('data-state')).toBe(
      'fail',
    );
    expect(
      document.querySelector('[data-blocking-items]')?.getAttribute('data-blocking-items') ?? '',
    ).toContain('machine');
    expect(screen.getByRole('button', { name: 'Publish' })).toHaveProperty('disabled', true);

    // The authoring surface offers no accept control: the waiver is the host's record, and this
    // page states that boundary rather than inventing an approver.
    expect(document.querySelector('[data-machine-waive]')).toBeNull();
    expect(evidence?.textContent ?? '').toContain(
      "Publishing over copied text is the host's decision; this studio does not record it.",
    );
    expect(document.querySelector('[data-machine-row]')?.getAttribute('data-machine-state')).toBe(
      'unwaived',
    );
  });

  it('clears the gap when a person replaces the copied text', () => {
    openWithMissingTranslation();
    copyFromEnglish();
    expect(document.querySelectorAll('[data-machine-row]')).toHaveLength(1);

    openTranslations('f_short_text');
    const label = screen.getByLabelText('Label in es');
    fireEvent.change(label, { target: { value: 'Nota de tarifa' } });
    fireEvent.blur(label);

    openPageTab('Publish');
    // The recorded text is no longer what the draft holds, so it is a translation and not a debt.
    expect(document.querySelector('[data-machine-row]')).toBeNull();
    expect(
      document.querySelector('[data-machine-evidence]')?.getAttribute('data-machine-unwaived'),
    ).toBe('0');
    expect(document.querySelector('[data-check="machine"]')?.getAttribute('data-state')).toBe(
      'pass',
    );
  });
});
