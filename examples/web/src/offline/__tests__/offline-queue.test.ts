import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLAIM_LEASE_MS, createSubmissionQueue, retryDelayMs, sortEntries } from '../queue';
import type { QueueSnapshot } from '../queue';
import { outcomeFromResponse, queuePath, refusalText, sendQueuedSubmission } from '../sender';
import { statusText } from '../status';
import type { StatusView } from '../status';
import type { ClaimRequest, QueueBackend, QueuedSubmission, SendOutcome } from '../types';

function entry(clientId: string, queuedAt: string): QueuedSubmission {
  return {
    payloadVersion: 1,
    clientId,
    fixture: 'request-info',
    schemaId: 's_request_info',
    artifactVersion: 1,
    principal: 'default',
    values: { f_response_ref: 'resp-4411' },
    signatureFieldId: null,
    reportHash: `hash-${clientId}`,
    reportText: '{}',
    queuedAt,
    status: 'queued',
    attempts: 0,
    nextAttemptAt: null,
    claimToken: null,
    claimedAt: null,
    failure: null,
  };
}

/** A faithful-enough store for the state machine: the lease and backoff rules are the point. */
class MemoryBackend implements QueueBackend {
  readonly rows = new Map<string, QueuedSubmission>();

  async enqueue(next: QueuedSubmission): Promise<QueuedSubmission> {
    const held = this.rows.get(next.clientId);
    if (held !== undefined) return held;
    this.rows.set(next.clientId, next);
    return next;
  }

  async list(): Promise<readonly QueuedSubmission[]> {
    return [...this.rows.values()];
  }

  async quarantined(): Promise<readonly never[]> {
    return [];
  }

  async discard(clientId: string): Promise<boolean> {
    return this.rows.delete(clientId);
  }

  async discardQuarantined(): Promise<number> {
    return 0;
  }

  async claimNext(request: ClaimRequest): Promise<QueuedSubmission | undefined> {
    const now = Date.parse(request.now);
    const due = sortEntries(
      [...this.rows.values()].filter((row) => {
        if (row.status === 'failed') return false;
        if (row.status === 'queued') {
          return row.nextAttemptAt === null || Date.parse(row.nextAttemptAt) <= now;
        }
        return row.claimedAt === null || Date.parse(row.claimedAt) + request.leaseMs <= now;
      }),
    )[0];
    if (due === undefined) return undefined;
    const claimed: QueuedSubmission = {
      ...due,
      status: 'claimed',
      claimToken: request.token,
      claimedAt: request.now,
      failure: null,
    };
    this.rows.set(claimed.clientId, claimed);
    return claimed;
  }

  async complete(clientId: string, token: string): Promise<boolean> {
    const held = this.rows.get(clientId);
    if (held === undefined || held.claimToken !== token) return false;
    this.rows.delete(clientId);
    return true;
  }

  async fail(clientId: string, token: string, reason: string): Promise<boolean> {
    const held = this.rows.get(clientId);
    if (held === undefined || held.claimToken !== token) return false;
    this.rows.set(clientId, {
      ...held,
      status: 'failed',
      claimToken: null,
      claimedAt: null,
      failure: reason,
    });
    return true;
  }

  async retry(clientId: string, token: string, nextAttemptAt: string): Promise<boolean> {
    const held = this.rows.get(clientId);
    if (held === undefined || held.claimToken !== token) return false;
    this.rows.set(clientId, {
      ...held,
      status: 'queued',
      attempts: held.attempts + 1,
      nextAttemptAt,
      claimToken: null,
      claimedAt: null,
    });
    return true;
  }

  async makeDue(): Promise<void> {
    for (const [clientId, held] of this.rows) {
      if (held.status === 'queued' && held.nextAttemptAt !== null) {
        this.rows.set(clientId, { ...held, nextAttemptAt: null });
      }
    }
  }
}

interface Harness {
  readonly backend: MemoryBackend;
  readonly snapshots: QueueSnapshot[];
  readonly sent: string[];
  readonly sends: QueuedSubmission[];
  readonly delays: number[];
  readonly scheduled: (() => void)[];
  advance: (milliseconds: number) => void;
  setOnline: (online: boolean) => void;
}

