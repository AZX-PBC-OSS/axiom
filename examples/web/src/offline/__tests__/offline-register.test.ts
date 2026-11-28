// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { startOfflineSupport } from '../register';

/**
 * The bootstrap's contract with the application: a browser that cannot keep the shell, or a
 * page that cannot reach IndexedDB, still gets a working application. It says "online only"
 * once and does not throw on the startup path.
 */
afterEach(() => {
  document.querySelector('[data-offline-status]')?.remove();
  document.getElementById('axiom-offline-status-style')?.remove();
});

function statusElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-offline-status]');
  if (element === null) throw new Error('the status line was not mounted');
  return element;
}

describe('starting the offline layer', () => {
  it('falls into online-only when this browser has no service worker', async () => {
    // jsdom has neither a service worker nor IndexedDB, which is the unsupported-browser arm.
    expect('serviceWorker' in navigator).toBe(false);
    expect(() => {
      startOfflineSupport();
    }).not.toThrow();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(statusElement().getAttribute('data-offline-shell')).toBe('unavailable');
    expect(statusElement().textContent).toContain('Online only');
    expect(statusElement().textContent?.toLowerCase()).not.toContain('ready');
  });
});
