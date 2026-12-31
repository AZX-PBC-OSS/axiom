// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FIXTURES, readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { chromeFor } from '../host-copy';
import type { HostChrome } from '../host-copy';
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
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('dir');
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
  records: (signal: AbortSignal | undefined) => Response | Promise<Response>;
  detail?: (id: string, signal: AbortSignal | undefined) => Response | Promise<Response>;
  access?: (signal: AbortSignal | undefined) => Response | Promise<Response>;
}

/** The served API with the list and detail answers the case controls. */
function stubApi(answers: Answers): void {
  const record = signupRecord();
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const signal = init?.signal ?? undefined;
      if (url.endsWith('/session')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true })));
      }
      if (url.endsWith('/principals')) return Promise.resolve(answers.principals());
      if (url.endsWith('/fixtures/signup')) {
        return Promise.resolve(new Response(JSON.stringify(record)));
      }
      if (url.endsWith('/fixtures/signup/access') && answers.access !== undefined) {
        return Promise.resolve(answers.access(signal));
      }
      if (url.endsWith('/records')) return Promise.resolve(answers.records(signal));
      if (url.includes('/records/') && answers.detail !== undefined) {
        const id = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
        return Promise.resolve(answers.detail(id, signal));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }),
  );
}

/** The record summary every new failure case lists under the records tab. */
function storedSummary(id = 'rec-1', reportHash = 'hash-1') {
  return {
    id,
    fixture: 'signup',
    principal: 'default',
    submittedAt: '2026-09-12T10:00:00.000Z',
    status: 'PASS',
    reportHash,
    behaviorHash: 'behavior-1',
  };
}

/** Boots the served signup workspace on an API whose answers the case supplies. */
async function bootServed(answers: Answers): Promise<void> {
  markServed();
  stubApi(answers);
  render(<App />);
  openFixture('signup');
  await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
}

type FailureTarget = 'access' | 'records' | 'record-detail';

function failureAnswers(target: FailureTarget, answer: () => Response): Answers {
  const summary = storedSummary();
  const principals = () => new Response(JSON.stringify({ principals: ['default'] }));
  switch (target) {
    case 'access':
      return {
        principals,
        records: () => new Response(JSON.stringify({ records: [] })),
        access: answer,
      };
    case 'records':
      return { principals, records: answer };
    case 'record-detail':
      return {
        principals,
        records: () => new Response(JSON.stringify({ records: [summary] })),
        detail: answer,
      };
  }
}

function failureAlertSelector(target: FailureTarget): string {
  switch (target) {
    case 'access':
      return '[data-access-failure]';
    case 'records':
      return '[data-records-failure]';
    case 'record-detail':
      return '[data-record-detail-failure]';
  }
}

function failureHeadingId(target: FailureTarget): string {
  return target === 'access' ? 'access-title' : 'records-title';
}

function failureCopyOf(target: FailureTarget, chrome: HostChrome): string {
  switch (target) {
    case 'access':
      return chrome.accessUnavailable;
    case 'records':
      return chrome.recordsFailed;
    case 'record-detail':
      return chrome.recordDetailUnavailable;
  }
}