function harness(sender: (entry: QueuedSubmission) => Promise<SendOutcome>): {
  readonly queue: ReturnType<typeof createSubmissionQueue>;
  readonly state: Harness;
} {
  const backend = new MemoryBackend();
  const state: Harness = {
    backend,
    snapshots: [],
    sent: [],
    sends: [],
    delays: [],
    scheduled: [],
    advance: (milliseconds) => {
      clock += milliseconds;
    },
    setOnline: (online) => {
      onlineValue = online;
    },
  };
  let clock = Date.parse('2026-09-12T10:00:00.000Z');
  let onlineValue = true;
  let token = 0;
  const queue = createSubmissionQueue({
    backend,
    sender: async (next) => {
      state.sends.push(next);
      return sender(next);
    },
    now: () => new Date(clock),
    isOnline: () => onlineValue,
    newToken: () => {
      token += 1;
      return `token-${String(token)}`;
    },
    schedule: (run, delay) => {
      state.delays.push(delay);
      state.scheduled.push(run);
    },
    onChange: (snapshot) => state.snapshots.push(snapshot),
    onSending: () => undefined,
    onSent: (next) => state.sent.push(next.clientId),
    onFailed: () => undefined,
    onRetry: () => undefined,
  });
  return { queue, state };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the submit queue', () => {
  it('keeps the first record for a client id and ignores a replay', async () => {
    const { queue, state } = harness(async () => ({ kind: 'accepted', report: '{}' }));
    const first = entry('client-1', '2026-09-12T10:00:00.000Z');
    await queue.enqueue(first);
    await queue.enqueue({ ...first, values: { f_response_ref: 'different' } });
    expect(state.backend.rows.size).toBe(1);
    expect(state.backend.rows.get('client-1')?.values['f_response_ref']).toBe('resp-4411');
  });

  it('sends due records in order, one claim at a time', async () => {
    const { queue, state } = harness(async () => ({ kind: 'accepted', report: '{}' }));
    await queue.enqueue(entry('client-2', '2026-09-12T10:00:02.000Z'));
    await queue.enqueue(entry('client-1', '2026-09-12T10:00:01.000Z'));
    await queue.flush();
    expect(state.sends.map((next) => next.clientId)).toEqual(['client-1', 'client-2']);
    expect(state.backend.rows.size).toBe(0);
    expect(state.snapshots.at(-1)?.pending).toBe(0);
  });

  it('does not hand one claimed record to a second claimant before the lease lapses', async () => {
    const { state } = harness(async () => ({ kind: 'accepted', report: '{}' }));
    await state.backend.enqueue(entry('client-1', '2026-09-12T10:00:00.000Z'));
    const first = await state.backend.claimNext({
      token: 'a',
      now: '2026-09-12T10:00:00.000Z',
      leaseMs: CLAIM_LEASE_MS,
    });
    expect(first?.clientId).toBe('client-1');
    const second = await state.backend.claimNext({
      token: 'b',
      now: '2026-09-12T10:00:01.000Z',
      leaseMs: CLAIM_LEASE_MS,
    });
    expect(second).toBeUndefined();
    const reclaimed = await state.backend.claimNext({
      token: 'b',
      now: new Date(Date.parse('2026-09-12T10:00:00.000Z') + CLAIM_LEASE_MS + 1).toISOString(),
      leaseMs: CLAIM_LEASE_MS,
    });
    expect(reclaimed?.claimToken).toBe('b');
  });

  it('marks a session-refused submission failed and does not reschedule it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ refused: { reason: 'unknown_principal', by: 'server' } }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    const { queue, state } = harness((next) => sendQueuedSubmission('/api', next));
    await queue.enqueue({ ...entry('client-1', '2026-09-12T10:00:00.000Z'), principal: 'retired' });
    await queue.flush();

    expect(state.sends).toHaveLength(1);
    expect(state.backend.rows.get('client-1')?.status).toBe('failed');
    expect(state.snapshots.at(-1)?.failed).toBe(1);
    expect(state.snapshots.at(-1)?.pending).toBe(0);
    expect(state.delays).toEqual([]);
    expect(state.scheduled).toEqual([]);

    state.advance(60_000);
    await queue.flush();
    expect(state.sends).toHaveLength(1);
  });

  it('marks a server refusal failed with the refusal and never sends it again', async () => {
    const { queue, state } = harness(async () => ({
      kind: 'refused',
      reason: 'the server refused the submission',
      detail: { status: 403, reason: 'write_forbidden', fieldId: 'f_email' },
    }));
    await queue.enqueue(entry('client-1', '2026-09-12T10:00:00.000Z'));
    await queue.flush();
    expect(state.sends).toHaveLength(1);
    expect(state.snapshots.at(-1)?.failed).toBe(1);
    // The reader's sentence is persisted on the terminal row so the receipt can state why it stopped.
    expect(state.backend.rows.get('client-1')?.failure).toBe('the server refused the submission');
    await queue.flush();
    expect(state.sends).toHaveLength(1);
  });

  it('retries a transient failure with backoff and keeps the same client id', async () => {
    let attempt = 0;
    const { queue, state } = harness(async () => {
      attempt += 1;
      return attempt === 1
        ? { kind: 'retry', reason: 'the server answered 503' }
        : { kind: 'accepted', report: '{}' };
    });
    await queue.enqueue(entry('client-1', '2026-09-12T10:00:00.000Z'));
    await queue.flush();
    expect(state.sends).toHaveLength(1);
    expect(state.snapshots.at(-1)?.pending).toBe(1);
    expect(state.delays).toContain(retryDelayMs(1));
    // The record is not due yet, so an immediate pass does not double-send it.
    await queue.flush();
    expect(state.sends).toHaveLength(1);
    state.advance(retryDelayMs(1) + 1);
    await queue.flush();
    expect(state.sends).toHaveLength(2);
    expect(state.sends[1]?.clientId).toBe('client-1');
    expect(state.backend.rows.size).toBe(0);
  });

  it('removes a failed submission from the device when the user asks', async () => {
    const { queue, state } = harness(async () => ({
      kind: 'refused',
      reason: 'the server refused the submission',
      detail: { status: 403, reason: 'write_forbidden', fieldId: 'f_email' },
    }));
    await queue.enqueue(entry('client-1', '2026-09-12T10:00:00.000Z'));
    await queue.flush();
    expect(state.backend.rows.size).toBe(1);
    expect(state.snapshots.at(-1)?.failed).toBe(1);

    await queue.discard('client-1');

    expect(state.backend.rows.size).toBe(0);
    expect(state.snapshots.at(-1)?.failed).toBe(0);
    expect(state.snapshots.at(-1)?.pending).toBe(0);
  });

  it('makes a backed-off record due again when the connection returns', async () => {
    let attempt = 0;
    const { queue, state } = harness(async () => {
      attempt += 1;
      return attempt === 1
        ? { kind: 'retry', reason: 'offline' }
        : { kind: 'accepted', report: '{}' };
    });
    await queue.enqueue(entry('client-1', '2026-09-12T10:00:00.000Z'));
    await queue.flush();
    expect(state.sends).toHaveLength(1);
    await queue.online();
    expect(state.sends).toHaveLength(2);
  });

  it("reports the queue's order without mutating the input", () => {
    const input = [entry('b', '2026-09-12T10:00:02.000Z'), entry('a', '2026-09-12T10:00:01.000Z')];
    expect(sortEntries(input).map((next) => next.clientId)).toEqual(['a', 'b']);
    expect(input.map((next) => next.clientId)).toEqual(['b', 'a']);
  });

  it('invokes onSent before completing and deleting the accepted queue row', async () => {
    const events: string[] = [];
    const baseBackend = new MemoryBackend();
    const backend: QueueBackend = {
      enqueue: (next) => baseBackend.enqueue(next),
      list: () => baseBackend.list(),
      quarantined: () => baseBackend.quarantined(),
      claimNext: (request) => baseBackend.claimNext(request),
      complete: async (clientId, token) => {
        events.push(`complete:${clientId}`);
        return baseBackend.complete(clientId, token);
      },
      fail: (clientId, token, reason) => baseBackend.fail(clientId, token, reason),
      retry: (clientId, token, nextAttemptAt) => baseBackend.retry(clientId, token, nextAttemptAt),
      makeDue: () => baseBackend.makeDue(),
      discard: (clientId) => baseBackend.discard(clientId),
      discardQuarantined: () => baseBackend.discardQuarantined(),
    };
    const queue = createSubmissionQueue({
      backend,
      sender: async () => ({ kind: 'accepted', report: '{}' }),
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      isOnline: () => true,
      newToken: () => 'token-order',
      schedule: () => undefined,
      onChange: () => undefined,
      onSending: () => undefined,
      onSent: (next) => {
        events.push(`onSent:${next.clientId}`);
      },
      onFailed: () => undefined,
      onRetry: () => undefined,
    });
    await queue.enqueue(entry('client-1', '2026-09-12T10:00:00.000Z'));
    await queue.flush();
    expect(events).toEqual(['onSent:client-1', 'complete:client-1']);
  });

  it('completes accepted entries and continues flushing when observer hooks throw', async () => {
    const backend = new MemoryBackend();
    const sentIds: string[] = [];
    let token = 0;
    const queue = createSubmissionQueue({
      backend,
      sender: async (next) => {
        sentIds.push(next.clientId);
        return { kind: 'accepted', report: '{}' };
      },
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      isOnline: () => true,
      newToken: () => {
        token += 1;
        return `token-${String(token)}`;
      },
      schedule: () => undefined,
      onChange: () => {
        throw new DOMException('Blocked by sandbox', 'SecurityError');
      },
      onSending: () => {
        throw new Error('presentation hook error');
      },
      onSent: () => {
        throw new DOMException('replaceState refused', 'SecurityError');
      },
      onFailed: () => {
        throw new Error('failed hook error');
      },
      onRetry: () => {
        throw new Error('retry hook error');
      },
    });
    await queue.enqueue(entry('client-1', '2026-09-12T10:00:01.000Z'));
    await queue.enqueue(entry('client-2', '2026-09-12T10:00:02.000Z'));
    await expect(queue.flush()).resolves.toBeUndefined();
    expect(sentIds).toEqual(['client-1', 'client-2']);
    expect(backend.rows.size).toBe(0);
  });
});

