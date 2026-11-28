import fc from 'fast-check';
import { expect } from 'vitest';
import { canonicalizeRestricted, isWireValue, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type { OfflineStore, SubmissionEnvelope } from '@azx-pbc/axiom-runtime/cache';

/**
 * The offline queue's state-machine model, run against any `OfflineStore`.
 *
 * The model tracks the contract's queue operations and the facts each one is allowed to change.
 * Nothing here reads a private field: every answer is the operation's return value, and every
 * invariant is stated over those returns, `readSubmissions()`, and the next claim.
 */

export type OfflineOp =
  | { readonly kind: 'enqueue'; readonly id: string }
  | { readonly kind: 'claim'; readonly token: string }
  | { readonly kind: 'markSent'; readonly token: string }
  | { readonly kind: 'requeue'; readonly token: string }
  | {
      readonly kind: 'reclaimStale';
      readonly target: string | undefined;
      readonly lookback: number;
    };

const IDS = ['s0', 's1', 's2', 's3', 's4'] as const;
const TOKENS = ['t0', 't1', 't2'] as const;

export const offlineOpArbitrary: fc.Arbitrary<OfflineOp> = fc.oneof(
  fc.record({ kind: fc.constant('enqueue' as const), id: fc.constantFrom(...IDS) }),
  fc.record({ kind: fc.constant('claim' as const), token: fc.constantFrom(...TOKENS) }),
  fc.record({ kind: fc.constant('markSent' as const), token: fc.constantFrom(...TOKENS) }),
  fc.record({ kind: fc.constant('requeue' as const), token: fc.constantFrom(...TOKENS) }),
  fc.record({
    kind: fc.constant('reclaimStale' as const),
    target: fc.option(fc.constantFrom(...IDS), { nil: undefined }),
    lookback: fc.integer({ min: 0, max: 4 }),
  }),
);

function timestampAt(step: number): string {
  const seconds = String(step % 60).padStart(2, '0');
  const minutes = String(Math.floor(step / 60)).padStart(2, '0');
  return `2026-09-01T09:${minutes}:${seconds}.000Z`;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** One submission envelope; the id, principal, and host-supplied queue time travel together. */
function envelopeOf(id: string, queuedAt: string): SubmissionEnvelope {
  return {
    submissionId: id,
    schemaId: 'systematic_offline',
    schemaVersion: 1,
    artifactSha256: 'a'.repeat(64),
    reportId: `report-${id}`,
    reportHash: 'b'.repeat(64),
    payload: { values: { f_choice: 'one', f_qty: 2 } },
    queuedAt,
    principal: id === 's0' || id === 's2' ? 'principal-a' : 'principal-b',
  };
}

/**
 * Replays a generated operation sequence against `store` and asserts the contract after every step.
 *
 * The invariants are checked where they can fail:
 *
 * - a token owns at most one claim, so `markSent`/`requeue` can never complete a row the token
 *   does not own, and reusing an active token returns `undefined` without throwing;
 * - no submission is delivered twice: an enqueue of a known id is `existing`, a claim never
 *   names a sent or already-claimed row, and a sent row is never claimed again;
 * - stale-claim recovery (`reclaimStale`) reopens only claimed rows strictly earlier than
 *   `staleBefore`, invalidates their old tokens, and never touches queued or sent rows;
 * - `readSubmissions()` reflects the exact queue state in `(queuedAt, submissionId)` order
 *   without exposing active claim tokens, and preserves `principal` authority;
 * - a terminal send never resurrects under replay or drain.
 */
export async function runSequence(
  ops: readonly OfflineOp[],
  store: OfflineStore = new MemoryOfflineStore(),
): Promise<void> {
  const known = new Set<string>();
  const queued: string[] = [];
  const envelopes = new Map<string, SubmissionEnvelope>();
  const claimed = new Map<
    string,
    { readonly id: string; readonly claimant: string; readonly claimedAt: string }
  >();
  const claimedIds = new Set<string>();
  const sent = new Map<string, string>();

  let step = 0;
  for (const op of ops) {
    step += 1;
    const at = timestampAt(step);
    switch (op.kind) {
      case 'enqueue': {
        const envelope = envelopeOf(op.id, at);
        const outcome = await store.enqueue(envelope);
        expect(outcome, `enqueue ${op.id} answered the wrong arm`).toBe(
          known.has(op.id) ? 'existing' : 'queued',
        );
        if (!known.has(op.id)) {
          known.add(op.id);
          queued.push(op.id);
          envelopes.set(op.id, envelope);
        }
        // Replay is the no-op the contract states: the queue never grows a second row.
        expect(await store.enqueue(envelope)).toBe('existing');
        break;
      }
      case 'claim': {
        const ownsClaim = claimed.has(op.token);
        const claimant = `worker-${op.token}`;
        const claim = await store.claimNext({
          claimant,
          claimToken: op.token,
          claimedAt: at,
        });
        if (ownsClaim) {
          expect(
            claim,
            `token ${op.token} was handed a second claim while it already owned one`,
          ).toBeUndefined();
          break;
        }
        if (claim === undefined) {
          // Nothing claimable: every queued row is either claimed or terminal.
          expect(
            queued.every((id) => claimedIds.has(id) || sent.has(id)),
            'a claim returned undefined while a queued row was free',
          ).toBe(true);
          break;
        }
        const id = claim.submission.submissionId;
        expect(sent.has(id), 'a sent submission was claimed again').toBe(false);
        expect(claimedIds.has(id), 'one submission was claimed twice').toBe(false);
        expect(queued.includes(id), 'a claim named an id that was never enqueued').toBe(true);
        const original = envelopes.get(id);
        expect(original, `no envelope was recorded for ${id}`).toBeDefined();
        expect(claim.submission).toEqual(original);
        // The stored envelope survives its own reader: canonical text parses back to one value.
        const text = canonicalizeRestricted(claim.submission);
        const reparsed = parseRestrictedJson(text);
        expect(isWireValue(reparsed)).toBe(true);
        if (isWireValue(reparsed)) expect(reparsed).toEqual(claim.submission);
        claimed.set(op.token, { id, claimant, claimedAt: at });
        claimedIds.add(id);
        break;
      }
      case 'markSent': {
        const owned = claimed.get(op.token);
        const result = await store.markSent(op.token, at);
        if (owned === undefined) {
          expect(result, 'a token with no claim completed one').toBe(false);
        } else {
          expect(result).toBe(true);
          claimed.delete(op.token);
          claimedIds.delete(owned.id);
          sent.set(owned.id, at);
        }
        break;
      }
      case 'requeue': {
        const owned = claimed.get(op.token);
        const result = await store.requeue(op.token);
        if (owned === undefined) {
          expect(result, 'a token with no claim requeued one').toBe(false);
        } else {
          expect(result).toBe(true);
          claimed.delete(op.token);
          claimedIds.delete(owned.id);
        }
        break;
      }
      case 'reclaimStale': {
        const staleBefore = timestampAt(Math.max(0, step - op.lookback));
        const request =
          op.target === undefined ? { staleBefore } : { staleBefore, submissionId: op.target };
        const reclaimed = await store.reclaimStale(request);
        const expected: string[] = [];
        const releasedTokens: string[] = [];
        for (const [token, entry] of claimed) {
          if (op.target !== undefined && entry.id !== op.target) continue;
          if (entry.claimedAt < staleBefore) {
            expected.push(entry.id);
            releasedTokens.push(token);
          }
        }
        expected.sort(compareText);
        expect(reclaimed, 'reclaimStale reopened the wrong rows').toEqual(expected);
        for (const token of releasedTokens) {
          const entry = claimed.get(token);
          if (entry !== undefined) {
            claimed.delete(token);
            claimedIds.delete(entry.id);
          }
        }
        break;
      }
    }

    // One token, one claim; one row, one owner.
    const claimedRowIds = new Set([...claimed.values()].map((entry) => entry.id));
    expect(claimedRowIds.size, 'a token owned two claims').toBe(claimed.size);
    for (const id of claimedIds) {
      expect(sent.has(id), 'a sent row was still claimed').toBe(false);
    }
  }

  // `readSubmissions()` agrees with the model in `(queuedAt, submissionId)` order.
  const listed = await store.readSubmissions();
  const expectedOrder = [...envelopes.values()].sort(
    (left, right) =>
      compareText(left.queuedAt, right.queuedAt) ||
      compareText(left.submissionId, right.submissionId),
  );
  expect(listed.map((item) => item.submission)).toEqual(expectedOrder);
  for (const item of listed) {
    expect('claimToken' in item).toBe(false);
    const id = item.submission.submissionId;
    const sentAt = sent.get(id);
    if (sentAt !== undefined) {
      expect(item.status).toBe('sent');
      if (item.status === 'sent') expect(item.sentAt).toBe(sentAt);
    } else if (claimedIds.has(id)) {
      expect(item.status).toBe('claimed');
    } else {
      expect(item.status).toBe('queued');
    }
  }

  // Terminal sends never resurrect under replay.
  const replayAt = timestampAt(step + 1);
  for (const id of sent.keys()) {
    expect(await store.enqueue(envelopeOf(id, replayAt)), `sent ${id} was re-enqueued`).toBe(
      'existing',
    );
  }

  // Drain: every remaining queued row is claimable once, and a sent row never returns.
  let attempts = 0;
  for (;;) {
    const drainAt = timestampAt(step + 2 + attempts);
    const claim = await store.claimNext({
      claimant: 'drain',
      claimToken: `drain-${String(attempts)}`,
      claimedAt: drainAt,
    });
    if (claim === undefined) break;
    expect(sent.has(claim.submission.submissionId), 'the drain claimed a sent row').toBe(false);
    await store.markSent(claim.claimToken, drainAt);
    attempts += 1;
    expect(attempts, 'the drain never reached an empty queue').toBeLessThanOrEqual(
      queued.length + 1,
    );
  }
  // A token that owns no claim afterwards cannot finish or requeue one.
  const finalAt = timestampAt(step + 2 + attempts + 1);
  for (const token of TOKENS) {
    if (claimed.has(token)) continue;
    expect(await store.requeue(token), `token ${token} requeued a row it did not own`).toBe(false);
    expect(
      await store.markSent(token, finalAt),
      `token ${token} completed a row it did not own`,
    ).toBe(false);
  }
}
