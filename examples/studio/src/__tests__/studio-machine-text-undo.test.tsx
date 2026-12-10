// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * The copied-text ledger through an undo.
 *
 * The studio records every sentence it writes from the default language, and the publish gate
 * refuses while any recorded row still carries that text. The record is host state beside the
 * builder's store, so the two have to move together: an undo that puts copied English back is a
 * sentence nobody translated again, and the debt has to come back with it. Otherwise the one
 * sentence the author just undid leaves the work list and the gate passes on text no translator
 * wrote, which is the failure the ledger exists to prevent.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

function openPageTab(label: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  expect(tab, `the page has no ${label} tab`).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

function panelCount(attribute: string): number {
  const panel = document.querySelector('[data-missing-translations]');
  expect(panel).not.toBeNull();
  const value = panel?.getAttribute(attribute);
  expect(value, `${attribute} is absent from the translation panel`).not.toBeNull();
  return Number(value);
}

/** The first sentence the panel still lists, committed on blur as one history step. */
function translateFirstRow(text: string): void {
  const row = document.querySelector('[data-translation-row]');
  expect(row, 'the work list has a row to translate').not.toBeNull();
  const entry = row?.querySelector('input');
  expect(entry).not.toBeNull();
  fireEvent.change(entry as Element, { target: { value: text } });
  fireEvent.blur(entry as Element);
}

describe('the copied-text ledger', () => {
  // A hang guard, not a latency budget: the 28 translation + blur + compile cycles take about 9 s
  // under V8 coverage on an idle host, and a shared runner overshot 30 s while the same case
  // finished in 9 s alone. Well above any observed run, so a loaded runner reports a real hang
  // instead of a timeout.
  it('keeps the copied row a translator’s undo puts back, so the gate still refuses it', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Intake request/u }));

    openPageTab('Translations');
    fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'es' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(document.querySelector('[data-copy-default]') as Element);
    expect(panelCount('data-copied-count')).toBe(28);

    // Every sentence a translator's own text, one sealed step each.
    for (let index = 0; index < 28; index += 1) {
      translateFirstRow(`Traducido ${String(index)}`);
    }
    expect(panelCount('data-copied-count')).toBe(0);
    openPageTab('Publish');
    expect(document.querySelector('[data-check="machine"]')?.getAttribute('data-state')).toBe(
      'pass',
    );

    // One undo puts the last sentence back to the English it was copied from.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    openPageTab('Translations');
    expect(panelCount('data-copied-count')).toBe(1);
    openPageTab('Publish');
    expect(document.querySelector('[data-check="machine"]')?.getAttribute('data-state')).toBe(
      'fail',
    );

    // Redoing restores the translator's text and clears the gate again.
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    openPageTab('Translations');
    expect(panelCount('data-copied-count')).toBe(0);
    openPageTab('Publish');
    expect(document.querySelector('[data-check="machine"]')?.getAttribute('data-state')).toBe(
      'pass',
    );
  }, 180_000);
});
