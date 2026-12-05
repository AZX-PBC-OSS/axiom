// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FIXTURES, readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { chromeFor } from '../host-copy';
import { loadPrincipals, loadRecords } from '../served';
import { clearHostState, openFixture, openSettings } from './open-fixture';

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
  document.querySelector('meta[name="axiom-api"]')?.remove();
  clearHostState();
});

function serveApi(): void {
  const marker = document.createElement('meta');
  marker.setAttribute('name', 'axiom-api');
  marker.setAttribute('content', '/api');
  document.head.append(marker);
}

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

describe('server-owned list failures', () => {
  const cases: readonly {
    readonly name: string;
    readonly load: () => Promise<{ readonly kind: string }>;
    readonly answer: () => Response | Promise<Response>;
    readonly session?: () => Response;
  }[] = [
    {
      name: 'principal network failure',
      load: loadPrincipals,
      answer: () => Promise.reject(new Error('offline')),
    },
    {
      name: 'principal parse failure',
      load: loadPrincipals,
      answer: () => new Response('not json'),
    },
    {
      name: 'invalid principal member',
      load: loadPrincipals,
      answer: () => new Response(JSON.stringify({ principals: ['default', 42] })),
    },
    {
      name: 'record network failure',
      load: () => loadRecords('default'),
      answer: () => Promise.reject(new Error('offline')),
    },
    {
      name: 'record parse failure',
      load: () => loadRecords('default'),
      answer: () => new Response('not json'),
    },
    {
      name: 'invalid record member',
      load: () => loadRecords('default'),
      answer: () => new Response(JSON.stringify({ records: [{}] })),
    },
    {
      name: 'record session refusal',
      load: () => loadRecords('default'),
      session: () => new Response(null, { status: 403 }),
      answer: () => new Response(JSON.stringify({ records: [] })),
    },
  ];

  it.each(cases)('$name returns a failed outcome', async ({ load, answer, session }) => {
    serveApi();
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

    expect(outcome.kind).toBe('failed');
  });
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
    serveApi();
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
});

describe('the served record list', () => {
  it('reports the fault with a retry instead of an empty account', async () => {
    serveApi();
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
    expect(failure.textContent).toContain('The server answered 503 for the record list');
    expect(screen.queryByText(/No records yet/u)).toBeNull();

    records = () => new Response(JSON.stringify({ records: [] }));
    fireEvent.click(screen.getByRole('button', { name: chrome.retry }));

    await screen.findByText(/No records yet/u);
    expect(document.querySelector('[data-records-failure]')).toBeNull();
  });

  it('keeps the report view in the URL when a stored record opens and the width changes', async () => {
    serveApi();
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
    serveApi();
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
    serveApi();
    let principals: () => Response = () => new Response(null, { status: 500 });
    stubApi({
      principals: () => principals(),
      records: () => new Response(JSON.stringify({ records: [] })),
    });

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    openSettings();

    const failure = await waitFor(() => {
      const element = document.querySelector('[data-principals-failure]');
      if (element === null) throw new Error('the principal list reported no failure');
      return element;
    });
    expect(failure.getAttribute('role')).toBe('alert');
    expect(failure.textContent).toContain('The principal list could not be read.');
    expect(failure.textContent).toContain('The server answered 500 for the principal list');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined();

    principals = () => new Response(JSON.stringify({ principals: ['default', 'auditor'] }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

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
