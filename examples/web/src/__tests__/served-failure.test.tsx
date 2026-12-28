// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FIXTURES, readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { chromeFor } from '../host-copy';
import {
  captureServedSignature,
  loadAccessMatrix,
  loadPrincipals,
  loadRecord,
  loadRecords,
  loadServedRecord,
  reportServed,
  submitServed,
} from '../served';
import { clearHostState, openFixture, openSettings } from './open-fixture';
import { stalledBodyResponse } from './response';
import { markServed, servedSignup } from './served-api';

/**
 * Server-owned loads that fail are reported, not painted as a successful answer.
 *
 * A served record, the principal list and the record list are three different questions to the
 * same process. Each failure has to be able to say so and offer a retry, otherwise a server fault
 * looks like an empty account and a reader cannot tell which fact is missing.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.querySelector('meta[name="axiom-api"]')?.remove();
  clearHostState();
});

function signupRecord(): Readonly<Record<string, unknown>> {
  const source = FIXTURES.find((fixture) => fixture.name === 'signup');
  if (source === undefined) throw new Error('no signup fixture');
  const vector = readVector(source.vector, 'signup/vector.json');
  const artifact = readArtifact(source.artifact, 'signup/artifact.json');
  return {
    values: vector.input.values,
    context: {},
    env: vector.env,
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_write',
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

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

interface Answers {
  principals: () => Response;
  records: () => Response;
  detail?: () => Response | Promise<Response>;
}

/** The served API with the list and detail answers the case controls. */
function stubApi(answers: Answers): void {
  const record = signupRecord();
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/session')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true })));
      }
      if (url.endsWith('/principals')) return Promise.resolve(answers.principals());
      if (url.endsWith('/fixtures/signup')) {
        return Promise.resolve(new Response(JSON.stringify(record)));
      }
      if (url.endsWith('/records')) return Promise.resolve(answers.records());
      if (url.endsWith('/records/rec-1') && answers.detail !== undefined) {
        return Promise.resolve(answers.detail());
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }),
  );
}

/** A transport that answers the demo session and holds every other answer until aborted. */
function stallingFetch(requestSignals: (AbortSignal | undefined)[]): ReturnType<typeof vi.fn> {
  return vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    requestSignals.push(signal);
    if (requestUrl(input).endsWith('/session')) {
      return Promise.resolve(new Response(JSON.stringify({ principal: 'default' })));
    }
    return new Promise<Response>((_resolve, reject) => {
      if (signal === undefined) return;
      if (signal.aborted) {
        reject(new DOMException('the request was aborted', 'AbortError'));
        return;
      }
      signal.addEventListener(
        'abort',
        () => reject(new DOMException('the request was aborted', 'AbortError')),
        { once: true },
      );
    });
  });
}

/** A transport that answers the demo session and stalls every other response body until aborted. */
function stallingBodyFetch(requestSignals: (AbortSignal | undefined)[]): ReturnType<typeof vi.fn> {
  return vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    requestSignals.push(signal);
    if (requestUrl(input).endsWith('/session')) {
      return Promise.resolve(new Response(JSON.stringify({ principal: 'default' })));
    }
    return Promise.resolve(stalledBodyResponse(signal));
  });
}

/** Reaches the same deadline branch through a short platform timer. */
function shortDeadline(): void {
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));
}