describe('the status line', () => {
  const base: StatusView = {
    online: true,
    pending: 0,
    failed: 0,
    unreadable: 0,
    shell: 'ready',
    queue: 'ready',
  };
  const cases: readonly { readonly view: StatusView; readonly expected: string }[] = [
    { view: { ...base, online: false, pending: 2 }, expected: 'Offline · 2 waiting to send' },
    { view: { ...base, online: false, pending: 0 }, expected: 'Offline · All sent' },
    {
      view: { ...base, pending: 2, flushing: { index: 1, total: 2 } },
      expected: 'Sending 1 of 2',
    },
    { view: base, expected: 'All sent' },
    { view: { ...base, failed: 1 }, expected: '1 failed to send' },
    {
      view: { ...base, unreadable: 1 },
      expected: '1 entry could not be read',
    },
    {
      view: { ...base, online: false, unreadable: 2 },
      expected: 'Offline · 2 entries could not be read',
    },
    {
      view: { ...base, pending: 1, unreadable: 1 },
      expected: '1 waiting to send · 1 entry could not be read',
    },
    { view: { ...base, shell: 'unavailable' }, expected: 'Online only · All sent' },
    {
      view: { ...base, shell: 'unavailable', queue: 'unavailable' },
      expected: 'Online only · offline copy unavailable',
    },
  ];
  it.each(cases)('$expected', ({ view, expected }) => {
    expect(statusText(view)).toBe(expected);
  });

  it('never claims ready while a record is waiting', () => {
    for (const online of [true, false]) {
      const text = statusText({ ...base, online, pending: 1 });
      expect(text.toLowerCase()).not.toContain('ready');
    }
  });

  it('never claims all sent while a row could not be read', () => {
    for (const online of [true, false]) {
      expect(statusText({ ...base, online, unreadable: 1 })).not.toContain('All sent');
      expect(statusText({ ...base, online, unreadable: 1 })).not.toContain('sent');
    }
  });
});

