import {
  isWireValue,
  toAccessOverlay,
  toEvaluationEnv,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  EvaluationEnv,
  OptionItem,
  WireDeclaration,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import { establishDemoPrincipal } from './demo-session';
import { chromeFor } from './host-copy';
import {
  discardResponseBody,
  isTransientStatus,
  readJsonBody,
  readRefusalBody,
  requestDeadline,
} from './request-deadline';

/**
 * The served client's half of the boundary: what the server says, and nothing it does not.
 *
 * The device sends values and reads answers. It never sends an access decision, a report, a gate
 * verdict or a projection, and it never treats a value it holds as authorisation — the server
 * redacts on read and refuses on write, and this module is only the transport.
 */

/**
 * The record the server served this principal, and the two handoff lists it named.
 *
 * A withheld value is absent from `values`, never blanked. `redacted` names a value the server
 * holds under an overlay that otherwise permits a read; `withheld` names one the overlay itself
 * withholds (`masked` or a stored `write_only`). The device cannot read either, so the provider
 * is told both are redacted; the overlay keeps the access state that says how to paint it.
 */
export interface ServedRecord {
  readonly values: Readonly<Record<string, unknown>>;
  readonly context: Readonly<Record<string, unknown>>;
  readonly env: EvaluationEnv;
  readonly overlay: AccessOverlay;
  readonly redacted: readonly string[];
  readonly withheld: readonly { readonly fieldId: string; readonly reason: string }[];
}

/** One load's answer: served, offline (no API on this origin), or a reported failure. */
export type ServedLoad =
  | { readonly kind: 'loading' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'served'; readonly record: ServedRecord }
  | { readonly kind: 'failed'; readonly detail: string };

/** The principals the server names, a static build that has none, or a failure to report. */
export type PrincipalsLoad =
  | { readonly kind: 'loaded'; readonly principals: readonly string[] }
  | { readonly kind: 'static' }
  | { readonly kind: 'failed'; readonly detail: string };

/** The records the server holds for this principal, a static build, or a failure to report. */
export type RecordsLoad =
  | { readonly kind: 'loaded'; readonly records: readonly RecordSummary[] }
  | { readonly kind: 'static' }
  | { readonly kind: 'failed'; readonly detail: string };

/** What the server answered for one submission. */
export type SubmitOutcome =
  | { readonly kind: 'accepted'; readonly report: string; readonly record?: RecordSummary }
  | { readonly kind: 'refused'; readonly reason: string; readonly fieldId?: string }
  | { readonly kind: 'failed'; readonly detail: string };

/** One record the server holds, as the records view lists it. */
export interface RecordSummary {
  readonly id: string;
  readonly fixture: string;
  readonly principal: string;
  readonly submittedAt: string;
  readonly status: string;
  readonly reportHash: string;
  readonly behaviorHash: string;
}

/** One record with the sealed report it produced. */
export interface RecordDetail extends RecordSummary {
  readonly report: string;
}

/** One field in the server's access answer for one principal. */
export interface AccessField {
  readonly fieldId: string;
  readonly access: string;
  readonly readable: boolean;
  readonly writable: boolean;
  readonly present: boolean;
}

/** The server's authorisation answer and the payload it actually sends for one principal. */
export interface AccessMatrix {
  readonly principal: string;
  readonly fields: readonly AccessField[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly redacted: readonly string[];
  readonly withheld: readonly { readonly fieldId: string; readonly reason: string }[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The field ids a projection's handoff list names, ignoring a malformed entry. */
function fieldIdsOf(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.flatMap((entry) =>
        isRecord(entry) && typeof entry['fieldId'] === 'string' ? [entry['fieldId']] : [],
      )
    : [];
}

/** The reasons a projection's overlay-withheld list states, ignoring a malformed entry. */
function withheldEntriesOf(
  value: unknown,
): readonly { readonly fieldId: string; readonly reason: string }[] {
  return Array.isArray(value)
    ? value.flatMap((entry) =>
        isRecord(entry) &&
        typeof entry['fieldId'] === 'string' &&
        typeof entry['reason'] === 'string'
          ? [{ fieldId: entry['fieldId'], reason: entry['reason'] }]
          : [],
      )
    : [];
}

/**
 * The API base this page was served with, or `undefined` for a static build.
 *
 * The server that owns the record marks the shell it serves, so the application knows
 * synchronously whether it is a served build (ask the server for everything) or a static one
 * (evaluate offline). A fetch cannot answer that question before the first render.
 */
export function servedApiBase(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const meta = document.querySelector('meta[name="axiom-api"]');
  const content = meta?.getAttribute('content') ?? undefined;
  return content === undefined || content === '' ? undefined : content;
}

/**
 * Resolves one API route against the served API base declared on the shell (`servedApiBase()`),
 * falling back to `/api` when no meta marker is mounted.
 */
export function apiPath(route: string): string {
  const rawBase = servedApiBase() ?? '/api';
  const base = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
  const suffix = route.startsWith('/') ? route : `/${route}`;
  return `${base}${suffix}`;
}

/** Establishes the signed demo session for the principal this page is acting as. */
async function establish(principal: string | undefined, signal?: AbortSignal): Promise<void> {
  const base = servedApiBase();
  if (base === undefined) return;
  await establishDemoPrincipal(principal, base, signal);
}

/** Whether this origin serves the fixture API, and the record it serves for one fixture. */
export async function loadServedRecord(name: string, principal?: string): Promise<ServedLoad> {
  if (servedApiBase() === undefined) return { kind: 'offline' };
  try {
    await establish(principal);
  } catch {
    // The shell's marker says an API owns this record. Falling back to the bundled record here
    // would let a served page answer for itself when that API is unavailable.
    return { kind: 'failed', detail: 'the server could not be reached' };
  }
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(apiPath(`/fixtures/${encodeURIComponent(name)}`), {
      headers: { accept: 'application/json' },
      signal,
    });
  } catch {
    return { kind: 'failed', detail: 'the server could not be reached' };
  }
  if (!response.ok) {
    discardResponseBody(response);
    return { kind: 'failed', detail: `the server answered ${String(response.status)}` };
  }
  let body: unknown;
  try {
    body = await readJsonBody(response, signal);
  } catch {
    return { kind: 'failed', detail: 'the server could not be reached' };
  }
  if (!isRecord(body) || !isRecord(body['values'])) {
    return { kind: 'failed', detail: 'the server sent no record' };
  }
  if (!isRecord(body['env']) || !isRecord(body['overlay'])) {
    return { kind: 'failed', detail: 'the server sent no decision with the record' };
  }
  try {
    return {
      kind: 'served',
      record: {
        values: body['values'],
        context: isRecord(body['context']) ? body['context'] : {},
        env: toEvaluationEnv(body['env']),
        overlay: toAccessOverlay(body['overlay']),
        redacted: fieldIdsOf(body['redacted']),
        withheld: withheldEntriesOf(body['withheld']),
      },
    };
  } catch {
    return { kind: 'failed', detail: 'the server sent an invalid record decision' };
  }
}

/** Submits values — and only values — and returns the server's answer. */
export async function submitServed(
  name: string,
  values: Readonly<Record<string, unknown>>,
  principal?: string,
): Promise<SubmitOutcome> {
  try {
    await establish(principal);
  } catch {
    return { kind: 'failed', detail: 'the submission did not reach the server' };
  }
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(apiPath(`/fixtures/${encodeURIComponent(name)}/submissions`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ values }),
      signal,
    });
  } catch {
    return { kind: 'failed', detail: 'the submission did not reach the server' };
  }
  let body: unknown;
  if (response.ok) {
    try {
      body = await readJsonBody(response, signal);
    } catch {
      return { kind: 'failed', detail: 'the submission did not reach the server' };
    }
  } else {
    body = await readRefusalBody(response, signal);
  }
  if (response.ok && isRecord(body) && typeof body['report'] === 'string') {
    const record = recordSummaryOf(body['record']);
    return {
      kind: 'accepted',
      report: body['report'],
      ...(record === undefined ? {} : { record }),
    };
  }
  if (isRecord(body) && isRecord(body['refused'])) {
    const refusal = body['refused'];
    return {
      kind: 'refused',
      reason: typeof refusal['reason'] === 'string' ? refusal['reason'] : 'refused',
      ...(typeof refusal['fieldId'] === 'string' ? { fieldId: refusal['fieldId'] } : {}),
    };
  }
  return { kind: 'failed', detail: `the server answered ${String(response.status)}` };
}