describe('a served request that stalls', () => {
  const cases: readonly {
    readonly name: string;
    readonly run: () => Promise<unknown>;
    readonly expected: unknown;
  }[] = [
    {
      name: 'a served record load',
      run: () => loadServedRecord('signup', 'default'),
      expected: { kind: 'failed', detail: 'the server could not be reached' },
    },
    {
      name: 'a submission',
      run: () => submitServed('signup', {}, 'default'),
      expected: { kind: 'failed', detail: 'the submission did not reach the server' },
    },
    {
      name: 'a signature capture',
      run: () => captureServedSignature('signup', {}, 'default'),
      expected: { kind: 'failed', detail: chromeFor('en').signatureUnreachable },
    },
    {
      name: 'a principal list load',
      run: () => loadPrincipals(),
      expected: { kind: 'failed', detail: 'The principal list could not be reached' },
    },
    {
      name: 'a record list load',
      run: () => loadRecords('default'),
      expected: { kind: 'failed', detail: 'The record list could not be reached' },
    },
    {
      name: 'a record detail load',
      run: () => loadRecord('rec-1', 'default'),
      expected: undefined,
    },
    {
      name: 'an access matrix load',
      run: () => loadAccessMatrix('signup', 'default'),
      expected: undefined,
    },
    {
      name: 'a report request',
      run: () => reportServed('signup', {}, 'default'),
      expected: { kind: 'failed', detail: 'the report request did not reach the server' },
    },
  ];

  it.each(cases)(
    '$name settles through its existing outcome when the deadline passes',
    async ({ run, expected }) => {
      markServed();
      const requestSignals: (AbortSignal | undefined)[] = [];
      vi.stubGlobal('fetch', stallingFetch(requestSignals));
      shortDeadline();

      await expect(run()).resolves.toEqual(expected);
      expect(requestSignals.length).toBeGreaterThan(0);
      for (const signal of requestSignals) expect(signal).toBeInstanceOf(AbortSignal);
    },
  );

  it.each(cases)(
    '$name reports transport failure when the deadline aborts a stalled response body',
    async ({ run, expected }) => {
      markServed();
      const requestSignals: (AbortSignal | undefined)[] = [];
      vi.stubGlobal('fetch', stallingBodyFetch(requestSignals));
      shortDeadline();

      await expect(run()).resolves.toEqual(expected);
      expect(requestSignals.length).toBeGreaterThan(0);
      for (const signal of requestSignals) expect(signal).toBeInstanceOf(AbortSignal);
    },
  );

  it('gives each request its own fifteen second deadline signal', async () => {
    markServed();
    const requestSignals: (AbortSignal | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((_input: RequestInfo | URL, init?: RequestInit) => {
        requestSignals.push(init?.signal ?? undefined);
        return Promise.resolve(new Response(JSON.stringify({ principals: [] })));
      }),
    );
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((milliseconds) => realTimeout(milliseconds));

    await loadPrincipals();
    await loadPrincipals();

    expect(timeout.mock.calls).toEqual([[15_000], [15_000]]);
    expect(requestSignals).toHaveLength(2);
    expect(requestSignals[0]).toBeInstanceOf(AbortSignal);
    expect(requestSignals[1]).toBeInstanceOf(AbortSignal);
    expect(requestSignals[0]).not.toBe(requestSignals[1]);
  });
});

describe('server-owned list failures', () => {
  const cases: readonly {
    readonly name: string;
    readonly load: () => Promise<{ readonly kind: string }>;
    readonly answer: () => Response | Promise<Response>;
    readonly session?: () => Response;
    readonly expectedDetail: string;
  }[] = [
    {
      name: 'principal network failure',
      load: loadPrincipals,
      answer: () => Promise.reject(new Error('offline')),
      expectedDetail: 'The principal list could not be reached',
    },
    {
      name: 'principal parse failure',
      load: loadPrincipals,
      answer: () => new Response('not json'),
      expectedDetail: 'The server sent no principal list',
    },
    {
      name: 'invalid principal member',
      load: loadPrincipals,
      answer: () => new Response(JSON.stringify({ principals: ['default', 42] })),
      expectedDetail: 'The server sent an invalid principal list',
    },
    {
      name: 'record network failure',
      load: () => loadRecords('default'),
      answer: () => Promise.reject(new Error('offline')),
      expectedDetail: 'The record list could not be reached',
    },
    {
      name: 'record parse failure',
      load: () => loadRecords('default'),
      answer: () => new Response('not json'),
      expectedDetail: 'The server sent no record list',
    },
    {
      name: 'invalid record member',
      load: () => loadRecords('default'),
      answer: () => new Response(JSON.stringify({ records: [{}] })),
      expectedDetail: 'The server sent an invalid record list',
    },
    {
      name: 'record session refusal',
      load: () => loadRecords('default'),
      session: () => new Response(null, { status: 403 }),
      answer: () => new Response(JSON.stringify({ records: [] })),
      expectedDetail: 'The demo session was refused',
    },
  ];

  it.each(cases)(
    '$name returns its distinct failed outcome',
    async ({ load, answer, session, expectedDetail }) => {
      markServed();
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>((input: RequestInfo | URL) => {
          if (requestUrl(input).endsWith('/session')) {
            return Promise.resolve(session?.() ?? new Response(JSON.stringify({ ok: true })));
          }
          return Promise.resolve(answer());
        }),
      );

      const outcome = await load();

      expect(outcome).toEqual({ kind: 'failed', detail: expectedDetail });
    },
  );
});

