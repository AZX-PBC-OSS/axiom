import { afterEach, describe, expect, it, vi } from 'vitest';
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('flushing a queued record', () => {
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
});
