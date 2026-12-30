import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { get as getHttp } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { createServedServer } from '../examples/web/server.js';
import type { RunningServer } from '../examples/web/server.js';

/**
 * One submission intent is one server decision, whichever write route carries its retries.
 *
 * Both `POST /api/fixtures/:name/submissions` and `POST /api/queue/submissions` share one
 * principal-scoped ledger keyed by the client id and fingerprinted over fixture, artifact version
 * and values without the declared signature field. A replay returns the original report and
 * record, a conflict mutates nothing, and a refusal leaves the key unused for a corrected retry.
 */

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');
const MAX_STORED_SUBMISSIONS = 256;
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
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-idempotency-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

async function cookieFor(running: RunningServer, principal: string): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal }),
  });
  const pair = response.headers.getSetCookie()[0]?.split(';')[0];
  if (pair === undefined) throw new Error(`the server issued no cookie for ${principal}`);
  return pair;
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

async function servedValues(
  running: RunningServer,
  fixture: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Record<string, unknown>> {
  const response = await fetch(`${running.url}/api/fixtures/${fixture}`, {
    headers: { ...headers, accept: 'application/json' },
  });
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body['values'])) {
    throw new Error(`${fixture} served no record values`);
  }
  return { ...body['values'] };
}

async function postJson(
  running: RunningServer,
  route: string,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<{ readonly status: number; readonly body: unknown }> {
  const response = await fetch(`${running.url}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const answer: unknown = await response.json();
  return { status: response.status, body: answer };
}

async function getJson(
  running: RunningServer,
  route: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<{ readonly status: number; readonly body: unknown }> {
  const response = await fetch(`${running.url}${route}`, {
    headers: { ...headers, accept: 'application/json' },
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
}

/** Sends the path unchanged, without fetch's URL parser normalizing dot segments first. */
async function getRawJson(
  running: RunningServer,
  route: string,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const origin = new URL(running.url);
  return new Promise((resolve, reject) => {
    const request = getHttp(
      {
        hostname: origin.hostname,
        port: origin.port,
        path: route,
        headers: { accept: 'application/json' },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          try {
            const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve({ status: response.statusCode ?? 0, body });
          } catch (error) {
            reject(error instanceof Error ? error : new Error('the response was not JSON'));
          }
        });
      },
    );
    request.on('error', reject);
  });
}

interface SealedAnswer {
  readonly report: string;
  readonly by: unknown;
  readonly record: Readonly<Record<string, unknown>>;
  readonly duplicate: unknown;
}

function sealedOf(body: unknown): SealedAnswer {
  if (!isRecord(body) || typeof body['report'] !== 'string' || !isRecord(body['record'])) {
    throw new Error('the submission answer carried no sealed record');
  }
  return {
    report: body['report'],
    by: body['by'],
    record: body['record'],
    duplicate: body['duplicate'],
  };
}

function refusedOf(body: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(body) || !isRecord(body['refused'])) {
    throw new Error('the answer carried no refusal');
  }
  return body['refused'];
}

function recordIdOf(record: Readonly<Record<string, unknown>>): string {
  const id = record['id'];
  if (typeof id !== 'string') throw new Error('the record states no id');
  return id;
}

async function recordIds(
  running: RunningServer,
  headers: Readonly<Record<string, string>> = {},
  fixture?: string,
): Promise<readonly string[]> {
  const query = fixture === undefined ? '' : `?fixture=${encodeURIComponent(fixture)}`;
  const answer = await getJson(running, `/api/records${query}`, headers);
  const records = isRecord(answer.body) ? answer.body['records'] : undefined;
  if (answer.status !== 200 || !Array.isArray(records)) {
    throw new Error('the records endpoint answered no list');
  }
  return records.flatMap((entry) =>
    isRecord(entry) && typeof entry['id'] === 'string' ? [entry['id']] : [],
  );
}

async function queueRecordOf(
  running: RunningServer,
  clientId: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Readonly<Record<string, unknown>> | null> {
  const answer = await getJson(
    running,
    `/api/queue/submissions/${encodeURIComponent(clientId)}`,
    headers,
  );
  if (answer.status !== 200 || !isRecord(answer.body)) {
    throw new Error('the queue status answered no object');
  }
  const record = answer.body['record'];
  if (record === null) return null;
  if (!isRecord(record)) throw new Error('the queue status answered no record or null');
  return record;
}

interface Attempt {
  readonly artifactVersion: number;
  readonly values: Readonly<Record<string, unknown>>;
}

async function expectRefusalStoresNothing(
  running: RunningServer,
  fixture: string,
  clientId: string,
  attempt: Attempt,
  expected: { readonly status: number; readonly reason: string },
  headers: Readonly<Record<string, string>> = {},
): Promise<void> {
  const answer = await postJson(
    running,
    `/api/fixtures/${fixture}/submissions`,
    { clientId, ...attempt },
    headers,
  );
  expect(answer.status).toBe(expected.status);
  expect(refusedOf(answer.body)['reason']).toBe(expected.reason);
  expect(await queueRecordOf(running, clientId, headers)).toBeNull();
  expect(await recordIds(running, headers)).toEqual([]);
}

async function expectCorrectedRetrySealsOnce(
  running: RunningServer,
  fixture: string,
  clientId: string,
  corrected: Attempt,
  headers: Readonly<Record<string, string>> = {},
): Promise<SealedAnswer> {
  const answer = await postJson(
    running,
    `/api/fixtures/${fixture}/submissions`,
    { clientId, ...corrected },
    headers,
  );
  expect(answer.status).toBe(200);
  const sealed = sealedOf(answer.body);
  expect(sealed.duplicate).toBe(false);
  const id = recordIdOf(sealed.record);
  expect(await recordIds(running, headers)).toEqual([id]);
  const held = await queueRecordOf(running, clientId, headers);
  if (held === null) throw new Error('the corrected retry stored no queue entry');
  expect(recordIdOf(held)).toBe(id);
  return sealed;
}

describe('submission idempotency', () => {
  it('replays an interactive submission without sealing a second record', async () => {
    const running = await server();
    const fixture = 'signup';
    const version = await artifactVersion(fixture);
    const values = await servedValues(running, fixture);
    const body = { clientId: 'interactive-replay', artifactVersion: version, values };

    const first = await postJson(running, `/api/fixtures/${fixture}/submissions`, body);
    expect(first.status).toBe(200);
    const original = sealedOf(first.body);
    expect(original.by).toBe('server');
    expect(original.duplicate).toBe(false);
    const id = recordIdOf(original.record);
    expect(await recordIds(running, {}, fixture)).toEqual([id]);

    const replay = await postJson(running, `/api/fixtures/${fixture}/submissions`, body);
    expect(replay.status).toBe(200);
    const replayed = sealedOf(replay.body);
    expect(replayed.by).toBe('server');
    expect(replayed.duplicate).toBe(true);
    expect(replayed.report).toBe(original.report);
    expect(JSON.stringify(replayed.record)).toBe(JSON.stringify(original.record));
    expect(await recordIds(running, {}, fixture)).toEqual([id]);
  });

  it('shares one ledger across both write routes in both directions', async () => {
    const running = await server();
    const fixture = 'signup';
    const version = await artifactVersion(fixture);
    const values = await servedValues(running, fixture);

    const interactiveFirst = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId: 'cross-interactive-first',
      artifactVersion: version,
      values,
    });
    expect(interactiveFirst.status).toBe(200);
    const interactiveAnswer = sealedOf(interactiveFirst.body);
    expect(interactiveAnswer.duplicate).toBe(false);

    const queueReplay = await postJson(running, '/api/queue/submissions', {
      clientId: 'cross-interactive-first',
      fixture,
      artifactVersion: version,
      values,
    });
    expect(queueReplay.status).toBe(200);
    const queueAnswer = sealedOf(queueReplay.body);
    expect(queueAnswer.duplicate).toBe(true);
    expect(queueAnswer.report).toBe(interactiveAnswer.report);
    expect(JSON.stringify(queueAnswer.record)).toBe(JSON.stringify(interactiveAnswer.record));

    const queueFirst = await postJson(running, '/api/queue/submissions', {
      clientId: 'cross-queue-first',
      fixture,
      artifactVersion: version,
      values,
    });
    expect(queueFirst.status).toBe(200);
    const queueFirstAnswer = sealedOf(queueFirst.body);
    expect(queueFirstAnswer.duplicate).toBe(false);

    const interactiveReplay = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId: 'cross-queue-first',
      artifactVersion: version,
      values,
    });
    expect(interactiveReplay.status).toBe(200);
    const interactiveReplayAnswer = sealedOf(interactiveReplay.body);
    expect(interactiveReplayAnswer.duplicate).toBe(true);
    expect(interactiveReplayAnswer.report).toBe(queueFirstAnswer.report);
    expect(JSON.stringify(interactiveReplayAnswer.record)).toBe(
      JSON.stringify(queueFirstAnswer.record),
    );
    expect(await recordIds(running, {}, fixture)).toEqual([
      recordIdOf(queueFirstAnswer.record),
      recordIdOf(interactiveAnswer.record),
    ]);
  });

  it('replays a signed fixture when the retry supplies a newly captured signature', async () => {
    const running = await server();
    const fixture = 'request-info';
    const version = await artifactVersion(fixture);
    const values = await servedValues(running, fixture);
    const capture = async (): Promise<Readonly<Record<string, unknown>>> => {
      const answer = await postJson(running, `/api/fixtures/${fixture}/signature`, { values });
      expect(answer.status).toBe(200);
      if (!isRecord(answer.body) || !isRecord(answer.body['signature'])) {
        throw new Error('the signer returned no signature');
      }
      return answer.body['signature'];
    };
    const signatureOne = await capture();
    const signatureTwo = await capture();
    expect(signatureTwo['id']).not.toBe(signatureOne['id']);

    const interactiveFirst = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId: 'signed-interactive-first',
      artifactVersion: version,
      values: { ...values, f_signature: signatureOne },
    });
    expect(interactiveFirst.status).toBe(200);
    const interactiveAnswer = sealedOf(interactiveFirst.body);
    expect(interactiveAnswer.duplicate).toBe(false);
    const signatureThree = await capture();
    const queuedReplay = await postJson(running, '/api/queue/submissions', {
      clientId: 'signed-interactive-first',
      fixture,
      artifactVersion: version,
      values: { ...values, f_signature: signatureThree },
    });
    expect(queuedReplay.status).toBe(200);
    const queuedAnswer = sealedOf(queuedReplay.body);
    expect(queuedAnswer.duplicate).toBe(true);
    expect(queuedAnswer.report).toBe(interactiveAnswer.report);
    expect(JSON.stringify(queuedAnswer.record)).toBe(JSON.stringify(interactiveAnswer.record));

    const queueFirst = await postJson(running, '/api/queue/submissions', {
      clientId: 'signed-queue-first',
      fixture,
      artifactVersion: version,
      values: { ...values, f_signature: signatureTwo },
    });
    expect(queueFirst.status).toBe(200);
    const queueFirstAnswer = sealedOf(queueFirst.body);
    expect(queueFirstAnswer.duplicate).toBe(false);
    const signatureFour = await capture();
    const interactiveReplay = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId: 'signed-queue-first',
      artifactVersion: version,
      values: { ...values, f_signature: signatureFour },
    });
    expect(interactiveReplay.status).toBe(200);
    const interactiveReplayAnswer = sealedOf(interactiveReplay.body);
    expect(interactiveReplayAnswer.duplicate).toBe(true);
    expect(interactiveReplayAnswer.report).toBe(queueFirstAnswer.report);
    expect(JSON.stringify(interactiveReplayAnswer.record)).toBe(
      JSON.stringify(queueFirstAnswer.record),
    );
    expect(await recordIds(running, {}, fixture)).toEqual([
      recordIdOf(queueFirstAnswer.record),
      recordIdOf(interactiveAnswer.record),
    ]);
  });

  it('collapses concurrent submissions with one key into a single seal', async () => {
    const running = await server();
    const fixture = 'signup';
    const version = await artifactVersion(fixture);
    const values = await servedValues(running, fixture);
    const body = { clientId: 'concurrent-replay', artifactVersion: version, values };

    const answers = await Promise.all(
      Array.from({ length: 5 }, () =>
        postJson(running, `/api/fixtures/${fixture}/submissions`, body),
      ),
    );
    for (const answer of answers) expect(answer.status).toBe(200);
    const sealed = answers.map((answer) => sealedOf(answer.body));
    const originals = sealed.filter((answer) => answer.duplicate === false);
    const replays = sealed.filter((answer) => answer.duplicate === true);
    expect(originals).toHaveLength(1);
    expect(replays).toHaveLength(4);
    const original = originals[0];
    if (original === undefined) throw new Error('no first seal recorded');
    const id = recordIdOf(original.record);
    for (const replay of replays) {
      expect(replay.report).toBe(original.report);
      expect(JSON.stringify(replay.record)).toBe(JSON.stringify(original.record));
    }
    expect(sealed.every((answer) => recordIdOf(answer.record) === id)).toBe(true);
    expect(await recordIds(running, {}, fixture)).toEqual([id]);
  });

  it('refuses another principal reusing a sealed client id without revealing or overwriting it', async () => {
    const running = await server();
    const fixture = 'signup';
    const version = await artifactVersion(fixture);
    const values = await servedValues(running, fixture);
    const ownerHeaders = { cookie: await cookieFor(running, 'default') };
    const strangerHeaders = { cookie: await cookieFor(running, 'withheld') };
    const clientId = 'owned-client-id';

    const sealed = await postJson(
      running,
      `/api/fixtures/${fixture}/submissions`,
      { clientId, artifactVersion: version, values },
      ownerHeaders,
    );
    expect(sealed.status).toBe(200);
    const original = sealedOf(sealed.body);
    const id = recordIdOf(original.record);

    const conflict = await postJson(
      running,
      `/api/fixtures/${fixture}/submissions`,
      { clientId, artifactVersion: version, values },
      strangerHeaders,
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({
      refused: { reason: 'client_id_conflict', by: 'server' },
    });

    const queueConflict = await postJson(
      running,
      '/api/queue/submissions',
      { clientId, fixture, artifactVersion: version, values },
      strangerHeaders,
    );
    expect(queueConflict.status).toBe(409);
    expect(queueConflict.body).toEqual({
      refused: { reason: 'client_id_conflict', by: 'server' },
    });

    expect(await recordIds(running, ownerHeaders, fixture)).toEqual([id]);
    const detail = await getJson(running, `/api/records/${encodeURIComponent(id)}`, ownerHeaders);
    expect(detail.status).toBe(200);
    const record = isRecord(detail.body) ? detail.body['record'] : undefined;
    if (!isRecord(record)) throw new Error('the record detail carried no record');
    expect(record['report']).toBe(original.report);

    expect(await recordIds(running, strangerHeaders, fixture)).toEqual([]);
    const strangerDetail = await getJson(
      running,
      `/api/records/${encodeURIComponent(id)}`,
      strangerHeaders,
    );
    expect(strangerDetail.status).toBe(404);
    expect(await queueRecordOf(running, clientId, strangerHeaders)).toBeNull();
    const ownerHeld = await queueRecordOf(running, clientId, ownerHeaders);
    if (ownerHeld === null) throw new Error('the owner queue status held no record');
    expect(recordIdOf(ownerHeld)).toBe(id);
  });

  it('refuses same-principal key reuse with changed values, fixture or version before version validation', async () => {
    const running = await server();
    const fixture = 'signup';
    const version = await artifactVersion(fixture);
    const values = await servedValues(running, fixture);
    const clientId = 'payload-conflict';

    const sealed = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId,
      artifactVersion: version,
      values,
    });
    expect(sealed.status).toBe(200);
    const original = sealedOf(sealed.body);
    const id = recordIdOf(original.record);

    const changedValues = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId,
      artifactVersion: version,
      values: { ...values, f_full_name: 'Grace Hopper' },
    });
    expect(changedValues.status).toBe(409);
    expect(changedValues.body).toEqual({
      refused: { reason: 'client_id_payload_conflict', by: 'server' },
    });

    const changedFixture = await postJson(running, '/api/fixtures/access-handover/submissions', {
      clientId,
      artifactVersion: version,
      values: await servedValues(running, 'access-handover'),
    });
    expect(changedFixture.status).toBe(409);
    expect(changedFixture.body).toEqual({
      refused: { reason: 'client_id_payload_conflict', by: 'server' },
    });

    const changedVersion = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId,
      artifactVersion: version + 1,
      values,
    });
    expect(changedVersion.status).toBe(409);
    expect(changedVersion.body).toEqual({
      refused: { reason: 'client_id_payload_conflict', by: 'server' },
    });

    const freshWrongVersion = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId: 'fresh-wrong-version',
      artifactVersion: version + 1,
      values,
    });
    expect(freshWrongVersion.status).toBe(409);
    expect(refusedOf(freshWrongVersion.body)).toEqual({
      reason: 'artifact_version_mismatch',
      expected: version,
      offered: version + 1,
      by: 'server',
    });
    expect(await recordIds(running, {}, fixture)).toEqual([id]);
  });

  describe('client id validation', () => {
    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['oversized', 'a'.repeat(201)],
      ['illegal characters', 'not a valid id'],
    ])('refuses a %s client id on both write routes and queue status', async (_label, clientId) => {
      const running = await server();
      const fixture = 'signup';
      const version = await artifactVersion(fixture);
      const values = await servedValues(running, fixture);
      const keyed: { readonly clientId?: unknown } = clientId === undefined ? {} : { clientId };

      const interactive = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
        ...keyed,
        artifactVersion: version,
        values,
      });
      expect(interactive.status).toBe(400);
      expect(interactive.body).toEqual({
        refused: { reason: 'invalid_client_id', by: 'server' },
      });

      const queued = await postJson(running, '/api/queue/submissions', {
        ...keyed,
        fixture,
        artifactVersion: version,
        values,
      });
      expect(queued.status).toBe(400);
      expect(queued.body).toEqual({
        refused: { reason: 'invalid_client_id', by: 'server' },
      });

      const statusRoute =
        typeof clientId === 'string' && clientId !== ''
          ? `/api/queue/submissions/${encodeURIComponent(clientId)}`
          : '/api/queue/submissions';
      const status = await getJson(running, statusRoute);
      expect(status.status).toBe(400);
      expect(status.body).toEqual({
        refused: { reason: 'invalid_client_id', by: 'server' },
      });
      expect(await recordIds(running, {}, fixture)).toEqual([]);
    });

    it('accepts the full allowed alphabet up to the 200-character limit', async () => {
      const running = await server();
      const fixture = 'signup';
      const version = await artifactVersion(fixture);
      const values = await servedValues(running, fixture);
      const clientId = `${'a'.repeat(194)}._:-0Z`;
      expect(clientId).toHaveLength(200);

      const answer = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
        clientId,
        artifactVersion: version,
        values,
      });
      expect(answer.status).toBe(200);
      expect(sealedOf(answer.body).duplicate).toBe(false);
    });

    it('reads queue status for a client id containing an encoded colon', async () => {
      const running = await server();
      const fixture = 'signup';
      const version = await artifactVersion(fixture);
      const values = await servedValues(running, fixture);
      const clientId = 'submission:2026-12-29T20:22:59Z';

      const sealed = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
        clientId,
        artifactVersion: version,
        values,
      });
      expect(sealed.status).toBe(200);
      const status = await getJson(
        running,
        `/api/queue/submissions/${encodeURIComponent(clientId)}`,
      );
      expect(status.status).toBe(200);
      expect(status.body).toEqual({
        clientId,
        record: sealedOf(sealed.body).record,
      });
    });

    it.each(['.', '..'])(
      'reads queue status for the valid dot-segment client id %s',
      async (clientId) => {
        const running = await server();
        const fixture = 'signup';
        const version = await artifactVersion(fixture);
        const values = await servedValues(running, fixture);

        const sealed = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
          clientId,
          artifactVersion: version,
          values,
        });
        expect(sealed.status).toBe(200);
        const status = await getRawJson(
          running,
          `/api/queue/submissions/${encodeURIComponent(clientId)}`,
        );
        expect(status.status).toBe(200);
        expect(status.body).toEqual({
          clientId,
          record: sealedOf(sealed.body).record,
        });
      },
    );
  });

  describe('a refusal does not consume its client id', () => {
    it('leaves a forbidden write unrecorded and seals the corrected retry once', async () => {
      const running = await server();
      const fixture = 'signup';
      const version = await artifactVersion(fixture);
      const headers = { cookie: await cookieFor(running, 'drifted') };
      const values = await servedValues(running, fixture, headers);
      const withoutBudget = { ...values };
      delete withoutBudget['f_budget'];
      const clientId = 'refusal-write-forbidden';

      await expectRefusalStoresNothing(
        running,
        fixture,
        clientId,
        {
          artifactVersion: version,
          values: { f_budget: { minor: '1', currency: 'AUD', scale: 2 } },
        },
        { status: 403, reason: 'write_forbidden' },
        headers,
      );
      const sealed = await expectCorrectedRetrySealsOnce(
        running,
        fixture,
        clientId,
        { artifactVersion: version, values: withoutBudget },
        headers,
      );
      expect(sealed.duplicate).toBe(false);
    });

    it('leaves a blocked verdict unrecorded and seals the corrected retry once', async () => {
      const running = await server();
      const fixture = 'home-inspection';
      const version = await artifactVersion(fixture);
      const values = await servedValues(running, fixture);
      const clientId = 'refusal-not-submittable';

      await expectRefusalStoresNothing(
        running,
        fixture,
        clientId,
        { artifactVersion: version, values },
        { status: 409, reason: 'not_submittable' },
      );
      const signed = await postJson(running, `/api/fixtures/${fixture}/signature`, { values });
      expect(signed.status).toBe(200);
      if (!isRecord(signed.body) || !isRecord(signed.body['signature'])) {
        throw new Error('the signer returned no signature');
      }
      const sealed = await expectCorrectedRetrySealsOnce(running, fixture, clientId, {
        artifactVersion: version,
        values: { ...values, f_baseline: '50', f_signature: signed.body['signature'] },
      });
      expect(sealed.duplicate).toBe(false);
    });

    it('leaves a failed verification unrecorded and seals the corrected retry once', async () => {
      const running = await server();
      const fixture = 'request-info';
      const version = await artifactVersion(fixture);
      const values = await servedValues(running, fixture);
      const signed = await postJson(running, `/api/fixtures/${fixture}/signature`, { values });
      expect(signed.status).toBe(200);
      if (!isRecord(signed.body) || !isRecord(signed.body['signature'])) {
        throw new Error('the signer returned no signature');
      }
      const signature = signed.body['signature'];
      const clientId = 'refusal-verification-failed';

      await expectRefusalStoresNothing(
        running,
        fixture,
        clientId,
        {
          artifactVersion: version,
          values: { ...values, f_signature: { ...signature, dataHash: 'f'.repeat(64) } },
        },
        { status: 400, reason: 'verification_failed' },
      );
      const sealed = await expectCorrectedRetrySealsOnce(running, fixture, clientId, {
        artifactVersion: version,
        values: { ...values, f_signature: signature },
      });
      expect(sealed.duplicate).toBe(false);
    });

    it('leaves an invalid value unrecorded and seals the corrected retry once', async () => {
      const running = await server();
      const fixture = 'signup';
      const version = await artifactVersion(fixture);
      const values = await servedValues(running, fixture);
      const clientId = 'refusal-invalid-value';

      await expectRefusalStoresNothing(
        running,
        fixture,
        clientId,
        { artifactVersion: version, values: { ...values, f_visits: 'many' } },
        { status: 400, reason: 'invalid_value' },
      );
      const sealed = await expectCorrectedRetrySealsOnce(running, fixture, clientId, {
        artifactVersion: version,
        values,
      });
      expect(sealed.duplicate).toBe(false);
    });

    it('leaves a version mismatch unrecorded and seals the corrected retry once', async () => {
      const running = await server();
      const fixture = 'signup';
      const version = await artifactVersion(fixture);
      const values = await servedValues(running, fixture);
      const clientId = 'refusal-version-mismatch';

      await expectRefusalStoresNothing(
        running,
        fixture,
        clientId,
        { artifactVersion: version + 1, values },
        { status: 409, reason: 'artifact_version_mismatch' },
      );
      const sealed = await expectCorrectedRetrySealsOnce(running, fixture, clientId, {
        artifactVersion: version,
        values,
      });
      expect(sealed.duplicate).toBe(false);
    });
  });

  it('refuses an own __proto__ member as an undeclared value instead of failing the fingerprint', async () => {
    const running = await server();
    const fixture = 'signup';
    const version = await artifactVersion(fixture);
    const values = Object.fromEntries([
      ...Object.entries(await servedValues(running, fixture)),
      ['__proto__', { polluted: true }],
    ]);

    const answer = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId: 'proto-member',
      artifactVersion: version,
      values,
    });
    expect(answer.status).toBe(400);
    expect(refusedOf(answer.body)['reason']).toBe('undeclared_value');
    expect(refusedOf(answer.body)['fieldId']).toBe('__proto__');
    expect(await recordIds(running, {}, fixture)).toEqual([]);
  });

  // 257 real submissions through the served process; the default 5 s per-test bound is tight
  // when the other server suites share the CPU.
  it('evicts the oldest stored submissions from every read route at the retention cap', async () => {
    const running = await server();
    const fixture = 'rate-table';
    const version = await artifactVersion(fixture);
    const values = await servedValues(running, fixture);
    const clientIds = Array.from(
      { length: MAX_STORED_SUBMISSIONS + 1 },
      (_, index) => `evict-${String(index)}`,
    );
    const recordIdsInOrder: string[] = [];
    for (const clientId of clientIds) {
      const answer = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
        clientId,
        artifactVersion: version,
        values,
      });
      expect(answer.status).toBe(200);
      recordIdsInOrder.push(recordIdOf(sealedOf(answer.body).record));
    }

    const oldestId = recordIdsInOrder[0];
    const oldestClientId = clientIds[0];
    const newestId = recordIdsInOrder[MAX_STORED_SUBMISSIONS];
    const newestClientId = clientIds[MAX_STORED_SUBMISSIONS];
    if (
      oldestId === undefined ||
      oldestClientId === undefined ||
      newestId === undefined ||
      newestClientId === undefined
    ) {
      throw new Error('the submission loop sealed no records');
    }

    const listed = await recordIds(running, {}, fixture);
    expect(listed).toHaveLength(MAX_STORED_SUBMISSIONS);
    expect(listed[0]).toBe(newestId);
    expect(listed.at(-1)).toBe(recordIdsInOrder[1]);
    expect(listed).not.toContain(oldestId);

    const evictedDetail = await getJson(running, `/api/records/${encodeURIComponent(oldestId)}`);
    expect(evictedDetail.status).toBe(404);
    const newestDetail = await getJson(running, `/api/records/${encodeURIComponent(newestId)}`);
    expect(newestDetail.status).toBe(200);
    expect(await queueRecordOf(running, oldestClientId)).toBeNull();
    const heldNewest = await queueRecordOf(running, newestClientId);
    if (heldNewest === null) throw new Error('the newest submission left the ledger');
    expect(recordIdOf(heldNewest)).toBe(newestId);

    // Reusing the evicted key after eviction is a fresh submission, not a duplicate: the old
    // record is gone, so the ledger seals a new record and still holds exactly the cap.
    const reposted = await postJson(running, `/api/fixtures/${fixture}/submissions`, {
      clientId: oldestClientId,
      artifactVersion: version,
      values,
    });
    expect(reposted.status).toBe(200);
    const resealed = sealedOf(reposted.body);
    expect(resealed.duplicate).toBe(false);
    const freshId = recordIdOf(resealed.record);
    expect(freshId).not.toBe(oldestId);
    expect(await recordIds(running, {}, fixture)).toHaveLength(MAX_STORED_SUBMISSIONS);
  }, 15_000);
});
