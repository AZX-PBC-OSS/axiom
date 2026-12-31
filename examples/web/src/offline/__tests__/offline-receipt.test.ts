// @vitest-environment jsdom
import { admitFixture, FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearDraft,
  clearReceipt,
  readDraft,
  readReceipt,
  writeDraft,
  writeReceipt,
} from '../../draft';
import { chromeFor } from '../../host-copy';
import { recordingQueue } from '../../__tests__/recording-queue';
import {
  connectReceipts,
  forgetOfflineSubmission,
  forgetReceiptReports,
  isReceiptDelivered,
  queueLineText,
  releaseReceiptState,
  rememberOfflineSubmission,
  submissionValuesOf,
} from '../receipt';
import type { ReceiptBridge, ReceiptBridgeOptions } from '../receipt';
import type { SubmissionQueue } from '../queue';
import { NO_SEALED_REPORT_REASON, NO_SIGNATURE_REASON, REFUSAL_REASON } from '../sender';
import { QUEUED_SUBMISSION_VERSION } from '../types';
import type { QueuedSubmission } from '../types';

/** Every bridge a case opened, so the teardown closes it whether or not the case passed. */
const bridges: ReceiptBridge[] = [];

/** Connects a bridge the teardown owns: an observer left running races the next case. */
function connected(options: ReceiptBridgeOptions): ReceiptBridge {
  const bridge = connectReceipts(options);
  bridges.push(bridge);
  return bridge;
}

const NAME = 'request-info';

function reportVersion(): { readonly schemaId: string; readonly schemaVersion: number } {
  const source = FIXTURES.find((fixture) => fixture.name === NAME);
  if (source === undefined) throw new Error('the request-info fixture is not in the corpus');
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error('the request-info artifact was not admitted');
  return {
    schemaId: admitted.artifact.schemaId,
    schemaVersion: admitted.artifact.schemaVersion,
  };
}

function queued(overrides: Partial<QueuedSubmission> = {}): QueuedSubmission {
  return {
    payloadVersion: QUEUED_SUBMISSION_VERSION,
    clientId: 'client-1',
    fixture: NAME,
    schemaId: reportVersion().schemaId,
    artifactVersion: reportVersion().schemaVersion,
    principal: 'default',
    values: {},
    signatureFieldId: null,
    reportHash: 'hash',
    reportText: '{}',
    queuedAt: '2026-09-12T10:00:00.000Z',
    status: 'queued',
    attempts: 0,
    nextAttemptAt: null,
    claimToken: null,
    claimedAt: null,
    failure: null,
    ...overrides,
  };
}

const LOCALES = ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;

afterEach(() => {
  // Disconnect before the DOM moves: the observer watches `document.body`, so removing the
  // receipt below would otherwise schedule one last `sync()` against a dead queue.
  for (const bridge of bridges.splice(0)) bridge.disconnect();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('lang');
  clearDraft(NAME);
  forgetOfflineSubmission(NAME);
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('the record the queue sends', () => {
  it('uses the bundled seed when the reader never edited the form', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const values = submissionValuesOf(NAME, schemaId, schemaVersion);
    expect(values).toBeDefined();
    expect(values?.schemaId).toBe(schemaId);
    expect(values?.artifactVersion).toBe(schemaVersion);
    expect(values?.values['f_response_ref']).toBe('resp-4411');
    // The record carries a signature, so the flush knows it must ask the signer first.
    expect(values?.signatureFieldId).toBe('f_signature');
  });

  it("uses the draft the device kept under the report's version", () => {
    const { schemaId, schemaVersion } = reportVersion();
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'edited-on-device' },
      rowKeys: {},
    });
    expect(submissionValuesOf(NAME, schemaId, schemaVersion)?.values['f_response_ref']).toBe(
      'edited-on-device',
    );
  });

  it('does not adopt a draft recorded under another version', () => {
    const { schemaId, schemaVersion } = reportVersion();
    writeDraft(NAME, {
      schemaId,
      schemaVersion: schemaVersion + 1,
      values: { f_response_ref: 'stale-version' },
      rowKeys: {},
    });
    expect(submissionValuesOf(NAME, schemaId, schemaVersion)?.values['f_response_ref']).toBe(
      'resp-4411',
    );
  });
});

describe('the receipt queue line', () => {
  it.each([
    [queued(), false, chromeFor('en').queueWillSendOffline],
    [queued({ status: 'claimed' }), true, chromeFor('en').queueSendingToServer],
    [
      queued({ nextAttemptAt: '2026-09-12T10:00:01.000Z' }),
      true,
      chromeFor('en').queueWillRetryOnline,
    ],
    [
      queued({ status: 'failed', failure: 'The server refused this submission.' }),
      true,
      chromeFor('en').queueNotSent,
    ],
  ] as const)('states the queue state honestly', (record, online, expected) => {
    expect(queueLineText(record, online)).toBe(expected);
  });

  it.each([
    ['refusal', REFUSAL_REASON, 'queueRefused'],
    ['missing sealed report', NO_SEALED_REPORT_REASON, 'queueNoSealedReport'],
    ['missing signature', NO_SIGNATURE_REASON, 'queueNoSignature'],
  ] as const)('localizes a %s failure in every shipped locale', (_cause, failure, key) => {
    for (const locale of LOCALES) {
      const text = queueLineText(queued({ status: 'failed', failure }), true, locale);
      expect(text, locale).toBe(chromeFor(locale)[key]);
      if (locale !== 'en') expect(text, locale).not.toBe(failure);
    }
  });

  it('uses the localized not-sent copy for missing or legacy failures', () => {
    for (const failure of [null, 'The server refused this submission.'] as const) {
      for (const locale of LOCALES) {
        expect(queueLineText(queued({ status: 'failed', failure }), true, locale), locale).toBe(
          chromeFor(locale).queueNotSent,
        );
      }
    }
  });
});

/** The report the case's fixture seals, as the receipt section carries it. */
function reportText(): string {
  return JSON.stringify({
    schemaId: reportVersion().schemaId,
    schemaVersion: reportVersion().schemaVersion,
    reportHash: 'a'.repeat(64),
    status: 'PASS',
  });
}