/** What the signer answered to one capture: the signature, or the reason there is none. */
export type SignatureCapture =
  | { readonly kind: 'captured'; readonly signature: Readonly<Record<string, unknown>> }
  | { readonly kind: 'failed'; readonly detail: string };

/**
 * Asks the signer for a signature over the values this device holds.
 *
 * A signature binds what its signer was shown, so the record travels and the signer binds it. The
 * answer is a value like any other: the page writes it into the signature binding, which is a
 * value write and not a decision this process defers to.
 */
export async function captureServedSignature(
  name: string,
  values: Readonly<Record<string, unknown>>,
  principal?: string,
  mediaRefId?: string,
  locale?: string,
  signal?: AbortSignal,
): Promise<SignatureCapture> {
  const chrome = chromeFor(locale);
  if (signal?.aborted) return { kind: 'failed', detail: chrome.signatureUnreachable };
  try {
    await establish(principal, signal);
  } catch {
    return { kind: 'failed', detail: chrome.signatureUnreachable };
  }
  // A cancellation racing the session's completion must not start a signature request over it.
  if (signal?.aborted) return { kind: 'failed', detail: chrome.signatureUnreachable };
  const deadline =
    signal === undefined ? requestDeadline() : AbortSignal.any([signal, requestDeadline()]);
  let response: Response;
  try {
    response = await fetch(apiPath(`/fixtures/${encodeURIComponent(name)}/signature`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      signal: deadline,
      body: JSON.stringify({
        values,
        ...(mediaRefId === undefined ? {} : { mediaRefId }),
      }),
    });
  } catch {
    return { kind: 'failed', detail: chrome.signatureUnreachable };
  }
  if (!response.ok) {
    discardResponseBody(response);
    if (isTransientStatus(response.status)) {
      return { kind: 'failed', detail: chrome.signatureUnavailable };
    }
    if (response.status === 401 || response.status === 403) {
      return { kind: 'failed', detail: chrome.signatureNotAllowed };
    }
    return { kind: 'failed', detail: chrome.signatureRefused };
  }
  let body: unknown;
  try {
    body = await readJsonBody(response, deadline);
  } catch {
    return { kind: 'failed', detail: chrome.signatureUnreachable };
  }
  if (!isRecord(body) || !isRecord(body['signature'])) {
    return { kind: 'failed', detail: chrome.signatureMissing };
  }
  return { kind: 'captured', signature: body['signature'] };
}

