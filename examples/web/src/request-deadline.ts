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