describe('the sender classification', () => {
  it('accepts a sealed report', () => {
    expect(outcomeFromResponse(200, { report: '{"reportHash":"abc"}' })).toEqual({
      kind: 'accepted',
      report: '{"reportHash":"abc"}',
    });
  });

  it.each([400, 403, 409, 422])('treats %i as a terminal refusal', (status) => {
    const outcome = outcomeFromResponse(status, {
      refused: { reason: 'write_forbidden', fieldId: 'f_email', by: 'server' },
    });
    expect(outcome.kind).toBe('refused');
    if (outcome.kind === 'refused') {
      expect(outcome.reason).not.toContain('write_forbidden');
      expect(outcome.reason).not.toContain('f_email');
      expect(outcome.reason).toBe(
        'The server refused this submission. One of the answers was not accepted.',
      );
      expect(outcome.detail).toEqual({
        status,
        reason: 'write_forbidden',
        fieldId: 'f_email',
      });
    }
  });

  it('keeps only the status when a refusal states no reason or field', () => {
    const outcome = outcomeFromResponse(400, { refused: { by: 'server' } });
    expect(outcome.kind).toBe('refused');
    if (outcome.kind === 'refused') expect(outcome.detail).toEqual({ status: 400 });
  });

  it.each([408, 429, 500, 503])('retries %i', (status) => {
    expect(outcomeFromResponse(status, {}).kind).toBe('retry');
  });

  it('refuses a 2xx that carries no report rather than looping', () => {
    expect(outcomeFromResponse(200, { ok: true }).kind).toBe('refused');
  });

  it('states an unreadable refusal as a sentence rather than printing its status', () => {
    expect(refusalText()).toBe(
      'The server refused this submission. One of the answers was not accepted.',
    );
    expect(refusalText()).not.toMatch(/400|refused the submission \(/u);
  });

  it('builds one queue path: the principal is a session cookie, never a query member', () => {
    expect(queuePath('/api')).toBe('/api/queue/submissions');
    expect(queuePath('/api/')).toBe('/api/queue/submissions');
  });
});
