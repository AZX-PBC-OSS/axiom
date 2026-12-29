import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { createServedServer } from '../examples/web/server.js';
import type { RunningServer } from '../examples/web/server.js';

/**
 * The identity a request acts under is resolved by the server, per request.
 *
 * The cookie is an opaque name for one of this process's sessions: it carries no principal the
 * caller can read or write. A request may instead carry a bearer session it asked for, and that
 * session wins over an ambient cookie — which is what lets a queued record flush as the
 * principal it was queued under, even when another tab has since changed the browser's cookie.
 */

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');
const SERVERS: RunningServer[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  while (SERVERS.length > 0) await SERVERS.pop()?.close();
  while (DIRECTORIES.length > 0) {
    const directory = DIRECTORIES.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function server(): Promise<RunningServer> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-identity-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

async function issueCookie(running: RunningServer, principal: string): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal }),
  });
  const pair = response.headers.getSetCookie()[0]?.split(';')[0];
  if (pair === undefined) throw new Error(`the server issued no cookie for ${principal}`);
  return pair;
}

async function issueBearer(running: RunningServer, principal: string): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal, mode: 'bearer' }),
  });
  const answer: unknown = await response.json();
  if (!response.ok || !isRecord(answer) || typeof answer['token'] !== 'string') {
    throw new Error(`the server issued no bearer session for ${principal}`);
  }
  return answer['token'];
}

/** The field ids the projection names as values the server holds and did not deliver. */
async function redactedFields(
  running: RunningServer,
  headers: Readonly<Record<string, string>>,
): Promise<readonly string[]> {
  const response = await fetch(`${running.url}/api/fixtures/signup`, {
    headers: { ...headers, accept: 'application/json' },
  });
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body['redacted'])) throw new Error('no redacted list');
  return body['redacted'].flatMap((entry) =>
    isRecord(entry) && typeof entry['fieldId'] === 'string' ? [entry['fieldId']] : [],
  );
}

async function artifactVersion(fixture: string): Promise<number> {
  const artifact = parseRestrictedJson(
    await readFile(
      path.join(REPOSITORY_ROOT, `spec/corpus/business-process/${fixture}/artifact.json`),
      'utf8',
    ),
  );
  if (!isRecord(artifact) || typeof artifact['schemaVersion'] !== 'number') {
    throw new Error(`${fixture}/artifact.json states no version`);
  }
  return artifact['schemaVersion'];
}

describe('the served identity', () => {
  it('names a server-side session with an opaque cookie, not a principal', async () => {
    const running = await server();
    const response = await fetch(`${running.url}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ principal: 'auditor' }),
    });
    const setCookie = response.headers.getSetCookie()[0] ?? '';
    const pair = setCookie.split(';')[0] ?? '';
    const [name, value = ''] = pair.split('=');
    // The cookie names a session this process holds. It does not name the principal, so a
    // caller cannot read an identity out of it, and it is long enough not to be guessed.
    expect(name).toBe('axiom_demo_session');
    expect(pair).not.toContain('auditor');
    expect(value.length).toBeGreaterThanOrEqual(32);
  });

  it('lets a bearer session state the principal even when the cookie names another', async () => {
    const running = await server();
    // The browser's ambient session is the default principal, which may read the contacts.
    const ambient = await issueCookie(running, 'default');
    const scoped = await issueBearer(running, 'withheld');

    const ambientView = await redactedFields(running, { cookie: ambient });
    expect(ambientView).toEqual([]);

    const scopedView = await redactedFields(running, {
      cookie: ambient,
      authorization: `Bearer ${scoped}`,
    });
    expect([...scopedView].sort()).toEqual(['f_email', 'f_phone']);
  });

  it('files a queued record under the principal its bearer session names', async () => {
    const running = await server();
    const ambient = await issueCookie(running, 'default');
    const scoped = await issueBearer(running, 'withheld');

    const record = await fetch(`${running.url}/api/fixtures/signup`, {
      headers: { authorization: `Bearer ${scoped}`, accept: 'application/json' },
    });
    const payload: unknown = await record.json();
    if (!isRecord(payload) || !isRecord(payload['values'])) throw new Error('no served values');

    const submitted = await fetch(`${running.url}/api/queue/submissions`, {
      method: 'POST',
      headers: {
        cookie: ambient,
        authorization: `Bearer ${scoped}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        clientId: 'queued-under-withheld',
        fixture: 'signup',
        artifactVersion: await artifactVersion('signup'),
        values: payload['values'],
      }),
    });
    expect(submitted.status).toBe(200);
    const answer: unknown = await submitted.json();
    if (!isRecord(answer) || !isRecord(answer['record'])) throw new Error('no stored record');
    expect(answer['record']['principal']).toBe('withheld');
  });

  it.each(['f_client_name', 'f_case_ref', 'f_staff_ref'])(
    'refuses a referrer write to the server-held or hidden %s',
    async (fieldId) => {
      const running = await server();
      const scoped = await issueBearer(running, 'referrer');
      const response = await fetch(`${running.url}/api/fixtures/access-handover/submissions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${scoped}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          clientId: `identity-referrer-write-${fieldId}`,
          artifactVersion: await artifactVersion('access-handover'),
          values: { f_summary: 'The client needs a ramp.', [fieldId]: 'attacker-controlled' },
        }),
      });
      expect(response.status).toBe(403);
      const body: unknown = await response.json();
      if (!isRecord(body) || !isRecord(body['refused'])) throw new Error('no write refusal');
      expect(body['refused']['reason']).toBe('write_forbidden');
      expect(body['refused']['fieldId']).toBe(fieldId);
    },
  );
});