/**
 * How each declared dependency is spelled in the request to its source.
 *
 * The artifact names fields; the source names query members. The mapping between them is host
 * configuration — a source id and its dependency contract belong to the host that serves it — so
 * it lives here with the loader rather than being guessed from a field id.
 */
const SOURCE_PARAMETERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  s_availability: { f_start_date: 'start', f_end_date: 'end' },
};

function recordSummaryOf(value: unknown): RecordSummary | undefined {
  if (!isRecord(value)) return undefined;
  const id = value['id'];
  const fixture = value['fixture'];
  const principal = value['principal'];
  const submittedAt = value['submittedAt'];
  const status = value['status'];
  const reportHash = value['reportHash'];
  const behaviorHash = value['behaviorHash'];
  if (
    typeof id !== 'string' ||
    typeof fixture !== 'string' ||
    typeof principal !== 'string' ||
    typeof submittedAt !== 'string' ||
    typeof status !== 'string' ||
    typeof reportHash !== 'string' ||
    typeof behaviorHash !== 'string'
  ) {
    return undefined;
  }
  return { id, fixture, principal, submittedAt, status, reportHash, behaviorHash };
}

/**
 * The principals the server serves, or the reason this page could not read them.
 *
 * A static build is a fact, not a fault: there is no server to ask. Every other failure is
 * reported as a failure, because an empty list would paint a server fault as a page that has
 * one principal.
 */
