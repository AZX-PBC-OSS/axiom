// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { act } from 'react';
import { App } from '../App.js';
import { StudioErrorBoundary } from '../error-boundary.js';
import { SkipLink } from '../studio/skip-link.js';
import {
  DRAFT_QUARANTINE_PREFIX,
  DRAFT_STORAGE_PREFIX,
  LAST_OPENED_KEY,
  storedLocale,
} from '../studio/draft-storage.js';
import { restoreProperty } from '../../../../test/support/properties.js';

/**
 * The page a failed render leaves behind.
 *
 * A React error thrown while rendering unmounts the tree that threw, so a studio with no boundary
 * is a white tab: the saved work is still on the device and nothing on screen says so. These
 * cases throw for real, through a component whose render raises, and hold the four facts the
 * recovery page exists for: the failure is contained, the page speaks the language the studio was
 * showing, all three ways out are wired, and the failure itself reaches the console and the
 * clipboard a developer reports with.
 */

/** A component that fails the way a stale artifact or an unexpected document shape does. */
function Broken(): ReactElement {
  throw new Error('the preview read a member this artifact does not state');
}

/** An Error whose detail cannot be read, which a recovery page must still contain. */
function BrokenWithUnreadableMessage(): ReactElement {
  const thrown = new Error('the original message is unavailable');
  Object.defineProperty(thrown, 'stack', { value: undefined });
  Object.defineProperty(thrown, 'message', { value: Object.create(null) });
  throw thrown;
}

/** The recovery page's own region, or `null` while the page renders normally. */
function recovery(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-studio-recovery]');
}

/** The label on one of the recovery page's actions. */
function action(name: string): Element {
  return screen.getByRole('button', { name });
}

/** Activates one page tab. Radix listens for the press, not the click alone. */
function openTab(name: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === name,
  );
  expect(tab, `the page has no ${name} tab`).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

