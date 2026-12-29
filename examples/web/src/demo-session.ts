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

import {
  discardResponseBody,
  isTransientStatus,
  readJsonBody,
  readRefusalBody,
  requestDeadline,
  throwAbortOf,
} from './request-deadline';

/** The principal one request will act as, carried by a session the server resolves. */
export interface DemoSession {
  readonly principal: string;
  /** A bearer session presented on the queue request and not persisted by the browser. */
  readonly token: string;
}

/**
 * A session the server refused for a reason asking again cannot repair.
 *
 * The status and the refusal answer stay attached, so a caller can report the refusal as the
 * server's decision instead of a transport fault; every other failure from this module is
 * transient and says so by being an ordinary `Error`.
 */
export class SessionRefusalError extends Error {
  /** The HTTP status of the refusal answer. */
  readonly status: number;
  /** The refusal answer's body, when it stated one, for the caller's own vocabulary. */
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(`the demo session was refused (${String(status)})`);
    this.name = 'SessionRefusalError';
    this.status = status;
    this.body = body;
  }
}

function baseOf(apiBase: string): string {
  return apiBase.endsWith('/') ? apiBase.slice(0, -1) : apiBase;
}

async function issue(
  principal: string | undefined,
  apiBase: string,
  mode: 'cookie' | 'bearer',
  signal?: AbortSignal,
): Promise<Readonly<Record<string, unknown>>> {
  const wanted = principal ?? 'default';
  // A caller that already cancelled owns no request: settle before allocating the deadline timer
  // or starting the fetch.
  if (signal?.aborted) throwAbortOf(signal);
  const deadline =
    signal === undefined ? requestDeadline() : AbortSignal.any([signal, requestDeadline()]);
  const response = await fetch(`${baseOf(apiBase)}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ principal: wanted, mode }),
    signal: deadline,
  });
  if (!response.ok) {
    if (isTransientStatus(response.status)) {
      discardResponseBody(response);
      throw new Error(`the demo session was refused (${String(response.status)})`);
    }
    // A non-transient refusal is the server's decision. Its structured answer travels with the
    // error, so a caller that can stop asking does not have to parse it again.
    const body = await readRefusalBody(response, deadline);
    // Best-effort detail must not recast the caller's cancellation as the server's refusal.
    if (signal?.aborted) throwAbortOf(signal);
    throw new SessionRefusalError(response.status, body);
  }
  const body: unknown = await readJsonBody(response, deadline);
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
  signal?: AbortSignal,
): Promise<void> {
  await issue(principal, apiBase, 'cookie', signal);
}

/**
 * Opens a bearer session for a background flush.
 *
 * A background flush may belong to a principal that is not the one this tab is working under.
 * The browser presents the token on the request and does not persist it, so it cannot leak into
 * the next request. The demo server retains the session in memory like its cookie sessions.
 */
export async function openBearerSession(
  principal: string | undefined,
  apiBase: string,
  signal?: AbortSignal,
): Promise<DemoSession> {
  const body = await issue(principal, apiBase, 'bearer', signal);
  const wanted = principal ?? 'default';
  const token = body['token'];
  if (typeof token !== 'string' || token === '') {
    throw new Error('the demo session answered no bearer token');
  }
  return { principal: wanted, token };
}
