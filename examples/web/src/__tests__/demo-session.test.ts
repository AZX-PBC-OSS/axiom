import { afterEach, describe, expect, it, vi } from 'vitest';
import { establishDemoPrincipal, openBearerSession } from '../demo-session';
import { stalledBodyResponse } from './response';

/**
 * The page holds no identity between requests.
 *
 * `establishDemoPrincipal` asks the server for a session every time it is called: there is no
 * module-level "current principal" a later request can silently inherit, so a second tab (or a
 * queue flush) cannot make this page act as somebody else by having changed the cookie.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function ok(): Response {
  return new Response(JSON.stringify({ principal: 'default' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('the demo session', () => {
  it('asks the server for a session on every call, even for the same principal', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(ok()));
    vi.stubGlobal('fetch', fetchMock);

    await establishDemoPrincipal('default', '/api');
    await establishDemoPrincipal('default', '/api');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not carry an earlier principal into a later request', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(ok()));
    vi.stubGlobal('fetch', fetchMock);

    await establishDemoPrincipal('auditor', '/api');
    await establishDemoPrincipal('default', '/api');
    await establishDemoPrincipal('auditor', '/api');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const bodies = fetchMock.mock.calls.map(
      ([, init]) => JSON.parse(String(init?.body ?? '{}')) as { principal?: string },
    );
    expect(bodies.map((body) => body.principal)).toEqual(['auditor', 'default', 'auditor']);
  });

  it('does not remember a refused establishment as a usable session', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 403 }))
      .mockResolvedValue(ok());
    vi.stubGlobal('fetch', fetchMock);

    await expect(establishDemoPrincipal('default', '/api')).rejects.toThrow('refused');
    await establishDemoPrincipal('default', '/api');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['establishDemoPrincipal', () => establishDemoPrincipal('default', '/api')],
    ['openBearerSession', () => openBearerSession('default', '/api')],
  ])('bounds %s with a request deadline', async (_name, issue) => {
    const requestSignals: (AbortSignal | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((_input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init?.signal ?? undefined;
        requestSignals.push(signal);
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
      }),
    );
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

    await expect(issue()).rejects.toThrow(/aborted/u);
    expect(requestSignals).toHaveLength(1);
    expect(requestSignals[0]).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['establishDemoPrincipal', () => establishDemoPrincipal('default', '/api')],
    ['openBearerSession', () => openBearerSession('default', '/api')],
  ])(
    'propagates the deadline abort when %s stalls while reading the response body',
    async (_name, issue) => {
      const requestSignals: (AbortSignal | undefined)[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>((_input: RequestInfo | URL, init?: RequestInit) => {
          const signal = init?.signal ?? undefined;
          requestSignals.push(signal);
          return Promise.resolve(stalledBodyResponse(signal));
        }),
      );
      const realTimeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

      await expect(issue()).rejects.toThrow(/aborted|timeout/iu);
      expect(requestSignals).toHaveLength(1);
      expect(requestSignals[0]).toBeInstanceOf(AbortSignal);
      expect(requestSignals[0]?.aborted).toBe(true);
    },
  );
});
