// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { openFixture } from './open-fixture';

/**
 * An autosave that the browser refused is not a save.
 *
 * `writeDraft` answers `false` when storage is full or a privacy policy refuses it. The keystroke
 * handler used to discard that answer, so the page looked saved while nothing was stored. The
 * note the explicit Save button paints is the same note autosave must paint, and the next
 * successful write must take it away again.
 */

beforeEach(() => {
  globalThis.localStorage.clear();
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function emailInput(): HTMLInputElement {
  const input = document.querySelector('[data-binding="f_email"] input');
  if (!(input instanceof HTMLInputElement)) throw new Error('no painted email input');
  return input;
}

describe('the web draft autosave', () => {
  it('persists a committed choice but not a staged choice that the reader declines', async () => {
    render(<App />);
    openFixture('laptop');
    const queue = vi.spyOn(indexedDB, 'open');
    const key = 'axiom.example.web.draft.laptop';
    const chassis = screen.getByRole('combobox', { name: /^Chassis/u });
    fireEvent.change(chassis, { target: { value: 'chassis_15' } });
    await waitFor(() => {
      expect(window.localStorage.getItem(key) ?? '').toContain('chassis_15');
    });
    const committed = window.localStorage.getItem(key);

    // The refused entry's accessible name carries its reason, so it is matched by its label.
    fireEvent.click(screen.getByRole('option', { name: /^128 GB /u }));
    expect(screen.getByRole('dialog', { name: 'Confirm this change' })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Flush the zero-delay autosave scheduled by the selection and its decline before making the
    // negative assertion; checking on the event's own frame would pass before a bad write landed.
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });

    expect(window.localStorage.getItem(key)).toBe(committed);
    expect(queue).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('option', { name: '16 GB' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('persists the committed record after the reader accepts an alternative', async () => {
    render(<App />);
    openFixture('laptop');
    const key = 'axiom.example.web.draft.laptop';

    fireEvent.click(screen.getByRole('option', { name: /^128 GB /u }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to the 40 core processor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply this change' }));

    await waitFor(() => {
      const stored = window.localStorage.getItem(key) ?? '';
      expect(stored).toContain('"f_ram":128');
      expect(stored).toContain('"f_cpu":"core_40"');
    });
  });

  it('retries an unchanged committed draft after a transient storage refusal', async () => {
    render(<App />);
    openFixture('signup');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('the quota is full', 'QuotaExceededError');
    });
    fireEvent.input(emailInput(), { target: { value: 'grace@example.com' } });
    await waitFor(() => {
      expect(document.querySelector('[data-draft="save-failed"]')).not.toBeNull();
    });

    // The committed value is still unsaved. A later DOM event must retry it even when the reader
    // did not edit it again; marking the failed attempt as the persisted baseline loses it.
    fireEvent.blur(emailInput());

    await waitFor(() => {
      expect(document.querySelector('[data-draft="saved"]')).not.toBeNull();
    });
    expect(window.localStorage.getItem('axiom.example.web.draft.signup') ?? '').toContain(
      'grace@example.com',
    );
  });

  it('paints a refused write and clears the note on the next successful one', async () => {
    render(<App />);
    openFixture('signup');

    const refusal = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('the quota is full', 'QuotaExceededError');
    });

    // A value the record does not already hold: the draft is written from committed state, and
    // a keystroke that changes nothing commits nothing to store.
    fireEvent.input(emailInput(), { target: { value: 'grace@example.com' } });

    await waitFor(() => {
      expect(document.querySelector('[data-draft="save-failed"]')?.textContent ?? '').toContain(
        'refused',
      );
    });

    // The form still edits: the failed write is a note, not a dead session.
    expect(emailInput().value).toBe('grace@example.com');

    refusal.mockRestore();
    fireEvent.input(emailInput(), { target: { value: 'katherine@example.com' } });

    await waitFor(() => {
      expect(document.querySelector('[data-draft="saved"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-draft="save-failed"]')).toBeNull();
    expect(emailInput().value).toBe('katherine@example.com');
  });
});
