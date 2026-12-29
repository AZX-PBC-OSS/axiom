// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { DRAFT_TTL_MS, readDraft, readReceipt, sweepExpiredReceipts, writeReceipt } from '../draft';

/**
 * A device does not keep a visitor's partly filled record forever.
 *
 * The retention rule is stated in the example README: a draft or receipt the host wrote more than
 * thirty days ago is removed on the next read. A legacy value with no recorded time is kept,
 * because deleting on a clock it never carried would be a guess.
 */

const KEY = 'axiom.example.web.draft.signup';
const RECEIPT = 'axiom.example.web.receipt.signup.hash';
const NOW = Date.parse('2026-11-24T12:00:00.000Z');

function stored(savedAt: string | undefined): string {
  return JSON.stringify({
    ...(savedAt === undefined ? {} : { savedAt }),
    schemaId: 's_signup',
    schemaVersion: 1,
    values: {},
    rowKeys: {},
  });
}

afterEach(() => {
  globalThis.localStorage.clear();
});

describe('the device retention window', () => {
  it('forgets a draft older than the window and keeps a newer one', () => {
    globalThis.localStorage.setItem(KEY, stored(new Date(NOW - DRAFT_TTL_MS - 1).toISOString()));
    expect(readDraft('signup', NOW)).toBeUndefined();
    expect(globalThis.localStorage.getItem(KEY)).toBeNull();

    globalThis.localStorage.setItem(KEY, stored(new Date(NOW - DRAFT_TTL_MS + 1).toISOString()));
    expect(readDraft('signup', NOW)).toBeDefined();
  });

  it('keeps a legacy draft that recorded no time', () => {
    globalThis.localStorage.setItem(KEY, stored(undefined));
    expect(readDraft('signup', NOW)).toBeDefined();
  });

  it('expires a receipt on the same window', () => {
    expect(
      writeReceipt('signup', 'hash', {
        origin: 'offline',
        text: '{}',
        recordedAt: new Date(NOW).toISOString(),
        recordId: 'hash',
      }),
    ).toBe(true);
    expect(readReceipt('signup', 'hash', NOW)).toBeDefined();
    // Rewrite the same entry as if the host had written it a month and a day ago.
    globalThis.localStorage.setItem(
      RECEIPT,
      JSON.stringify({
        origin: 'offline',
        text: '{}',
        savedAt: new Date(NOW - DRAFT_TTL_MS - 1).toISOString(),
      }),
    );
    expect(readReceipt('signup', 'hash', NOW)).toBeUndefined();
    expect(globalThis.localStorage.getItem(RECEIPT)).toBeNull();
  });

  it('persists and restores draftPersisted, principal and clientId on stored receipts', () => {
    expect(
      writeReceipt('signup', 'hash-meta', {
        origin: 'offline',
        offlineMode: 'queued',
        draftPersisted: false,
        principal: 'auditor',
        clientId: 'client-receipt-1',
        text: '{}',
        recordedAt: new Date(NOW).toISOString(),
        recordId: 'hash-meta',
      }),
    ).toBe(true);
    expect(readReceipt('signup', 'hash-meta', NOW)).toEqual({
      origin: 'offline',
      offlineMode: 'queued',
      draftPersisted: false,
      principal: 'auditor',
      clientId: 'client-receipt-1',
      text: '{}',
      recordedAt: new Date(NOW).toISOString(),
      recordId: 'hash-meta',
    });
  });

  it('reads a receipt stored before clientId existed with the key absent', () => {
    expect(
      writeReceipt('signup', 'hash-legacy', {
        origin: 'offline',
        offlineMode: 'queued',
        text: '{}',
        recordedAt: new Date(NOW).toISOString(),
        recordId: 'hash-legacy',
      }),
    ).toBe(true);
    const receipt = readReceipt('signup', 'hash-legacy', NOW);
    expect(receipt).toBeDefined();
    expect(receipt).not.toHaveProperty('clientId');
  });

  it('sweeps every expired receipt when a new one is written', () => {
    const expired = 'axiom.example.web.receipt.scheduling.abandoned';
    const fresh = 'axiom.example.web.receipt.home-inspection.current';
    globalThis.localStorage.setItem(
      expired,
      JSON.stringify({
        origin: 'offline',
        text: '{}',
        savedAt: new Date(NOW - DRAFT_TTL_MS - 1).toISOString(),
      }),
    );
    globalThis.localStorage.setItem(
      fresh,
      JSON.stringify({ origin: 'offline', text: '{}', savedAt: new Date().toISOString() }),
    );

    expect(
      writeReceipt('signup', 'new', {
        origin: 'offline',
        text: '{}',
        recordedAt: new Date().toISOString(),
        recordId: 'new',
      }),
    ).toBe(true);

    expect(globalThis.localStorage.getItem(expired)).toBeNull();
    expect(globalThis.localStorage.getItem(fresh)).not.toBeNull();
    expect(readReceipt('signup', 'new')).toBeDefined();
  });

  it('sweeps across fixtures and keeps entries whose time it cannot know', () => {
    const expired = 'axiom.example.web.receipt.scheduling.abandoned';
    const legacy = 'axiom.example.web.receipt.signup.legacy';
    const malformed = 'axiom.example.web.receipt.signup.malformed';
    globalThis.localStorage.setItem(
      expired,
      JSON.stringify({
        origin: 'offline',
        text: '{}',
        savedAt: new Date(NOW - DRAFT_TTL_MS - 1).toISOString(),
      }),
    );
    globalThis.localStorage.setItem(legacy, JSON.stringify({ origin: 'offline', text: '{}' }));
    globalThis.localStorage.setItem(malformed, 'not json');

    expect(sweepExpiredReceipts(NOW)).toBe(1);

    expect(globalThis.localStorage.getItem(expired)).toBeNull();
    expect(globalThis.localStorage.getItem(legacy)).not.toBeNull();
    expect(globalThis.localStorage.getItem(malformed)).not.toBeNull();
  });
});
