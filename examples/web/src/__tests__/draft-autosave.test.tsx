// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FIXTURES,
  admitFixture,
  evaluateAdmitted,
  readArtifact,
  readVector,
} from '@azx-pbc/example-shared/fixtures';
import type { FixtureSource } from '@azx-pbc/example-shared/fixtures';
import { App } from '../App';
import { readDraft, readReceipt, writeReceipt } from '../draft';
import { chromeFor } from '../host-copy';
import { connectReceipts, forgetOfflineSubmission } from '../offline/receipt';
import { mountStatusLine } from '../offline/status';
import { Workspace } from '../workspace';
import { clearHostState, openFixture, openSettings } from './open-fixture';
import { recordingQueue } from './recording-queue';
import { markOfflineShell, markServed, servedFixture, servedSignup } from './served-api';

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
  document.querySelector('meta[name="axiom-offline-api"]')?.remove();
  document.querySelector('[data-offline-status]')?.remove();
  document.getElementById('axiom-offline-status-style')?.remove();
  forgetOfflineSubmission(ASSIGNED_ROWS_SOURCE.name);
  clearHostState();
});

const ASSIGNED_ROWS_ARTIFACT = {
  schemaId: 's_assigned_rows',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      labelKey: 'field.rows',
      fields: [
        {
          fieldId: 'f_row_label',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.row_label',
        },
      ],
      rowKey: { mode: 'assigned' },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'form.title',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
    },
  ],
} as const;

const ASSIGNED_ROWS_SOURCE: FixtureSource = {
  name: 'assigned-rows',
  artifact: ASSIGNED_ROWS_ARTIFACT,
  pin: {
    name: 'assigned-rows',
    artifactCanonicalSha256: canonicalHash(ASSIGNED_ROWS_ARTIFACT),
    datasets: [],
  },
  vector: {
    input: { values: { f_rows: [{ f_row_label: 'first' }, { f_row_label: 'second' }] } },
    env: { tier: 'client' },
    expectedReport: {},
  },
  tables: undefined,
};

function servedAssignedRows(submissions: (init?: RequestInit) => Promise<Response>): void {
  const record = {
    values: { f_rows: [{ f_row_label: 'first' }, { f_row_label: 'second' }] },
    context: {},
    env: { tier: 'client' },
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: [
        { kind: 'exact', match: 'f_rows', access: 'read_write' },
        { kind: 'exact', match: 'f_row_label', access: 'read_write' },
      ],
    },
    redacted: [],
    withheld: [],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/session')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true })));
      }
      if (url.endsWith('/principals')) {
        return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
      }
      if (url.endsWith('/fixtures/assigned-rows/submissions')) return submissions(init);
      if (url.endsWith('/fixtures/assigned-rows')) {
        return Promise.resolve(new Response(JSON.stringify(record)));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }),
  );
}

async function flushAutosaveTimer(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
  });
}