export async function loadPrincipals(): Promise<PrincipalsLoad> {
  if (servedApiBase() === undefined) return { kind: 'static' };
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(apiPath('/principals'), {
      headers: { accept: 'application/json' },
      signal,
    });
  } catch {
    return { kind: 'failed', detail: 'The principal list could not be reached' };
  }
  if (!response.ok) {
    discardResponseBody(response);
    return {
      kind: 'failed',
      detail: `The server answered ${String(response.status)} for the principal list`,
    };
  }
  let body: unknown;
  try {
    body = await readJsonBody(response, signal);
  } catch {
    return { kind: 'failed', detail: 'The principal list could not be reached' };
  }
  const principals = isRecord(body) ? body['principals'] : undefined;
  if (!Array.isArray(principals)) {
    return { kind: 'failed', detail: 'The server sent no principal list' };
  }
  const names: string[] = [];
  for (const name of principals) {
    if (typeof name !== 'string') {
      return { kind: 'failed', detail: 'The server sent an invalid principal list' };
    }
    names.push(name);
  }
  return { kind: 'loaded', principals: names };
}

/**
 * The records this principal may see, newest first, or the reason the list could not be read.
 *
 * A static build keeps its records on the device and has none to list. A failed read is
 * reported rather than answered with `[]`, so a server fault never looks like an empty account.
 */
export async function loadRecords(principal?: string): Promise<RecordsLoad> {
  if (servedApiBase() === undefined) return { kind: 'static' };
  try {
    await establish(principal);
  } catch {
    return { kind: 'failed', detail: 'The demo session was refused' };
  }
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(apiPath('/records'), {
      headers: { accept: 'application/json' },
      signal,
    });
  } catch {
    return { kind: 'failed', detail: 'The record list could not be reached' };
  }
  if (!response.ok) {
    discardResponseBody(response);
    return {
      kind: 'failed',
      detail: `The server answered ${String(response.status)} for the record list`,
    };
  }
  let body: unknown;
  try {
    body = await readJsonBody(response, signal);
  } catch {
    return { kind: 'failed', detail: 'The record list could not be reached' };
  }
  const records = isRecord(body) ? body['records'] : undefined;
  if (!Array.isArray(records)) {
    return { kind: 'failed', detail: 'The server sent no record list' };
  }
  const summaries: RecordSummary[] = [];
  for (const entry of records) {
    const summary = recordSummaryOf(entry);
    if (summary === undefined) {
      return { kind: 'failed', detail: 'The server sent an invalid record list' };
    }
    summaries.push(summary);
  }
  return { kind: 'loaded', records: summaries };
}

/** One record and its sealed report, or `undefined` when the server does not hold it for this principal. */
export async function loadRecord(
  id: string,
  principal?: string,
): Promise<RecordDetail | undefined> {
  if (servedApiBase() === undefined) return undefined;
  try {
    await establish(principal);
  } catch {
    return undefined;
  }
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(apiPath(`/records/${encodeURIComponent(id)}`), {
      headers: { accept: 'application/json' },
      signal,
    });
  } catch {
    return undefined;
  }
  if (!response.ok) {
    discardResponseBody(response);
    return undefined;
  }
  let body: unknown;
  try {
    body = await readJsonBody(response, signal);
  } catch {
    return undefined;
  }
  const record = isRecord(body) ? body['record'] : undefined;
  const summary = recordSummaryOf(record);
  if (summary === undefined || !isRecord(record) || typeof record['report'] !== 'string') {
    return undefined;
  }
  return { ...summary, report: record['report'] };
}

