// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';
import { studioCopy } from '../copy.js';
import { TRAY_ITEMS } from '../editor/tray-items.js';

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

  it('routes the compact-menu question through a selected wizard’s last page', () => {
    const { container } = render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);
    const wizard = container.querySelector('[data-container-row="wizard"] .studio-row__label');
    if (wizard === null) throw new Error('the template has no wizard row');
    fireEvent.click(wizard);
    const pages = container.querySelectorAll('[data-container-row="step"]');
    const lastPagePath = pages.item(pages.length - 1).getAttribute('data-path');
    if (lastPagePath === null) throw new Error('the wizard has no page path');

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Add question' }), {
      pointerType: 'mouse',
      button: 0,
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Money' }));

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const added = container.querySelector('[data-question-row="f_money"]');
    expect(added?.getAttribute('data-path')?.startsWith(`${lastPagePath}.`)).toBe(true);
  });

  // One whole-app journey per shape, each recompiling the draft: a hang guard, not a latency
  // budget. The journeys take about 16 s under V8 coverage on an idle host, so the bound sits
  // well above any observed run and a loaded runner reports a real hang instead of a timeout.
  const everyShape = 180_000;

  it(
    'offers and inserts every question shape the tray declares',
    () => {
      const { container } = render(<App />);
      fireEvent.click(document.querySelector('[data-template="time_window_booking"]') as Element);

      fireEvent.pointerDown(screen.getByRole('button', { name: 'Add question' }), {
        pointerType: 'mouse',
        button: 0,
      });
      const menu = screen.getByRole('menu');
      const offered = within(menu)
        .getAllByRole('menuitem')
        .map((entry) => entry.textContent?.trim() ?? '');
      // The tray's own vocabulary is the whole contract: a shape it offers on a wide viewport has
      // to be offered here, where the tray column is not mounted at all.
      for (const tile of TRAY_ITEMS) {
        if (tile.kind !== 'field') continue;
        const label = studioCopy('en').tray.items[tile.id].label;
        expect(offered, `the compact add menu omits ${label}`).toContain(label);
      }

      for (const tile of TRAY_ITEMS) {
        if (tile.kind !== 'field') continue;
        if (screen.queryByRole('menu') === null) {
          fireEvent.pointerDown(screen.getByRole('button', { name: 'Add question' }), {
            pointerType: 'mouse',
            button: 0,
          });
        }
        const label = studioCopy('en').tray.items[tile.id].label;
        const before = container.querySelectorAll('[data-question-row]').length;
        fireEvent.click(screen.getByRole('menuitem', { name: label }));
        expect(container.querySelector('[data-refusal]'), label).toBeNull();
        expect(container.querySelectorAll('[data-question-row]'), label).toHaveLength(before + 1);
      }
    },
    everyShape,
  );
});