function emailInput(): HTMLInputElement {
  const input = document.querySelector('[data-binding="f_email"] input');
  if (!(input instanceof HTMLInputElement)) throw new Error('no painted email input');
  return input;
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function admittedFixture(name: string) {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error(`${name} was not admitted`);
  return admitted;
}

function receiptSection(): HTMLElement {
  const section = document.querySelector<HTMLElement>('section[data-receipt]');
  if (section === null) throw new Error('the page painted no receipt');
  return section;
}

function storedReceipt(name: string) {
  const id = new URLSearchParams(window.location.search).get('receipt');
  if (id === null) throw new Error('the receipt id was not written to the URL');
  return readReceipt(name, id);
}

function shownNameInput(): HTMLInputElement {
  const input = screen.getByLabelText(/Full name/u);
  if (!(input instanceof HTMLInputElement)) throw new Error('no painted name input');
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

  it('persists an edit made immediately before switching away from the form tab', async () => {
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    fireEvent.change(shownNameInput(), { target: { value: 'Grace Hopper' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
    expect(screen.queryByLabelText(/Full name/u)).toBeNull();

    await waitFor(() => {
      expect(readDraft('signup')?.values['f_full_name']).toBe('Grace Hopper');
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Form' }));
    expect(shownNameInput().value).toBe('Grace Hopper');
  });

  it('paints a refusal that settles while the form tab is unmounted', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let started = false;
    servedSignup(() => {
      started = true;
      return pending.promise;
    });
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    const name = shownNameInput();
    fireEvent.change(name, { target: { value: 'Refused Away' } });
    fireEvent.blur(name);
    await waitFor(() => {
      expect(readDraft('signup')?.values['f_full_name']).toBe('Refused Away');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(started).toBe(true));
    fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();

    pending.resolve(
      new Response(JSON.stringify({ refused: { reason: 'write_forbidden' } }), { status: 403 }),
    );
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Form' }));

    const alert = await waitFor(() => {
      const node = document.getElementById('submission-error');
      if (node === null) throw new Error('the page painted no submission failure');
      return node;
    });
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(chromeFor('en').submitRefused);
    expect(shownNameInput().value).toBe('Refused Away');
    expect(readDraft('signup')?.values['f_full_name']).toBe('Refused Away');
  });

  it('ignores an ambiguous result that settles after the record resets', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let started = false;
    servedSignup(() => {
      started = true;
      return pending.promise;
    });
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    fireEvent.change(shownNameInput(), { target: { value: 'Before Reset' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(started).toBe(true));
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: chromeFor('en').resetRecord }));
    expect(shownNameInput().value).toBe('Ada Lovelace');

    pending.reject(new TypeError('Failed to fetch'));
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });

    expect(document.querySelector('section[data-receipt]')).toBeNull();
    expect(readDraft('signup')).toBeUndefined();
    fireEvent.change(shownNameInput(), { target: { value: 'Fresh Session' } });
    await waitFor(() => {
      expect(readDraft('signup')?.values['f_full_name']).toBe('Fresh Session');
    });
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

  it('does not reschedule an autosave after a settled write and a refused submission', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let started = false;
    servedSignup(() => {
      started = true;
      return pending.promise;
    });
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fireEvent.change(shownNameInput(), { target: { value: 'Settled Autosave' } });
      await act(async () => {
        vi.runOnlyPendingTimers();
        await Promise.resolve();
      });
      expect(readDraft('signup')?.values['f_full_name']).toBe('Settled Autosave');

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      for (let attempt = 0; attempt < 5 && !started; attempt += 1) {
        await act(async () => {
          await Promise.resolve();
        });
      }
      expect(started).toBe(true);

      await act(async () => {
        pending.resolve(
          new Response(JSON.stringify({ refused: { reason: 'write_forbidden' } }), {
            status: 403,
          }),
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(document.getElementById('submission-error')).not.toBeNull();
      const scheduledTimers = vi.getTimerCount();
      await act(async () => {
        vi.advanceTimersByTime(0);
        await Promise.resolve();
      });
      expect(vi.getTimerCount()).toBe(scheduledTimers);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the submitted values when an in-flight edit autosaves after an ambiguous failure', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let submittedValues: unknown;
    let submittedClientId: unknown;
    servedSignup((init) => {
      if (typeof init?.body === 'string') {
        const parsed: unknown = JSON.parse(init.body);
        if (isPlainRecord(parsed)) {
          submittedValues = parsed['values'];
          submittedClientId = parsed['clientId'];
        }
      }
      return pending.promise;
    });
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    const name = shownNameInput();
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

    const persisted = readDraft('signup');
    if (persisted === undefined) throw new Error('the submitted draft was not persisted');
    expect(persisted.values).toEqual(submittedValues);
    expect(shownNameInput().value).toBe('Submitted Applicant');
    expect(receiptSection().getAttribute('data-receipt-client-id')).toBe(submittedClientId);
    expect(screen.getByTestId('report').textContent).toBe(
      evaluateAdmitted(admittedFixture('signup'), persisted.values),
    );
  });

  it('keeps read-only and session-written write-only values visible beside the sealed draft', async () => {
    markServed();
    const source = FIXTURES.find((fixture) => fixture.name === 'signup');
    if (source === undefined) throw new Error('no signup fixture');
    const vector = readVector(source.vector, 'signup/vector.json');
    const artifact = readArtifact(source.artifact, 'signup/artifact.json');
    const admitted = admitFixture(source);
    if (admitted.kind !== 'ready') throw new Error('signup was not admitted');
    const record = {
      values: vector.input.values,
      context: {},
      env: { ...vector.env, tier: 'client' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_only',
        rules: artifact.fields.map((field) => ({
          kind: 'exact',
          match: field.fieldId,
          access:
            field.fieldId === 'f_full_name'
              ? 'read_only'
              : field.fieldId === 'f_email'
                ? 'write_only'
                : 'read_write',
        })),
      },
      redacted: [],
      withheld: [],
    };
    const pending = Promise.withResolvers<Response>();
    let postedValues: Readonly<Record<string, unknown>> | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.endsWith('/principals')) {
          return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
        }
        if (url.includes('/submissions')) {
          if (typeof init?.body === 'string') {
            const parsed: unknown = JSON.parse(init.body);
            if (isPlainRecord(parsed) && isPlainRecord(parsed['values'])) {
              postedValues = parsed['values'];
            }
          }
          return pending.promise;
        }
        return Promise.resolve(new Response(JSON.stringify(record)));
      }),
    );
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-read-only',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');
      const email = document.querySelector('[data-binding="f_email"] input');
      if (!(email instanceof HTMLInputElement)) throw new Error('no email input');
      fireEvent.change(email, { target: { value: 'ada2@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      await waitFor(() => {
        expect(postedValues).toBeDefined();
      });

      // An edit typed while the request is in flight must not replace the submitted snapshot.
      fireEvent.change(email, { target: { value: 'edited@example.com' } });
      pending.reject(new TypeError('Failed to fetch'));
      await screen.findByTestId('report');
      await act(async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 0);
        });
      });
      await waitFor(() => {
        expect(held).toHaveLength(1);
      });

      expect(emailInput().value).toBe('ada2@example.com');
      const persisted = readDraft('signup');
      if (persisted === undefined) throw new Error('the submitted draft was not persisted');
      expect(persisted.values['f_full_name']).toBe('Ada Lovelace');
      expect(persisted.values['f_email']).toBe('ada2@example.com');

      const submitted = postedValues;
      if (submitted === undefined) throw new Error('the submission body was not posted');
      expect(Object.hasOwn(submitted, 'f_full_name')).toBe(false);
      expect(Object.hasOwn(persisted.values, 'f_full_name')).toBe(true);

      const expectedReport = evaluateAdmitted(admitted, persisted.values);
      expect(screen.getByTestId('report').textContent).toBe(expectedReport);

      const queued = held[0];
      if (queued === undefined) throw new Error('the offline receipt was not queued');
      expect(queued.values).toEqual(submitted);
      expect(Object.hasOwn(queued.values, 'f_full_name')).toBe(false);
      expect(queued.reportText).toBe(expectedReport);
      const receiptId = new URLSearchParams(window.location.search).get('receipt');
      if (receiptId === null) throw new Error('the receipt id was not written to the URL');
      const receipt = readReceipt('signup', receiptId);
      expect(receipt?.origin).toBe('offline');
      expect(receipt?.text).toBe(expectedReport);

      // A fresh workspace restores the sealed draft, so the readable read-only value is still
      // shown after a reload rather than blanked by a writable-only snapshot.
      bridge.disconnect();
      cleanup();
      render(<App />);
      await screen.findByTestId('report');
      await waitFor(() => {
        const binding = document.querySelector('[data-binding="f_full_name"]');
        if (binding === null) throw new Error('the full name binding painted no control');
        const input = binding.querySelector('input');
        const output = binding.querySelector('output');
        const shown = input instanceof HTMLInputElement ? input.value : (output?.textContent ?? '');
        expect(shown).toContain('Ada Lovelace');
      });
    } finally {
      bridge.disconnect();
    }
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
    fireEvent.change(favourites, { target: { value: 'cheddar, gouda, manchego' } });
    fireEvent.blur(favourites);
    expect(favourites.value).toBe('cheddar, gouda, manchego');
    pending.reject(new TypeError('Failed to fetch'));
    await screen.findByTestId('report');

    expect(favourites.value).toBe('cheddar, brie, manchego');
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

  it('reconciles an accepted record when an in-flight edit hides a signature-covered target', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let submitted = false;
    servedFixture('request-info', () => {
      submitted = true;
      return pending.promise;
    });
    render(<App />);
    openFixture('request-info');
    const petControl = await waitFor(() => {
      const control = document.querySelector(
        '[data-binding="f_has_pet"] input, [data-binding="f_has_pet"] [role="switch"]',
      );
      if (!(control instanceof HTMLElement)) throw new Error('no pet control');
      return control;
    });
    const petChecked = (): boolean =>
      petControl instanceof HTMLInputElement
        ? petControl.checked
        : petControl.getAttribute('aria-checked') === 'true';
    expect(petChecked()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(submitted).toBe(true));

    // Turning the pet branch off while the request is in flight excludes f_pet_name, which the
    // captured signature covers.
    fireEvent.click(petControl);
    expect(petChecked()).toBe(false);

    pending.resolve(
      new Response(
        JSON.stringify({
          report: JSON.stringify({
            schemaId: 's_request_info',
            schemaVersion: 1,
            status: 'PASS',
            reportHash: 'c'.repeat(64),
          }),
          record: {
            id: 'rec_1',
            fixture: 'request-info',
            principal: 'default',
            submittedAt: '2026-09-12T10:00:00.000Z',
            status: 'PASS',
            reportHash: 'c'.repeat(64),
            behaviorHash: 'd'.repeat(64),
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      ),
    );
    await screen.findByTestId('report');

    expect(document.getElementById('submission-error')).toBeNull();
    expect(petChecked()).toBe(true);
  });

  it('reconciles an ambiguous failure when an in-flight edit hides a signature-covered target', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let submitted = false;
    servedFixture('request-info', () => {
      submitted = true;
      return pending.promise;
    });
    render(<App />);
    openFixture('request-info');
    const petControl = await waitFor(() => {
      const control = document.querySelector(
        '[data-binding="f_has_pet"] input, [data-binding="f_has_pet"] [role="switch"]',
      );
      if (!(control instanceof HTMLElement)) throw new Error('no pet control');
      return control;
    });
    const petChecked = (): boolean =>
      petControl instanceof HTMLInputElement
        ? petControl.checked
        : petControl.getAttribute('aria-checked') === 'true';
    expect(petChecked()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(submitted).toBe(true));

    fireEvent.click(petControl);
    expect(petChecked()).toBe(false);

    pending.reject(new TypeError('Failed to fetch'));
    await screen.findByTestId('report');

    expect(document.getElementById('submission-error')).toBeNull();
    expect(petChecked()).toBe(true);
    expect(readDraft('request-info')?.values['f_has_pet']).toBe(true);
  });

  it('skips autosave without throwing when an edit hides a signature-covered target', async () => {
    render(<App />);
    openFixture('request-info');
    const petControl = await waitFor(() => {
      const control = document.querySelector(
        '[data-binding="f_has_pet"] input, [data-binding="f_has_pet"] [role="switch"]',
      );
      if (!(control instanceof HTMLElement)) throw new Error('no pet control');
      return control;
    });

    // Toggling the pet branch off excludes f_pet_name while f_signature still covers it.
    fireEvent.click(petControl);
    await flushAutosaveTimer();

    expect(readDraft('request-info')).toBeUndefined();
  });

  it('restores the submitted row identities on the live form after an ambiguous failure', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let submitted = false;
    servedAssignedRows(() => {
      submitted = true;
      return pending.promise;
    });
    render(
      <Workspace
        source={ASSIGNED_ROWS_SOURCE}
        initialTab="form"
        principal={undefined}
        fixtureNames={['assigned-rows']}
        theme={{ scheme: 'light', density: 'comfortable' }}
        onTheme={() => {}}
        width="measure"
        onWidth={() => {}}
        onBack={() => {}}
        onSwitchFixture={() => {}}
      />,
    );
    const paintedRowKeys = (): string[] =>
      [...document.querySelectorAll<HTMLElement>('[data-records="f_rows"] [data-row]')].map(
        (row) => row.getAttribute('data-row') ?? '',
      );
    await waitFor(() => expect(paintedRowKeys()).toHaveLength(2));
    const submittedRowKeys = paintedRowKeys();

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(submitted).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    await waitFor(() => expect(paintedRowKeys()).toHaveLength(3));
    expect(paintedRowKeys()).not.toEqual(submittedRowKeys);

    pending.reject(new TypeError('Failed to fetch'));
    await screen.findByTestId('report');
    await waitFor(() => expect(paintedRowKeys()).toEqual(submittedRowKeys));
    expect(document.getElementById('submission-error')).toBeNull();
  });
});

