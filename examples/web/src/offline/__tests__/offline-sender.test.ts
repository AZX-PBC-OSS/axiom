import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openQueueBackend } from '../idb';
import { CLAIM_LEASE_MS } from '../queue';
import { stalledBodyResponse } from '../../__tests__/response';
import { sendQueuedSubmission } from '../sender';
import { QUEUED_SUBMISSION_VERSION } from '../types';
import type { QueuedSubmission } from '../types';

/**
 * A record with a signature cannot be posted with a signature the server never took. The flush
 * asks the signer first, on the connection that has just returned, and posts the capture with the
 * record; a record without a signature makes no such request.
 *
 * Every request in the flush names the session for the record's own principal. The sender never
 * reads, and never relies on, the tab's ambient cookie: a queue entry minted under one principal
 * must not become another tab's write when its flush finally leaves.
 */

function entry(overrides: Partial<QueuedSubmission> = {}): QueuedSubmission {
  return {
    payloadVersion: QUEUED_SUBMISSION_VERSION,
    clientId: 'client-1',
    fixture: 'request-info',
    schemaId: 's_request_info',
    artifactVersion: 1,
    principal: 'default',
    values: { f_response_ref: 'resp-4411' },
    signatureFieldId: 'f_signature',
    reportHash: 'hash',
    reportText: '{}',
    queuedAt: '2026-09-12T10:00:00.000Z',
    status: 'queued',
    attempts: 0,
    nextAttemptAt: null,
    claimToken: null,
    claimedAt: null,
    failure: null,
    ...overrides,
  };
}

function inputUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const signature = { id: 'sig_captured_1', status: 'SIGNED', dataHash: 'abc' };
const report = '{"reportHash":"def"}';

interface Seen {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

function recordRequest(seen: Seen[], input: RequestInfo | URL, init?: RequestInit): void {
  const headers = new Headers(init?.headers);
  seen.push({
    url: inputUrl(input),
    authorization: headers.get('authorization'),
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  });
}

function stubServer(handler: (seen: readonly Seen[]) => Response): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation((input, init) => {
      recordRequest(seen, input, init);
      return Promise.resolve(handler(seen));
    }),
  );
  return seen;
}