describe('a served record that cannot be loaded', () => {
  it.each([
    ['the API rejects', () => Promise.reject(new Error('connection refused'))],
    ['the API has no fixture route', () => Promise.resolve(new Response(null, { status: 404 }))],
    ['the API answers malformed JSON', () => Promise.resolve(new Response('not json'))],
    [
      'the API answers an invalid decision',
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              values: {},
              env: { tier: 'elsewhere' },
              overlay: { accessVersion: 0, rules: [] },
            }),
          ),
        ),
    ],
  ])('%s', async (_name, answer) => {
    markServed();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(answer));

    render(<App />);
    openFixture('signup');

    const failure = await screen.findByText('The form could not be opened');
    expect(failure.closest('[data-served="failed"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-render-tree]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();

    // A server outage is not a dead end: the same fixture opens from the bundled seed offline.
    fireEvent.click(screen.getByRole('button', { name: 'Open the bundled record offline' }));
    await waitFor(() => expect(document.querySelectorAll('[data-render-tree]')).toHaveLength(1));
    expect(document.querySelector('main[data-offline="true"]')).not.toBeNull();
  });

  it.each([
    { name: 'failed reload', malformed: false },
    { name: 'malformed record', malformed: true },
  ])('keeps a $name localized without painting raw diagnostics', async ({ malformed }) => {
    markServed();
    const record = signupRecord();
    let fixtureReads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url = requestUrl(input);
        if (url.endsWith('/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.endsWith('/principals')) {
          return Promise.resolve(
            new Response(JSON.stringify({ principals: ['default', 'auditor'] })),
          );
        }
        if (url.endsWith('/fixtures/signup')) {
          fixtureReads += 1;
          if (fixtureReads === 1) return Promise.resolve(new Response(JSON.stringify(record)));
          return Promise.resolve(
            malformed
              ? new Response(JSON.stringify({ ...record, values: { f_full_name: 42 } }))
              : new Response(null, { status: 503 }),
          );
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      }),
    );

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    const chrome = chromeFor('es');
    fireEvent.change(screen.getByLabelText(chrome.principal), { target: { value: 'auditor' } });

    const title = await screen.findByText(
      malformed ? chrome.recordMismatchTitle : chrome.loadFailedTitle,
    );
    const failure = title.closest('[data-served="failed"]');
    const detail = malformed ? '$.values.f_full_name' : 'the server answered 503';
    expect(failure).not.toBeNull();
    expect(failure?.textContent).toContain(
      malformed ? chrome.recordMismatchHint : chrome.loadFailedHint,
    );
    // The reader sees the localized sentence; the transport detail stays identifiable for the
    // developer debugging the served arm, which is what stops this repair from deleting it.
    expect(failure?.textContent).not.toContain(detail);
    expect(failure?.getAttribute('data-failure-detail')).toContain(detail);
  });
});

describe('the served record list', () => {
  it('reports the fault with a retry instead of an empty account', async () => {
    markServed();
    let records: () => Response = () => new Response(null, { status: 503 });
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => records(),
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    const chrome = chromeFor('es');
    const recordsTab = chrome.tabs['records'];
    if (recordsTab === undefined) throw new Error('no localized records tab');
    fireEvent.click(screen.getByRole('tab', { name: recordsTab }));

    const failure = await waitFor(() => {
      const element = document.querySelector('[data-records-failure]');
      if (element === null) throw new Error('the record list reported no failure');
      return element;
    });
    expect(failure.getAttribute('role')).toBe('alert');
    expect(failure.textContent).toContain(chrome.recordsFailed);
    expect(failure.textContent).not.toContain('The server answered 503 for the record list');
    expect(failure.getAttribute('data-failure-detail')).toBe(
      'The server answered 503 for the record list',
    );
    expect(screen.queryByText(/No records yet/u)).toBeNull();

    records = () => new Response(JSON.stringify({ records: [] }));
    fireEvent.click(screen.getByRole('button', { name: chrome.retry }));

    await screen.findByText(/No records yet/u);
    expect(document.querySelector('[data-records-failure]')).toBeNull();
  });

  it('keeps the report view in the URL when a stored record opens and the width changes', async () => {
    markServed();
    const summary = {
      id: 'rec-1',
      fixture: 'signup',
      principal: 'default',
      submittedAt: '2026-09-12T10:00:00.000Z',
      status: 'PASS',
      reportHash: 'hash-1',
      behaviorHash: 'behavior-1',
    };
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => new Response(JSON.stringify({ records: [summary] })),
      detail: () => new Response(JSON.stringify({ record: { ...summary, report: '{}' } })),
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Records' }));
    fireEvent.click(await screen.findByRole('button', { name: /hash-1/u }));
    await waitFor(() => expect(document.querySelector('[data-report-view]')).not.toBeNull());

    expect(new URLSearchParams(window.location.search).get('tab')).toBe('report');
    const narrow = document.querySelector('[data-width-option="narrow"]');
    if (!(narrow instanceof HTMLElement)) throw new Error('the page painted no width control');
    fireEvent.click(narrow);
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('report');
  });

  it('ignores a record detail that arrives after the reader leaves the records view', async () => {
    markServed();
    const summary = {
      id: 'rec-1',
      fixture: 'signup',
      principal: 'default',
      submittedAt: '2026-09-12T10:00:00.000Z',
      status: 'PASS',
      reportHash: 'hash-1',
      behaviorHash: 'behavior-1',
    };
    const detail = Promise.withResolvers<Response>();
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => new Response(JSON.stringify({ records: [summary] })),
      detail: () => detail.promise,
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Records' }));
    fireEvent.click(await screen.findByRole('button', { name: /hash-1/u }));
    fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
    await screen.findByRole('heading', { name: 'Compiled schema' });

    await act(async () => {
      detail.resolve(new Response(JSON.stringify({ record: { ...summary, report: '{}' } })));
      await detail.promise;
    });

    expect(screen.getByRole('heading', { name: 'Compiled schema' })).toBeDefined();
    expect(document.querySelector('[data-report-view]')).toBeNull();
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('schema');
  });
});