describe('offline-first receipt draft persistence', () => {
  it('reports no persisted draft for a static-build receipt', async () => {
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    fireEvent.change(shownNameInput(), { target: { value: 'Static Build' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const receipt = await waitFor(receiptSection);
    expect(receipt.getAttribute('data-offline-mode')).toBeNull();
    expect(receipt.getAttribute('data-draft-persisted')).toBe('false');
    expect(storedReceipt('signup')?.draftPersisted).toBe(false);
    await flushAutosaveTimer();
    expect(readDraft('signup')).toBeUndefined();
  });

  it('reports no persisted draft for a simulated offline receipt', async () => {
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    openSettings();
    fireEvent.click(screen.getByLabelText(chromeFor('en').simulateOffline));
    await waitFor(() => {
      expect(document.querySelector('main[data-offline="true"]')).not.toBeNull();
    });

    fireEvent.change(shownNameInput(), { target: { value: 'Simulated Offline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const receipt = await waitFor(receiptSection);
    expect(receipt.getAttribute('data-offline-mode')).toBe('simulated');
    expect(receipt.getAttribute('data-draft-persisted')).toBe('false');
    expect(shownNameInput().value).toBe('Simulated Offline');
    expect(storedReceipt('signup')?.draftPersisted).toBe(false);
    await flushAutosaveTimer();
    expect(readDraft('signup')).toBeUndefined();
  });

  it('reports no persisted draft for a local-only receipt', async () => {
    markOfflineShell();
    const statusLine = mountStatusLine();
    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'ready',
      queue: 'unavailable',
    });
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    fireEvent.change(shownNameInput(), { target: { value: 'Local Only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const receipt = await waitFor(receiptSection);
    expect(receipt.getAttribute('data-offline-mode')).toBe('local-only');
    expect(receipt.getAttribute('data-draft-persisted')).toBe('false');
    expect(receipt.getAttribute('data-receipt-client-id')).toBeNull();
    expect(storedReceipt('signup')?.draftPersisted).toBe(false);
    await flushAutosaveTimer();
    expect(readDraft('signup')).toBeUndefined();
  });

  it('reports a persisted draft when a queued receipt stores it', async () => {
    markOfflineShell();
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-queued-store',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');

      fireEvent.change(shownNameInput(), { target: { value: 'Queued Stored' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      const receipt = await waitFor(receiptSection);
      expect(receipt.getAttribute('data-offline-mode')).toBe('queued');
      expect(receipt.getAttribute('data-draft-persisted')).toBeNull();
      expect(storedReceipt('signup')?.draftPersisted).toBe(true);
      expect(readDraft('signup')?.values['f_full_name']).toBe('Queued Stored');
      const clientId = receipt.getAttribute('data-receipt-client-id');
      expect(clientId).toEqual(expect.any(String));
      await waitFor(() => expect(held).toHaveLength(1));
      expect(held[0]?.clientId).toBe(clientId);
      expect(held[0]?.values['f_full_name']).toBe('Queued Stored');
    } finally {
      bridge.disconnect();
    }
  });

  it('reports a refused queued draft write and keeps the typed answers queued', async () => {
    markOfflineShell();
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-queued-refused',
    });
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === window.localStorage && key.startsWith('axiom.example.web.draft.')) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');

      fireEvent.change(shownNameInput(), { target: { value: 'Queued Refused' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      const receipt = await waitFor(receiptSection);
      expect(receipt.getAttribute('data-offline-mode')).toBe('queued');
      expect(receipt.getAttribute('data-draft-persisted')).toBe('false');
      expect(storedReceipt('signup')?.draftPersisted).toBe(false);
      await flushAutosaveTimer();
      expect(readDraft('signup')).toBeUndefined();
      const clientId = receipt.getAttribute('data-receipt-client-id');
      expect(clientId).toEqual(expect.any(String));
      await waitFor(() => expect(held).toHaveLength(1));
      expect(held[0]?.clientId).toBe(clientId);
      expect(held[0]?.values['f_full_name']).toBe('Queued Refused');
    } finally {
      setItemSpy.mockRestore();
      bridge.disconnect();
    }
  });
});

describe('a receipt reset from the settings control', () => {
  it('releases the accepted receipt and queues the next deliberate submission', async () => {
    markOfflineShell();
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-reset-fallback',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');

      fireEvent.change(shownNameInput(), { target: { value: 'Reset Accepted' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      await waitFor(receiptSection);
      await waitFor(() => expect(held).toHaveLength(1));
      const first = held[0];
      if (first === undefined) throw new Error('the offline receipt was not queued');
      const admitted = admittedFixture('signup');
      const serverHash = 'b'.repeat(64);
      bridge.upgrade(
        first,
        JSON.stringify({
          schemaId: admitted.artifact.schemaId,
          schemaVersion: admitted.artifact.schemaVersion,
          reportHash: serverHash,
          status: 'PASS',
        }),
      );
      expect(receiptSection().getAttribute('data-receipt-upgraded')).toBe('server');
      // The accepted row completes in production, so the queue no longer holds it.
      held.length = 0;
      await act(async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 0);
        });
      });

      openSettings();
      fireEvent.click(screen.getByRole('button', { name: chromeFor('en').resetRecord }));
      await waitFor(() => expect(document.querySelector('section[data-receipt]')).toBeNull());

      fireEvent.change(shownNameInput(), { target: { value: 'Reset Accepted' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      await waitFor(() => expect(held).toHaveLength(1));
      expect(held[0]?.clientId).not.toBe(first.clientId);
      expect(held[0]?.values['f_full_name']).toBe('Reset Accepted');
    } finally {
      bridge.disconnect();
    }
  });
});

describe('leaving a workspace with receipt state', () => {
  const leaveActions: readonly {
    readonly label: string;
    readonly leave: () => Promise<void>;
  }[] = [
    {
      label: 'returning to the gallery',
      leave: async () => {
        const back = document.querySelector<HTMLElement>('[data-back-to-fixtures]');
        if (back === null) throw new Error('the workspace painted no back control');
        fireEvent.click(back);
        await waitFor(() =>
          expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull(),
        );
      },
    },
    {
      label: 'switching fixtures from settings',
      leave: async () => {
        openSettings();
        const select = document.getElementById('fixture-select');
        if (!(select instanceof HTMLSelectElement)) throw new Error('no fixture picker painted');
        fireEvent.change(select, { target: { value: 'request-info' } });
        await waitFor(() =>
          expect(document.querySelector('main[data-fixture="request-info"]')).not.toBeNull(),
        );
      },
    },
    {
      label: 'navigating back through browser history',
      leave: async () => {
        window.history.back();
        await waitFor(() =>
          expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull(),
        );
      },
    },
  ];

  it.each(leaveActions)(
    'releases accepted receipt state when $label so reopening and submitting identical values queues fresh',
    async ({ leave }) => {
      markOfflineShell();
      const { queue, held } = recordingQueue();
      const bridge = connectReceipts({
        queue,
        apiBase: '/api',
        isOnline: () => false,
        now: () => new Date('2026-09-12T10:00:00.000Z'),
        createClientId: () => 'client-navigate-fallback',
      });
      try {
        render(<App />);
        openFixture('signup');
        await screen.findAllByText('Budget');

        fireEvent.change(shownNameInput(), { target: { value: 'Navigate Accepted' } });
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
        await waitFor(receiptSection);
        await waitFor(() => expect(held).toHaveLength(1));
        const first = held[0];
        if (first === undefined) throw new Error('the offline receipt was not queued');
        const admitted = admittedFixture('signup');
        bridge.upgrade(
          first,
          JSON.stringify({
            schemaId: admitted.artifact.schemaId,
            schemaVersion: admitted.artifact.schemaVersion,
            reportHash: 'b'.repeat(64),
            status: 'PASS',
          }),
        );
        expect(receiptSection().getAttribute('data-receipt-upgraded')).toBe('server');
        held.length = 0;
        await flushAutosaveTimer();

        await leave();

        openFixture('signup');
        await screen.findAllByText('Budget');
        fireEvent.change(shownNameInput(), { target: { value: 'Navigate Accepted' } });
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
        await waitFor(receiptSection);
        bridge.sync();
        await flushAutosaveTimer();

        expect(held).toHaveLength(1);
        expect(held[0]?.clientId).not.toBe(first.clientId);
        expect(held[0]?.values['f_full_name']).toBe('Navigate Accepted');
      } finally {
        bridge.disconnect();
      }
    },
  );

  it('keeps a pending send alive after leaving and allows a later repeat submission after off-page acceptance', async () => {
    markOfflineShell();
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-pending-fallback',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');

      fireEvent.change(shownNameInput(), { target: { value: 'Pending Navigate' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      await waitFor(receiptSection);
      await waitFor(() => expect(held).toHaveLength(1));
      const first = held[0];
      if (first === undefined) throw new Error('the offline receipt was not queued');

      const back = document.querySelector<HTMLElement>('[data-back-to-fixtures]');
      if (back === null) throw new Error('the workspace painted no back control');
      fireEvent.click(back);
      await waitFor(() =>
        expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull(),
      );

      const admitted = admittedFixture('signup');
      const serverHash = 'b'.repeat(64);
      bridge.upgrade(
        first,
        JSON.stringify({
          schemaId: admitted.artifact.schemaId,
          schemaVersion: admitted.artifact.schemaVersion,
          reportHash: serverHash,
          status: 'PASS',
        }),
      );
      held.length = 0;
      await flushAutosaveTimer();

      expect(readReceipt('signup', serverHash)?.origin).toBe('server');
      expect(readDraft('signup')).toBeUndefined();
      expect(new URLSearchParams(window.location.search).get('receipt')).toBeNull();

      openFixture('signup');
      await screen.findAllByText('Budget');
      fireEvent.change(shownNameInput(), { target: { value: 'Pending Navigate' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      await waitFor(receiptSection);
      bridge.sync();
      await flushAutosaveTimer();

      expect(held).toHaveLength(1);
      expect(held[0]?.clientId).not.toBe(first.clientId);
      expect(held[0]?.values['f_full_name']).toBe('Pending Navigate');
    } finally {
      bridge.disconnect();
    }
  });

  it.each(leaveActions.slice(0, 2))(
    'renders an accepted terminal state instead of the seed form after off-page acceptance and browser Back ($label)',
    async ({ leave }) => {
      markOfflineShell();
      const { queue, held } = recordingQueue();
      const bridge = connectReceipts({
        queue,
        apiBase: '/api',
        isOnline: () => false,
        now: () => new Date('2026-09-12T10:00:00.000Z'),
        createClientId: () => 'client-history-return',
      });
      try {
        render(<App />);
        openFixture('signup');
        await screen.findAllByText('Budget');

        fireEvent.change(shownNameInput(), { target: { value: 'History Return' } });
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
        await waitFor(receiptSection);
        await waitFor(() => expect(held).toHaveLength(1));
        const first = held[0];
        if (first === undefined) throw new Error('the offline receipt was not queued');
        const offlineHash = new URLSearchParams(window.location.search).get('receipt');
        if (offlineHash === null) throw new Error('the receipt id was not written to the URL');

        await leave();

        const admitted = admittedFixture('signup');
        const serverHash = 'b'.repeat(64);
        bridge.upgrade(
          first,
          JSON.stringify({
            schemaId: admitted.artifact.schemaId,
            schemaVersion: admitted.artifact.schemaVersion,
            reportHash: serverHash,
            status: 'PASS',
          }),
        );
        held.length = 0;
        await flushAutosaveTimer();

        window.history.back();
        await waitFor(() => {
          const query = new URLSearchParams(window.location.search);
          expect(query.get('fixture')).toBe('signup');
          expect(query.get('receipt')).toBe(offlineHash);
          expect(screen.getByRole('heading', { level: 1, name: 'Sign-up' })).toBeDefined();
        });

        expect(document.querySelector('[data-render-tree]')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
        expect(document.querySelector('[data-receipt-retired="accepted"]')).not.toBeNull();
        const chrome = chromeFor('en');
        const status = screen.getByRole('status', {
          name: chrome.receiptRetiredAcceptedTitle,
        });
        expect(status.getAttribute('data-receipt-retired')).toBe('accepted');
        expect(
          within(status).getByRole('heading', {
            level: 2,
            name: chrome.receiptRetiredAcceptedTitle,
          }),
        ).toBeDefined();
        expect(within(status).getByText(chrome.receiptRetiredAccepted)).toBeDefined();
        expect(new URLSearchParams(window.location.search).get('receipt')).toBe(offlineHash);

        const back = screen.getByRole('button', { name: `← ${chrome.allFixtures}` });
        fireEvent.click(back);
        await waitFor(() =>
          expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull(),
        );
      } finally {
        bridge.disconnect();
      }
    },
  );

  it('keeps the delivered marker when returning to the gallery so no queue row is enqueued', async () => {
    markOfflineShell();
    const offlineHash = 'a'.repeat(64);
    const admitted = admittedFixture('signup');
    expect(
      writeReceipt('signup', offlineHash, {
        origin: 'offline',
        offlineMode: 'queued',
        text: JSON.stringify({
          schemaId: admitted.artifact.schemaId,
          schemaVersion: admitted.artifact.schemaVersion,
          reportHash: offlineHash,
          status: 'PASS',
          rules: [],
          diagnostics: [],
        }),
        recordedAt: '2026-09-12T10:00:00.000Z',
        recordId: offlineHash.slice(0, 8),
      }),
    ).toBe(true);
    const deliveredKey = `axiom.example.web.delivered.signup.${offlineHash}`;
    window.localStorage.setItem(deliveredKey, '1');
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${offlineHash}`);
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-leave-marker',
    });
    try {
      render(<App />);
      await waitFor(() => expect(document.querySelector('section[data-receipt]')).not.toBeNull());
      bridge.sync();
      await flushAutosaveTimer();
      expect(held).toHaveLength(0);

      const back = document.querySelector<HTMLElement>('[data-back-to-fixtures]');
      if (back === null) throw new Error('the workspace painted no back control');
      fireEvent.click(back);
      await waitFor(() =>
        expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull(),
      );
      bridge.sync();
      await flushAutosaveTimer();

      expect(window.localStorage.getItem(deliveredKey)).toBe('1');
      expect(held).toHaveLength(0);
    } finally {
      bridge.disconnect();
    }
  });

  it('keeps the open receipt and its delivered marker when StrictMode remounts the initial fixture', async () => {
    markOfflineShell();
    const offlineHash = 'a'.repeat(64);
    const admitted = admittedFixture('signup');
    expect(
      writeReceipt('signup', offlineHash, {
        origin: 'offline',
        offlineMode: 'queued',
        text: JSON.stringify({
          schemaId: admitted.artifact.schemaId,
          schemaVersion: admitted.artifact.schemaVersion,
          reportHash: offlineHash,
          status: 'PASS',
          rules: [],
          diagnostics: [],
        }),
        recordedAt: '2026-09-12T10:00:00.000Z',
        recordId: offlineHash.slice(0, 8),
      }),
    ).toBe(true);
    const deliveredKey = `axiom.example.web.delivered.signup.${offlineHash}`;
    window.localStorage.setItem(deliveredKey, '1');
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${offlineHash}`);
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-strict-fallback',
    });
    try {
      render(
        <StrictMode>
          <App />
        </StrictMode>,
      );
      await waitFor(() => expect(document.querySelector('section[data-receipt]')).not.toBeNull());
      bridge.sync();
      await flushAutosaveTimer();

      expect(window.localStorage.getItem(deliveredKey)).toBe('1');
      expect(held).toHaveLength(0);
    } finally {
      bridge.disconnect();
    }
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
