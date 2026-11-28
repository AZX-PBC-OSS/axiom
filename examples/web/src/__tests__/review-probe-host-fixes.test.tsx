// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormCopyContext, formCopy } from '@azx-pbc/axiom-web';
import { FIXTURES, readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import { App } from '../App';
import { CapabilitiesPanel } from '../capabilities';
import { clearDraft, readDraft, writeReceipt } from '../draft';
import { chromeFor } from '../host-copy';
import type { SubmissionQueue } from '../offline/queue';
import { connectReceipts, forgetOfflineSubmission } from '../offline/receipt';
import { mountStatusLine } from '../offline/status';
import type { QueuedSubmission } from '../offline/types';
import { openFixture, openSettings } from './open-fixture';

/**
 * Regression proofs for the Web reference host pre-release findings:
 * - H2: switching principal via the selector enqueues offline receipts under the switched principal;
 * - M1: unavailable IndexedDB queue never stamps `data-offline-mode="queued"` or promises auto-send;
 * - M3: refused `writeDraft` never causes the queue to substitute the fixture seed for edited answers;
 * - M4: CapabilitiesPanel formats money without `Intl` and respects the active locale.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearDraft('signup');
  forgetOfflineSubmission('signup');
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  document.querySelector('meta[name="axiom-api"]')?.remove();
  document.querySelector('[data-offline-status]')?.remove();
  document.getElementById('axiom-offline-status-style')?.remove();
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('dir');
});

function setApiBase(base = '/api'): void {
  document.querySelector('meta[name="axiom-api"]')?.remove();
  const marker = document.createElement('meta');
  marker.setAttribute('name', 'axiom-api');
  marker.setAttribute('content', base);
  document.head.append(marker);
}

function signupRecord(): {
  readonly values: Readonly<Record<string, unknown>>;
  readonly context: Readonly<Record<string, unknown>>;
  readonly env: Readonly<Record<string, unknown>>;
  readonly overlay: Readonly<Record<string, unknown>>;
  readonly redacted: readonly string[];
  readonly withheld: readonly unknown[];
} {
  const source = FIXTURES.find((fixture) => fixture.name === 'signup');
  if (source === undefined) throw new Error('no signup fixture');
  const vector = readVector(source.vector, 'signup/vector.json');
  const artifact = readArtifact(source.artifact, 'signup');
  return {
    values: vector.input.values,
    context: {},
    env: { ...vector.env, tier: 'client' },
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: artifact.fields.map((field) => ({
        kind: 'exact',
        match: field.fieldId,
        access: 'read_write',
      })),
    },
    redacted: [],
    withheld: [],
  };
}

function recordingQueue(): {
  readonly queue: SubmissionQueue;
  readonly held: QueuedSubmission[];
} {
  const held: QueuedSubmission[] = [];
  const queue: SubmissionQueue = {
    start: () => Promise.resolve(),
    enqueue: (entry) => {
      held.push(entry);
      return Promise.resolve(entry);
    },
    online: () => Promise.resolve(),
    offline: () => undefined,
    flush: () => Promise.resolve(),
    discard: () => Promise.resolve(false),
    discardQuarantined: () => Promise.resolve(0),
    snapshot: () => ({
      online: false,
      pending: held.length,
      failed: 0,
      unreadable: 0,
      flushing: undefined,
      entries: [...held],
      quarantined: [],
    }),
  };
  return { queue, held };
}

function stubServedFetch(options: { readonly failSubmissions: boolean }): void {
  const record = signupRecord();
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/session')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true })));
      }
      if (url.endsWith('/api/principals')) {
        return Promise.resolve(
          new Response(JSON.stringify({ principals: ['default', 'auditor'] })),
        );
      }
      if (url.includes('/submissions') && options.failSubmissions) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return Promise.resolve(new Response(JSON.stringify(record)));
    }),
  );
}

describe('H2: switched principal flows to queued offline submissions', () => {
  it('enqueues under the switched principal rather than default after selecting a new principal', async () => {
    setApiBase('/api');
    stubServedFetch({ failSubmissions: true });
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-principal-1',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');

      openSettings();
      const principalSelect = await waitFor(() => {
        const select = document.getElementById('principal-select');
        if (!(select instanceof HTMLSelectElement) || select.options.length < 2) {
          throw new Error('principal options not loaded yet');
        }
        return select;
      });
      fireEvent.change(principalSelect, { target: { value: 'auditor' } });

      // Wait for the switched principal's record to settle.
      await screen.findAllByText('Budget');
      expect(new URLSearchParams(window.location.search).get('principal')).toBe('auditor');

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
        expect(receipt).not.toBeNull();
        expect(receipt?.getAttribute('data-receipt-principal')).toBe('auditor');
        expect(held).toHaveLength(1);
      });
      expect(held[0]?.principal).toBe('auditor');
      expect(held[0]?.principal).not.toBe('default');
    } finally {
      bridge.disconnect();
    }
  });
});

describe('M1: honest local-only receipt when IndexedDB queue is unavailable', () => {
  it('does not stamp data-offline-mode="queued" or promise auto-send when data-queue is unavailable', async () => {
    setApiBase('/api');
    stubServedFetch({ failSubmissions: true });
    const statusLine = mountStatusLine();
    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'unavailable',
      queue: 'unavailable',
    });

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(document.querySelector('section[data-receipt]')).not.toBeNull();
    });
    const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
    const outcome = document.querySelector<HTMLElement>('[data-receipt-outcome]');
    expect(receipt?.getAttribute('data-offline-mode')).toBe('local-only');
    expect(receipt?.getAttribute('data-offline-mode')).not.toBe('queued');
    expect(outcome?.textContent).toBe(chromeFor('en').receiptLocalOnly);
    expect(outcome?.textContent).not.toBe(chromeFor('en').receiptDeferred);
  });

  it('switches an already-painted receipt off queued mode when data-queue transitions to unavailable', async () => {
    setApiBase('/api');
    stubServedFetch({ failSubmissions: true });
    const statusLine = mountStatusLine();
    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'ready',
      queue: 'pending',
    });

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => {
      expect(
        document.querySelector('section[data-receipt]')?.getAttribute('data-offline-mode'),
      ).toBe('queued');
    });

    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'unavailable',
      queue: 'unavailable',
    });

    await waitFor(() => {
      const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
      expect(receipt?.getAttribute('data-offline-mode')).toBe('local-only');
      expect(document.querySelector('[data-receipt-outcome]')?.textContent).toBe(
        chromeFor('en').receiptLocalOnly,
      );
    });
  });
});

describe('M3: refused writeDraft never causes the queue to substitute the fixture seed', () => {
  it('queues the edited in-memory answers when localStorage refuses writeDraft', async () => {
    setApiBase('/api');
    stubServedFetch({ failSubmissions: true });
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

      const nameInput = screen.getByLabelText(/Full name/u);
      fireEvent.change(nameInput, { target: { value: 'Edited Offline Applicant' } });
      fireEvent.blur(nameInput);

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        expect(held).toHaveLength(1);
      });
      // Browser draft storage rejected the write, yet the queue carries the edited answer.
      expect(readDraft('signup')).toBeUndefined();
      expect(held[0]?.values['f_full_name']).toBe('Edited Offline Applicant');
      const seedName = signupRecord().values['f_full_name'];
      expect(held[0]?.values['f_full_name']).not.toBe(seedName);
    } finally {
      setItemSpy.mockRestore();
      bridge.disconnect();
    }
  });

  it('preserves data-draft-persisted="false" and principal across a page reload', async () => {
    const receiptHash = 'deadbeef00000000000000000000000000000000000000000000000000000001';
    const stored = writeReceipt('signup', receiptHash, {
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
    });
    expect(stored).toBe(true);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${receiptHash}`);

    render(<App />);
    await waitFor(() => {
      const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
      expect(receipt).not.toBeNull();
      expect(receipt?.getAttribute('data-draft-persisted')).toBe('false');
      expect(receipt?.getAttribute('data-receipt-principal')).toBe('auditor');
    });
  });
});

describe('M4: CapabilitiesPanel formats money without Intl and respects the active locale', () => {
  it('formats amounts via @azx-pbc/axiom-web copy display without calling Intl.NumberFormat', () => {
    const originalNumberFormat = Intl.NumberFormat;
    const poisoned = vi.fn(() => {
      throw new Error('CapabilitiesPanel must not consult Intl.NumberFormat');
    });
    Object.defineProperty(Intl, 'NumberFormat', {
      configurable: true,
      writable: true,
      value: poisoned,
    });
    try {
      const { rerender } = render(
        <FormCopyContext.Provider value={formCopy('de')}>
          <CapabilitiesPanel />
        </FormCopyContext.Provider>,
      );
      expect(document.querySelector('[data-demo-result="money-list"]')?.textContent).toContain(
        '165,50\u00A0$',
      );
      expect(document.querySelector('[data-demo-total]')?.textContent).toBe('465,00\u00A0$');

      rerender(
        <FormCopyContext.Provider value={formCopy('en')}>
          <CapabilitiesPanel />
        </FormCopyContext.Provider>,
      );
      expect(document.querySelector('[data-demo-result="money-list"]')?.textContent).toContain(
        '$165.50',
      );
      expect(document.querySelector('[data-demo-total]')?.textContent).toBe('$465.00');
      expect(poisoned).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Intl, 'NumberFormat', {
        configurable: true,
        writable: true,
        value: originalNumberFormat,
      });
    }
  });

  it('preserves exact precision for amounts past 2^53 without Number.parseInt truncation', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <CapabilitiesPanel />
      </FormCopyContext.Provider>,
    );
    const input = screen.getByLabelText('Add an amount');
    fireEvent.change(input, { target: { value: '9007199254740993.12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    const listItems = [...document.querySelectorAll('.demo__money li span')].map(
      (node) => node.textContent,
    );
    expect(listItems).toContain('$9,007,199,254,740,993.12');
    // Total = 120.00 + 45.50 + 9007199254740993.12 = 9007199254741158.62
    expect(document.querySelector('[data-demo-result="money-list"]')?.textContent).toContain(
      '$9,007,199,254,741,158.62',
    );
  });
});
