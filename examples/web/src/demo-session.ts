/**
 * The demo's principal session.
 *
 * The record API decides who is asking from a session this server issued, never from a query
 * member, so the browser has to establish that session before it reads or writes a principal's
 * record. A demo has no accounts to log in with: the session endpoint is the demo's "act as this
 * person" control, ensuring a caller cannot name someone else's principal on the request that
 * reads their record.
 *
 * The page holds no identity between requests. Every call asks the server for a fresh session:
 * a module-level "current principal" would be this tab's memory, not the server's decision, and
 * a second tab changing the cookie would make the next request act as somebody else. The server
 * is the only place a session becomes a principal.
 *
 * `apiBase` is the served API root (`/api` on the example server). A static build has no API
 * root, and its caller does not call this. The session request carries the host's request
 * deadline, so a server that never answers rejects instead of holding the caller forever.
 */

import { discardResponseBody, readJsonBody, requestDeadline } from './request-deadline';

/** The principal one request will act as, carried by a session the server resolves. */
export interface DemoSession {
  readonly principal: string;
  /** A one-request bearer session: presented on the request and forgotten with it. */
  readonly token: string;
}

function baseOf(apiBase: string): string {
  return apiBase.endsWith('/') ? apiBase.slice(0, -1) : apiBase;
}

async function issue(
  principal: string | undefined,
  apiBase: string,
  mode: 'cookie' | 'bearer',
): Promise<Readonly<Record<string, unknown>>> {
  const wanted = principal ?? 'default';
  const signal = requestDeadline();
  const response = await fetch(`${baseOf(apiBase)}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ principal: wanted, mode }),
    signal,
  });
  if (!response.ok) {
    discardResponseBody(response);
    throw new Error(`the demo session was refused (${String(response.status)})`);
  }
  const body: unknown = await readJsonBody(response, signal);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('the demo session answered no object');
  }
  return body as Readonly<Record<string, unknown>>;
}

/**
 * Establishes the server-issued demo session for one principal.
 *
 * The cookie this sets names an opaque server-side session; it is not a principal the page can
 * read, and nothing here remembers which principal was asked for. A static build has no API
 * root, and its caller does not call this.
 */
export async function establishDemoPrincipal(
  principal: string | undefined,
  apiBase: string,
): Promise<void> {
  await issue(principal, apiBase, 'cookie');
}

/**
 * Opens a session for one request only.
 *
 * A background flush may belong to a principal that is not the one this tab is working under.
 * The token is presented as a bearer session on that request and is not stored, so it cannot
 * outlive it or leak into the next request.
 */
export async function openBearerSession(
  principal: string | undefined,
  apiBase: string,
): Promise<DemoSession> {
  const body = await issue(principal, apiBase, 'bearer');
  const wanted = principal ?? 'default';
  const token = body['token'];
  if (typeof token !== 'string' || token === '') {
    throw new Error('the demo session answered no bearer token');
  }
  return { principal: wanted, token };
}