describe('a principal list that cannot be loaded', () => {
  it('reports the fault beside the picker and recovers on retry', async () => {
    markServed();
    let principals: () => Response = () => new Response(null, { status: 500 });
    stubApi({
      principals: () => principals(),
      records: () => new Response(JSON.stringify({ records: [] })),
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    const chrome = chromeFor('es');

    const failure = await waitFor(() => {
      const element = document.querySelector('[data-principals-failure]');
      if (element === null) throw new Error('the principal list reported no failure');
      return element;
    });
    expect(failure.getAttribute('role')).toBe('alert');
    expect(failure.textContent).toContain(chrome.principalsFailed);
    expect(failure.textContent).not.toContain('The server answered 500 for the principal list');
    expect(failure.getAttribute('data-failure-detail')).toBe(
      'The server answered 500 for the principal list',
    );
    expect(screen.getByRole('button', { name: chrome.retry })).toBeDefined();

    principals = () => new Response(JSON.stringify({ principals: ['default', 'auditor'] }));
    fireEvent.click(screen.getByRole('button', { name: chrome.retry }));

    await waitFor(() => {
      const select = document.getElementById('principal-select');
      if (!(select instanceof HTMLSelectElement)) throw new Error('no principal picker');
      expect([...select.options].map((option) => option.value)).toEqual(['default', 'auditor']);
    });
    expect(document.querySelector('[data-principals-failure]')).toBeNull();
  });

  it('states a static build as no server, not as a fault', () => {
    render(<App />);
    openFixture('signup');

    expect(document.querySelector('[data-principals-failure]')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Records' }));
    expect(document.querySelector('[data-records-failure]')).toBeNull();
    expect(screen.getByText(/Offline: this device evaluates the record/u)).toBeDefined();
  });
});

describe('a submission the server refused', () => {
  it('reads the refusal in the language the reader switched to', async () => {
    markServed();
    servedSignup(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            refused: { reason: 'write_forbidden', fieldId: 'f_budget', by: 'server' },
          }),
          { status: 403 },
        ),
      ),
    );

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const alert = await waitFor(() => {
      const node = document.getElementById('submission-error');
      if (node === null) throw new Error('the page stated no submission failure');
      return node;
    });
    // A refusal is a fact the reader can act on, so it is a sentence rather than a diagnostic:
    // no wire text travels beside it.
    expect(alert.textContent).toBe(chromeFor('en').submitRefused);
    expect(alert.getAttribute('data-failure-detail')).toBeNull();

    // The state says what happened, not what to say about it, so the sentence follows the
    // language the reader switched to instead of freezing the one it was painted in. The two
    // sentences differ, which is what makes the assertion below a proof of the derivation.
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    expect(chromeFor('es').submitRefused).not.toBe(chromeFor('en').submitRefused);
    expect(document.getElementById('submission-error')?.textContent).toBe(
      chromeFor('es').submitRefused,
    );
  });
});
