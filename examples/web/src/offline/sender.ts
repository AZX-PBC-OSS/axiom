import { SessionRefusalError, openBearerSession } from '../demo-session';
import {
  discardResponseBody,
  isTransientStatus,
  readJsonBody,
  readRefusalBody,
  requestDeadline,
} from '../request-deadline';
import type { QueuedSubmission, RefusalDetail, SendOutcome } from './types';

/**
 * One queued submission's trip to the server.
 *
 * The body states only what the device holds: the client id, the fixture, the artifact version and
 * the values. The client id is minted at submit start for interactive and offline-first queued
 * submissions and reused across the interactive POST (when there is one), the offline receipt,
 * this queued row and every retry. A legacy or unkeyed receipt gets a key from the receipt bridge
 * at enqueue time. The server still makes every decision about the values. The classification is
 * a pure function so the rule the queue depends on (a refusal is terminal, a server fault is
 * transient) is testable without a network.
 *
 * A record carrying a signature needs one more step. A signature belongs to the signer, and the
 * signer is the server, so a record sealed with no network cannot arrive with a signature the
 * server never took. The flush asks for one over the record the server holds immediately before
 * presenting the record; a covered value that moved is refused rather than signed.
 *
 * The flush carries its own session, issued for the entry's principal. It must never inherit the
 * tab's ambient cookie: by the time the connection returns, another tab (or another action in
 * this one) may have established a different principal, and the queued record belongs to the
 * principal it was queued under.
 */

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The terminal failure sentences the sender stores on a queue row.
 *
 * The queue row keeps the sentence it was failed with, so a stored row from an older build still
 * carries the English wording. The receipt bridge maps these exact values to localized chrome
 * while keeping the raw sentence as the row's diagnostic attribute.
 */
export const REFUSAL_REASON =
  'The server refused this submission. One of the answers was not accepted.';
export const NO_SEALED_REPORT_REASON = 'The server answered without a sealed report.';
export const NO_SIGNATURE_REASON =
  'The signer answered without a signature. The submission was not sent.';

/**
 * The refusal's words, as a sentence a person can read.
 *
 * The status number, the server's reason code and the field id are the engine's vocabulary for
 * the refusal, not the reader's. The queue stores this sentence as its diagnostic and the receipt
 * paints the localized equivalent, so the codes stay out of the reader's text; the same answer
 * also carries them as structured detail for the operator inspecting the row.
 */
export function refusalText(): string {
  return REFUSAL_REASON;
}

/** The status, reason code and field id one refusal answer states, when it states them. */
function refusalDetailOf(status: number, body: unknown): RefusalDetail {
  const refused = isRecord(body) ? body['refused'] : undefined;
  if (!isRecord(refused)) return { status };
  const reason = typeof refused['reason'] === 'string' ? refused['reason'] : undefined;
  const fieldId = typeof refused['fieldId'] === 'string' ? refused['fieldId'] : undefined;
  return {
    status,
    ...(reason === undefined ? {} : { reason }),
    ...(fieldId === undefined ? {} : { fieldId }),
  };
}

/**
 * What one server answer means to the queue.
 *
 * Transient for a server fault, a timeout or a throttled request: the same bytes may succeed
 * later. Terminal for a 4xx and for a 2xx that carries no report: asking again cannot repair
 * either, and the reader deserves the reason rather than an endless spinner.
 */
export function outcomeFromResponse(status: number, body: unknown): SendOutcome {
  if (status >= 200 && status < 300) {
    const report = isRecord(body) ? body['report'] : undefined;
    if (typeof report === 'string') return { kind: 'accepted', report };
    return {
      kind: 'refused',
      reason: NO_SEALED_REPORT_REASON,
      detail: { status },
    };
  }
  if (isTransientStatus(status)) {
    return {
      kind: 'retry',
      reason: 'The server is busy or unavailable. The submission will be retried.',
    };
  }
  return { kind: 'refused', reason: refusalText(), detail: refusalDetailOf(status, body) };
}