/** The server's access answer for one principal, or `undefined` on a static build. */
export async function loadAccessMatrix(
  name: string,
  principal?: string,
): Promise<AccessMatrix | undefined> {
  if (servedApiBase() === undefined) return undefined;
  try {
    await establish(principal);
  } catch {
    return undefined;
  }
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(apiPath(`/fixtures/${encodeURIComponent(name)}/access`), {
      headers: { accept: 'application/json' },
      signal,
    });
  } catch {
    return undefined;
  }
  if (!response.ok) {
    discardResponseBody(response);
    return undefined;
  }
  let body: unknown;
  try {
    body = await readJsonBody(response, signal);
  } catch {
    return undefined;
  }
  if (!isRecord(body) || !isRecord(body['projection'])) return undefined;
  const projection = body['projection'];
  if (!isRecord(projection['values'])) return undefined;
  const fields = Array.isArray(body['fields'])
    ? body['fields'].flatMap((entry): AccessField[] => {
        if (!isRecord(entry)) return [];
        const fieldId = entry['fieldId'];
        const access = entry['access'];
        if (
          typeof fieldId !== 'string' ||
          typeof access !== 'string' ||
          typeof entry['readable'] !== 'boolean' ||
          typeof entry['writable'] !== 'boolean' ||
          typeof entry['present'] !== 'boolean'
        ) {
          return [];
        }
        return [
          {
            fieldId,
            access,
            readable: entry['readable'],
            writable: entry['writable'],
            present: entry['present'],
          },
        ];
      })
    : [];
  const withheld = withheldEntriesOf(projection['withheld']);
  return {
    principal: typeof body['principal'] === 'string' ? body['principal'] : (principal ?? 'default'),
    fields,
    values: projection['values'],
    redacted: fieldIdsOf(projection['redacted']),
    withheld,
  };
}

/**
 * Asks the server to seal the report for the record this device currently holds.
 *
 * This is the same decision a submission receives, without the record it would store: the
 * server reads `values` and nothing else, keeps the fields this principal may not write, and
 * evaluates under its own overlay and tier. The Report view can therefore show the server's
 * answer before the respondent sends the record.
 */
export async function reportServed(
  name: string,
  values: Readonly<Record<string, unknown>>,
  principal?: string,
): Promise<SubmitOutcome> {
  try {
    await establish(principal);
  } catch {
    return { kind: 'failed', detail: 'the report request did not reach the server' };
  }
  const signal = requestDeadline();
  let response: Response;
  try {
    response = await fetch(apiPath(`/fixtures/${encodeURIComponent(name)}/report`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ values }),
      signal,
    });
  } catch {
    return { kind: 'failed', detail: 'the report request did not reach the server' };
  }
  let body: unknown;
  if (response.ok) {
    try {
      body = await readJsonBody(response, signal);
    } catch {
      return { kind: 'failed', detail: 'the report request did not reach the server' };
    }
  } else {
    body = await readRefusalBody(response, signal);
  }
  if (response.ok && isRecord(body) && typeof body['report'] === 'string') {
    return { kind: 'accepted', report: body['report'] };
  }
  if (isRecord(body) && isRecord(body['refused'])) {
    const refusal = body['refused'];
    return {
      kind: 'refused',
      reason: typeof refusal['reason'] === 'string' ? refusal['reason'] : 'refused',
      ...(typeof refusal['fieldId'] === 'string' ? { fieldId: refusal['fieldId'] } : {}),
    };
  }
  return { kind: 'failed', detail: `the server answered ${String(response.status)}` };
}

/**
 * The host option loader for one source, answered by the server.
 *
 * The declared dependencies are sent as the window they are, so the server offers the slots for
 * the dates the form holds; a load is one request, which is what the counted journey asserts.
 * The request's cursor travels with it, so a paginated source answers the page the reader asked
 * for, and the page's own `nextCursor` comes back out: a transport that dropped either would
 * turn a paginated domain into its first page.
 */
