// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { readDraft, writeReceipt } from '../draft';
import { connectReceipts } from '../offline/receipt';
import { clearHostState, openFixture } from './open-fixture';
import { recordingQueue } from './recording-queue';
import { markServed, servedFixture, servedSignup } from './served-api';

/**
 * An autosave that the browser refused is not a save.
 *
 * `writeDraft` answers `false` when storage is full or a privacy policy refuses it. The keystroke
 * handler used to discard that answer, so the page looked saved while nothing was stored. The
 * note the explicit Save button paints is the same note autosave must paint, and the next
 * successful write must take it away again.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // A case that served an API stub leaves it global and leaves the page marked as served; the
  // static-build cases must not inherit either.
  vi.unstubAllGlobals();
  document.querySelector('meta[name="axiom-api"]')?.remove();
  clearHostState();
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

  it('keeps the submitted values when an in-flight edit autosaves after an ambiguous failure', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let submittedValues: unknown;
    servedSignup((init) => {
      if (typeof init?.body === 'string') {
        submittedValues = (JSON.parse(init.body) as { readonly values?: unknown }).values;
      }
      return pending.promise;
    });
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    const name = screen.getByLabelText(/Full name/u);
    fireEvent.change(name, { target: { value: 'Submitted Applicant' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(submittedValues).toBeDefined());

    // The controls remain editable while the request is in flight. This change schedules an
    // autosave, then the ambiguous failure seals the values that were actually submitted.
    fireEvent.change(name, { target: { value: 'Edited While Sending' } });
    pending.reject(new TypeError('Failed to fetch'));
    await screen.findByTestId('report');
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });

    expect(readDraft('signup')?.values).toEqual(submittedValues);
  });

  it.each([
    { name: 'without a remount', remount: false },
    { name: 'after a form tab remount', remount: true },
  ])('persists the latest values after a refusal $name', async ({ remount }) => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    servedSignup(() => pending.promise);
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    const name = screen.getByLabelText(/Full name/u);
    fireEvent.change(name, { target: { value: 'Refused Applicant' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const expected = remount ? 'Refused After Remount' : 'Refused Applicant';
    if (remount) {
      fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Form' }));
      const remountedName = await screen.findByLabelText(/Full name/u);
      fireEvent.change(remountedName, { target: { value: expected } });
    }
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });

    pending.resolve(
      new Response(JSON.stringify({ refused: { reason: 'write_forbidden' } }), { status: 403 }),
    );
    await waitFor(() => {
      expect(readDraft('signup')?.values['f_full_name']).toBe(expected);
    });
  });

  it('keeps the submitted row identities when an in-flight list edit follows an ambiguous failure', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let submittedValues: unknown;
    servedFixture('request-info', (init) => {
      if (typeof init?.body === 'string') {
        submittedValues = (JSON.parse(init.body) as { readonly values?: unknown }).values;
      }
      return pending.promise;
    });
    render(<App />);
    openFixture('request-info');
    const favourites = await waitFor(() => {
      const input = document.querySelector('[data-binding="f_favourites"] input');
      if (!(input instanceof HTMLInputElement)) throw new Error('no painted favourites input');
      return input;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const submittedRowKeys = readDraft('request-info')?.rowKeys;
    expect(submittedRowKeys?.['f_favourites']).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(submittedValues).toBeDefined());
    fireEvent.change(favourites, { target: { value: 'cheddar, brie' } });
    fireEvent.blur(favourites);
    pending.reject(new TypeError('Failed to fetch'));
    await screen.findByTestId('report');

    const persisted = readDraft('request-info');
    expect(persisted?.values).toEqual(submittedValues);
    expect(persisted?.rowKeys).toEqual(submittedRowKeys);
  });

  it('keeps the submitted values when an in-flight edit autosaves after a form tab remount', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let submittedValues: unknown;
    servedSignup((init) => {
      if (typeof init?.body === 'string') {
        submittedValues = (JSON.parse(init.body) as { readonly values?: unknown }).values;
      }
      return pending.promise;
    });
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    const name = screen.getByLabelText(/Full name/u);
    fireEvent.change(name, { target: { value: 'Submitted Applicant' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(submittedValues).toBeDefined());

    fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Form' }));
    const remountedName = await screen.findByLabelText(/Full name/u);
    fireEvent.change(remountedName, { target: { value: 'Edited While Sending' } });
    pending.reject(new TypeError('Failed to fetch'));
    await screen.findByTestId('report');
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });

    expect(readDraft('signup')?.values).toEqual(submittedValues);
  });
});

describe('a draft the browser refused to store', () => {
  it('queues the answers the reader typed rather than the fixture seed', async () => {
    markServed();
    servedSignup(() => Promise.reject(new TypeError('Failed to fetch')));
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-quota-1',
    });
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === window.localStorage) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');

      const name = screen.getByLabelText(/Full name/u);
      fireEvent.change(name, { target: { value: 'Edited Offline Applicant' } });
      fireEvent.blur(name);
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        expect(held).toHaveLength(1);
      });
      // Browser draft storage rejected the write, yet the queue carries what the reader typed:
      // substituting the seed here would submit a record nobody wrote.
      expect(readDraft('signup')).toBeUndefined();
      expect(held[0]?.values['f_full_name']).toBe('Edited Offline Applicant');
    } finally {
      setItemSpy.mockRestore();
      bridge.disconnect();
    }
  });

  it('keeps the unpersisted-draft flag and the principal across a reload', async () => {
    const receiptHash = 'deadbeef00000000000000000000000000000000000000000000000000000001';
    expect(
      writeReceipt('signup', receiptHash, {
        origin: 'offline',
        offlineMode: 'queued',
        draftPersisted: false,
        principal: 'auditor',
        text: JSON.stringify({
          schemaId: 's_signup',
          schemaVersion: 1,
          status: 'PASS',
          reportHash: receiptHash,
          rules: [],
          diagnostics: [],
        }),
        recordedAt: '2026-09-12T10:00:00.000Z',
        recordId: 'deadbeef',
      }),
    ).toBe(true);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${receiptHash}`);

    render(<App />);
    await waitFor(() => {
      const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
      expect(receipt?.getAttribute('data-draft-persisted')).toBe('false');
      expect(receipt?.getAttribute('data-receipt-principal')).toBe('auditor');
    });
  });
});
