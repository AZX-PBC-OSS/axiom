// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { studioCopy } from '../copy.js';

/**
 * The builder as software a keyboard and a screen reader can use.
 *
 * Every tile the palette offers and every row control the canvas offers is a real `<button>`
 * with an accessible name. Selecting a row announces it through the live region and moves focus
 * to the rail heading, so a keyboard author lands on the details the row opened. Closing the rail
 * returns focus to the row that opened it.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

function openShell(): HTMLElement {
  const view = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Site audit' }));
  return view.container;
}

/** The name a screen reader computes for a plain control. */
function accessibleName(element: Element): string {
  return (
    element.getAttribute('aria-label') ??
    element.getAttribute('title') ??
    element.textContent ??
    ''
  ).trim();
}

/** Opens one fixture card by the words its button carries. */
function openFixture(name: string): void {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name }));
}

/** Activates one page tab by its visible label. Radix listens for the press, not the click. */
function openTab(name: string): void {
  fireEvent.mouseDown(screen.getByRole('tab', { name }));
}

/** Every control the browser stops at, in document order. */
function focusableIn(container: HTMLElement): readonly HTMLElement[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex="0"]',
    ),
  ].filter((element) => !element.hasAttribute('disabled'));
}

describe('the builder as software', () => {
  it('makes every palette tile a named button', () => {
    const container = openShell();
    const tiles = [...container.querySelectorAll<HTMLElement>('[data-tray-item]')];
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect(tile.tagName).toBe('BUTTON');
      expect(accessibleName(tile), `the ${tile.dataset['trayItem'] ?? '?'} tile`).not.toBe('');
      expect(tile.hasAttribute('disabled')).toBe(false);
    }
  });

  it('makes every canvas row control a named button, reachable from the keyboard', () => {
    const container = openShell();
    const rows = [...container.querySelectorAll<HTMLElement>('[data-canvas-row]')];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const controls = [...row.querySelectorAll<HTMLElement>('button')];
      expect(controls.length).toBeGreaterThan(0);
      for (const control of controls) {
        expect(
          accessibleName(control),
          `a control in ${row.dataset['questionRow'] ?? '?'}`,
        ).not.toBe('');
        // A native button is in the tab order unless it deliberately leaves it.
        expect(control.tabIndex === 0 || control.tabIndex === -1).toBe(true);
        expect(control.getAttribute('tabindex')).not.toBe('-1');
      }
      const label = row.querySelector<HTMLElement>('.studio-row__label');
      expect(label?.tagName).toBe('BUTTON');
    }
  });

  it('announces the row a click selects', () => {
    const container = openShell();
    const row = container.querySelector<HTMLElement>('[data-question-row="f_site_name"]');
    expect(row).not.toBeNull();
    const label = row?.querySelector<HTMLElement>('.studio-row__label');
    fireEvent.click(label as Element);

    const live = container.querySelector('[data-announcement]');
    expect(live?.textContent).toContain('Site name');
    expect(label?.getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('[data-region="rail"]')).not.toBeNull();
  });

  it('moves focus to the page heading, not an unnamed region', async () => {
    openShell();
    fireEvent.click(screen.getByRole('button', { name: 'Check before publishing' }));
    await waitFor(() => {
      expect(document.activeElement?.tagName).toBe('H2');
    });
    const active = document.activeElement;
    expect(active?.tagName).toBe('H2');
    expect(active?.textContent).toBe('Publish');
    expect(active?.closest('[data-region="page"]')?.getAttribute('aria-labelledby')).toBe(
      active?.id,
    );
  });

  it('keeps the tab strip and the canvas rows in the document tab order', () => {
    const container = openShell();
    const tabs = [...container.querySelectorAll<HTMLElement>('.studio-tabs [role="tab"]')];
    expect(tabs.length).toBeGreaterThan(0);
    for (const tab of tabs) {
      // Radix manages one roving tab stop: every trigger is focusable, one is in the tab order.
      expect(tab.tagName).toBe('BUTTON');
      expect(tab.hasAttribute('disabled')).toBe(false);
    }
    // Radix keeps the roving tab stop on the *list*: it is reachable with one Tab however many
    // tabs it carries, and the entry-focus handler moves focus to the active trigger from there.
    // The triggers themselves stay at -1 until that happens, so the list is the element that
    // holds the tab order — asserting a trigger at 0 asserts a tab stop the library never makes.
    const list = container.querySelector<HTMLElement>('.studio-tabs [role="tablist"]');
    expect(list).not.toBeNull();
    expect(list?.tabIndex).toBe(0);
  });
});

