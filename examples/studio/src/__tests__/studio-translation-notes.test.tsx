// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * A second language is translator work, not a broken question.
 *
 * The reported defect was the opposite: adding Spanish to a template marked six question cards
 * invalid, called the same missing sentence a form problem, and three separate surfaces claimed
 * every language was complete. These cases drive the page an administrator drives and hold the
 * four promises the fix makes:
 *
 *  1. no question card wears a failing check for a sentence nobody has translated yet;
 *  2. the Languages panel states the missing count, with each row naming its question and text;
 *  3. no surface claims completeness while work is outstanding;
 *  4. copying English is reported as copied text still owing a translator, not as completion.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

/** The exact "complete" sentences the old surface stated; none may appear while work is open. */
const COMPLETE_CLAIMS = [
  'Every language is complete.',
  'Todos los idiomas están completos.',
  'Todos os idiomas estão completos.',
  'Toutes les langues sont complètes.',
] as const;

/** Opens the 28-sentence intake template, whose six declarations the report named. */
function openIntake(): void {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /^Intake request/u }));
}

/** Opens one of the page's own sections by the words its tab carries. */
function openPageTab(label: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  expect(tab, `the page has no ${label} tab`).toBeDefined();
  // Radix's trigger activates on the press, not the click alone.
  fireEvent.mouseDown(tab as Element);
}

/** Declares Spanish in the Languages panel, which is where translation work is listed. */
function addSpanish(): void {
  openPageTab('Translations');
  fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'es' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
}

/** A panel attribute as a number, failing loudly when the panel is absent. */
function panelCount(attribute: string): number {
  const panel = document.querySelector('[data-missing-translations]');
  expect(panel).not.toBeNull();
  const value = panel?.getAttribute(attribute);
  expect(value, `${attribute} is absent from the translation panel`).not.toBeNull();
  return Number(value);
}

/** Asserts that the current section states no completeness the work list contradicts. */
function expectNoCompleteClaim(surface: string): void {
  const visible = document.body.textContent ?? '';
  for (const claim of COMPLETE_CLAIMS) {
    expect(visible, `${surface} still claims: ${claim}`).not.toContain(claim);
  }
}

describe('a second language on a template', () => {
  it('leaves every question card valid and counts the sentences in the Languages panel', () => {
    openIntake();
    addSpanish();
    openPageTab('Questions');

    // The reported defect: six cards wore a failing sentence a translator had not written.
    const rows = [...document.querySelectorAll('[data-question-row]')];
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const row of rows) {
      expect(row.getAttribute('aria-invalid')).not.toBe('true');
      expect(
        row.querySelector('[role="alert"], .axb-field-card__error, [data-row-error]'),
        `${row.getAttribute('data-question-row') ?? 'a question'} was painted as invalid`,
      ).toBeNull();
    }
    expect(document.querySelector('[data-region="questions"]')?.textContent ?? '').not.toContain(
      'has no',
    );

    openPageTab('Translations');
    // The panel names the work: the count the strict build refuses, and one row per sentence.
    expect(panelCount('data-missing-count')).toBe(28);
    expect(panelCount('data-copied-count')).toBe(0);
    const panel = document.querySelector('[data-missing-translations]');
    expect(panel?.textContent).toContain('28 sentences need a translator.');
    const workRows = [...(panel?.querySelectorAll('[data-translation-row]') ?? [])];
    expect(workRows).toHaveLength(28);
    // Each row names the question that owns the sentence and the sentence itself.
    const required = panel?.querySelector(
      '[data-translation-row][data-message-key="validate.requester_name_required"]',
    );
    expect(required).not.toBeNull();
    expect(required?.getAttribute('data-locale')).toBe('es');
    expect(required?.textContent).toContain('Your name');
    expect(required?.textContent).toContain('Your name is required.');
    expectNoCompleteClaim('Translations');

    openPageTab('Publish');
    // The missing sentence is not a form problem: the build refusal is the distinct translation
    // attempt, the checker row passes, and the Text row carries the count and the path.
    expect(document.querySelector('[data-check="compiler"]')?.getAttribute('data-state')).toBe(
      'pass',
    );
    expect(document.querySelector('[data-publish="needs-translation"]')).not.toBeNull();
    expect(document.querySelector('[data-publish="refused"]')).toBeNull();
    expect(
      document.querySelector('[data-check="messages"] .ax-checklist__detail')?.textContent,
    ).toBe('28 sentences need a translator.');
    expect(
      document
        .querySelector('[data-check="messages"] [data-fact-path]')
        ?.getAttribute('data-fact-path'),
    ).toMatch(/^\$\.messages\[/u);
    expectNoCompleteClaim('Publish');

    openPageTab('Preview');
    // The preview stays a live form: the translator work is publishing debt rather than a form
    // problem, so the pane paints no draft diagnostics at all.
    expect(document.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(document.querySelector('[data-draft-diagnostics]')).toBeNull();
    expectNoCompleteClaim('Preview');
  });

  it('reports copied English as outstanding work rather than completion', () => {
    openIntake();
    addSpanish();

    const copy = document.querySelector('[data-copy-english]');
    expect(copy).not.toBeNull();
    fireEvent.click(copy as Element);

    // The texts are present, so the strict build's missing count falls; the copied rows are the
    // same 28 sentences, still owing a translator and still blocking the publish panel.
    expect(panelCount('data-missing-count')).toBe(0);
    expect(panelCount('data-copied-count')).toBe(28);
    expect(document.querySelector('[data-outstanding]')?.textContent).toBe(
      '28 copied sentences still need a translator.',
    );
    expect(document.querySelector('[data-copied-outstanding]')?.textContent ?? '').toContain(
      '28 copied rows still block',
    );
    const copied = document.querySelector(
      '[data-translation-row][data-translation-state="copied"][data-message-key="validate.requester_name_required"]',
    );
    expect(copied?.textContent).toContain('Your name');
    expect(copied?.textContent).not.toContain('The form itself');
    expectNoCompleteClaim('Translations');

    // The two panels agree: the publish checklist says the text is present but copied, and the
    // machine-text evidence lists the same rows.
    openPageTab('Publish');
    expect(document.querySelector('[data-check="messages"]')?.getAttribute('data-state')).toBe(
      'pass',
    );
    expect(document.querySelector('[data-check="machine"]')?.getAttribute('data-state')).toBe(
      'fail',
    );
    expect(document.querySelectorAll('[data-machine-row]')).toHaveLength(28);
    expectNoCompleteClaim('Publish');
  });
});
