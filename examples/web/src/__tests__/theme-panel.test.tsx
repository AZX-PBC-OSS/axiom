// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemePanel } from '../theme';

/**
 * The appearance panel states the token the page actually paints.
 *
 * It used to print a literal `#2b5cff`, which is wrong in the dark scheme and wrong under any
 * host override. The readout is now resolved through the document root, and `auto` is a live
 * subscription: a panel that only re-reads on a React re-render would still show the light accent
 * after the operating system turned dark.
 */

interface StubQuery {
  matches: boolean;
  readonly media: string;
  onchange: null;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  addListener: (listener: () => void) => void;
  removeListener: (listener: () => void) => void;
  dispatchEvent: () => boolean;
}

function stubSystemDark(): { readonly query: StubQuery; readonly listeners: Set<() => void> } {
  const listeners = new Set<() => void>();
  const query: StubQuery = {
    matches: false,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
    dispatchEvent: () => false,
  };
  vi.stubGlobal('matchMedia', () => query);
  return { query, listeners };
}

function tokenText(container: HTMLElement, token: string): string | null | undefined {
  return container.querySelector(`[data-token="${token}"]`)?.textContent;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-ax-scheme');
  document.documentElement.style.cssText = '';
});

describe('the appearance readout', () => {
  it('shows the dark accent under the dark scheme without a stylesheet', () => {
    const { container } = render(
      <ThemePanel theme={{ scheme: 'dark', density: 'comfortable' }} onChange={() => undefined} />,
    );
    expect(tokenText(container, 'accent')).toBe('#6d8bff');
    expect(tokenText(container, 'focus-ring')).toBe('#6d8bff');
  });

  it('follows the system preference under auto, without a remount', () => {
    const { query, listeners } = stubSystemDark();
    const { container } = render(
      <ThemePanel theme={{ scheme: 'auto', density: 'comfortable' }} onChange={() => undefined} />,
    );
    expect(tokenText(container, 'accent')).toBe('#2b5cff');

    act(() => {
      query.matches = true;
      for (const listener of listeners) listener();
    });
    expect(tokenText(container, 'accent')).toBe('#6d8bff');
    expect(tokenText(container, 'focus-ring')).toBe('#6d8bff');
  });

  it('lets a host inline override win over the scheme default', () => {
    document.documentElement.style.setProperty('--ax-accent', '#1f46cc');
    const { container } = render(
      <ThemePanel theme={{ scheme: 'light', density: 'comfortable' }} onChange={() => undefined} />,
    );
    expect(tokenText(container, 'accent')).toBe('#1f46cc');
  });

  it('prints the shape token the page paints, including a host override', () => {
    const { container, unmount } = render(
      <ThemePanel theme={{ scheme: 'light', density: 'comfortable' }} onChange={() => undefined} />,
    );
    // Without a stylesheet the readout falls back to the sheet's canonical value.
    expect(tokenText(container, 'radius')).toBe('4px');
    unmount();

    document.documentElement.style.setProperty('--ax-radius-sm', '12px');
    const { container: overridden } = render(
      <ThemePanel theme={{ scheme: 'light', density: 'comfortable' }} onChange={() => undefined} />,
    );
    expect(tokenText(overridden, 'radius')).toBe('12px');
  });
});
