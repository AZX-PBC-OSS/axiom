import { describe, expect, it } from 'vitest';
import type { OfflineRefusal, PublishRefusal } from '@azx-pbc/axiom-runtime/cache';
import { hostCopy } from '@azx-pbc/axiom-native/copy';

/**
 * The cached screen's sentences, in every locale the host carries.
 *
 * The frame around an offline form is copy like any other: a Spanish form never sits inside an
 * English sentence, and a refusal states the next action in the person's own locale. The codes
 * stay in the test ids, where diagnostics read them, and out of the visible text the person reads.
 */

const LOCALES = ['en', 'es', 'pt', 'fr', 'ar'] as const;

const REFUSALS: readonly OfflineRefusal[] = [
  {
    kind: 'refused',
    reason: 'artifact_hash',
    expected: 'e'.repeat(64),
    actual: 'a'.repeat(64),
  },
  { kind: 'refused', reason: 'no_record_date', tables: ['t_schedule'] },
  {
    kind: 'refused',
    reason: 'table_digest_missing',
    tables: [{ tableId: 't_schedule', tableVersion: 1 }],
  },
  {
    kind: 'refused',
    reason: 'table_digest_mismatch',
    tables: [
      {
        tableId: 't_schedule',
        tableVersion: 1,
        expected: 'e'.repeat(64),
        actual: 'a'.repeat(64),
      },
    ],
  },
  {
    kind: 'refused',
    reason: 'table_missing',
    missing: [{ artifactId: 't_schedule', artifactVersion: 1, sha256: 'e'.repeat(64) }],
    stale: [],
  },
  {
    kind: 'refused',
    reason: 'table_stale',
    missing: [],
    stale: [{ artifactId: 't_schedule', artifactVersion: 1, sha256: 'e'.repeat(64) }],
  },
];

const PUBLISH_REFUSALS: readonly PublishRefusal[] = [
  {
    kind: 'refused',
    reason: 'artifact_digest_mismatch',
    expected: 'e'.repeat(64),
    actual: 'a'.repeat(64),
  },
  {
    kind: 'refused',
    reason: 'artifact_conflict',
    artifactId: 's_scheduling',
    artifactVersion: 1,
    held: 'e'.repeat(64),
    offered: 'a'.repeat(64),
  },
  {
    kind: 'refused',
    reason: 'dataset_digest_mismatch',
    tables: [
      {
        tableId: 't_schedule',
        tableVersion: 1,
        expected: 'e'.repeat(64),
        actual: 'a'.repeat(64),
      },
    ],
  },
  {
    kind: 'refused',
    reason: 'dataset_conflict',
    tables: [
      {
        tableId: 't_schedule',
        tableVersion: 1,
        expected: 'e'.repeat(64),
        actual: 'a'.repeat(64),
      },
    ],
  },
  {
    kind: 'refused',
    reason: 'dataset_unpinned',
    tables: [{ tableId: 't_other', tableVersion: 1 }],
  },
];

const DIGEST = 'a'.repeat(64);

describe('the cached screen copy', () => {
  it('carries every frame sentence in all five locales', () => {
    for (const locale of LOCALES) {
      const copy = hostCopy(locale);
      expect(copy.cacheLoading()).not.toBe('');
      expect(copy.cacheOpenFailed()).not.toBe('');
      expect(copy.cacheOpenFailedDetail()).not.toBe('');
      expect(copy.cacheOffline()).not.toBe('');
      expect(copy.cacheRetry()).not.toBe('');
      expect(copy.cacheSubmit()).not.toBe('');
      expect(copy.cacheSubmitWriteFailed()).not.toBe('');
      expect(copy.cacheSubmitInvalid()).not.toBe('');
      expect(copy.cacheSavedQueued()).not.toBe('');
      expect(copy.cacheSavedExisting()).not.toBe('');
      expect(copy.cacheDraftTitle()).not.toBe('');
      const draftBody = copy.cacheDraftBody('2026-09-01T09:00:00.000Z');
      expect(draftBody).not.toContain('2026-09-01T09:00:00.000Z');
      expect(draftBody).toContain(copy.display('2026-09-01T09:00:00.000Z') ?? '09:00 UTC');
      expect(copy.cacheDraftResume()).not.toBe('');
      expect(copy.cacheDraftDiscard()).not.toBe('');
      expect(copy.signatureUnavailable('Consent')).toContain('Consent');
    }
  });

  it('translates the frame rather than repeating English', () => {
    const english = hostCopy('en');
    for (const locale of LOCALES) {
      if (locale === 'en') continue;
      const copy = hostCopy(locale);
      expect(copy.cacheLoading(), `${locale}:cacheLoading`).not.toBe(english.cacheLoading());
      expect(copy.cacheOpenFailed(), `${locale}:cacheOpenFailed`).not.toBe(
        english.cacheOpenFailed(),
      );
      expect(copy.cacheRetry(), `${locale}:cacheRetry`).not.toBe(english.cacheRetry());
      expect(copy.cacheSubmit(), `${locale}:cacheSubmit`).not.toBe(english.cacheSubmit());
      expect(copy.cacheSavedQueued(), `${locale}:cacheSavedQueued`).not.toBe(
        english.cacheSavedQueued(),
      );
      expect(copy.signatureUnavailable('Consent'), `${locale}:signatureUnavailable`).not.toBe(
        english.signatureUnavailable('Consent'),
      );
    }
  });

  it('carries the shipped locales and falls back to English for one it does not', () => {
    expect(hostCopy('de')).not.toBe(hostCopy('en'));
    expect(hostCopy('ja')).toBe(hostCopy('en'));
    expect(hostCopy(undefined)).toBe(hostCopy('en'));
    expect(hostCopy('es-MX')).toBe(hostCopy('es'));
  });

  it('states every offline refusal as an action, naming no code and no digest', () => {
    for (const locale of LOCALES) {
      const copy = hostCopy(locale);
      for (const refusal of REFUSALS) {
        const sentence = copy.cacheRefusal(refusal);
        expect(sentence, `${locale}:${refusal.reason}`).not.toBe('');
        expect(sentence, `${locale}:${refusal.reason}`).not.toContain(refusal.reason);
        expect(sentence, `${locale}:${refusal.reason}`).not.toContain(DIGEST);
      }
    }
  });

  it('states every publish refusal as an action, naming no digest', () => {
    for (const locale of LOCALES) {
      const copy = hostCopy(locale);
      for (const refusal of PUBLISH_REFUSALS) {
        const sentence = copy.cachePublishRefusal(refusal);
        expect(sentence, `${locale}:${refusal.reason}`).not.toBe('');
        expect(sentence, `${locale}:${refusal.reason}`).not.toContain(refusal.reason);
        expect(sentence, `${locale}:${refusal.reason}`).not.toContain(DIGEST);
      }
    }
  });

  it('tells a queued submission from one already stored', () => {
    for (const locale of LOCALES) {
      const copy = hostCopy(locale);
      expect(copy.cacheSavedQueued()).not.toBe(copy.cacheSavedExisting());
    }
  });
});
