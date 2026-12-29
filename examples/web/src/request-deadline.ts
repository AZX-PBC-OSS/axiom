/**
 * How long one served request in this example may wait for the server to answer.
 *
 * A stalled server must not leave the page waiting forever: a request that has not settled
 * within this bound aborts, and its caller settles through the failure path it already has.
 */
export const REQUEST_DEADLINE_MS = 15_000;

/**
 * A fresh deadline for one request.
 *
 * `AbortSignal.timeout` fires once, so each request asks for its own signal: sharing one across
 * sequential requests would let the first slow answer consume the next request's budget.
 */
export function requestDeadline(): AbortSignal {
  return AbortSignal.timeout(REQUEST_DEADLINE_MS);
}

/** Settles a call the way the aborted request itself would have. */
export function throwAbortOf(signal: AbortSignal): never {
  const reason: unknown = signal.reason;
  throw reason instanceof Error
    ? reason
    : new DOMException('The request was aborted', 'AbortError');
}

/**
 * Reads a JSON response body while the request's deadline signal still governs it.
 *
 * The signal passed to `fetch` also owns the response body stream, so a deadline that fires
 * after the headers arrive rejects `response.json()` with an abort rather than a parse failure.
 * A completed answer whose JSON is malformed or empty is `undefined`; an abort or transport
 * failure while reading the body throws, so each caller can report it as the transport failure
 * it is instead of mistaking it for a missing payload. The abort check runs first because an
 * aborted stream can truncate a body into a `SyntaxError`.
 */
export async function readJsonBody(response: Response, signal: AbortSignal): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch (error: unknown) {
    if (signal.aborted) throwAbortOf(signal);
    if (error instanceof SyntaxError) return undefined;
    if (error instanceof Error) throw error;
    throw new Error('The response body could not be read', { cause: error });
  }
}

/**
 * Reads an optional refusal answer without letting an unreadable body hide the HTTP status.
 *
 * A refusal's structured detail is best-effort: a body that fails to parse, stalls, or aborts
 * still leaves the status as the answer the caller classifies.
 */
export async function readRefusalBody(response: Response, signal: AbortSignal): Promise<unknown> {
  try {
    return await readJsonBody(response, signal);
  } catch {
    return undefined;
  }
}

/**
 * Whether one HTTP status can succeed by asking again: a server fault, a timeout, or a throttle.
 * Any other non-OK answer is the server's decision, and asking again would only repeat it.
 */
export function isTransientStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/** Releases a response body this caller will not read, so the stream does not stay open. */
export function discardResponseBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}
