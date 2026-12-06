import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isRecord } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { createServedServer } from '../examples/web/server.js';
import type { RunningServer } from '../examples/web/server.js';

/**
 * The served availability domain keeps a booking offered under the same identity when a later
 * service day becomes the record's held window. The drive goes through the real session, agent
 * write and option routes so the rota, day-stamped id and pagination are tested together.
 */

const SERVERS: RunningServer[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  while (SERVERS.length > 0) await SERVERS.pop()?.close();
  while (DIRECTORIES.length > 0) {
    const directory = DIRECTORIES.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

async function server(): Promise<RunningServer> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-options-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

async function session(running: RunningServer, principal: string): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal }),
  });
  const pair = response.headers.getSetCookie()[0]?.split(';')[0];
  if (pair === undefined) throw new Error(`the server issued no session for ${principal}`);
  return pair;
}

async function optionValues(running: RunningServer, cookie: string): Promise<readonly unknown[]> {
  const values: unknown[] = [];
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({
      fixture: 'scheduling',
      start: '2026-09-01',
      end: '2026-09-05',
    });
    if (cursor !== undefined) query.set('cursor', cursor);
    const response = await fetch(`${running.url}/api/options/s_availability?${query.toString()}`, {
      headers: { cookie },
    });
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body['items'])) {
      throw new Error('the option route answered no items');
    }
    values.push(...body['items'].map((item) => (isRecord(item) ? item['value'] : undefined)));
    const next = body['nextCursor'];
    if (next !== null && typeof next !== 'string') {
      throw new Error('the option route answered an invalid cursor');
    }
    cursor = next ?? undefined;
  } while (cursor !== undefined);
  return values;
}

describe('the served availability domain', () => {
  it('keeps the next day’s held late window on its own rota when availability reloads', async () => {
    const running = await server();
    const agent = await session(running, 'agent');
    const lateWindow = {
      slotId: 'slot_1_2026-09-03',
      localDate: '2026-09-03',
      start: '2026-09-03T23:00:00.000Z',
      end: '2026-09-04T01:00:00.000Z',
    } as const;
    const written = await fetch(`${running.url}/api/fixtures/scheduling/agent`, {
      method: 'POST',
      headers: { cookie: agent, 'content-type': 'application/json' },
      body: JSON.stringify({ fieldId: 'f_slot', value: lateWindow }),
    });
    expect(written.status).toBe(200);

    // The held day must not move into the first day's daytime rota and lose the booking whose
    // identity the domain stamped with that day.
    const values = await optionValues(running, agent);
    expect(
      values.filter((value) => isRecord(value) && value['localDate'] === lateWindow.localDate),
    ).toEqual([lateWindow]);
  });
});