/** One receipt section shaped as the workspace paints it, with its report body. */
function mountReceipt(text: string, offlineMode?: 'queued' | 'simulated'): HTMLElement {
  document.body.innerHTML = '';
  const section = document.createElement('section');
  section.setAttribute('data-receipt', '');
  if (offlineMode !== undefined) section.setAttribute('data-offline-mode', offlineMode);
  const origin = document.createElement('p');
  origin.setAttribute('data-report-origin', 'offline');
  const hash = document.createElement('code');
  hash.setAttribute('data-receipt-hash', '');
  hash.textContent = 'a'.repeat(64);
  const body = document.createElement('pre');
  body.setAttribute('data-testid', 'report');
  body.textContent = text;
  section.append(origin, hash, body);
  document.body.append(section);
  return section;
}

/** The bridge options one receipt case opens with, minus the queue it is asked about. */
function bridgeOptions(
  queue: SubmissionQueue,
  isOnline: () => boolean,
  createClientId: () => string = () => 'client-1',
): ReceiptBridgeOptions {
  return {
    queue,
    apiBase: '/api',
    isOnline,
    now: () => new Date('2026-09-12T10:00:00.000Z'),
    createClientId,
  };
}

/** The enqueue path settles over microtasks; a macrotask boundary is enough to observe it. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('a receipt the bridge reconciles', () => {
  it('queues a submission the server never received, even while the browser is online', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText());
    const { queue, held, flushes } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => true));
    bridge.sync();

    expect(held).toHaveLength(1);
    expect(held[0]?.nextAttemptAt).not.toBeNull();
    await Promise.resolve();
    expect(flushes()).toBe(1);
  });

  it('queues a legacy receipt without a client id under a freshly minted one', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText(), 'queued');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();

    expect(held).toHaveLength(1);
    expect(held[0]?.clientId).toBe('client-1');
  });

  it("adopts a receipt's persisted client id instead of minting a new one", () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-from-receipt');
    const { queue, held } = recordingQueue();
    let minted = 0;
    const bridge = connected(
      bridgeOptions(
        queue,
        () => false,
        () => {
          minted += 1;
          return 'client-minted';
        },
      ),
    );
    bridge.sync();

    expect(held).toHaveLength(1);
    expect(held[0]?.clientId).toBe('client-from-receipt');
    expect(minted).toBe(0);
  });

  it('does not upgrade one identical receipt when the other queue entry is accepted', async () => {
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const serverReport = JSON.stringify({
      schemaId: reportVersion().schemaId,
      schemaVersion: reportVersion().schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-second');
    expect(
      writeReceipt(NAME, offlineHash, {
        origin: 'offline',
        offlineMode: 'queued',
        clientId: 'client-second',
        text: reportText(),
        recordedAt: '2026-09-12T10:00:00.000Z',
        recordId: offlineHash.slice(0, 8),
      }),
    ).toBe(true);
    const { queue } = recordingQueue();
    const first = queued({ clientId: 'client-first', reportHash: offlineHash });
    const second = queued({ clientId: 'client-second', reportHash: offlineHash });
    await queue.enqueue(first);
    await queue.enqueue(second);
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();

    bridge.upgrade(first, serverReport);
    await Promise.resolve();

    expect(section.querySelector('[data-report-origin]')?.getAttribute('data-report-origin')).toBe(
      'offline',
    );
    expect(section.getAttribute('data-queue-client-id')).toBe('client-second');
    expect(readReceipt(NAME, offlineHash)?.clientId).toBe('client-second');

    bridge.upgrade(second, serverReport);
    await Promise.resolve();
    expect(section.querySelector('[data-report-origin]')?.getAttribute('data-report-origin')).toBe(
      'server',
    );
    expect(section.getAttribute('data-queue-client-id')).toBe('client-second');
    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
  });

  it('does not upgrade a tab-hidden identical receipt when the other queue entry is accepted', async () => {
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const serverReport = JSON.stringify({
      schemaId: reportVersion().schemaId,
      schemaVersion: reportVersion().schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}&tab=schema&receipt=${offlineHash}`);
    expect(
      writeReceipt(NAME, offlineHash, {
        origin: 'offline',
        offlineMode: 'queued',
        clientId: 'client-second',
        text: reportText(),
        recordedAt: '2026-09-12T10:00:00.000Z',
        recordId: offlineHash.slice(0, 8),
      }),
    ).toBe(true);
    const { queue } = recordingQueue();
    const first = queued({ clientId: 'client-first', reportHash: offlineHash });
    const second = queued({ clientId: 'client-second', reportHash: offlineHash });
    await queue.enqueue(first);
    await queue.enqueue(second);
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(first, serverReport);
    await Promise.resolve();

    expect(readReceipt(NAME, offlineHash)?.clientId).toBe('client-second');
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(offlineHash);

    bridge.upgrade(second, serverReport);
    await Promise.resolve();

    expect(readReceipt(NAME, serverHash)?.clientId).toBe('client-second');
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(serverHash);
  });

  it('preserves another pending client’s offline receipt and draft on an off-page conflict', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const text = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: offlineHash,
      status: 'PASS',
    });
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-second',
      text,
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'pending-answer' },
      rowKeys: {},
    });
    rememberOfflineSubmission(NAME, offlineHash, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'remembered-answer' },
    });
    window.history.replaceState({}, '', '/');
    const { queue } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-first', reportHash: offlineHash, reportText: text }),
      serverReport,
    );

    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    expect(readReceipt(NAME, offlineHash)?.clientId).toBe('client-second');
    expect(readDraft(NAME)?.values['f_response_ref']).toBe('pending-answer');
    expect(
      submissionValuesOf(NAME, schemaId, schemaVersion, {
        reportHash: offlineHash,
        allowStorageFallback: false,
        allowSeedFallback: false,
      })?.values['f_response_ref'],
    ).toBe('remembered-answer');
    expect(new URLSearchParams(window.location.search).get('receipt')).toBeNull();
  });

  it('marks the retired offline hash delivered after a non-conflicting off-page acceptance', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const text = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: offlineHash,
      status: 'PASS',
    });
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-offpage',
      text,
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'offpage-answer' },
      rowKeys: {},
    });
    window.history.replaceState({}, '', '/');
    const { queue } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-offpage', reportHash: offlineHash, reportText: text }),
      serverReport,
    );

    const deliveredKey = `axiom.example.web.delivered.${NAME}.${offlineHash}`;
    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    expect(readReceipt(NAME, offlineHash)).toBeUndefined();
    expect(readDraft(NAME)).toBeUndefined();
    expect(new URLSearchParams(window.location.search).get('receipt')).toBeNull();
    expect(window.localStorage.getItem(deliveredKey)).toBe('1');
  });

  it('reports whether a retired offline hash is marked delivered', () => {
    const hash = 'a'.repeat(64);
    expect(isReceiptDelivered(NAME, hash)).toBe(false);

    window.localStorage.setItem(`axiom.example.web.delivered.${NAME}.${hash}`, '1');

    expect(isReceiptDelivered(NAME, hash)).toBe(true);
    expect(isReceiptDelivered(NAME, 'b'.repeat(64))).toBe(false);
  });

  it('keeps a conflicting pending receipt and writes no delivered marker when the server copy is refused', async () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const text = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: offlineHash,
      status: 'PASS',
    });
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-second',
      text,
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'pending-answer' },
      rowKeys: {},
    });
    window.history.replaceState({}, '', '/');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    const originalSetItem = Storage.prototype.setItem;
    const refusal = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === window.localStorage) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    });
    try {
      bridge.upgrade(
        queued({ clientId: 'client-first', reportHash: offlineHash, reportText: text }),
        serverReport,
      );
    } finally {
      refusal.mockRestore();
    }

    const deliveredKey = `axiom.example.web.delivered.${NAME}.${offlineHash}`;
    expect(window.localStorage.getItem(deliveredKey)).toBeNull();
    expect(window.sessionStorage.getItem(deliveredKey)).toBeNull();
    expect(readReceipt(NAME, offlineHash)?.clientId).toBe('client-second');
    expect(readDraft(NAME)?.values['f_response_ref']).toBe('pending-answer');

    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    const section = mountReceipt(text, 'queued');
    section.setAttribute('data-receipt-client-id', 'client-second');
    bridge.sync();
    await settle();

    expect(held).toHaveLength(1);
    expect(held[0]?.clientId).toBe('client-second');
  });

  it('keeps a mounted conflicting receipt from clearing another client’s stored receipt', async () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const text = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: offlineHash,
      status: 'PASS',
    });
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-second',
      text,
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'pending-answer' },
      rowKeys: {},
    });
    rememberOfflineSubmission(NAME, offlineHash, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'remembered-answer' },
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    const section = mountReceipt(text, 'queued');
    section.setAttribute('data-receipt-client-id', 'client-first');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-first', reportHash: offlineHash, reportText: text }),
      serverReport,
    );

    const deliveredKey = `axiom.example.web.delivered.${NAME}.${offlineHash}`;
    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    expect(readReceipt(NAME, offlineHash)?.clientId).toBe('client-second');
    expect(readDraft(NAME)?.values['f_response_ref']).toBe('pending-answer');
    expect(
      submissionValuesOf(NAME, schemaId, schemaVersion, {
        reportHash: offlineHash,
        allowStorageFallback: false,
        allowSeedFallback: false,
      })?.values['f_response_ref'],
    ).toBe('remembered-answer');
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(offlineHash);
    expect(window.localStorage.getItem(deliveredKey)).toBeNull();
    expect(window.sessionStorage.getItem(deliveredKey)).toBeNull();

    const other = mountReceipt(text, 'queued');
    other.setAttribute('data-receipt-client-id', 'client-second');
    bridge.sync();
    await settle();

    expect(held).toHaveLength(1);
    expect(held[0]?.clientId).toBe('client-second');
  });

  it('does not mark an unreadable conflicting acceptance delivered or suppress the other client', async () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const text = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: offlineHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-second',
      text,
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    window.history.replaceState({}, '', '/');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-first', reportHash: offlineHash, reportText: text }),
      'not a report',
    );

    const deliveredKey = `axiom.example.web.delivered.${NAME}.${offlineHash}`;
    expect(window.localStorage.getItem(deliveredKey)).toBeNull();
    expect(window.sessionStorage.getItem(deliveredKey)).toBeNull();
    expect(readReceipt(NAME, offlineHash)?.clientId).toBe('client-second');

    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    const section = mountReceipt(text, 'queued');
    section.setAttribute('data-receipt-client-id', 'client-second');
    bridge.sync();
    await settle();

    expect(held).toHaveLength(1);
    expect(held[0]?.clientId).toBe('client-second');
  });

  it('attaches a reloaded receipt to the queue row its client id names', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-reloaded');
    const { queue, held } = recordingQueue();
    await queue.enqueue(queued({ clientId: 'client-reloaded', reportHash: 'a'.repeat(64) }));
    expect(held).toHaveLength(1);
    const bridge = connected(
      bridgeOptions(
        queue,
        () => false,
        () => 'client-minted',
      ),
    );
    bridge.sync();

    expect(held).toHaveLength(1);
    expect(section.getAttribute('data-queue-client-id')).toBe('client-reloaded');
    expect(section.getAttribute('data-queue-receipt')).toBe('queued');
  });

  it('observes a client id attribute added after the receipt was mounted', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    const { queue, held } = recordingQueue();
    connected(
      bridgeOptions(
        queue,
        () => false,
        () => 'client-minted',
      ),
    );
    section.setAttribute('data-receipt-client-id', 'client-late');

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(held).toHaveLength(1);
    expect(held[0]?.clientId).toBe('client-late');
  });

  it('queues the same receipt when the browser reports itself offline', () => {
    // The control for the case above: the same receipt, the same report, only the browser's own
    // connectivity answer differs, so the difference is the `isOnline` gate and not a receipt
    // the bridge could not read.
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText());
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();

    expect(held).toHaveLength(1);
    expect(held[0]?.nextAttemptAt).toBeNull();
  });

  it('does not queue a deliberate offline evaluation the reader chose', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText(), 'simulated');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => true));
    bridge.sync();

    expect(held).toHaveLength(0);
  });

  it('prefers the receipt section’s principal over the URL query', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-principal', 'auditor');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();

    expect(held).toHaveLength(1);
    expect(held[0]?.principal).toBe('auditor');
  });

  it('stops observing receipts after disconnect', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText());
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.disconnect();

    mountReceipt(reportText());
    // Flush the observer callback, its scheduled sync, and the enqueue promise before asserting
    // that the disconnected bridge did none of that work.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(held).toHaveLength(0);
  });

  it('ignores an awaiting enqueue resolution after disconnect', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    const { queue: recording, flushes } = recordingQueue();
    const pending = Promise.withResolvers<QueuedSubmission>();
    let started: QueuedSubmission | undefined;
    const queue: SubmissionQueue = {
      ...recording,
      enqueue: (entry) => {
        started = entry;
        return pending.promise;
      },
    };
    const bridge = connected(bridgeOptions(queue, () => true));
    bridge.sync();
    if (started === undefined) throw new Error('expected the offline submission to start enqueue');

    bridge.disconnect();
    pending.resolve(started);
    await settle();

    expect(section.getAttribute('data-queue-receipt')).toBeNull();
    expect(section.getAttribute('data-queue-client-id')).toBeNull();
    expect(section.getAttribute('data-queue-message')).toBeNull();
    expect(flushes()).toBe(0);
  });

  it('ignores an awaiting enqueue rejection after disconnect', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    const { queue: recording, flushes } = recordingQueue();
    const pending = Promise.withResolvers<QueuedSubmission>();
    let started: QueuedSubmission | undefined;
    const queue: SubmissionQueue = {
      ...recording,
      enqueue: (entry) => {
        started = entry;
        return pending.promise;
      },
    };
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    if (started === undefined) throw new Error('expected the offline submission to start enqueue');

    bridge.disconnect();
    pending.reject(new Error('storage refused after disconnect'));
    await settle();

    expect(section.getAttribute('data-offline-observed')).toBe('queued');
    expect(section.getAttribute('data-queue-receipt')).toBeNull();
    expect(section.getAttribute('data-queue-message')).toBeNull();
    expect(flushes()).toBe(0);
  });

  it('skips a queued sync microtask after disconnect', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    const serverReport = JSON.stringify({
      schemaId: reportVersion().schemaId,
      schemaVersion: reportVersion().schemaVersion,
      reportHash: 'b'.repeat(64),
      status: 'PASS',
    });

    // upgrade queues a microtask via scheduleSync; disconnect before that microtask runs must
    // keep the bridge from scanning or enqueuing receipts afterward.
    bridge.upgrade(queued({ clientId: 'client-other', reportHash: 'c'.repeat(64) }), serverReport);
    mountReceipt(reportText(), 'queued');
    bridge.disconnect();
    await settle();

    expect(held).toHaveLength(0);
  });

  it('does not re-enqueue a pending legacy receipt when navigation restores its view', async () => {
    const offlineHash = 'a'.repeat(64);
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    mountReceipt(reportText(), 'queued');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    await settle();
    expect(held).toHaveLength(1);

    releaseReceiptState(NAME);
    window.history.replaceState({}, '', '/');
    document.body.replaceChildren();

    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    mountReceipt(reportText(), 'queued');
    bridge.sync();
    await settle();

    expect(held).toHaveLength(1);
  });

  it('does not re-enqueue a legacy receipt whose first queue write is pending across navigation', async () => {
    const offlineHash = 'a'.repeat(64);
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    mountReceipt(reportText(), 'queued');
    const { queue: recording, held } = recordingQueue();
    const visible: QueuedSubmission[] = [];
    const pending = Promise.withResolvers<QueuedSubmission>();
    const queue: SubmissionQueue = {
      ...recording,
      enqueue: (entry) => {
        held.push(entry);
        return pending.promise;
      },
      snapshot: () => ({ ...recording.snapshot(), entries: visible }),
    };
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    const first = held[0];
    if (first === undefined) throw new Error('expected the offline queue write to start');

    releaseReceiptState(NAME);
    window.history.replaceState({}, '', '/');
    document.body.replaceChildren();

    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    mountReceipt(reportText(), 'queued');
    bridge.sync();
    await settle();

    expect(held).toHaveLength(1);
    visible.push(first);
    pending.resolve(first);
    await settle();
    expect(held).toHaveLength(1);
  });

  it('does not re-enqueue an unreadable accepted receipt after later navigation', async () => {
    const offlineHash = 'a'.repeat(64);
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    mountReceipt(reportText(), 'queued');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    await settle();
    const first = held[0];
    if (first === undefined) throw new Error('expected the offline submission to be queued');

    bridge.upgrade(first, 'not a report');
    held.length = 0;
    releaseReceiptState(NAME);
    window.history.replaceState({}, '', '/');
    document.body.replaceChildren();

    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    mountReceipt(reportText(), 'queued');
    bridge.sync();
    await settle();

    expect(held).toHaveLength(0);
  });

  it('persists an upgraded receipt for another fixture without changing the viewed URL or receipt', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const viewedHash = 'c'.repeat(64);
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'off-page-draft' },
      rowKeys: {},
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-other-fixture',
      text: reportText(),
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    writeReceipt('signup', viewedHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-signup',
      text: '{}',
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: viewedHash.slice(0, 8),
    });
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${viewedHash}`);
    const { queue } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-other-fixture', fixture: NAME, reportHash: offlineHash }),
      serverReport,
    );

    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    expect(readReceipt(NAME, offlineHash)).toBeUndefined();
    expect(readDraft(NAME)).toBeUndefined();
    expect(readReceipt('signup', viewedHash)?.origin).toBe('offline');
    const query = new URLSearchParams(window.location.search);
    expect(query.get('fixture')).toBe('signup');
    expect(query.get('receipt')).toBe(viewedHash);
  });

  it('persists an upgraded receipt for the same fixture without touching a different viewed receipt', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const viewedHash = 'c'.repeat(64);
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-older',
      text: reportText(),
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    writeReceipt(NAME, viewedHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-viewed',
      text: reportText(),
      recordedAt: '2026-09-12T10:01:00.000Z',
      recordId: viewedHash.slice(0, 8),
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${viewedHash}`);
    const { queue } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-older', fixture: NAME, reportHash: offlineHash }),
      serverReport,
    );

    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    expect(readReceipt(NAME, offlineHash)).toBeUndefined();
    expect(readReceipt(NAME, viewedHash)?.origin).toBe('offline');
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(viewedHash);
  });

  it.each([
    { label: 'an unreadable server report', readable: false },
    { label: 'a refused server-receipt write', readable: true },
  ])(
    'allows a deliberate repeat after an off-page acceptance with $label',
    async ({ readable }) => {
      window.history.replaceState({}, '', `/?fixture=${NAME}`);
      mountReceipt(reportText(), 'queued');
      const { queue, held } = recordingQueue();
      let nextClientId = 0;
      const bridge = connected(
        bridgeOptions(
          queue,
          () => false,
          () => {
            nextClientId += 1;
            return `client-${String(nextClientId)}`;
          },
        ),
      );
      bridge.sync();
      await settle();
      const first = held[0];
      if (first === undefined) throw new Error('expected the offline submission to be queued');

      releaseReceiptState(NAME);
      window.history.replaceState({}, '', '/');
      document.body.replaceChildren();
      held.length = 0;
      const originalSetItem = Storage.prototype.setItem;
      const refusal = readable
        ? vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
            this: Storage,
            key: string,
            value: string,
          ) {
            if (this === window.localStorage) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            originalSetItem.call(this, key, value);
          })
        : undefined;
      try {
        bridge.upgrade(
          first,
          readable
            ? JSON.stringify({
                schemaId: reportVersion().schemaId,
                schemaVersion: reportVersion().schemaVersion,
                reportHash: 'b'.repeat(64),
                status: 'PASS',
              })
            : 'not a report',
        );
      } finally {
        refusal?.mockRestore();
      }

      if (!readable) {
        window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${first.reportHash}`);
        const reopened = mountReceipt(reportText(), 'queued');
        reopened.setAttribute('data-receipt-client-id', first.clientId);
        bridge.sync();
        await settle();
        expect(held).toHaveLength(0);
      }

      rememberOfflineSubmission(NAME, first.reportHash, {
        schemaId: first.schemaId,
        schemaVersion: first.artifactVersion,
        values: first.values,
      });
      window.history.replaceState({}, '', `/?fixture=${NAME}`);
      mountReceipt(reportText(), 'queued');
      bridge.sync();
      await settle();

      expect(held).toHaveLength(1);
      expect(held[0]?.clientId).not.toBe(first.clientId);
    },
  );

  it('rewrites the URL receipt query when the viewed offline receipt upgrades', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-live',
      text: reportText(),
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${offlineHash}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-live');
    const { queue } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-live', fixture: NAME, reportHash: offlineHash }),
      serverReport,
    );

    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    expect(readReceipt(NAME, offlineHash)).toBeUndefined();
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(serverHash);
  });

  it('upgrades a receipt remounted after an upgrade arrived while the reader was on another tab', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    writeReceipt(NAME, offlineHash, {
      origin: 'offline',
      offlineMode: 'queued',
      clientId: 'client-hidden',
      text: reportText(),
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: offlineHash.slice(0, 8),
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}&tab=schema&receipt=${offlineHash}`);
    const { queue } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));

    bridge.upgrade(
      queued({ clientId: 'client-hidden', fixture: NAME, reportHash: offlineHash }),
      serverReport,
    );

    expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    expect(readReceipt(NAME, offlineHash)).toBeUndefined();
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(serverHash);

    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-hidden');
    bridge.sync();

    expect(section.getAttribute('data-receipt-upgraded')).toBe('server');
    expect(section.querySelector('[data-receipt-hash]')?.textContent).toBe(serverHash);
  });

  it('refuses to enqueue the fixture seed when the draft was not persisted', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-draft-persisted', 'false');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();

    // The queue would otherwise send a record the reader never wrote.
    expect(held).toHaveLength(0);
    expect(section.getAttribute('data-queue-receipt')).toBe('failed');
  });

  it('paints a failed queued row in the active locale and updates when the language changes', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    document.documentElement.setAttribute('lang', 'fr');
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-failed');
    section.setAttribute('aria-labelledby', 'receipt-title');
    const heading = document.createElement('h2');
    heading.id = 'receipt-title';
    heading.textContent = 'Receipt';
    section.prepend(heading);
    const { queue } = recordingQueue();
    await queue.enqueue(
      queued({
        clientId: 'client-failed',
        reportHash: 'a'.repeat(64),
        status: 'failed',
        failure: NO_SIGNATURE_REASON,
      }),
    );
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();

    const expectFailureCopy = (locale: string): void => {
      expect(section.getAttribute('data-queue-receipt')).toBe('failed');
      expect(section.getAttribute('data-queue-message')).toBe(chromeFor(locale).queueNoSignature);
      expect(section.getAttribute('data-queue-message')).not.toBe(NO_SIGNATURE_REASON);
      expect(section.getAttribute('data-queue-failure')).toBe(NO_SIGNATURE_REASON);
      expect(section.getAttribute('aria-labelledby')).toBe('receipt-title');
      expect(document.getElementById('receipt-title')?.textContent?.trim()).not.toBe('');
    };

    expectFailureCopy('fr');
    document.documentElement.setAttribute('lang', 'ar');
    await vi.waitFor(() => expectFailureCopy('ar'));
    section.setAttribute('lang', 'es');
    await vi.waitFor(() => expectFailureCopy('es'));
  });

  it('repaints a failed queue line after its row was removed from the device', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    document.documentElement.setAttribute('lang', 'en');
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-failed');
    section.setAttribute('data-offline-observed', 'queued');
    const { queue, held } = recordingQueue();
    await queue.enqueue(
      queued({
        clientId: 'client-failed',
        reportHash: 'a'.repeat(64),
        status: 'failed',
        failure: REFUSAL_REASON,
      }),
    );
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    expect(section.getAttribute('data-queue-message')).toBe(chromeFor('en').queueRefused);

    // The status line's remove action discards the failed row while the receipt stays mounted.
    held.length = 0;
    bridge.sync();
    document.documentElement.setAttribute('lang', 'fr');

    await vi.waitFor(() => {
      expect(section.getAttribute('data-queue-message')).toBe(chromeFor('fr').queueRefused);
    });
    expect(held).toHaveLength(0);
  });

  it('keeps a storage-refusal queue line localized when the language changes', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    document.documentElement.setAttribute('lang', 'en');
    const section = mountReceipt(reportText(), 'queued');
    const { queue } = recordingQueue();
    const refusingQueue: SubmissionQueue = {
      ...queue,
      enqueue: () => Promise.reject(new Error('the browser refused the queue write')),
    };
    connected(bridgeOptions(refusingQueue, () => false)).sync();

    await vi.waitFor(() => {
      expect(section.getAttribute('data-queue-receipt')).toBe('failed');
      expect(section.getAttribute('data-queue-message')).toBe(chromeFor('en').queueStorageRefused);
    });
    document.documentElement.setAttribute('lang', 'fr');

    await vi.waitFor(() => {
      expect(section.getAttribute('data-queue-message')).toBe(chromeFor('fr').queueStorageRefused);
    });
  });

  it('lets a persisted queue row recover the line after an ambiguous enqueue failure', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    const { queue, held } = recordingQueue();
    const ambiguousQueue: SubmissionQueue = {
      ...queue,
      enqueue: (entry) => {
        held.push(entry);
        return Promise.reject(new Error('the queue refresh failed after the write'));
      },
    };
    const bridge = connected(bridgeOptions(ambiguousQueue, () => false));
    bridge.sync();

    await vi.waitFor(() => {
      expect(section.getAttribute('data-offline-observed')).toBe('refused');
    });
    bridge.sync();

    expect(section.getAttribute('data-queue-receipt')).toBe('queued');
    expect(section.getAttribute('data-queue-message')).toBe(chromeFor('en').queueWillSendOffline);
  });

  it('releases markers, remembered submissions, and the retired row when one storage getter refuses access', async () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const deliveredKey = `axiom.example.web.delivered.${NAME}.${offlineHash}`;
    window.sessionStorage.setItem(deliveredKey, '1');
    rememberOfflineSubmission(NAME, offlineHash, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'remembered-answer' },
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-retired');
    const { queue } = recordingQueue();
    const retired = queued({
      clientId: 'client-retired',
      reportHash: offlineHash,
      reportText: reportText(),
    });
    await queue.enqueue(retired);
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    const submission = {
      reportHash: offlineHash,
      allowStorageFallback: false,
      allowSeedFallback: false,
    } as const;
    expect(
      submissionValuesOf(NAME, schemaId, schemaVersion, submission)?.values['f_response_ref'],
    ).toBe('remembered-answer');

    const local = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage is disabled', 'SecurityError');
    });
    try {
      forgetReceiptReports(NAME, retired.clientId);
    } finally {
      local.mockRestore();
    }

    expect(window.sessionStorage.getItem(deliveredKey)).toBeNull();
    expect(submissionValuesOf(NAME, schemaId, schemaVersion, submission)).toBeUndefined();

    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    bridge.upgrade(retired, serverReport);
    expect(readReceipt(NAME, serverHash)).toBeUndefined();
    expect(section.getAttribute('data-receipt-upgraded')).toBeNull();
  });

  it('continues a record reset when both browser storage getters refuse access', async () => {
    const { schemaId, schemaVersion } = reportVersion();
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-retired');
    const { queue } = recordingQueue();
    const retired = queued({
      clientId: 'client-retired',
      reportHash: offlineHash,
      reportText: reportText(),
    });
    await queue.enqueue(retired);
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    const local = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage is disabled', 'SecurityError');
    });
    const session = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage is disabled', 'SecurityError');
    });
    try {
      expect(() => forgetReceiptReports(NAME, retired.clientId)).not.toThrow();
    } finally {
      local.mockRestore();
      session.mockRestore();
    }

    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    bridge.upgrade(retired, serverReport);
    expect(readReceipt(NAME, serverHash)).toBeUndefined();
    expect(section.getAttribute('data-receipt-upgraded')).toBeNull();
  });

  /** jsdom has no object URL store; the capture records the bytes a download click hands over. */
  function captureObjectUrls(): { readonly blobs: Blob[]; readonly restore: () => void } {
    const blobs: Blob[] = [];
    const previousCreate = URL.createObjectURL;
    const previousRevoke = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob) => {
      blobs.push(blob);
      return 'blob:receipt-download';
    };
    URL.revokeObjectURL = () => {};
    return {
      blobs,
      restore: () => {
        URL.createObjectURL = previousCreate;
        URL.revokeObjectURL = previousRevoke;
      },
    };
  }

  /** Clicks observed by a listener on the button itself: none reach it when the bridge intercepts. */
  function buttonClicks(section: HTMLElement): { readonly events: MouseEvent[] } {
    const events: MouseEvent[] = [];
    const button = document.createElement('button');
    button.setAttribute('data-download-report', '');
    button.addEventListener('click', (event) => events.push(event));
    section.append(button);
    return { events };
  }

  describe('the attested report download', () => {
    it('answers a click on the upgraded receipt with the attested server bytes', async () => {
      window.history.replaceState({}, '', `/?fixture=${NAME}`);
      const serverHash = 'b'.repeat(64);
      const serverReport = JSON.stringify({
        schemaId: reportVersion().schemaId,
        schemaVersion: reportVersion().schemaVersion,
        reportHash: serverHash,
        status: 'PASS',
      });
      const section = mountReceipt(reportText());
      const { queue } = recordingQueue();
      const bridge = connected(bridgeOptions(queue, () => false));
      const entry = queued({ clientId: 'client-offline', reportHash: 'a'.repeat(64) });
      await queue.enqueue(entry);
      bridge.sync();
      bridge.upgrade(entry, serverReport);
      expect(section.getAttribute('data-receipt-upgraded')).toBe('server');

      const download = captureObjectUrls();
      try {
        const clicks = buttonClicks(section);
        section.querySelector<HTMLButtonElement>('[data-download-report]')?.click();
        // The capture-phase handler answers before the click reaches React's own listener.
        expect(clicks.events).toHaveLength(0);
        expect(download.blobs).toHaveLength(1);
        expect(await download.blobs[0]?.text()).toBe(serverReport);
      } finally {
        download.restore();
      }
    });

    it('ignores an upgrade that settles after the reader starts another record', async () => {
      window.history.replaceState({}, '', `/?fixture=${NAME}`);
      const serverReport = JSON.stringify({
        schemaId: reportVersion().schemaId,
        schemaVersion: reportVersion().schemaVersion,
        reportHash: 'b'.repeat(64),
        status: 'PASS',
      });
      const section = mountReceipt(reportText());
      const { queue, held } = recordingQueue();
      let minted = 0;
      const bridge = connected(
        bridgeOptions(
          queue,
          () => false,
          () => {
            minted += 1;
            return `client-minted-${String(minted)}`;
          },
        ),
      );
      bridge.sync();
      await settle();
      const first = held[0];
      if (first === undefined) throw new Error('expected the offline submission to be queued');

      const startAnother = document.createElement('button');
      startAnother.setAttribute('data-start-another', '');
      section.append(startAnother);
      startAnother.click();

      // The old send was already in flight when the reader started another record. Its answer
      // belongs to that retired submission, not to a later receipt with the same offline hash.
      bridge.upgrade(first, serverReport);
      const freshSection = mountReceipt(reportText());
      bridge.sync();
      await settle();

      expect(freshSection.getAttribute('data-receipt-upgraded')).toBeNull();
      expect(held).toHaveLength(2);
      expect(held[1]?.clientId).not.toBe(first.clientId);
    });

    it('ignores an upgrade that settles after a legacy record resets', async () => {
      window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${'a'.repeat(64)}`);
      const serverReport = JSON.stringify({
        schemaId: reportVersion().schemaId,
        schemaVersion: reportVersion().schemaVersion,
        reportHash: 'b'.repeat(64),
        status: 'PASS',
      });
      const section = mountReceipt(reportText());
      const { queue, held } = recordingQueue();
      let minted = 0;
      const bridge = connected(
        bridgeOptions(
          queue,
          () => false,
          () => {
            minted += 1;
            return `client-minted-${String(minted)}`;
          },
        ),
      );
      bridge.sync();
      await settle();
      const first = held[0];
      if (first === undefined) throw new Error('expected the legacy submission to be queued');

      // The settings reset has no persisted client id on a legacy receipt. With the receipt on
      // another tab, the bridge's attachment is the only association with the send to retire.
      section.remove();
      forgetReceiptReports(NAME);
      const freshSection = mountReceipt(reportText());
      bridge.upgrade(first, serverReport);
      bridge.sync();
      await settle();

      expect(freshSection.getAttribute('data-receipt-upgraded')).toBeNull();
      expect(held).toHaveLength(2);
      expect(held[1]?.clientId).not.toBe(first.clientId);
    });

    it('ignores an upgrade when a legacy reset precedes the first reloaded queue sync', () => {
      window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${'a'.repeat(64)}`);
      const serverReport = JSON.stringify({
        schemaId: reportVersion().schemaId,
        schemaVersion: reportVersion().schemaVersion,
        reportHash: 'b'.repeat(64),
        status: 'PASS',
      });
      mountReceipt(reportText());
      const { queue: recording } = recordingQueue();
      const entries: QueuedSubmission[] = [];
      const queue: SubmissionQueue = {
        ...recording,
        snapshot: () => ({ ...recording.snapshot(), entries }),
      };
      const entry = queued({ clientId: 'client-reloaded', reportHash: 'a'.repeat(64) });
      const bridge = connected(bridgeOptions(queue, () => false));

      // The initial snapshot is still empty when the reader resets. The persisted row and its
      // answer arrive afterwards, before any attachment could name its client id.
      forgetReceiptReports(NAME);
      const freshSection = mountReceipt(reportText());
      entries.push(entry);
      bridge.upgrade(entry, serverReport);

      expect(freshSection.getAttribute('data-receipt-upgraded')).toBeNull();
    });

    it('ignores an upgrade when a legacy reset races the initial queue write', async () => {
      window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${'a'.repeat(64)}`);
      const serverReport = JSON.stringify({
        schemaId: reportVersion().schemaId,
        schemaVersion: reportVersion().schemaVersion,
        reportHash: 'b'.repeat(64),
        status: 'PASS',
      });
      mountReceipt(reportText());
      const { queue: recording, held } = recordingQueue();
      const firstWrite = Promise.withResolvers<QueuedSubmission>();
      const secondWrite = Promise.withResolvers<QueuedSubmission>();
      let first: QueuedSubmission | undefined;
      let second: QueuedSubmission | undefined;
      let writes = 0;
      const queue: SubmissionQueue = {
        ...recording,
        enqueue: (entry) => {
          writes += 1;
          if (writes === 1) {
            first = entry;
            return firstWrite.promise;
          }
          second = entry;
          return secondWrite.promise.then((heldEntry) => recording.enqueue(heldEntry));
        },
      };
      let minted = 0;
      const bridge = connected(
        bridgeOptions(
          queue,
          () => false,
          () => {
            minted += 1;
            return `client-minted-${String(minted)}`;
          },
        ),
      );
      bridge.sync();
      if (first === undefined) throw new Error('expected the legacy queue write to start');

      // IndexedDB has not published the first row when the reset and its receipt sync run.
      forgetReceiptReports(NAME);
      const freshSection = mountReceipt(reportText());
      expect(held).toHaveLength(0);
      bridge.sync();
      if (second === undefined) throw new Error('expected the fresh queue write to start');

      // The old row can become visible before either enqueue promise returns to the bridge.
      // Its retired identity must survive this sync, not only the first sync that sees it live.
      held.push(first);
      bridge.sync();
      bridge.upgrade(first, serverReport);
      firstWrite.resolve(first);
      secondWrite.resolve(second);
      await settle();

      expect(freshSection.getAttribute('data-receipt-upgraded')).toBeNull();
      expect(held).toHaveLength(2);
      expect(held.map((entry) => entry.clientId)).toEqual(
        expect.arrayContaining([first.clientId, second.clientId]),
      );
    });

    it('continues upgrading other queued records after the reader starts another record', async () => {
      window.history.replaceState({}, '', `/?fixture=${NAME}`);
      const section = mountReceipt(reportText(), 'queued');
      section.setAttribute('data-receipt-client-id', 'client-current');
      const { queue } = recordingQueue();
      const current = queued({ clientId: 'client-current', reportHash: 'a'.repeat(64) });
      const other = queued({ clientId: 'client-other', reportHash: 'c'.repeat(64) });
      await queue.enqueue(current);
      await queue.enqueue(other);
      const bridge = connected(bridgeOptions(queue, () => false));
      bridge.sync();

      const startAnother = document.createElement('button');
      startAnother.setAttribute('data-start-another', '');
      section.append(startAnother);
      startAnother.click();

      const serverHash = 'd'.repeat(64);
      bridge.upgrade(
        other,
        JSON.stringify({
          schemaId: reportVersion().schemaId,
          schemaVersion: reportVersion().schemaVersion,
          reportHash: serverHash,
          status: 'PASS',
        }),
      );

      expect(readReceipt(NAME, serverHash)?.origin).toBe('server');
    });

    const releaseActions: readonly { readonly label: string; readonly release: () => void }[] = [
      {
        label: 'the reader starts another record',
        release: () => {
          const startAnother = document.createElement('button');
          startAnother.setAttribute('data-start-another', '');
          document.body.append(startAnother);
          startAnother.click();
        },
      },
      {
        label: 'the record resets',
        release: () => {
          forgetReceiptReports(NAME);
        },
      },
    ];

    it.each(releaseActions)(
      'releases the upgrade and report entries when $label',
      async ({ release }) => {
        window.history.replaceState({}, '', `/?fixture=${NAME}`);
        const serverHash = 'b'.repeat(64);
        const serverReport = JSON.stringify({
          schemaId: reportVersion().schemaId,
          schemaVersion: reportVersion().schemaVersion,
          reportHash: serverHash,
          status: 'PASS',
        });
        const upgradedSection = mountReceipt(reportText());
        const { queue, held } = recordingQueue();
        let minted = 0;
        const bridge = connected(
          bridgeOptions(
            queue,
            () => false,
            () => {
              minted += 1;
              return `client-minted-${String(minted)}`;
            },
          ),
        );
        bridge.sync();
        expect(held).toHaveLength(1);
        const first = held[0];
        if (first === undefined) throw new Error('expected the offline submission to be queued');
        await settle();
        bridge.upgrade(first, serverReport);
        await settle();
        expect(upgradedSection.getAttribute('data-receipt-upgraded')).toBe('server');
        // The flush completed the accepted record: the queue no longer holds the old row.
        held.length = 0;
        await settle();

        const download = captureObjectUrls();
        try {
          release();

          // A legacy receipt carrying the same offline hash, without a client id of its own, must
          // not adopt the released upgrade: it is a deliberate new submission, enqueued fresh.
          const freshSection = mountReceipt(reportText());
          bridge.sync();
          expect(freshSection.getAttribute('data-receipt-upgraded')).toBeNull();
          // The completed row is gone, so the only entry is the deliberate new submission.
          expect(held).toHaveLength(1);
          expect(held[0]?.clientId).not.toBe(first.clientId);

          // A download for the old server hash finds no attested bytes to answer with.
          const staleSection = mountReceipt(reportText());
          staleSection.setAttribute('data-receipt-upgraded', 'server');
          const hash = staleSection.querySelector<HTMLElement>('[data-receipt-hash]');
          if (hash === null) throw new Error('the receipt section carries no hash line');
          hash.textContent = serverHash;
          const staleClicks = buttonClicks(staleSection);
          staleSection.querySelector<HTMLButtonElement>('[data-download-report]')?.click();
          expect(staleClicks.events).toHaveLength(1);
          expect(staleClicks.events[0]?.defaultPrevented).toBe(false);
          expect(download.blobs).toHaveLength(0);
        } finally {
          download.restore();
        }
      },
    );
  });

  it('retires a pending offline row after a reloaded server receipt resets', async () => {
    const offlineHash = 'a'.repeat(64);
    const serverHash = 'b'.repeat(64);
    const { schemaId, schemaVersion } = reportVersion();
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText(), 'queued');
    const { queue, held } = recordingQueue();
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    await settle();
    const pending = held[0];
    if (pending === undefined) throw new Error('expected the offline submission to be queued');
    expect(pending.reportHash).toBe(offlineHash);

    bridge.upgrade(pending, serverReport);
    await settle();
    expect(readReceipt(NAME, serverHash)?.clientId).toBe(pending.clientId);
    bridge.disconnect();

    // Simulate a reload: the persisted server receipt reopens while the offline row is still
    // pending, and a fresh bridge observes the page.
    document.body.replaceChildren();
    const reopened = readReceipt(NAME, serverHash);
    if (reopened === undefined) throw new Error('the server receipt was not persisted');
    const section = document.createElement('section');
    section.setAttribute('data-receipt', '');
    if (reopened.clientId !== undefined) {
      section.setAttribute('data-receipt-client-id', reopened.clientId);
    }
    const origin = document.createElement('p');
    origin.setAttribute('data-report-origin', 'server');
    const hash = document.createElement('code');
    hash.setAttribute('data-receipt-hash', '');
    hash.textContent = serverHash;
    const body = document.createElement('pre');
    body.setAttribute('data-testid', 'report');
    body.textContent = serverReport;
    const startAnother = document.createElement('button');
    startAnother.setAttribute('data-start-another', '');
    section.append(origin, hash, body, startAnother);
    document.body.append(section);
    const reloaded = connected(bridgeOptions(queue, () => false));
    reloaded.sync();
    await settle();

    // The receipt's start-another control releases the replayed client id and the workspace
    // restores a fresh record.
    startAnother.click();
    clearReceipt(NAME, serverHash);
    clearDraft(NAME);
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    document.body.replaceChildren();
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'fresh-answer' },
      rowKeys: {},
    });

    reloaded.upgrade(pending, serverReport);

    expect.soft(readReceipt(NAME, serverHash)).toBeUndefined();
    expect.soft(readDraft(NAME)?.values['f_response_ref']).toBe('fresh-answer');
    expect.soft(new URLSearchParams(window.location.search).get('receipt')).toBeNull();
  });

  it('keeps an unreadable server receipt message localized when the language changes', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    document.documentElement.setAttribute('lang', 'en');
    const section = mountReceipt(reportText(), 'queued');
    section.setAttribute('data-receipt-client-id', 'client-unreadable');
    const { queue, held } = recordingQueue();
    const entry = queued({ clientId: 'client-unreadable', reportHash: 'a'.repeat(64) });
    await queue.enqueue(entry);
    const bridge = connected(bridgeOptions(queue, () => false));
    bridge.sync();
    bridge.upgrade(entry, 'not a report');
    expect(section.getAttribute('data-queue-message')).toBe(chromeFor('en').queueUnreadableReceipt);
    // A stale queue snapshot cannot repaint over the terminal outcome.
    bridge.sync();
    expect(section.getAttribute('data-queue-message')).toBe(chromeFor('en').queueUnreadableReceipt);
    // The queue completes an accepted send even when its report cannot be read.
    held.length = 0;
    document.documentElement.setAttribute('lang', 'fr');

    await vi.waitFor(() => {
      expect(section.getAttribute('data-queue-message')).toBe(
        chromeFor('fr').queueUnreadableReceipt,
      );
    });
  });
});
