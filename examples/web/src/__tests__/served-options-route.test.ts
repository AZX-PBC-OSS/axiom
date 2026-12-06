import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { createServedServer } from '../../server.js';
import type { RunningServer } from '../../server.js';

/**
 * Real-route integration tests for `/api/options/s_availability`.
 *
 * Proves that a held booking inside the requested window never displaces earlier legal days, and
 * that cursor pagination over the requested window stays stable across concurrent record writes
 * with zero skipped or duplicated options.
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

interface ServedSlotPage {
  readonly items: readonly TimeslotValue[];
  readonly nextCursor: string | null;
}

async function servedApi(): Promise<RunningServer> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-served-options-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

async function sessionCookie(running: RunningServer, principal: string): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal }),
  });
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
  if (cookie === undefined) throw new Error(`no session cookie issued for ${principal}`);
  return cookie;
}

function isTimeslotValue(value: unknown): value is TimeslotValue {
  return (
    isRecord(value) &&
    typeof value['slotId'] === 'string' &&
    typeof value['localDate'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

function parseSlotPage(body: unknown): ServedSlotPage {
  if (!isRecord(body) || !Array.isArray(body['items'])) {
    throw new Error('availability route answered without an items array');
  }
  const nextCursor = body['nextCursor'];
  if (nextCursor !== null && typeof nextCursor !== 'string') {
    throw new Error('availability route answered with an invalid cursor');
  }
  const items: TimeslotValue[] = [];
  for (const entry of body['items']) {
    if (!isRecord(entry) || !isTimeslotValue(entry['value'])) {
      throw new Error('availability route returned a non-timeslot option');
    }
    items.push(entry['value']);
  }
  return { items, nextCursor };
}

async function fetchSlotPage(
  running: RunningServer,
  params: {
    readonly start: string;
    readonly end: string;
    readonly cursor?: string;
    readonly cookie?: string;
  },
): Promise<ServedSlotPage> {
  const query = new URLSearchParams({
    field: 'f_slot',
    fixture: 'scheduling',
    start: params.start,
    end: params.end,
  });
  if (params.cursor !== undefined) query.set('cursor', params.cursor);
  const response = await fetch(`${running.url}/api/options/s_availability?${query.toString()}`, {
    headers: params.cookie === undefined ? {} : { cookie: params.cookie },
  });
  expect(response.status).toBe(200);
  return parseSlotPage(await response.json());
}

async function collectAllSlots(
  running: RunningServer,
  params: { readonly start: string; readonly end: string; readonly cookie?: string },
): Promise<readonly TimeslotValue[]> {
  const collected: TimeslotValue[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await fetchSlotPage(running, {
      ...params,
      ...(cursor === undefined ? {} : { cursor }),
    });
    collected.push(...page.items);
    if (page.nextCursor === null) return collected;
    cursor = page.nextCursor;
  }
}

async function writeAgentSlot(
  running: RunningServer,
  cookie: string,
  slot: TimeslotValue,
): Promise<void> {
  const response = await fetch(`${running.url}/api/fixtures/scheduling/agent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ fieldId: 'f_slot', value: slot }),
  });
  expect(response.status).toBe(200);
}

describe('the served availability route', () => {
  it('keeps earlier legal days in the requested window alongside a later held booking', async () => {
    const running = await servedApi();
    const cookie = await sessionCookie(running, 'agent');

    // The scheduling seed holds `slot_1_2026-09-02` inside `2026-09-01..2026-09-05`.
    const initial = await collectAllSlots(running, {
      start: '2026-09-01',
      end: '2026-09-05',
      cookie,
    });
    const initialDays = [...new Set(initial.map((slot) => slot.localDate))];
    expect(initialDays).toEqual(['2026-09-01', '2026-09-02']);
    expect(initial.some((slot) => slot.slotId === 'slot_1_2026-09-02')).toBe(true);

    // Moving the held booking further into the window still preserves both earlier legal days.
    const laterHeld: TimeslotValue = {
      slotId: 'slot_1_2026-09-04',
      localDate: '2026-09-04',
      start: '2026-09-04T09:00:00.000Z',
      end: '2026-09-04T11:00:00.000Z',
    };
    await writeAgentSlot(running, cookie, laterHeld);

    const updated = await collectAllSlots(running, {
      start: '2026-09-01',
      end: '2026-09-05',
      cookie,
    });
    const updatedDays = [...new Set(updated.map((slot) => slot.localDate))];
    expect(updatedDays).toEqual(['2026-09-01', '2026-09-02', '2026-09-04']);
    expect(updated).toContainEqual(laterHeld);
  });

  it('does not offer a held booking outside the requested window', async () => {
    const running = await servedApi();
    const offered = await collectAllSlots(running, { start: '2026-09-03', end: '2026-09-05' });
    const days = [...new Set(offered.map((slot) => slot.localDate))];
    expect(days).toEqual(['2026-09-03', '2026-09-04']);
    expect(offered.some((slot) => slot.localDate === '2026-09-02')).toBe(false);
  });

  it('pages stably across concurrent record writes with zero skipped or duplicated options', async () => {
    const running = await servedApi();
    const cookie = await sessionCookie(running, 'agent');

    const baseline = await collectAllSlots(running, {
      start: '2026-09-01',
      end: '2026-09-05',
      cookie,
    });
    expect(baseline.length).toBeGreaterThan(8);

    // Begin a paginated walk over the window.
    const page1 = await fetchSlotPage(running, {
      start: '2026-09-01',
      end: '2026-09-05',
      cookie,
    });
    expect(page1.nextCursor).not.toBeNull();
    const cursor1 = page1.nextCursor;
    if (cursor1 === null) throw new Error('expected a second page cursor');

    // Concurrent write #1 inserts a custom earlier slot before Page 1's entries.
    const earlyCustomSlot: TimeslotValue = {
      slotId: 'slot_early_2026-09-01',
      localDate: '2026-09-01',
      start: '2026-09-01T07:00:00.000Z',
      end: '2026-09-01T08:00:00.000Z',
    };
    await writeAgentSlot(running, cookie, earlyCustomSlot);

    const page2 = await fetchSlotPage(running, {
      start: '2026-09-01',
      end: '2026-09-05',
      cursor: cursor1,
      cookie,
    });
    expect(page2.nextCursor).not.toBeNull();

    // Concurrent write #2 moves the held booking to a later day, reshaping future loads.
    const laterHeldSlot: TimeslotValue = {
      slotId: 'slot_1_2026-09-04',
      localDate: '2026-09-04',
      start: '2026-09-04T09:00:00.000Z',
      end: '2026-09-04T11:00:00.000Z',
    };
    await writeAgentSlot(running, cookie, laterHeldSlot);

    const paged: TimeslotValue[] = [...page1.items, ...page2.items];
    let cursor = page2.nextCursor;
    while (cursor !== null) {
      const next = await fetchSlotPage(running, {
        start: '2026-09-01',
        end: '2026-09-05',
        cursor,
        cookie,
      });
      paged.push(...next.items);
      cursor = next.nextCursor;
    }

    // Zero skips and zero duplicates: the walk matches the immutable projection from Page 1.
    const ids = paged.map((slot) => slot.slotId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(paged).toEqual(baseline);

    // A fresh request after the writes reflects the latest held booking without dropping earlier days.
    const refreshed = await collectAllSlots(running, {
      start: '2026-09-01',
      end: '2026-09-05',
      cookie,
    });
    expect(refreshed).toContainEqual(laterHeldSlot);
    expect(refreshed.some((slot) => slot.localDate === '2026-09-01')).toBe(true);
  });

  it('refuses unissued, cross-window, and cross-principal cursors', async () => {
    const running = await servedApi();
    const agentCookie = await sessionCookie(running, 'agent');
    const auditorCookie = await sessionCookie(running, 'auditor');

    // A raw numeric index cursor is never valid.
    const forged = await fetch(
      `${running.url}/api/options/s_availability?fixture=scheduling&start=2026-09-01&end=2026-09-05&cursor=1`,
      { headers: { cookie: agentCookie } },
    );
    expect(forged.status).toBe(400);
    expect(await forged.json()).toMatchObject({ refused: { reason: 'unknown_cursor' } });

    const first = await fetchSlotPage(running, {
      start: '2026-09-01',
      end: '2026-09-05',
      cookie: agentCookie,
    });
    expect(first.nextCursor).not.toBeNull();
    const token = first.nextCursor ?? '';

    // Reusing a cursor against a different requested window is refused.
    const wrongWindow = await fetch(
      `${running.url}/api/options/s_availability?fixture=scheduling&start=2026-09-02&end=2026-09-05&cursor=${encodeURIComponent(token)}`,
      { headers: { cookie: agentCookie } },
    );
    expect(wrongWindow.status).toBe(400);
    expect(await wrongWindow.json()).toMatchObject({ refused: { reason: 'unknown_cursor' } });

    // Reusing a cursor under a different principal is refused.
    const wrongPrincipal = await fetch(
      `${running.url}/api/options/s_availability?fixture=scheduling&start=2026-09-01&end=2026-09-05&cursor=${encodeURIComponent(token)}`,
      { headers: { cookie: auditorCookie } },
    );
    expect(wrongPrincipal.status).toBe(400);
    expect(await wrongPrincipal.json()).toMatchObject({ refused: { reason: 'unknown_cursor' } });
  });
});
