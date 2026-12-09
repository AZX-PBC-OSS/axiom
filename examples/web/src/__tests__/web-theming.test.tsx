// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { mountStatusLine } from '../offline/status';
import { ThemePanel, applyTheme, useTheme } from '../theme';

/**
 * The demo's theme panel and the host overrides it must not destroy.
 *
 * The panel reads the value the page paints (not a restated literal), `useTheme` restores every
 * axis it owns on unmount, and `applyTheme` leaves a host's own inline tokens alone. The sheets
 * those values come from are measured in a real cascade by the browser lane.
 */

afterEach(() => {
  cleanup();
  // `useTheme`'s effect persists the theme; a case that renders it would otherwise hand the
  // next file in a shared worker the scheme it chose.
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-ax-scheme');
  document.documentElement.removeAttribute('data-ax-density');
  document.documentElement.removeAttribute('data-density');
  document.documentElement.style.cssText = '';
  document.getElementById('axiom-offline-status-style')?.remove();
  document.querySelector('[data-offline-status]')?.remove();
});

describe('examples/web ThemePanel and host overrides', () => {
  it('displays the active dark-mode --ax-accent and --ax-focus-ring values instead of hardcoded #2b5cff', () => {
    document.documentElement.setAttribute('data-ax-scheme', 'dark');
    document.documentElement.style.setProperty('--ax-accent', '#6d8bff');
    document.documentElement.style.setProperty('--ax-focus-ring', '#6d8bff');

    const { container } = render(
      <ThemePanel theme={{ scheme: 'dark', density: 'comfortable' }} onChange={() => undefined} />,
    );

    expect(container.querySelector('[data-token="accent"]')?.textContent).toBe('#6d8bff');
    expect(container.querySelector('[data-token="focus-ring"]')?.textContent).toBe('#6d8bff');
  });

  it('restores every host axis, including the density mirror, on unmount', () => {
    const root = document.documentElement;
    root.setAttribute('data-ax-scheme', 'dark');
    root.setAttribute('data-ax-density', 'compact');
    root.setAttribute('data-density', 'compact');
    function Harness(): null {
      useTheme();
      return null;
    }
    const { unmount } = render(<Harness />);
    expect(root.getAttribute('data-density')).toBe('comfortable');

    unmount();
    expect(root.getAttribute('data-ax-scheme')).toBe('dark');
    expect(root.getAttribute('data-ax-density')).toBe('compact');
    expect(root.getAttribute('data-density')).toBe('compact');
  });

  it('preserves a host axis updated after mount when useTheme unmounts', () => {
    const root = document.documentElement;
    root.setAttribute('data-ax-scheme', 'dark');
    function Harness(): null {
      useTheme();
      return null;
    }
    const { unmount } = render(<Harness />);
    expect(root.getAttribute('data-ax-scheme')).toBe('auto');

    // A sibling route or host script updates the scheme while mounted.
    root.setAttribute('data-ax-scheme', 'light');
    unmount();
    expect(root.getAttribute('data-ax-scheme')).toBe('light');
  });

  it('does not wipe host-applied --ax-accent or --ax-focus-ring overrides on applyTheme', () => {
    document.documentElement.style.setProperty('--ax-accent', '#1f46cc');
    document.documentElement.style.setProperty('--ax-focus-ring', '#1f46cc');

    applyTheme({ scheme: 'light', density: 'comfortable' });

    expect(document.documentElement.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');
    expect(document.documentElement.style.getPropertyValue('--ax-focus-ring')).toBe('#1f46cc');
  });
});

describe('examples/web offline status line', () => {
  it('paints the status line with its live region and the demo stylesheet attached', () => {
    const line = mountStatusLine();
    line.update({
      online: false,
      pending: 2,
      failed: 0,
      unreadable: 0,
      shell: 'ready',
      queue: 'pending',
    });
    const container = document.querySelector<HTMLElement>('[data-offline-status]');
    if (container === null) throw new Error('the status line did not mount');
    // The sentence is announced politely and does not move the reader's focus: it is a live
    // region that carries the queue's own count.
    const text = container.querySelector('.ax-offline-status__text');
    expect(text?.getAttribute('role')).toBe('status');
    expect(text?.getAttribute('aria-live')).toBe('polite');
    expect(text?.textContent).toContain('2');
    // The line brings its own sheet, and nothing else may depend on the host having imported one.
    expect(document.getElementById('axiom-offline-status-style')).not.toBeNull();
  });
});
