import { afterEach, describe, expect, it, vi } from 'vitest';
import { establishDemoPrincipal } from '../demo-session';

/**
 * The page holds no identity between requests.
 *
 * `establishDemoPrincipal` asks the server for a session every time it is called: there is no
 * module-level "current principal" a later request can silently inherit, so a second tab (or a
 * queue flush) cannot make this page act as somebody else by having changed the cookie.
 */

afterEach(() => {
  vi.unstubAllGlobals();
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
});
