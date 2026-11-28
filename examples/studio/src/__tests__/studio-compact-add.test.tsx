// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';

/**
 * The compact shell keeps every add action reachable.
 *
 * Below 900 pixels the 200px tray is not rendered, because the canvas and the rail need the width.
 * The canvas keeps its own add control, which offers the field shapes; a page, a section, a group
 * and a table of rows are the structure an author builds a form out of, so whichever surface offers
 * them at that width, one of them has to be reachable. Silence here means an author on a phone can
 * add questions and cannot add the page to put them on.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
});

/** Every accessible name the page offers as a control. */
function controlNames(): readonly string[] {
  return [...document.querySelectorAll('button')].map((button) =>
    (button.getAttribute('aria-label') ?? button.textContent ?? '').trim(),
  );
}

describe('the compact shell', () => {
  it('offers a control that adds a page, a section, a group or a table', () => {
    render(<App />);
    fireEvent.click(document.querySelector('[data-template="time_window_booking"]') as Element);

    const names = controlNames();
    expect(
      names.filter((name) => /^(Page|Section|Group|Table of rows)$/u.test(name)),
      `the compact shell offers no structural control: ${names.join(', ')}`,
    ).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add question' })).not.toBeNull();
  });

  it('exposes Page, Section, Group and Table of rows and adds each structure cleanly', () => {
    const { container } = render(<App />);
    const card = container.querySelector('[data-template="time_window_booking"]');
    expect(card).not.toBeNull();
    if (card === null) return;
    fireEvent.click(card);

    expect(screen.getByRole('button', { name: 'Page' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Section' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Group' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Table of rows' })).not.toBeNull();

    const sectionsBefore = container.querySelectorAll('[data-container-row="section"]').length;
    fireEvent.click(screen.getByRole('button', { name: 'Section' }));
    expect(container.querySelectorAll('[data-container-row="section"]').length).toBe(
      sectionsBefore + 1,
    );

    const groupsBefore = container.querySelectorAll('[data-container-row="group"]').length;
    fireEvent.click(screen.getByRole('button', { name: 'Group' }));
    expect(container.querySelectorAll('[data-container-row="group"]').length).toBe(
      groupsBefore + 1,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Page' }));
    expect(container.querySelectorAll('[data-container-row="step"]').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Table of rows' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add table' }));
    expect(container.querySelector('[data-question-row="f_table_of_rows"]')).not.toBeNull();
  });
});
