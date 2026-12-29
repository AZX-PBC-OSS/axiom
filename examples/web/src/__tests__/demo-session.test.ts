import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionRefusalError, establishDemoPrincipal, openBearerSession } from '../demo-session';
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

  it('reports a terminal refusal with the status and the server answer attached', async () => {
    const refusal = { refused: { reason: 'unknown_principal', by: 'server' } };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify(refusal), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const caught: unknown = await openBearerSession('retired', '/api').then(
      () => undefined,
      (error: unknown) => error,
    );
    if (!(caught instanceof SessionRefusalError)) throw new Error('the refusal was not structured');
    expect(caught.status).toBe(400);
    expect(caught.body).toEqual(refusal);
    expect(caught.message).toContain('refused');
  });

  it.each([408, 429, 500, 503])(
    'keeps a %d session answer transient, not a refusal',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status })),
      );

      const caught: unknown = await establishDemoPrincipal('default', '/api').then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(SessionRefusalError);
    },
  );

  it('settles a caller-cancelled session before starting the request', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(ok());
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    controller.abort();

    await expect(establishDemoPrincipal('default', '/api', controller.signal)).rejects.toThrow(
      /abort/iu,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aborts a pending session request when the caller cancels it', async () => {
    let sessionSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((_input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init?.signal ?? undefined;
        sessionSignal = signal;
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
    const controller = new AbortController();
    const pending = openBearerSession('default', '/api', controller.signal);
    controller.abort();

    await expect(pending).rejects.toThrow(/abort/iu);
    expect(sessionSignal?.aborted).toBe(true);
  });

  it('propagates caller cancellation while reading a session refusal body', async () => {
    const sessionStarted = Promise.withResolvers<void>();
    let sessionSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((_input: RequestInfo | URL, init?: RequestInit) => {
        sessionSignal = init?.signal ?? undefined;
        sessionStarted.resolve();
        return Promise.resolve(stalledBodyResponse(sessionSignal, 403));
      }),
    );
    const controller = new AbortController();

    const pending = establishDemoPrincipal('default', '/api', controller.signal);
    await sessionStarted.promise;
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(sessionSignal?.aborted).toBe(true);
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