/** The REST path one submission is posted to, under the served API root. */
export function queuePath(apiBase: string): string {
  const base = apiBase.endsWith('/') ? apiBase.slice(0, -1) : apiBase;
  return `${base}/queue/submissions`;
}

type CaptureOutcome =
  | { readonly kind: 'captured'; readonly signature: Readonly<Record<string, unknown>> }
  | { readonly kind: 'retry'; readonly reason: string }
  | { readonly kind: 'refused'; readonly reason: string; readonly detail: RefusalDetail };

async function captureForSignature(
  apiBase: string,
  entry: QueuedSubmission,
  authorization: string,
): Promise<CaptureOutcome> {
  const base = apiBase.endsWith('/') ? apiBase.slice(0, -1) : apiBase;
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(`${base}/fixtures/${encodeURIComponent(entry.fixture)}/signature`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization,
      },
      body: JSON.stringify({ values: entry.values }),
      signal,
    });
  } catch {
    return { kind: 'retry', reason: 'The signer did not answer. The submission will be retried.' };
  }
  if (isTransientStatus(response.status)) {
    discardResponseBody(response);
    return {
      kind: 'retry',
      reason: 'The signer is busy or unavailable. The submission will be retried.',
    };
  }
  if (response.ok) {
    let body: unknown;
    try {
      body = await readJsonBody(response, signal);
    } catch {
      return {
        kind: 'retry',
        reason: "The signer's response was interrupted. The submission will be retried.",
      };
    }
    if (isRecord(body) && isRecord(body['signature'])) {
      return { kind: 'captured', signature: body['signature'] };
    }
    return {
      kind: 'refused',
      reason: NO_SIGNATURE_REASON,
      detail: { status: response.status },
    };
  }
  const body = await readRefusalBody(response, signal);
  return { kind: 'refused', reason: refusalText(), detail: refusalDetailOf(response.status, body) };
}

/** Posts one record and classifies the answer without throwing. */
export async function sendQueuedSubmission(
  apiBase: string,
  entry: QueuedSubmission,
): Promise<SendOutcome> {
  let token: string;
  try {
    // One request-scoped session for the record's own principal; the browser's cookie is not
    // read and not changed by this flush.
    ({ token } = await openBearerSession(entry.principal, apiBase));
  } catch (error: unknown) {
    if (error instanceof SessionRefusalError) {
      // The server refused this principal's session: its decision, and terminal. Retrying would
      // keep asking a question it has already answered.
      return {
        kind: 'refused',
        reason: refusalText(),
        detail: refusalDetailOf(error.status, error.body),
      };
    }
    return {
      kind: 'retry',
      reason: 'The server could not be reached. The submission will be retried.',
    };
  }
  const authorization = `Bearer ${token}`;
  let values = entry.values;
  if (entry.signatureFieldId !== null) {
    const capture = await captureForSignature(apiBase, entry, authorization);
    if (capture.kind !== 'captured') return capture;
    values = { ...values, [entry.signatureFieldId]: capture.signature };
  }
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(queuePath(apiBase), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization,
      },
      body: JSON.stringify({
        clientId: entry.clientId,
        fixture: entry.fixture,
        artifactVersion: entry.artifactVersion,
        values,
      }),
      signal,
    });
  } catch {
    return {
      kind: 'retry',
      reason: 'The submission did not reach the server. It will be retried.',
    };
  }
  if (isTransientStatus(response.status)) {
    discardResponseBody(response);
    return outcomeFromResponse(response.status, undefined);
  }
  if (response.ok) {
    let body: unknown;
    try {
      body = await readJsonBody(response, signal);
    } catch {
      return {
        kind: 'retry',
        reason: "The server's response was interrupted. It will be retried.",
      };
    }
    return outcomeFromResponse(response.status, body);
  }
  const body = await readRefusalBody(response, signal);
  return outcomeFromResponse(response.status, body);
}