export function servedOptionLoader(
  sourceId: string,
  artifact: CompiledSchema,
  fixture?: string,
): OptionLoader {
  const parameters = SOURCE_PARAMETERS[sourceId] ?? {};
  return async (request) => {
    const query = new URLSearchParams({ field: request.fieldId });
    if (fixture !== undefined) query.set('fixture', fixture);
    if (request.cursor !== null) query.set('cursor', request.cursor);
    for (const [name, value] of Object.entries(request.dependsOn)) {
      const parameter = parameters[name];
      if (parameter !== undefined && typeof value === 'string') query.set(parameter, value);
    }
    const controller = new AbortController();
    const release = request.signal.onAbort(() => {
      controller.abort();
    });
    try {
      const response = await fetch(
        apiPath(`/options/${encodeURIComponent(sourceId)}?${query.toString()}`),
        {
          signal: AbortSignal.any([controller.signal, requestDeadline()]),
          headers: { accept: 'application/json' },
        },
      );
      if (!response.ok) {
        discardResponseBody(response);
        throw new Error(`the option source answered ${String(response.status)}`);
      }
      const body: unknown = await response.json();
      const items = isRecord(body) ? body['items'] : undefined;
      if (!Array.isArray(items)) throw new Error('the option source sent no items list');
      const nextCursor = isRecord(body) ? body['nextCursor'] : undefined;
      if (nextCursor !== null && typeof nextCursor !== 'string') {
        throw new Error('the option source sent an invalid cursor');
      }
      const field = declarationOf(artifact.fields, request.fieldId);
      if (field === undefined)
        throw new Error(`the option field ${request.fieldId} is not declared`);
      const declaration = itemDeclaration(field);
      return {
        items: items.map((item, index) => optionItemOf(item, declaration, index)),
        nextCursor: typeof nextCursor === 'string' ? nextCursor : null,
      };
    } finally {
      // Headers are not the whole answer: keep cancellation linked until the body has been read
      // and narrowed, so a superseded search cannot leave a stalled response consuming resources.
      release();
    }
  };
}

function declarationOf(
  fields: readonly CompiledField[],
  fieldId: string,
): CompiledField | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    const nested = field.fields === undefined ? undefined : declarationOf(field.fields, fieldId);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** An option belongs to an array's item domain, or to the scalar field itself. */
function itemDeclaration(field: CompiledField): WireDeclaration {
  const declaration = wireDeclarationOf(field);
  return field.primitive === 'array' && declaration.items !== undefined
    ? declaration.items
    : declaration;
}

/**
 * One offered item, with the availability answer the source stated kept intact.
 *
 * A source may offer a value it no longer allows to be chosen (`available: false`), together
 * with the sentence that says why. The control renders that answer and refuses the press, so a
 * transport that dropped it would offer a booked window as though it were free.
 */
function optionItemOf(value: unknown, declaration: WireDeclaration, index: number): OptionItem {
  if (!isRecord(value) || typeof value['labelKey'] !== 'string' || !Object.hasOwn(value, 'value')) {
    throw new Error(`option ${String(index)} carries no value and label key`);
  }
  const deprecated = value['deprecated'];
  if (deprecated !== undefined && typeof deprecated !== 'boolean') {
    throw new Error(`option ${String(index)} has an invalid deprecation flag`);
  }
  const available = value['available'];
  if (available !== undefined && typeof available !== 'boolean') {
    throw new Error(`option ${String(index)} has an invalid availability answer`);
  }
  const unavailableMessageKey = value['unavailableMessageKey'];
  if (unavailableMessageKey !== undefined && typeof unavailableMessageKey !== 'string') {
    throw new Error(`option ${String(index)} has an invalid unavailability key`);
  }
  const unavailableParams = messageParamsOf(value['unavailableParams'], index);
  return {
    value: toWireValue(value['value'], `$.items[${String(index)}].value`, declaration),
    labelKey: value['labelKey'],
    ...(deprecated === true ? { deprecated: true } : {}),
    ...(available === false ? { available: false } : {}),
    ...(unavailableMessageKey === undefined ? {} : { unavailableMessageKey }),
    ...(unavailableParams === undefined ? {} : { unavailableParams }),
  };
}

/**
 * One item's message arguments, or `undefined` when the source stated none.
 *
 * The members are wire values rather than display text, so the runtime's own profile walk is
 * the reader: a member the canonical profile refuses is a malformed option, not a string to
 * paint.
 */
function messageParamsOf(
  value: unknown,
  index: number,
): Readonly<Record<string, WireValue>> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error(`option ${String(index)} has invalid message arguments`);
  const params: Record<string, WireValue> = {};
  for (const [name, member] of Object.entries(value)) {
    if (!isWireValue(member)) {
      throw new Error(
        `option ${String(index)} states ${name} as something that is not a wire value`,
      );
    }
    params[name] = member;
  }
  return params;
}