const session = (principal: string): Response =>
  new Response(JSON.stringify({ principal, token: `token-${principal}` }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

function delayedResponse(
  delayMs: number,
  signal: AbortSignal | undefined,
  build: () => Response,
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const abort = (): void => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException('the request was aborted', 'AbortError'),
      );
    };
    if (signal?.aborted) {
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new DOMException('the request was aborted', 'AbortError'),
      );
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve(build());
    }, delayMs);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('flushing a queued record', () => {
  it("posts the row's client id, fixture, artifact version and values", async () => {
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) return session('default');
      return new Response(JSON.stringify({ report }));
    });
    const outcome = await sendQueuedSubmission(
      '/api',
      entry({
        clientId: 'client-shared-7',
        fixture: 'signup',
        artifactVersion: 3,
        values: { f_email: 'a@example.com' },
        signatureFieldId: null,
      }),
    );
    expect(outcome).toEqual({ kind: 'accepted', report });
    const posted = seen.at(-1);
    expect(posted?.body).toEqual({
      clientId: 'client-shared-7',
      fixture: 'signup',
      artifactVersion: 3,
      values: { f_email: 'a@example.com' },
    });
  });

  it('accepts a replayed answer that carries duplicate: true', async () => {
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) return session('default');
      return new Response(JSON.stringify({ report, duplicate: true }));
    });
    const outcome = await sendQueuedSubmission(
      '/api',
      entry({ clientId: 'client-replayed', signatureFieldId: null }),
    );
    expect(outcome).toEqual({ kind: 'accepted', report });
    const posted = seen.at(-1);
    expect(posted?.body).toMatchObject({ clientId: 'client-replayed' });
  });

  it.each(['client_id_conflict', 'client_id_payload_conflict'])(
    'treats a 409 %s as a terminal refusal without retrying the queue request',
    async (reason) => {
      const seen = stubServer((requests) => {
        const url = requests.at(-1)?.url ?? '';
        if (url.endsWith('/session')) return session('default');
        return new Response(JSON.stringify({ refused: { reason, by: 'server' } }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        });
      });
      const outcome = await sendQueuedSubmission('/api', entry({ signatureFieldId: null }));
      expect(outcome).toEqual({
        kind: 'refused',
        reason: 'The server refused this submission. One of the answers was not accepted.',
        detail: { status: 409, reason },
      });
      expect(seen.filter((request) => request.url.endsWith('/queue/submissions'))).toHaveLength(1);
    },
  );

  it('takes a fresh signature before presenting a record that carries one', async () => {
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) return session('default');
      if (url.endsWith('/signature')) return new Response(JSON.stringify({ signature }));
      if (url.endsWith('/queue/submissions')) return new Response(JSON.stringify({ report }));
      return new Response('{}', { status: 404 });
    });
    const outcome = await sendQueuedSubmission('/api', entry());
    expect(outcome).toEqual({ kind: 'accepted', report });
    expect(seen.map((request) => request.url)).toEqual([
      '/api/session',
      '/api/fixtures/request-info/signature',
      '/api/queue/submissions',
    ]);
    const posted = seen.at(-1);
    if (posted === undefined) throw new Error('the queue request was not posted');
    const body = posted.body as { values?: { f_signature?: unknown } };
    expect(body.values?.f_signature).toEqual(signature);
  });

  it("names the session for the record's own principal on every request", async () => {
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) return session('auditor');
      if (url.endsWith('/signature')) return new Response(JSON.stringify({ signature }));
      return new Response(JSON.stringify({ report }));
    });
    const outcome = await sendQueuedSubmission(
      '/api',
      entry({ principal: 'auditor', signatureFieldId: null }),
    );
    expect(outcome.kind).toBe('accepted');

    const [opened, sent] = seen;
    expect(opened?.body).toEqual({ principal: 'auditor', mode: 'bearer' });
    expect(sent?.authorization).toBe('Bearer token-auditor');
  });

  it('carries the bearer session into the signature request', async () => {
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) return session('withheld');
      if (url.endsWith('/signature')) return new Response(JSON.stringify({ signature }));
      return new Response(JSON.stringify({ report }));
    });
    await sendQueuedSubmission('/api', { ...entry(), principal: 'withheld' });

    for (const request of seen.slice(1)) {
      expect(request.authorization).toBe('Bearer token-withheld');
    }
  });

  it('does not ask for a signature when the artifact declares none', async () => {
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) return session('default');
      return new Response(JSON.stringify({ report }));
    });
    const outcome = await sendQueuedSubmission('/api', entry({ signatureFieldId: null }));
    expect(outcome.kind).toBe('accepted');
    expect(seen.map((request) => request.url)).toEqual(['/api/session', '/api/queue/submissions']);
  });

  it('refuses the record without posting a signature or submission when the session is refused', async () => {
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) {
        return new Response(
          JSON.stringify({ refused: { reason: 'unknown_principal', by: 'server' } }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/signature')) return new Response(JSON.stringify({ signature }));
      return new Response(JSON.stringify({ report }));
    });
    const outcome = await sendQueuedSubmission('/api', entry({ principal: 'retired' }));
    expect(outcome).toEqual({
      kind: 'refused',
      reason: 'The server refused this submission. One of the answers was not accepted.',
      detail: { status: 400, reason: 'unknown_principal' },
    });
    expect(seen.map((request) => request.url)).toEqual(['/api/session']);
  });

  it('refuses the record when the signer refuses the capture', async () => {
    const refusal = { reason: 'signature_value_mismatch', fieldId: 'f_signature' };
    const seen = stubServer((requests) => {
      const url = requests.at(-1)?.url ?? '';
      if (url.endsWith('/session')) return session('default');
      return new Response(JSON.stringify({ refused: refusal }), { status: 409 });
    });
    const outcome = await sendQueuedSubmission('/api', entry());
    expect(outcome).toEqual({
      kind: 'refused',
      reason: 'The server refused this submission. One of the answers was not accepted.',
      detail: { status: 409, reason: 'signature_value_mismatch', fieldId: 'f_signature' },
    });
    if (outcome.kind !== 'refused') throw new Error('the refusal was not reported');
    // The stable code and field stay beside the sentence as structured detail, so an operator
    // can repair the record without the reader's copy naming engine vocabulary.
    expect(outcome.detail.reason).toBe('signature_value_mismatch');
    expect(outcome.detail.fieldId).toBe('f_signature');
    expect(outcome.reason).not.toContain(outcome.detail.reason ?? '');
    expect(seen.some((request) => request.url.endsWith('/queue/submissions'))).toBe(false);
  });

  it('retries a signer that cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation(() => Promise.reject(new Error('offline'))),
    );
    const outcome = await sendQueuedSubmission('/api', entry());
    expect(outcome.kind).toBe('retry');
  });

  it.each([408, 429, 503])(
    'retries a session the server answered %i with, and sends nothing for the record',
    async (status) => {
      const seen = stubServer(() => new Response('{}', { status }));
      const outcome = await sendQueuedSubmission('/api', entry());
      expect(outcome).toEqual({
        kind: 'retry',
        reason: 'The server could not be reached. The submission will be retried.',
      });
      expect(seen.map((request) => request.url)).toEqual(['/api/session']);
    },
  );

  it('retries a session answer that carries no bearer token', async () => {
    const seen = stubServer(
      () =>
        new Response(JSON.stringify({ principal: 'default' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const outcome = await sendQueuedSubmission('/api', entry());
    expect(outcome.kind).toBe('retry');
    expect(seen.map((request) => request.url)).toEqual(['/api/session']);
  });

  it('keeps a completed malformed queue answer terminal instead of retrying it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input) => {
        if (inputUrl(input).endsWith('/session')) return Promise.resolve(session('default'));
        return Promise.resolve(new Response('not json'));
      }),
    );

    const outcome = await sendQueuedSubmission('/api', entry({ signatureFieldId: null }));
    expect(outcome).toEqual({
      kind: 'refused',
      reason: 'The server answered without a sealed report.',
      detail: { status: 200 },
    });
  });

  it('retries when the queue response body fails before JSON completes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input) => {
        if (inputUrl(input).endsWith('/session')) return Promise.resolve(session('default'));
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new TypeError('connection reset'));
          },
        });
        return Promise.resolve(new Response(body));
      }),
    );

    const outcome = await sendQueuedSubmission('/api', entry({ signatureFieldId: null }));
    expect(outcome).toEqual({
      kind: 'retry',
      reason: "The server's response was interrupted. It will be retried.",
    });
  });

  it('retries when the deadline aborts a stalled signer response body', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input, init) => {
        const url = inputUrl(input);
        seen.push(url);
        if (url.endsWith('/session')) return Promise.resolve(session('default'));
        return Promise.resolve(stalledBodyResponse(init?.signal ?? undefined));
      }),
    );
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

    const outcome = await sendQueuedSubmission('/api', entry());
    expect(outcome).toEqual({
      kind: 'retry',
      reason: "The signer's response was interrupted. The submission will be retried.",
    });
    expect(seen).toEqual(['/api/session', '/api/fixtures/request-info/signature']);
  });

  it('retries when the deadline aborts a stalled queue submission response body', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input, init) => {
        const url = inputUrl(input);
        seen.push(url);
        if (url.endsWith('/session')) return Promise.resolve(session('default'));
        return Promise.resolve(stalledBodyResponse(init?.signal ?? undefined));
      }),
    );
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

    const outcome = await sendQueuedSubmission('/api', entry({ signatureFieldId: null }));
    expect(outcome.kind).toBe('retry');
    expect(seen).toEqual(['/api/session', '/api/queue/submissions']);
  });

  it.each([
    { name: 'signer', endpoint: '/signature', build: () => entry() },
    {
      name: 'queue',
      endpoint: '/queue/submissions',
      build: () => entry({ signatureFieldId: null }),
    },
  ])(
    'keeps a $name refusal terminal when its refusal body stalls past the deadline',
    async ({ endpoint, build }) => {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>().mockImplementation((input, init) => {
          const url = inputUrl(input);
          if (url.endsWith('/session')) return Promise.resolve(session('default'));
          if (url.endsWith(endpoint)) {
            return Promise.resolve(stalledBodyResponse(init?.signal ?? undefined, 403));
          }
          return Promise.resolve(new Response('{}', { status: 404 }));
        }),
      );
      const realTimeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

      const outcome = await sendQueuedSubmission('/api', build());
      expect(outcome).toEqual({
        kind: 'refused',
        reason: 'The server refused this submission. One of the answers was not accepted.',
        detail: { status: 403 },
      });
    },
  );

  it.each([
    {
      name: 'signer',
      endpoint: '/signature',
      build: () => entry(),
      reason: 'The signer is busy or unavailable. The submission will be retried.',
    },
    {
      name: 'queue',
      endpoint: '/queue/submissions',
      build: () => entry({ signatureFieldId: null }),
      reason: 'The server is busy or unavailable. The submission will be retried.',
    },
  ])(
    'releases an unread retriable response body when the $name answers 503',
    async ({ endpoint, build, reason }) => {
      const cancelled = Promise.withResolvers<void>();
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>().mockImplementation((input) => {
          const url = inputUrl(input);
          if (url.endsWith('/session')) return Promise.resolve(session('default'));
          if (url.endsWith(endpoint)) {
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{}'));
              },
              cancel() {
                cancelled.resolve();
              },
            });
            return Promise.resolve(new Response(body, { status: 503 }));
          }
          return Promise.resolve(new Response('{}', { status: 404 }));
        }),
      );

      const outcome = await sendQueuedSubmission('/api', build());
      expect(outcome).toEqual({ kind: 'retry', reason });
      await cancelled.promise;
    },
  );

  it('does not let another claimant reclaim a slow sequential flush while it is still working', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      vi.setSystemTime(new Date('2026-09-12T10:00:00.000Z'));
      vi.stubGlobal('indexedDB', new IDBFactory());
      const backend = await openQueueBackend();
      if (backend === undefined) throw new Error('the test queue backend did not open');

      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const controller = new AbortController();
        setTimeout(() => {
          controller.abort(
            new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
          );
        }, ms);
        return controller.signal;
      });

      const stepDelayMs = 14_000;
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>().mockImplementation((input, init) => {
          const url = inputUrl(input);
          const signal = init?.signal ?? undefined;
          if (url.endsWith('/session')) {
            return delayedResponse(stepDelayMs, signal, () => session('default'));
          }
          if (url.endsWith('/signature')) {
            return delayedResponse(
              stepDelayMs,
              signal,
              () => new Response(JSON.stringify({ signature })),
            );
          }
          return delayedResponse(
            stepDelayMs,
            signal,
            () => new Response(JSON.stringify({ report })),
          );
        }),
      );

      await backend.enqueue(entry());
      const claimed = await backend.claimNext({
        token: 'claim-1',
        now: new Date().toISOString(),
        leaseMs: CLAIM_LEASE_MS,
      });
      if (claimed === undefined) throw new Error('the initial claim did not succeed');

      let settled = false;
      const flushing = sendQueuedSubmission('/api', claimed).finally(() => {
        settled = true;
      });

      let reclaimedAtMs: number | undefined;
      for (let elapsed = 0; elapsed < 60_000 && !settled; elapsed += 1_000) {
        await vi.advanceTimersByTimeAsync(1_000);
        if (settled) break;
        const stolen = await backend.claimNext({
          token: 'claim-2',
          now: new Date().toISOString(),
          leaseMs: CLAIM_LEASE_MS,
        });
        if (stolen !== undefined) {
          reclaimedAtMs = elapsed + 1_000;
          break;
        }
      }

      await vi.runAllTimersAsync();
      await flushing;
      expect(reclaimedAtMs).toBeUndefined();
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