/**
 * The keyboard bypass.
 *
 * The studio opens on a masthead or a document bar and a tab strip before any content, so the
 * first Tab reaches the way past them and activating it moves focus to the content region instead
 * of leaving it on the link. The link is chrome: its words follow the chrome locale.
 */
describe('the keyboard bypass', () => {
  it('is the first control and lands on the gallery content', () => {
    const container = render(<App />).container;

    const link = screen.getByRole('link', { name: studioCopy('en').skipToContent });
    expect(focusableIn(container)[0]).toBe(link);
    expect(link.getAttribute('href')).toBe('#main-content');

    const main = screen.getByRole('main');
    expect(main.getAttribute('id')).toBe('main-content');
    expect(main.getAttribute('tabindex')).toBe('-1');

    fireEvent.click(link);
    expect(document.activeElement).toBe(main);
  });

  it('lands on the region that follows the tab strip in the editor', () => {
    const container = openShell();

    const link = screen.getByRole('link', { name: 'Skip to content' });
    expect(focusableIn(container)[0]).toBe(link);

    // A panel's id belongs to the tabs library, so the target is the one region after the strip.
    const region = screen.getByRole('region', { name: studioCopy('en').workspace.content });
    expect(region.getAttribute('id')).toBe('main-content');
    expect(region.previousElementSibling?.getAttribute('role')).toBe('tablist');
    expect(region.contains(container.querySelector('[data-region="canvas"]'))).toBe(true);

    fireEvent.click(link);
    expect(document.activeElement).toBe(region);
  });

  it.each(['es', 'pt', 'fr'] as const)('speaks the %s chrome', (locale) => {
    // The one fixture that declares every chrome language, so each choice is one the form holds.
    openFixture('Feedback survey (4 languages)');
    openTab('Preview');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText(locale));

    screen.getByRole('link', { name: studioCopy(locale).skipToContent });
    expect(
      screen.getByRole('region', { name: studioCopy(locale).workspace.content }).getAttribute('id'),
    ).toBe('main-content');
    expect(document.documentElement.getAttribute('lang')).toBe(locale);
  });
});

/**
 * The language and direction a screen reader voices.
 *
 * The page around the form and the form itself are two facts: the chrome speaks the language the
 * administrator chose, and each preview states the language its own draft resolved. Without
 * both, a Spanish or Arabic form is pronounced as English and laid out left to right, which is the
 * language-of-page and language-of-parts failure this host exists to avoid.
 */
