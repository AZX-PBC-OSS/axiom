// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import * as translations from '../studio/translations.js';

/**
 * The translation surface, and the one thing it must never do.
 *
 * The audit's worst defect was here: a control labelled "Translate the outstanding entries" wrote
 * `"es": "es: Photo"`, zeroed the count and turned the Messages gate green. A gate that passes on
 * copy nobody wrote is worse than one that refuses.
 *
 * The studio has no translator. It reads the work list, and the one action it offers copies the
 * default locale's text under the missing tag and marks it as machine text. These cases hold that:
 * the module exports no writer, the action is marked, and no code path can produce the stub.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

const SRC = join(import.meta.dirname, '..');

/** Every shipped TypeScript source; the suite's own files state the stub only to ban it. */
function sources(
  directory: string = SRC,
): readonly { readonly file: string; readonly text: string }[] {
  const found: { file: string; text: string }[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(full);
        continue;
      }
      if (/\.tsx?$/.test(entry.name)) found.push({ file: full, text: readFileSync(full, 'utf8') });
    }
  };
  walk(directory);
  return found;
}

/** Opens one fixture by the words its button carries. */
function openFixture(name: string): void {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name }));
}

/** Adds one field through the tray, which creates a translation gap for the new label. */
function addField(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: /^Short text/ }));
  const rail = document.querySelector('.studio-rail');
  expect(rail).not.toBeNull();
  const question = within(rail as HTMLElement)
    .getAllByLabelText(/^Question/u)
    .find((element) => element.tagName === 'INPUT');
  if (question === undefined) throw new Error('the question rail has no label field');
  fireEvent.change(question, { target: { value: label } });
  fireEvent.blur(question);
}

/** Opens the page's own Translations section. */
function openTranslations(): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === 'Translations',
  );
  expect(tab).toBeDefined();
  // Radix's trigger activates on the press, not the click alone.
  fireEvent.mouseDown(tab as Element);
}

/** Opens the page's own Questions section. */
function openQuestionsTab(): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === 'Questions',
  );
  expect(tab).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

/** Opens one question's translations pane in the rail. */
function openQuestionTranslations(label: string): void {
  const row = [...document.querySelectorAll('[data-question-row]')].find((entry) =>
    (entry.textContent ?? '').includes(label),
  );
  expect(row).not.toBeNull();
  fireEvent.click(row?.querySelector('button') as Element);
  const rail = document.querySelector('.studio-rail');
  expect(rail).not.toBeNull();
  const tab = [...(rail?.querySelectorAll('[role="tab"]') ?? [])].find(
    (entry) => entry.textContent?.trim() === 'Translations',
  );
  expect(tab).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

describe('the translation surface', () => {
  it('exports a report and nothing that writes a catalogue', () => {
    expect(Object.keys(translations).sort()).toEqual([
      'authoredText',
      'documentLocales',
      'missingReport',
      'outstandingCount',
    ]);
  });

  it('marks the one copy action as machine text, and writes the default text verbatim', () => {
    // A two-locale fixture whose catalogue is complete: the gap below is the one this test makes.
    openFixture('Regional rate lookup');
    addField('Rate note');
    openTranslations();

    // The language field keeps the id the persona lane types into, and its own label names it.
    const language = document.querySelector('#studio-add-language');
    expect(language).not.toBeNull();
    expect(screen.getByLabelText('Add a language')).toBe(language);

    const panel = document.querySelector('[data-missing-translations]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('ES');

    const copy = document.querySelector('[data-copy-english]');
    expect(copy).not.toBeNull();
    expect(copy?.textContent ?? '').toMatch(/needs a translator/i);
    expect(document.querySelector('[data-machine-text-note]')?.textContent ?? '').toMatch(
      /translator/i,
    );

    fireEvent.click(copy as Element);
    // The copy is not a translation: the same count is outstanding, now as copied text the
    // publish panel will not let through without a translator or an operator's decision.
    const panelAfterCopy = document.querySelector('[data-missing-translations]');
    expect(panelAfterCopy?.getAttribute('data-missing-count')).toBe('0');
    expect(panelAfterCopy?.getAttribute('data-copied-count')).toBe('1');
    expect(document.querySelector('[data-outstanding]')?.textContent).toBe(
      '1 copied sentence still needs a translator.',
    );
    expect(document.body.textContent ?? '').not.toContain('Every language is complete.');

    // The write is the English text under the Spanish tag — never a fabricated sentence.
    openQuestionsTab();
    openQuestionTranslations('Rate note');
    const spanish = screen.getByLabelText('Label in es');
    expect(spanish).toHaveProperty('value', 'Rate note');
    expect((spanish as HTMLInputElement).value).not.toMatch(/^[a-z]{2}: /u);
  });

  it('states no locale-prefixed writer in any application source', () => {
    const offenders = sources()
      .filter(({ text }) => /`\$\{locale\}: /u.test(text))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it('carries no fabricated value in any fixture catalogue', () => {
    // The stub is a two-letter tag, a colon and the default text; a real string may contain a
    // colon, it may not *be* the pattern.
    const stubbed: string[] = [];
    for (const { file, text } of sources(join(SRC, 'fixtures'))) {
      for (const match of text.matchAll(/"[a-z]{2}": "(?:es|pt|fr): /gu)) {
        stubbed.push(`${file}: ${match[0]}`);
      }
    }
    expect(stubbed).toEqual([]);
  });
});
