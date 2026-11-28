// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';

/**
 * The shell below 900px.
 *
 * The tray is a 200px column with the whole desktop budget; at a phone width it is not rendered
 * at all, because a `display: none` node is still a region a measurement (or a screen reader's
 * landmark list) finds. The rail takes the full width under the canvas instead of beside it.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** A `matchMedia` that answers one query with one fixed result and never changes. */
function stubWidth(matching: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    (query: string): MediaQueryList =>
      ({
        matches: matching,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}

describe('the compact shell', () => {
  it('does not render the tray and gives the canvas the width', () => {
    stubWidth(true);
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Site audit' }));

    expect(view.container.querySelector('[data-region="tray"]')).toBeNull();
    expect(view.container.querySelector('[data-region="canvas"]')).not.toBeNull();
    expect(
      view.container.querySelector('[data-region="questions"]')?.getAttribute('data-rail'),
    ).toBe('closed');
  });

  it('opens the rail as the second row, still one scroller each', () => {
    stubWidth(true);
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Site audit' }));
    const row = view.container.querySelector(
      '[data-question-row="f_site_name"] .studio-row__label',
    );
    fireEvent.click(row as Element);

    const rail = view.container.querySelector('[data-region="rail"]');
    expect(rail).not.toBeNull();
    for (const region of ['canvas', 'rail'] as const) {
      const element = view.container.querySelector(`[data-region="${region}"]`);
      expect(element?.querySelectorAll('[data-scroll-container]')).toHaveLength(1);
      expect(element?.querySelector('[data-scroll-container] [data-scroll-container]')).toBeNull();
    }
  });

  it('keeps the desktop tray when the width is above the breakpoint', () => {
    stubWidth(false);
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Site audit' }));
    expect(view.container.querySelector('[data-region="tray"]')).not.toBeNull();
  });
});
