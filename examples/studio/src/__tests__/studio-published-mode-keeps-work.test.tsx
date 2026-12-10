// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { DRAFT_STORAGE_PREFIX } from '../studio/draft-storage.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * The unsaved-work switch keeps the work.
 *
 * "Open this form as unsaved changes on top of the published version" is a setting about how the
 * session reads its declarations, not an instruction to throw the draft away: an author who turns
 * it on mid-edit keeps the questions they have written, and the leave prompt is the only place the
 * studio discards unsaved work with the author's consent.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Opens one fixture and applies one source edit, which is one entry in the history. */
async function openAndRename(fixture: string, replacement: string): Promise<void> {
  render(<App />);
  fireEvent.click(document.querySelector(`[data-fixture="${fixture}"]`) as Element);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Source' }), { button: 0 });
  const parsed: unknown = JSON.parse(sourceEditorText());
  if (typeof parsed !== 'object' || parsed === null) throw new Error('the draft is not an object');
  const messages = (parsed as { messages?: Record<string, Record<string, string>> }).messages;
  if (messages === undefined) throw new Error('the draft declares no messages');
  const key = Object.keys(messages)[0];
  if (key === undefined) throw new Error('the draft declares no message key');
  messages[key] = { ...messages[key], en: replacement };
  await replaceSourceEditorText(JSON.stringify(parsed, null, 2));
  fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
}

function sourceText(): string {
  return sourceEditorText();
}

/** Ticks the settings menu's unsaved-work switch. */
function togglePublishedMode(): void {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Settings' }), {
    pointerType: 'mouse',
    button: 0,
  });
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /published version/u }));
}

// Both cases mount Studio, paste a multi-locale document through CodeMirror, and recompile it,
// which can exceed the default five-second ceiling under parallel worker contention.
describe('the unsaved-work switch', { timeout: 15_000 }, () => {
  it('keeps the edit the author made before the switch was ticked', async () => {
    await openAndRename('multi_locale_feedback', 'Renamed question');
    expect(sourceText()).toContain('Renamed question');

    togglePublishedMode();

    expect(sourceText()).toContain('Renamed question');
  });

  it('preserves undo history, dirty leave safety, persisted draft, and enforces published guards', async () => {
    await openAndRename('multi_locale_feedback', 'Renamed question');
    expect(sourceText()).toContain('Renamed question');
    expect(document.querySelector('[data-document]')?.getAttribute('data-dirty')).toBe('true');

    togglePublishedMode();

    // Unsaved work, dirty flag, and persisted browser draft all survive the toggle.
    expect(sourceText()).toContain('Renamed question');
    expect(document.querySelector('[data-document]')?.getAttribute('data-dirty')).toBe('true');
    const storageKey = `${DRAFT_STORAGE_PREFIX}.fixture.multi_locale_feedback`;
    await waitFor(() => {
      const saved = globalThis.localStorage.getItem(storageKey);
      expect(saved).not.toBeNull();
      expect(saved ?? '').toContain('Renamed question');
      expect(saved ?? '').toContain('"dirty":true');
    });

    // Leave confirmation still guards unsaved edits after toggling.
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Settings' }), {
      pointerType: 'mouse',
      button: 0,
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to templates' }));
    expect(screen.getByRole('button', { name: 'Go to the templates' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Published mode enforces published-declaration protection on subsequent edits.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Questions' }), { button: 0 });
    const easeRow = document.querySelector('[data-question-row="f_ease"]');
    if (easeRow === null) throw new Error('f_ease row is not mounted');
    const actionsButton = easeRow.querySelector('button[aria-haspopup="menu"]');
    if (actionsButton === null) throw new Error('f_ease actions menu is not mounted');
    fireEvent.pointerDown(actionsButton, { pointerType: 'mouse', button: 0 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(document.querySelector('[data-refusal-code]')?.getAttribute('data-refusal-code')).toBe(
      'PUBLISHED_FIELD',
    );

    // Undo still reverts the edit made before published mode was toggled.
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveProperty('disabled', false);
    fireEvent.click(undo);
    expect(sourceText()).not.toContain('Renamed question');
  });
});