describe('the language of the page and of the preview', () => {
  it('restores the host page language and direction when Studio unmounts', () => {
    const root = document.documentElement;
    const previousLang = root.getAttribute('lang');
    const previousDir = root.getAttribute('dir');
    root.setAttribute('lang', 'en-GB');
    root.setAttribute('dir', 'rtl');
    let view: ReturnType<typeof render> | undefined;
    try {
      view = render(<App />);
      expect(root.getAttribute('lang')).toBe('en');
      expect(root.getAttribute('dir')).toBe('ltr');

      view.unmount();
      expect(root.getAttribute('lang')).toBe('en-GB');
      expect(root.getAttribute('dir')).toBe('rtl');
    } finally {
      view?.unmount();
      if (previousLang === null) root.removeAttribute('lang');
      else root.setAttribute('lang', previousLang);
      if (previousDir === null) root.removeAttribute('dir');
      else root.setAttribute('dir', previousDir);
    }
  });

  it.each([
    ['es', 'Preguntas'],
    ['pt', 'Perguntas'],
    ['fr', 'Questions'],
  ] as const)('states the %s chrome on the page and on the live preview', (locale, tab) => {
    // The one fixture that declares every chrome language, so each choice is one the form holds.
    openFixture('Feedback survey (4 languages)');
    expect(document.documentElement.getAttribute('lang')).toBe('en');

    openTab('Preview');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText(locale));

    // The chrome switched language, so the page says so rather than claiming English.
    expect(document.documentElement.getAttribute('lang')).toBe(locale);
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
    expect(screen.getByRole('tab', { name: tab })).not.toBeNull();

    const preview = document.querySelector('[data-studio-preview="live"]');
    expect(preview?.getAttribute('lang')).toBe(locale);
    expect(preview?.getAttribute('dir')).toBe('ltr');
  });

  it('states the resolved chrome language on the page while keeping an Arabic preview RTL', () => {
    openFixture('Feedback survey (4 languages)');
    openTab('Translations');
    fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'ar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    // The pane is live from the moment the language is declared; copying the English text is what
    // puts Arabic words in it, which the form below is asserted to be painting.
    fireEvent.click(document.querySelector('[data-copy-default]') as Element);

    openTab('Preview');
    // Switch to Spanish first so the test also proves switching to an unsupported chrome language
    // restores the root chrome attributes to English rather than keeping the previous chrome locale.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    expect(document.documentElement.getAttribute('lang')).toBe('es');
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Idioma' })).getByText('ar'));

    // The preview subtree really is Arabic and right-to-left.
    const preview = document.querySelector('[data-studio-preview="live"]');
    expect(preview).not.toBeNull();
    expect(preview?.getAttribute('lang')).toBe('ar');
    expect(preview?.getAttribute('dir')).toBe('rtl');
    // The Studio chrome around it falls back to English: the tab carries the English word, so the
    // page root must state English and left-to-right for the chrome it wraps.
    expect(screen.getByRole('tab', { name: 'Questions' })).not.toBeNull();
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
  });

  it('keeps focus on a surviving local control after retiring questions, retiring choices, managing locales, and explains disabled Publish', () => {
    openFixture('Regional rate lookup');

    // Add a language with missing translations so Publish is disabled and carries an accessible reason.
    openTab('Translations');
    fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: 'fr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const publishButton = document.querySelector<HTMLButtonElement>('[data-publish-action]');
    expect(publishButton).not.toBeNull();
    expect(publishButton?.disabled).toBe(true);
    const publishReasonId = publishButton?.getAttribute('aria-describedby');
    expect(publishReasonId).toBe('studio-publish-reason');
    expect(document.getElementById('studio-publish-reason')?.textContent?.trim()).not.toBe('');
    // Remove the incomplete locale before testing promotion/removal focus continuity below.
    fireEvent.click(document.querySelector('[data-remove-language="fr"]') as Element);
    openTab('Questions');

    // 1. Retiring a choice keeps focus inside the rail instead of dropping to document.body.
    fireEvent.click(
      document.querySelector('[data-question-row="f_region"] .studio-row__label') as Element,
    );
    const retireChoice = document.querySelector<HTMLButtonElement>('[data-retire-option]');
    expect(retireChoice).not.toBeNull();
    retireChoice?.focus();
    fireEvent.click(retireChoice as HTMLButtonElement);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('.studio-rail')?.contains(document.activeElement)).toBe(true);

    // 2. Retiring a question moves focus to the rail heading instead of document.body.
    const retireField = document.querySelector<HTMLButtonElement>('[data-retire-field="f_region"]');
    expect(retireField).not.toBeNull();
    retireField?.focus();
    fireEvent.click(retireField as HTMLButtonElement);
    expect(document.activeElement).toBe(document.querySelector('.studio-rail__title'));

    // 3 & 4. Promoting default locale and removing a locale keep focus in the language list.
    const translationsTab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
      (entry) => entry.textContent?.trim() === 'Translations',
    );
    expect(translationsTab).toBeDefined();
    fireEvent.mouseDown(translationsTab as Element);
    const makeDefault = document.querySelector<HTMLButtonElement>(
      '[data-set-default-language="es"]',
    );
    expect(makeDefault).not.toBeNull();
    makeDefault?.focus();
    fireEvent.click(makeDefault as HTMLButtonElement);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('.ax-language-list')?.contains(document.activeElement)).toBe(
      true,
    );

    const removeEn = document.querySelector<HTMLButtonElement>('[data-remove-language="en"]');
    expect(removeEn).not.toBeNull();
    removeEn?.focus();
    fireEvent.click(removeEn as HTMLButtonElement);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('.ax-language-list')?.contains(document.activeElement)).toBe(
      true,
    );
  });
});