beforeEach(() => {
  globalThis.localStorage.clear();
  // React reports the caught error itself; the case that asserts the report reads the spy.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a failed render', () => {
  it('replaces the page with a recovery page instead of unmounting it', () => {
    const { container } = render(
      <StudioErrorBoundary locale="en">
        <header data-workspace="">the studio</header>
        <Broken />
      </StudioErrorBoundary>,
    );

    const page = recovery();
    expect(page).not.toBeNull();
    expect(page?.textContent).toContain('This screen stopped working');
    // The whole subtree the boundary owned is gone: the recovery page is what replaces it, not a
    // note left inside a half-rendered studio.
    expect(container.querySelector('[data-workspace]')).toBeNull();
    // The region takes focus, so a keyboard or screen-reader author hears the failure instead of
    // discovering an empty page under the cursor.
    expect(document.activeElement).toBe(page);
    expect(page?.getAttribute('tabindex')).toBe('-1');
  });

  it('keeps the shell skip link connected to the recovery content', () => {
    render(
      <div className="studio-app">
        <SkipLink />
        <StudioErrorBoundary locale="en">
          <Broken />
        </StudioErrorBoundary>
      </div>,
    );

    const link = screen.getByRole('link', { name: 'Skip to content' });
    const page = recovery();
    expect(page).not.toBeNull();
    link.focus();
    fireEvent.click(link);
    expect(document.activeElement).toBe(page);
  });

  it('keeps the recovery page standing when the thrown detail cannot be read', () => {
    render(
      <StudioErrorBoundary locale="en">
        <BrokenWithUnreadableMessage />
      </StudioErrorBoundary>,
    );

    expect(recovery()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toHaveProperty(
      'disabled',
      false,
    );
    expect(recovery()?.querySelector('[data-recovery-details]')).not.toBeNull();
  });

  it('renders the page normally while nothing throws', () => {
    render(
      <StudioErrorBoundary locale="en">
        <p>the studio renders</p>
      </StudioErrorBoundary>,
    );
    expect(recovery()).toBeNull();
    expect(screen.getByText('the studio renders')).not.toBeNull();
  });

  it('speaks the language the studio was showing', () => {
    render(
      <StudioErrorBoundary locale="es">
        <Broken />
      </StudioErrorBoundary>,
    );

    const page = recovery();
    expect(page?.getAttribute('lang')).toBe('es');
    expect(page?.getAttribute('dir')).toBe('ltr');
    expect(page?.textContent).toContain('Esta pantalla ha dejado de funcionar');
    expect(screen.getByRole('button', { name: 'Recargar la página' })).not.toBeNull();
  });

  it('keeps the failure behind the disclosure and reports it to the console', () => {
    render(
      <StudioErrorBoundary locale="en">
        <Broken />
      </StudioErrorBoundary>,
    );

    const details = recovery()?.querySelector<HTMLElement>('[data-recovery-details]');
    expect(details?.textContent).toContain(
      'the preview read a member this artifact does not state',
    );
    // The words are the engine's, so they sit inside the disclosure a developer opens.
    expect(details?.closest('[data-developer-surface]')).not.toBeNull();
    expect(console.error).toHaveBeenCalled();
  });

  it('reloads the page from the first action', () => {
    render(
      <StudioErrorBoundary locale="en">
        <Broken />
      </StudioErrorBoundary>,
    );

    // jsdom implements no navigation and its `location.reload` is not replaceable, so the call
    // itself cannot be observed here. What a person gets is asserted: the action is offered,
    // enabled, and pressing it leaves the recovery page standing rather than failing on the way
    // out. The browser's own reload is the one path this host cannot run.
    const reload = action('Reload the page');
    expect((reload as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(reload);
    expect(recovery()).not.toBeNull();
  });

  it('forgets the saved work from the second action', async () => {
    // A saved draft, so the case can see the discard reach the bytes on the device.
    const seeded = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Start blank' }));
    fireEvent.click(document.querySelector('[data-tray-item="short_text"]') as Element);
    await waitFor(() => {
      const keys = Object.keys(globalThis.localStorage).filter((key) =>
        key.startsWith(DRAFT_STORAGE_PREFIX),
      );
      expect(keys.length).toBeGreaterThan(0);
    });
    seeded.unmount();

    render(
      <StudioErrorBoundary locale="en">
        <Broken />
      </StudioErrorBoundary>,
    );
    fireEvent.click(action('Reset the saved work'));

    const remaining = Object.keys(globalThis.localStorage).filter(
      (key) =>
        key === LAST_OPENED_KEY ||
        (key.startsWith(DRAFT_STORAGE_PREFIX) && !key.startsWith(DRAFT_QUARANTINE_PREFIX)),
    );
    expect(remaining).toEqual([]);
  });

  it('speaks the language the saved work records, for the boundary above the page', async () => {
    // The page that would say which language it runs in is the one that fails, so the root
    // boundary reads the language from the work saved on the device.
    const first = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Regional rate lookup' }));
    openTab('Preview');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    await waitFor(() => {
      expect(storedLocale()).toBe('es');
    });
    first.unmount();

    render(
      <StudioErrorBoundary locale={storedLocale()}>
        <Broken />
      </StudioErrorBoundary>,
    );
    expect(recovery()?.textContent).toContain('Esta pantalla ha dejado de funcionar');
  });

  it('hands the failure to the clipboard, and says whether the browser took it', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(
        <StudioErrorBoundary locale="en">
          <Broken />
        </StudioErrorBoundary>,
      );
      fireEvent.click(action('Copy the error details'));

      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(1);
      });
      expect(writeText.mock.calls[0]?.[0]).toContain(
        'the preview read a member this artifact does not state',
      );
      await waitFor(() => {
        expect(
          recovery()
            ?.querySelector('[data-recovery-copy-state]')
            ?.getAttribute('data-recovery-copy-state'),
        ).toBe('copied');
      });
      expect(recovery()?.textContent).toContain('The details are on your clipboard.');

      writeText.mockRejectedValue(new Error('the document is not focused'));
      fireEvent.click(action('Copy the error details'));
      await waitFor(() => {
        expect(
          recovery()
            ?.querySelector('[data-recovery-copy-state]')
            ?.getAttribute('data-recovery-copy-state'),
        ).toBe('refused');
      });
      expect(recovery()?.textContent).toContain('did not allow the details to be copied');
    } finally {
      restoreProperty(navigator, 'clipboard', clipboard);
    }
  });

  it('reports the latest copy attempt when an earlier one settles late', async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(
        <StudioErrorBoundary locale="en">
          <Broken />
        </StudioErrorBoundary>,
      );
      fireEvent.click(action('Copy the error details'));
      fireEvent.click(action('Copy the error details'));

      await act(async () => {
        second.resolve();
        await second.promise;
      });
      expect(recovery()?.querySelector('[data-recovery-copy-state]')).toHaveProperty(
        'dataset.recoveryCopyState',
        'copied',
      );

      await act(async () => {
        first.reject(new Error('the first attempt was refused'));
        await first.promise.catch(() => undefined);
      });
      expect(recovery()?.querySelector('[data-recovery-copy-state]')).toHaveProperty(
        'dataset.recoveryCopyState',
        'copied',
      );
      expect(recovery()?.textContent).not.toContain('did not allow the details to be copied');
    } finally {
      restoreProperty(navigator, 'clipboard', clipboard);
    }
  });
});