async function revealFailureAlert(target: FailureTarget, locale: string): Promise<HTMLElement> {
  const chrome = chromeFor(locale);
  openSettings();
  fireEvent.click(screen.getByRole('button', { name: locale }));
  const tabKey = target === 'access' ? 'access' : 'records';
  const tab = chrome.tabs[tabKey];
  if (tab === undefined) throw new Error(`no localized ${tabKey} tab`);
  fireEvent.click(screen.getByRole('tab', { name: tab }));
  if (target === 'record-detail') {
    fireEvent.click(await screen.findByRole('button', { name: /hash-1/u }));
  }
  const selector = failureAlertSelector(target);
  return await waitFor(() => {
    const element = document.querySelector(selector);
    if (!(element instanceof HTMLElement)) throw new Error(`no failure alert for ${target}`);
    return element;
  });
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
      run: () => submitServed('signup', {}, 'client-1', 1, 'default'),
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
      expected: { kind: 'failed', cause: 'unavailable', detail: 'The record could not be read' },
    },
    {
      name: 'an access matrix load',
      run: () => loadAccessMatrix('signup', 'default'),
      expected: {
        kind: 'failed',
        cause: 'unavailable',
        detail: 'The access answer could not be read',
      },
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

describe('a served record with a malformed handoff', () => {
  const base = signupRecord();
  const cases: readonly {
    readonly name: string;
    readonly payload: Record<string, unknown>;
  }[] = [
    { name: 'a missing redacted list', payload: { ...base, redacted: undefined } },
    { name: 'a non-array redacted list', payload: { ...base, redacted: 'f_full_name' } },
    {
      name: 'a malformed redacted entry',
      payload: { ...base, redacted: [{ fieldId: 'f_full_name' }, { reason: 'no field id' }] },
    },
    { name: 'a missing withheld list', payload: { ...base, withheld: undefined } },
    { name: 'a non-array withheld list', payload: { ...base, withheld: { fieldId: 'f_budget' } } },
    {
      name: 'a malformed withheld entry',
      payload: {
        ...base,
        withheld: [{ fieldId: 'f_budget', reason: 'masked' }, { fieldId: 'f_budget' }],
      },
    },
  ];

  it.each(cases)('$name fails the load instead of dropping markers', async ({ payload }) => {
    markServed();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        if (requestUrl(input).endsWith('/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        return Promise.resolve(new Response(JSON.stringify(payload)));
      }),
    );

    await expect(loadServedRecord('signup', 'default')).resolves.toEqual({
      kind: 'failed',
      detail: 'the server sent an invalid record decision',
    });
  });

  it('surfaces every entry of a valid handoff intact', async () => {
    markServed();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        if (requestUrl(input).endsWith('/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...base,
              redacted: [{ fieldId: 'f_full_name' }],
              withheld: [{ fieldId: 'f_budget', reason: 'masked' }],
            }),
          ),
        );
      }),
    );

    await expect(loadServedRecord('signup', 'default')).resolves.toEqual({
      kind: 'served',
      record: expect.objectContaining({
        redacted: ['f_full_name'],
        withheld: [{ fieldId: 'f_budget', reason: 'masked' }],
      }),
    });
  });
});

describe('a request cancelled at the session boundary', () => {
  const loaders: readonly {
    readonly name: string;
    readonly load: (signal: AbortSignal) => Promise<unknown>;
    readonly pendingSession: unknown;
    readonly afterSession: unknown;
  }[] = [
    {
      name: 'record list',
      load: (signal) => loadRecords('default', signal),
      pendingSession: { kind: 'failed', detail: 'The record list could not be reached' },
      afterSession: { kind: 'failed', detail: 'The record list could not be reached' },
    },
    {
      name: 'record detail',
      load: (signal) => loadRecord('rec-1', 'default', signal),
      pendingSession: {
        kind: 'failed',
        cause: 'unavailable',
        detail: 'The demo session could not be established for the record read',
      },
      afterSession: {
        kind: 'failed',
        cause: 'unavailable',
        detail: 'The record could not be read',
      },
    },
    {
      name: 'access matrix',
      load: (signal) => loadAccessMatrix('signup', 'default', signal),
      pendingSession: {
        kind: 'failed',
        cause: 'unavailable',
        detail: 'The demo session could not be established for the access answer',
      },
      afterSession: {
        kind: 'failed',
        cause: 'unavailable',
        detail: 'The access answer could not be read',
      },
    },
  ];

  it.each(loaders)(
    '$name cancellation while the session is pending requests only the session and fails',
    async ({ load, pendingSession }) => {
      markServed();
      const session = Promise.withResolvers<Response>();
      const requests: string[] = [];
      let sessionSignal: AbortSignal | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
          const url = requestUrl(input);
          requests.push(url);
          if (!url.endsWith('/session')) {
            return Promise.resolve(new Response(null, { status: 500 }));
          }
          const signal = init?.signal ?? undefined;
          sessionSignal = signal;
          signal?.addEventListener(
            'abort',
            () => {
              session.reject(new DOMException('the request was aborted', 'AbortError'));
            },
            { once: true },
          );
          return session.promise;
        }),
      );
      const controller = new AbortController();
      const outcome = load(controller.signal);
      controller.abort();

      await expect(outcome).resolves.toEqual(pendingSession);
      await Promise.resolve();
      expect(sessionSignal?.aborted).toBe(true);
      expect(requests).toEqual(['/api/session']);
    },
  );

  it.each(loaders)(
    '$name cancellation at the session answer boundary fails without a follow-up request',
    async ({ load, afterSession }) => {
      markServed();
      const session = Promise.withResolvers<Response>();
      const requests: string[] = [];
      let sessionSignal: AbortSignal | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
          const url = requestUrl(input);
          requests.push(url);
          if (!url.endsWith('/session')) {
            return Promise.resolve(new Response(null, { status: 500 }));
          }
          sessionSignal = init?.signal ?? undefined;
          return session.promise;
        }),
      );
      const controller = new AbortController();
      const outcome = load(controller.signal);
      controller.abort();
      session.resolve(new Response(JSON.stringify({ ok: true })));

      await expect(outcome).resolves.toEqual(afterSession);
      await Promise.resolve();
      expect(sessionSignal?.aborted).toBe(true);
      expect(requests).toEqual(['/api/session']);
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
    expect(screen.getByRole('heading', { level: 1, name: 'Sign-up' })).toBeDefined();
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
    expect(screen.getByRole('heading', { level: 1, name: 'Registro' })).toBeDefined();
    expect(document.getElementById('main-content')?.getAttribute('lang')).toBe('es');
    expect(failure?.textContent).toContain(
      malformed ? chrome.recordMismatchHint : chrome.loadFailedHint,
    );
    // The reader sees the localized sentence; the transport detail stays identifiable for the
    // developer debugging the served arm, which is what stops this repair from deleting it.
    expect(failure?.textContent).not.toContain(detail);
    expect(failure?.getAttribute('data-failure-detail')).toContain(detail);
  });

  it('localizes the loading frame heading while the record reloads in another locale', async () => {
    markServed();
    const record = signupRecord();
    const reload = Promise.withResolvers<Response>();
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
          return Promise.resolve(
            fixtureReads === 1 ? new Response(JSON.stringify(record)) : reload.promise,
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

    const loading = await waitFor(() => {
      const element = document.querySelector('[data-served="loading"]');
      if (element === null) throw new Error('the reload painted no loading frame');
      return element;
    });
    expect(loading.textContent).toContain(chrome.loadingRecord);
    expect(screen.getByRole('heading', { level: 1, name: 'Registro' })).toBeDefined();
    expect(loading.closest('main')?.getAttribute('lang')).toBe('es');

    reload.resolve(new Response(JSON.stringify(record)));
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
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

  it('cancels the record list request when the reader leaves the records view', async () => {
    markServed();
    const records = Promise.withResolvers<Response>();
    let recordsSignal: AbortSignal | undefined;
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: (signal) => {
        recordsSignal = signal;
        return records.promise;
      },
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Records' }));
    await waitFor(() => expect(recordsSignal).toBeDefined());
    fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
    await screen.findByRole('heading', { name: 'Compiled schema' });
    const cancelledOnLeaving = recordsSignal?.aborted;

    await act(async () => {
      records.resolve(new Response(JSON.stringify({ records: [] })));
      await records.promise;
    });

    expect(cancelledOnLeaving).toBe(true);
    expect(screen.getByRole('heading', { name: 'Compiled schema' })).toBeDefined();
    expect(document.querySelector('[data-records-view]')).toBeNull();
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
    let detailSignal: AbortSignal | undefined;
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => new Response(JSON.stringify({ records: [summary] })),
      detail: (_id, signal) => {
        detailSignal = signal;
        return detail.promise;
      },
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Records' }));
    fireEvent.click(await screen.findByRole('button', { name: /hash-1/u }));
    await waitFor(() => expect(detailSignal).toBeDefined());
    fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
    await screen.findByRole('heading', { name: 'Compiled schema' });
    const cancelledOnLeaving = detailSignal?.aborted;

    await act(async () => {
      detail.resolve(new Response(JSON.stringify({ record: { ...summary, report: '{}' } })));
      await detail.promise;
    });

    expect(cancelledOnLeaving).toBe(true);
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
    expect(document.querySelector('[data-record-detail-failure]')).toBeNull();
    expect(screen.getByText(/Offline: this device evaluates the record/u)).toBeDefined();

    fireEvent.click(screen.getByRole('tab', { name: 'Access' }));
    expect(document.querySelector('[data-access-failure]')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/This is a static build/u)).toBeDefined();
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

describe('record detail and access failure reporting', () => {
  it('returns static for loadRecord and loadAccessMatrix when no API base is mounted', async () => {
    await expect(loadRecord('rec-1', 'default')).resolves.toEqual({ kind: 'static' });
    await expect(loadAccessMatrix('signup', 'default')).resolves.toEqual({ kind: 'static' });
  });

  it.each([
    {
      name: 'record 404 is classified as missing',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => new Response(null, { status: 404 }),
      cause: 'missing',
    },
    {
      name: 'record 401 is classified as refused',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => new Response(null, { status: 401 }),
      cause: 'refused',
    },
    {
      name: 'record 403 is classified as refused',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => new Response(null, { status: 403 }),
      cause: 'refused',
    },
    {
      name: 'record network failure is classified as unavailable',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => Promise.reject(new Error('offline')),
      cause: 'unavailable',
    },
    {
      name: 'record transient session failure is classified as unavailable',
      load: () => loadRecord('rec-1', 'default'),
      session: () => new Response(null, { status: 503 }),
      answer: () => new Response(JSON.stringify({ record: {} })),
      cause: 'unavailable',
    },
    {
      name: 'record session refusal is classified as refused',
      load: () => loadRecord('rec-1', 'default'),
      session: () => new Response(null, { status: 403 }),
      answer: () => new Response(JSON.stringify({ record: {} })),
      cause: 'refused',
    },
    {
      name: 'record 503 is classified as unavailable',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => new Response(null, { status: 503 }),
      cause: 'unavailable',
    },
    {
      name: 'record malformed JSON is classified as malformed',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => new Response('not json'),
      cause: 'malformed',
    },
    {
      name: 'record missing record payload is classified as malformed',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => new Response(JSON.stringify({})),
      cause: 'malformed',
    },
    {
      name: 'record invalid summary entry is classified as malformed',
      load: () => loadRecord('rec-1', 'default'),
      answer: () => new Response(JSON.stringify({ record: { id: 'rec-1', report: '{}' } })),
      cause: 'malformed',
    },
    {
      name: 'access 401 is classified as refused',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () => new Response(null, { status: 401 }),
      cause: 'refused',
    },
    {
      name: 'access 403 is classified as refused',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () => new Response(null, { status: 403 }),
      cause: 'refused',
    },
    {
      name: 'access network failure is classified as unavailable',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () => Promise.reject(new Error('offline')),
      cause: 'unavailable',
    },
    {
      name: 'access transient session failure is classified as unavailable',
      load: () => loadAccessMatrix('signup', 'default'),
      session: () => new Response(null, { status: 503 }),
      answer: () => new Response(JSON.stringify({})),
      cause: 'unavailable',
    },
    {
      name: 'access session refusal is classified as refused',
      load: () => loadAccessMatrix('signup', 'default'),
      session: () => new Response(null, { status: 403 }),
      answer: () => new Response(JSON.stringify({})),
      cause: 'refused',
    },
    {
      name: 'access 404 is classified as unavailable',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () => new Response(null, { status: 404 }),
      cause: 'unavailable',
    },
    {
      name: 'access 503 is classified as unavailable',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () => new Response(null, { status: 503 }),
      cause: 'unavailable',
    },
    {
      name: 'access response with unknown access token fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () =>
        new Response(
          JSON.stringify({
            principal: 'default',
            fields: [
              {
                fieldId: 'f_email',
                access: 'owner',
                readable: true,
                writable: true,
                present: true,
              },
            ],
            projection: { values: {}, redacted: [], withheld: [] },
          }),
        ),
      cause: 'malformed',
    },
    {
      name: 'access response missing fields fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () =>
        new Response(
          JSON.stringify({
            principal: 'default',
            projection: { values: {}, redacted: [], withheld: [] },
          }),
        ),
      cause: 'malformed',
    },
    {
      name: 'access response with malformed field entry fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () =>
        new Response(
          JSON.stringify({
            principal: 'default',
            fields: [
              {
                fieldId: 'f_email',
                access: 'read_write',
                readable: 'yes',
                writable: true,
                present: true,
              },
            ],
            projection: { values: {}, redacted: [], withheld: [] },
          }),
        ),
      cause: 'malformed',
    },
    {
      name: 'access response missing projection values fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () =>
        new Response(
          JSON.stringify({
            principal: 'default',
            fields: [],
            projection: { redacted: [], withheld: [] },
          }),
        ),
      cause: 'malformed',
    },
    {
      name: 'access malformed JSON fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () => new Response('not json'),
      cause: 'malformed',
    },
    {
      name: 'access response missing principal fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () =>
        new Response(
          JSON.stringify({ fields: [], projection: { values: {}, redacted: [], withheld: [] } }),
        ),
      cause: 'malformed',
    },
    {
      name: 'access response with malformed redacted entry fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () =>
        new Response(
          JSON.stringify({
            principal: 'default',
            fields: [],
            projection: { values: {}, redacted: [{}], withheld: [] },
          }),
        ),
      cause: 'malformed',
    },
    {
      name: 'access response with malformed withheld entry fails closed as malformed',
      load: () => loadAccessMatrix('signup', 'default'),
      answer: () =>
        new Response(
          JSON.stringify({
            principal: 'default',
            fields: [],
            projection: { values: {}, redacted: [], withheld: [{ fieldId: 'f_x', reason: 7 }] },
          }),
        ),
      cause: 'malformed',
    },
  ])('$name', async ({ load, answer, session, cause }) => {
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

    expect(outcome).toEqual({
      kind: 'failed',
      cause,
      detail: expect.stringMatching(/\S/u),
    });
  });

  it('loads a well-formed record detail and access matrix', async () => {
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
    const fields = [
      {
        fieldId: 'f_email',
        access: 'read_write',
        readable: true,
        writable: true,
        present: true,
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url = requestUrl(input);
        if (url.endsWith('/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.includes('/access')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                principal: 'default',
                fields,
                projection: {
                  values: { f_email: 'a@example.com' },
                  redacted: [{ fieldId: 'f_secret' }],
                  withheld: [{ fieldId: 'f_hidden', reason: 'masked' }],
                },
              }),
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ record: { ...summary, report: '{}' } })),
        );
      }),
    );

    await expect(loadRecord('rec-1', 'default')).resolves.toEqual({
      kind: 'loaded',
      record: { ...summary, report: '{}' },
    });
    await expect(loadAccessMatrix('signup', 'default')).resolves.toEqual({
      kind: 'loaded',
      matrix: {
        principal: 'default',
        fields,
        values: { f_email: 'a@example.com' },
        redacted: ['f_secret'],
        withheld: [{ fieldId: 'f_hidden', reason: 'masked' }],
      },
    });
  });

  it('reports a localized record-detail outage with diagnostic detail and retry recovery', async () => {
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
    let detail: () => Response = () => new Response(null, { status: 503 });
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => new Response(JSON.stringify({ records: [summary] })),
      detail: () => detail(),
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
    fireEvent.click(await screen.findByRole('button', { name: /hash-1/u }));

    const alert = await screen.findByRole('alert');
    expect(alert.querySelector('p')?.textContent).toBe(chrome.recordDetailUnavailable);
    const failureDetail = alert.getAttribute('data-failure-detail');
    expect(failureDetail).toEqual(expect.stringMatching(/\S/u));
    expect(alert.textContent).not.toContain('That record could not be read by this principal.');
    if (failureDetail !== null) expect(alert.textContent).not.toContain(failureDetail);

    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'fr' }));
    const french = chromeFor('fr');
    expect(screen.getByRole('alert').querySelector('p')?.textContent).toBe(
      french.recordDetailUnavailable,
    );

    detail = () => new Response(JSON.stringify({ record: { ...summary, report: '{}' } }));
    fireEvent.click(screen.getByRole('button', { name: french.retry }));

    await waitFor(() => expect(document.querySelector('[data-report-view]')).not.toBeNull());
  });

  it('ignores a superseded record-detail failure', async () => {
    markServed();
    const summary = (id: string, reportHash: string) => ({
      id,
      fixture: 'signup',
      principal: 'default',
      submittedAt: '2026-09-12T10:00:00.000Z',
      status: 'PASS',
      reportHash,
      behaviorHash: 'behavior-1',
    });
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () =>
        new Response(
          JSON.stringify({ records: [summary('rec-1', 'hash-1'), summary('rec-2', 'hash-2')] }),
        ),
      detail: (id) => (id === 'rec-1' ? first.promise : second.promise),
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Records' }));
    fireEvent.click(await screen.findByRole('button', { name: /hash-1/u }));
    fireEvent.click(screen.getByRole('button', { name: /hash-2/u }));

    await act(async () => {
      second.resolve(new Response(null, { status: 404 }));
      await second.promise;
    });
    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('data-failure-detail')).toBe(
      'The server holds no such record for this principal',
    );
    expect(alert.querySelector('p')?.textContent).toBe(chromeFor('en').recordDetailMissing);

    await act(async () => {
      first.resolve(new Response(null, { status: 503 }));
      await first.promise;
    });
    expect(screen.getByRole('alert').getAttribute('data-failure-detail')).toBe(
      'The server holds no such record for this principal',
    );
    expect(screen.getByRole('alert').querySelector('p')?.textContent).toBe(
      chromeFor('en').recordDetailMissing,
    );
  });

  it('reports a localized access refusal with diagnostic detail and retry recovery', async () => {
    markServed();
    let access: () => Response = () => new Response(null, { status: 403 });
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => new Response(JSON.stringify({ records: [] })),
      access: () => access(),
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    const chrome = chromeFor('es');
    const accessTab = chrome.tabs['access'];
    if (accessTab === undefined) throw new Error('no localized access tab');
    fireEvent.click(screen.getByRole('tab', { name: accessTab }));

    const alert = await screen.findByRole('alert');
    expect(alert.querySelector('p')?.textContent).toBe(chrome.accessRefused);
    const failureDetail = alert.getAttribute('data-failure-detail');
    expect(failureDetail).toEqual(expect.stringMatching(/\S/u));
    expect(alert.textContent).not.toContain(
      'The server did not answer. Check the connection, then ask again.',
    );
    if (failureDetail !== null) expect(alert.textContent).not.toContain(failureDetail);

    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'fr' }));
    const french = chromeFor('fr');
    expect(screen.getByRole('alert').querySelector('p')?.textContent).toBe(french.accessRefused);

    access = () =>
      new Response(
        JSON.stringify({
          principal: 'default',
          fields: [
            {
              fieldId: 'f_email',
              access: 'read_write',
              readable: true,
              writable: true,
              present: true,
            },
          ],
          projection: { values: { f_email: 'a@example.com' }, redacted: [], withheld: [] },
        }),
      );
    fireEvent.click(screen.getByRole('button', { name: french.retry }));

    await waitFor(() => expect(document.querySelector('[data-access-matrix]')).not.toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ignores a superseded access answer when the principal changes in flight', async () => {
    markServed();
    const pending = Promise.withResolvers<Response>();
    let accessReads = 0;
    let firstAccessSignal: AbortSignal | undefined;
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default', 'auditor'] })),
      records: () => new Response(JSON.stringify({ records: [] })),
      access: (signal) => {
        accessReads += 1;
        if (accessReads === 1) firstAccessSignal = signal;
        return accessReads === 1
          ? pending.promise
          : new Response(
              JSON.stringify({
                principal: 'auditor',
                fields: [
                  {
                    fieldId: 'f_email',
                    access: 'read_write',
                    readable: true,
                    writable: true,
                    present: true,
                  },
                ],
                projection: {
                  values: { f_email: 'auditor@example.com' },
                  redacted: [],
                  withheld: [],
                },
              }),
            );
      },
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Access' }));
    await screen.findByText(/Reading the server/u);
    await waitFor(() => expect(accessReads).toBe(1));
    const select = document.getElementById('access-principal');
    if (!(select instanceof HTMLSelectElement)) throw new Error('no access principal picker');
    fireEvent.change(select, { target: { value: 'auditor' } });

    await waitFor(() => expect(document.querySelector('[data-access-matrix]')).not.toBeNull());
    const cancelledOnPrincipalChange = firstAccessSignal?.aborted;
    await act(async () => {
      pending.resolve(new Response(null, { status: 403 }));
      await pending.promise;
    });
    expect(cancelledOnPrincipalChange).toBe(true);
    expect(document.querySelector('[data-access-matrix] caption')?.textContent).toContain(
      'auditor',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('localized failure presentation and retry focus', () => {
  const alertCases: readonly {
    readonly target: FailureTarget;
    readonly locale: 'es' | 'ar';
    readonly dir: 'ltr' | 'rtl';
  }[] = [
    { target: 'access', locale: 'es', dir: 'ltr' },
    { target: 'records', locale: 'es', dir: 'ltr' },
    { target: 'record-detail', locale: 'es', dir: 'ltr' },
    { target: 'access', locale: 'ar', dir: 'rtl' },
    { target: 'records', locale: 'ar', dir: 'rtl' },
    { target: 'record-detail', locale: 'ar', dir: 'rtl' },
  ];

  it.each(alertCases)(
    'scopes the $target $locale alert copy to its language and direction',
    async ({ target, locale, dir }) => {
      await bootServed(failureAnswers(target, () => new Response(null, { status: 503 })));
      const alert = await revealFailureAlert(target, locale);
      const chrome = chromeFor(locale);

      expect(alert.getAttribute('role')).toBe('alert');
      expect(alert.getAttribute('lang')).toBe(locale);
      expect(alert.getAttribute('dir')).toBe(dir);
      expect(alert.querySelector('p')?.textContent).toBe(failureCopyOf(target, chrome));

      const heading = document.getElementById(failureHeadingId(target));
      if (heading === null) throw new Error(`no heading for ${target}`);
      expect(heading.getAttribute('lang')).toBeNull();
      expect(heading.closest('[lang]')?.getAttribute('lang')).not.toBe(locale);
    },
  );

  type PresentationCopyKey =
    | 'recordDetailMissing'
    | 'recordDetailRefused'
    | 'recordDetailUnavailable'
    | 'recordDetailMalformed'
    | 'accessRefused'
    | 'accessUnavailable'
    | 'accessMalformed';

  const presentationCases: readonly {
    readonly target: 'record-detail' | 'access';
    readonly name: string;
    readonly answer: () => Response;
    readonly copyKey: PresentationCopyKey;
  }[] = [
    {
      target: 'record-detail',
      name: 'record detail missing',
      answer: () => new Response(null, { status: 404 }),
      copyKey: 'recordDetailMissing',
    },
    {
      target: 'record-detail',
      name: 'record detail refused',
      answer: () => new Response(null, { status: 403 }),
      copyKey: 'recordDetailRefused',
    },
    {
      target: 'record-detail',
      name: 'record detail unavailable',
      answer: () => new Response(null, { status: 503 }),
      copyKey: 'recordDetailUnavailable',
    },
    {
      target: 'record-detail',
      name: 'record detail malformed',
      answer: () => new Response(JSON.stringify({ record: { id: 'rec-1' } })),
      copyKey: 'recordDetailMalformed',
    },
    {
      target: 'access',
      name: 'access refused',
      answer: () => new Response(null, { status: 403 }),
      copyKey: 'accessRefused',
    },
    {
      target: 'access',
      name: 'access unavailable',
      answer: () => new Response(null, { status: 503 }),
      copyKey: 'accessUnavailable',
    },
    {
      target: 'access',
      name: 'access malformed',
      answer: () =>
        new Response(
          JSON.stringify({
            principal: 'default',
            projection: { values: {}, redacted: [], withheld: [] },
          }),
        ),
      copyKey: 'accessMalformed',
    },
  ];

  const detailCopyKeys = [
    'recordDetailMissing',
    'recordDetailRefused',
    'recordDetailUnavailable',
    'recordDetailMalformed',
  ] as const;
  const accessCopyKeys = ['accessRefused', 'accessUnavailable', 'accessMalformed'] as const;

  it.each(presentationCases)(
    '$name renders its own localized cause copy with an unpainted diagnostic',
    async ({ target, answer, copyKey }) => {
      await bootServed(failureAnswers(target, answer));
      const alert = await revealFailureAlert(target, 'es');
      const chrome = chromeFor('es');
      const paragraph = alert.querySelector('p')?.textContent;
      const siblings =
        target === 'record-detail'
          ? detailCopyKeys.filter((key) => key !== copyKey)
          : accessCopyKeys.filter((key) => key !== copyKey);

      expect(paragraph).toBe(chrome[copyKey]);
      for (const key of siblings) expect(paragraph).not.toBe(chrome[key]);

      const detail = alert.getAttribute('data-failure-detail');
      if (detail === null) throw new Error('the alert carried no diagnostic detail');
      expect(detail.trim()).not.toBe('');
      expect(alert.textContent).not.toContain(detail);
    },
  );

  it('keeps focus through access retry pending and failure, then focuses the loaded matrix heading', async () => {
    markServed();
    const repeat = Promise.withResolvers<Response>();
    const recovery = Promise.withResolvers<Response>();
    let accessReads = 0;
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => new Response(JSON.stringify({ records: [] })),
      access: () => {
        accessReads += 1;
        if (accessReads === 1) return new Response(null, { status: 503 });
        if (accessReads === 2) return repeat.promise;
        return recovery.promise;
      },
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    const chrome = chromeFor('es');
    const accessTab = chrome.tabs['access'];
    if (accessTab === undefined) throw new Error('no localized access tab');
    fireEvent.click(screen.getByRole('tab', { name: accessTab }));
    const alert = await waitFor(() => {
      const element = document.querySelector('[data-access-failure]');
      if (!(element instanceof HTMLElement)) throw new Error('no access failure alert');
      return element;
    });
    const retry = alert.querySelector('[data-access-retry]');
    if (!(retry instanceof HTMLButtonElement)) throw new Error('no access retry button');

    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(alert);
    expect(document.activeElement).not.toBe(document.body);
    expect(retry.disabled).toBe(true);
    const pending = document.querySelector('[data-access-pending]');
    expect(pending?.getAttribute('role')).toBe('status');
    expect(pending?.textContent).toBe(chrome.retrying);

    await act(async () => {
      repeat.resolve(new Response(null, { status: 503 }));
      await repeat.promise;
    });
    await waitFor(() => expect(retry.disabled).toBe(false));
    expect(document.querySelector('[data-access-failure]')).toBe(alert);
    expect(document.querySelector('[data-access-pending]')?.textContent).toBe('');
    expect(document.activeElement).toBe(alert);
    expect(alert.querySelector('p')?.textContent).toBe(chrome.accessUnavailable);

    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(alert);
    expect(retry.disabled).toBe(true);
    await act(async () => {
      recovery.resolve(
        new Response(
          JSON.stringify({
            principal: 'default',
            fields: [
              {
                fieldId: 'f_email',
                access: 'read_write',
                readable: true,
                writable: true,
                present: true,
              },
            ],
            projection: { values: { f_email: 'a@example.com' }, redacted: [], withheld: [] },
          }),
        ),
      );
      await recovery.promise;
    });

    await waitFor(() => expect(document.querySelector('[data-access-matrix]')).not.toBeNull());
    expect(document.querySelector('[data-access-failure]')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.getElementById('access-title'));
  });

  it('keeps focus through record-detail retry pending and failure, then focuses the report heading', async () => {
    markServed();
    const summary = storedSummary();
    const repeat = Promise.withResolvers<Response>();
    const recovery = Promise.withResolvers<Response>();
    let detailReads = 0;
    stubApi({
      principals: () => new Response(JSON.stringify({ principals: ['default'] })),
      records: () => new Response(JSON.stringify({ records: [summary] })),
      detail: () => {
        detailReads += 1;
        if (detailReads === 1) return new Response(null, { status: 503 });
        if (detailReads === 2) return repeat.promise;
        return recovery.promise;
      },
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
    fireEvent.click(await screen.findByRole('button', { name: /hash-1/u }));
    const alert = await waitFor(() => {
      const element = document.querySelector('[data-record-detail-failure]');
      if (!(element instanceof HTMLElement)) throw new Error('no record-detail failure alert');
      return element;
    });
    const retry = alert.querySelector('[data-record-detail-retry]');
    if (!(retry instanceof HTMLButtonElement)) throw new Error('no record-detail retry button');

    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(alert);
    expect(document.activeElement).not.toBe(document.body);
    expect(retry.disabled).toBe(true);
    const pending = document.querySelector('[data-record-detail-pending]');
    expect(pending?.getAttribute('role')).toBe('status');
    expect(pending?.textContent).toBe(chrome.retrying);

    await act(async () => {
      repeat.resolve(new Response(null, { status: 503 }));
      await repeat.promise;
    });
    await waitFor(() => expect(retry.disabled).toBe(false));
    expect(document.querySelector('[data-record-detail-failure]')).toBe(alert);
    expect(document.querySelector('[data-record-detail-pending]')?.textContent).toBe('');
    expect(document.activeElement).toBe(alert);

    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(alert);
    expect(retry.disabled).toBe(true);
    await act(async () => {
      recovery.resolve(new Response(JSON.stringify({ record: { ...summary, report: '{}' } })));
      await recovery.promise;
    });

    await waitFor(() => expect(document.querySelector('[data-report-view]')).not.toBeNull());
    expect(document.querySelector('[data-record-detail-failure]')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.getElementById('report-view-title'));
  });

  it('keeps focus on the record row while its detail request is in flight and after it fails', async () => {
    markServed();
    const summary = storedSummary();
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
    const row = await screen.findByRole('button', { name: /hash-1/u });
    row.focus();
    fireEvent.click(row);

    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(row);

    await act(async () => {
      detail.resolve(new Response(null, { status: 503 }));
      await detail.promise;
    });
    await waitFor(() =>
      expect(document.querySelector('[data-record-detail-failure]')).not.toBeNull(),
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(row);
  });
});
