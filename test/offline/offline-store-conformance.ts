import { canonicalHash, canonicalizeRestricted, sealReport } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { UnreadableDraftError } from '@azx-pbc/axiom-runtime/cache';
import type {
  ArtifactPin,
  DatasetPin,
  OfflineStore,
  StoredDraft,
  StoredReport,
  SubmissionEnvelope,
} from '@azx-pbc/axiom-runtime/cache';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The `OfflineStore` contract, asked of every implementation instead of restated per host.
 *
 * A host that ships its own durable store is claiming the same meaning of "published", "claimed"
 * and "sealed" that `MemoryOfflineStore` states. These suites are that claim, executable: the base
 * contract is what every store answers, the restart contract is what a durable medium must keep
 * across a process exit, and the corruption contract is what a store must refuse when its bytes
 * changed outside it.
 *
 * The suites say nothing about a storage engine. A registration supplies an opener for a fresh
 * medium, and, for a durable one, a restart that reopens the same bytes and an editor that writes
 * behind the store's back.
 */

/** One opened store and the release its opener owns. */
interface OfflineStoreFixture {
  readonly store: OfflineStore;
  /** Releases the medium this fixture opened. Closing twice is a no-op. */
  close(): Promise<void>;
}

/** Opens a store over a medium no other fixture holds. */
export type OpenOfflineStore = () => Promise<OfflineStoreFixture>;

/**
 * The writes a corruption case makes behind the store's back.
 *
 * Each replaces stored bytes and leaves the digest the store filed them under, which is the state
 * an editor, a partially restored backup or a second writer that ignored the schema produces.
 */
export interface StoredBytesEditor {
  /** Replaces the stored artifact document text. */
  replaceArtifactDocument(pin: ArtifactPin, document: string): Promise<void>;
  /** Replaces the stored dataset document text. */
  replaceDatasetDocument(pin: DatasetPin, document: string): Promise<void>;
  /** Replaces the stored draft `values` text. */
  replaceDraftValues(draftId: string, values: string): Promise<void>;
  /** Replaces the stored draft `rowKeys` text. */
  replaceDraftRowKeys(draftId: string, rowKeys: string): Promise<void>;
  /** Replaces the stored report body text. */
  replaceReportBody(reportId: string, report: string): Promise<void>;
  /** Replaces the stored report digest while leaving the report body untouched. */
  replaceReportHash(reportId: string, reportHash: string): Promise<void>;
}

/** A store over a medium that survives the connection, with the two hooks those cases need. */
export interface DurableOfflineStoreFixture extends OfflineStoreFixture {
  /** Closes this connection and opens another over the same bytes, as a process restart does. */
  restart(): Promise<DurableOfflineStoreFixture>;
  readonly editor: StoredBytesEditor;
}

/** Opens a durable store over a medium no other fixture holds. */
export type OpenDurableOfflineStore = () => Promise<DurableOfflineStoreFixture>;

const AT = '2026-09-01T09:00:00.000Z';

/** A behaviour-bound table: pinned to the case, so no record date is part of any pin. */
export const TABLE: LookupTableDocument = {
  tableId: 't_contract',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['one', 'two'],
};

/** A second table, so a case can prove read order rather than a single hit. */
const TABLE_B: LookupTableDocument = {
  tableId: 't_contract_b',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['alpha'],
};

/** An artifact that pins the datasets it is published with. */
export function artifactOf(
  schemaVersion = 1,
  datasets: readonly LookupTableDocument[] = [TABLE],
): CompiledSchema {
  return {
    schemaId: 's_offline_contract',
    schemaVersion,
    exprVersion: 1,
    fields: [],
    datasets: datasets.map((document) => ({
      tableId: document.tableId,
      tableVersion: document.tableVersion,
      sha256: canonicalHash(document),
    })),
  };
}

/** The artifact pin for a document. */
export function artifactPinOf(artifact: CompiledSchema): ArtifactPin {
  return {
    artifactId: artifact.schemaId,
    artifactVersion: artifact.schemaVersion,
    sha256: canonicalHash(artifact),
  };
}

/** The dataset pin for a document. */
export function datasetPinOf(document: LookupTableDocument): DatasetPin {
  return {
    tableId: document.tableId,
    tableVersion: document.tableVersion,
    sha256: canonicalHash(document),
  };
}

/** A draft under the fixture artifact's version. */
function draftOf(values: Readonly<Record<string, unknown>>, updatedAt = AT): StoredDraft {
  return {
    draftId: 'draft_contract',
    schemaId: 's_offline_contract',
    schemaVersion: 1,
    values,
    rowKeys: { f_rows: [7, 'row_b'] },
    updatedAt,
  };
}

/** A queue entry the sender never reads a clock for. */
export function envelopeOf(
  submissionId: string,
  overrides: Partial<SubmissionEnvelope> = {},
): SubmissionEnvelope {
  return {
    submissionId,
    schemaId: 's_offline_contract',
    schemaVersion: 1,
    artifactSha256: 'a'.repeat(64),
    reportId: `report-${submissionId}`,
    reportHash: 'b'.repeat(64),
    payload: { values: { f_choice: 'one' } },
    queuedAt: AT,
    principal: 'principal-a',
    ...overrides,
  };
}

/** A report body the runtime's own seal accepts: `reportHash` over the body without it. */
function sealedReport(status: EvaluationReport['status'] = 'PASS'): EvaluationReport {
  const body: Omit<EvaluationReport, 'reportHash'> = {
    schemaId: 's_offline_contract',
    schemaVersion: 1,
    exprVersion: 1,
    behaviorHash: 'c'.repeat(64),
    status,
    accessVersion: 0,
    access: [],
    rules: [],
    diagnostics: [],
    lookups: [],
  };
  return { ...body, reportHash: canonicalHash(body) };
}

/** A stored report wrapping a sealed body. */
function storedReportOf(report: EvaluationReport): StoredReport {
  return {
    reportId: 'report_contract',
    schemaId: report.schemaId,
    schemaVersion: report.schemaVersion,
    reportHash: report.reportHash,
    report,
    sealedAt: AT,
  };
}

/** Runs `body` against a store this case opened, and releases it however the case ends. */
export function describeOfflineStoreContract(name: string, open: OpenOfflineStore): void {
  describe(`OfflineStore contract over ${name}`, () => {
    let active: OfflineStoreFixture | undefined;
    let store: OfflineStore;

    beforeEach(async () => {
      active = await open();
      store = active.store;
    });

    afterEach(async () => {
      await active?.close();
      active = undefined;
    });

    it('publishes an artifact and its datasets, and reads both back by pin', async () => {
      const artifact = artifactOf(1, [TABLE, TABLE_B]);
      const pin = artifactPinOf(artifact);
      await expect(
        store.publish({ artifact, expectedSha256: pin.sha256, datasets: [TABLE, TABLE_B] }),
      ).resolves.toEqual({
        kind: 'published',
        artifact: { ...pin, document: artifact },
        datasets: [
          { ...datasetPinOf(TABLE), document: TABLE },
          { ...datasetPinOf(TABLE_B), document: TABLE_B },
        ],
      });

      await expect(store.readArtifact(pin)).resolves.toEqual({ ...pin, document: artifact });
      // The pin is the bytes: the same version under another digest is a miss, not a hit.
      await expect(store.readArtifact({ ...pin, sha256: 'f'.repeat(64) })).resolves.toBeUndefined();
      // Datasets answer in the pins' order, and a pin whose bytes are absent is omitted.
      await expect(
        store.readDatasets([datasetPinOf(TABLE_B), datasetPinOf(TABLE)]),
      ).resolves.toEqual([
        { ...datasetPinOf(TABLE_B), document: TABLE_B },
        { ...datasetPinOf(TABLE), document: TABLE },
      ]);
      await expect(
        store.readDatasets([
          { tableId: 't_absent', tableVersion: 1, sha256: 'e'.repeat(64) },
          datasetPinOf(TABLE),
        ]),
      ).resolves.toEqual([{ ...datasetPinOf(TABLE), document: TABLE }]);
      // An existing version under the wrong digest is a miss too, not a different byte serving.
      await expect(
        store.readDatasets([{ ...datasetPinOf(TABLE), sha256: 'f'.repeat(64) }]),
      ).resolves.toEqual([]);

      // Republishing identical bytes is idempotent: one row per version, not two.
      await expect(
        store.publish({ artifact, expectedSha256: pin.sha256, datasets: [TABLE, TABLE_B] }),
      ).resolves.toMatchObject({ kind: 'published' });
      await expect(
        store.readDatasets([datasetPinOf(TABLE), datasetPinOf(TABLE_B)]),
      ).resolves.toHaveLength(2);
    });

    it('refuses bytes that do not match their pin and writes nothing', async () => {
      const artifact = artifactOf();
      const pin = artifactPinOf(artifact);
      await expect(
        store.publish({ artifact, expectedSha256: 'f'.repeat(64), datasets: [TABLE] }),
      ).resolves.toMatchObject({
        kind: 'refused',
        reason: 'artifact_digest_mismatch',
        actual: pin.sha256,
      });
      await expect(store.readArtifact(pin)).resolves.toBeUndefined();

      const unpinned: LookupTableDocument = { ...TABLE, tableId: 't_unpinned' };
      await expect(
        store.publish({ artifact, expectedSha256: pin.sha256, datasets: [unpinned] }),
      ).resolves.toMatchObject({
        kind: 'refused',
        reason: 'dataset_unpinned',
        tables: [{ tableId: 't_unpinned', tableVersion: 1 }],
      });

      const edited: LookupTableDocument = { ...TABLE, values: ['one'] };
      await expect(
        store.publish({ artifact, expectedSha256: pin.sha256, datasets: [edited] }),
      ).resolves.toMatchObject({ kind: 'refused', reason: 'dataset_digest_mismatch' });

      // Every refusal above is a publication that wrote nothing at all.
      await expect(store.readArtifact(pin)).resolves.toBeUndefined();
      await expect(store.readDatasets([datasetPinOf(TABLE)])).resolves.toEqual([]);
    });

    it('refuses to replace bytes already held under a version', async () => {
      const first = artifactOf();
      await expect(
        store.publish({ artifact: first, expectedSha256: canonicalHash(first), datasets: [TABLE] }),
      ).resolves.toMatchObject({ kind: 'published' });

      const editedArtifact = artifactOf(1, []);
      await expect(
        store.publish({
          artifact: editedArtifact,
          expectedSha256: canonicalHash(editedArtifact),
          datasets: [],
        }),
      ).resolves.toMatchObject({
        kind: 'refused',
        reason: 'artifact_conflict',
        held: canonicalHash(first),
        offered: canonicalHash(editedArtifact),
      });

      const alternate: LookupTableDocument = { ...TABLE, values: ['one', 'two', 'three'] };
      const secondEdition = artifactOf(2, [alternate]);
      await expect(
        store.publish({
          artifact: secondEdition,
          expectedSha256: canonicalHash(secondEdition),
          datasets: [alternate],
        }),
      ).resolves.toMatchObject({
        kind: 'refused',
        reason: 'dataset_conflict',
        tables: [{ tableId: TABLE.tableId, tableVersion: TABLE.tableVersion }],
      });
      await expect(store.readArtifact(artifactPinOf(secondEdition))).resolves.toBeUndefined();
      await expect(store.readDatasets([datasetPinOf(alternate)])).resolves.toEqual([]);
    });

    it('orders overlapping publication refusals by the contract precedence', async () => {
      const first = artifactOf(1, [TABLE]);
      await store.publish({
        artifact: first,
        expectedSha256: canonicalHash(first),
        datasets: [TABLE],
      });
      const conflictingArtifact = artifactOf(1, []);

      await expect(
        store.publish({
          artifact: conflictingArtifact,
          expectedSha256: 'f'.repeat(64),
          datasets: [TABLE],
        }),
      ).resolves.toMatchObject({ reason: 'artifact_digest_mismatch' });
      await expect(
        store.publish({
          artifact: conflictingArtifact,
          expectedSha256: canonicalHash(conflictingArtifact),
          datasets: [TABLE],
        }),
      ).resolves.toMatchObject({ reason: 'artifact_conflict' });

      const changed = { ...TABLE, values: ['changed'] };
      const mismatched = { ...TABLE_B, values: ['mismatched'] };
      const unpinned = { ...TABLE, tableId: 't_unpinned' };
      const second = artifactOf(2, [changed, TABLE_B]);
      const request = {
        artifact: second,
        expectedSha256: canonicalHash(second),
      };
      await expect(
        store.publish({ ...request, datasets: [unpinned, mismatched, changed] }),
      ).resolves.toMatchObject({ reason: 'dataset_unpinned' });
      await expect(
        store.publish({ ...request, datasets: [mismatched, changed] }),
      ).resolves.toMatchObject({ reason: 'dataset_digest_mismatch' });
      await expect(store.publish({ ...request, datasets: [changed] })).resolves.toMatchObject({
        reason: 'dataset_conflict',
      });
      await expect(store.readArtifact(artifactPinOf(second))).resolves.toBeUndefined();
    });

    it('keeps, replaces, reads and deletes a draft', async () => {
      await expect(store.readDraft('draft_contract')).resolves.toBeUndefined();

      await store.saveDraft(draftOf({ f_name: 'first' }));
      await expect(store.readDraft('draft_contract')).resolves.toEqual(
        draftOf({ f_name: 'first' }),
      );

      const replaced = draftOf({ f_name: 'second', f_rows: [] }, '2026-09-02T09:00:00.000Z');
      await store.saveDraft(replaced);
      await expect(store.readDraft('draft_contract')).resolves.toEqual(replaced);

      await expect(store.deleteDraft('draft_contract')).resolves.toBe(true);
      await expect(store.readDraft('draft_contract')).resolves.toBeUndefined();
      await expect(store.deleteDraft('draft_contract')).resolves.toBe(false);
    });

    it('keeps a sealed report idempotently and refuses replacement or an invalid seal', async () => {
      const sealed = sealedReport();
      const held = storedReportOf(sealed);
      await expect(store.saveReport(held)).resolves.toBe(true);
      await expect(store.readReport('report_contract')).resolves.toEqual(held);
      // The same report under the same digest is idempotent.
      await expect(store.saveReport(held)).resolves.toBe(true);
      // A different valid seal at the same key is a conflict, never a replacement.
      const replacement = storedReportOf(sealedReport('FAIL'));
      await expect(store.saveReport(replacement)).resolves.toBe(false);
      await expect(store.readReport('report_contract')).resolves.toEqual(held);

      // The same store key and recorded digest, over a body that digest no longer describes.
      const edited: EvaluationReport = { ...sealed, status: 'FAIL' };
      await expect(store.saveReport({ ...held, report: edited })).resolves.toBe(false);
      await expect(store.readReport('report_contract')).resolves.toEqual(held);
      // A body the seal cannot describe is refused before the id is consulted.
      await expect(store.saveReport({ ...held, reportHash: 'd'.repeat(64) })).resolves.toBe(false);

      await expect(store.readReport('report_absent')).resolves.toBeUndefined();
    });

    it('stores a sealed report with an explicitly absent field row key', async () => {
      const { reportHash: _reportHash, ...body } = sealedReport();
      const normalized = sealReport({
        ...body,
        rules: [
          {
            ruleId: 'r_contract',
            ruleHash: 'd'.repeat(64),
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            status: 'PASS',
            fields: [{ fieldId: 'f_name' }],
          },
        ],
      });
      const rule = normalized.rules[0];
      if (rule === undefined) throw new Error('the report fixture has no rule');
      const report: EvaluationReport = {
        ...normalized,
        rules: [{ ...rule, fields: [{ fieldId: 'f_name', rowKey: undefined }] }],
      };

      await expect(store.saveReport(storedReportOf(report))).resolves.toBe(true);
      await expect(store.readReport('report_contract')).resolves.toEqual(
        storedReportOf(normalized),
      );
    });

    it('enqueues a submission once and lists the queue in host order without a claim token', async () => {
      const later = envelopeOf('s_later', { queuedAt: '2026-09-01T09:00:05.000Z' });
      const tieB = envelopeOf('s_tie_b', { queuedAt: '2026-09-01T09:00:03.000Z' });
      const tieA = envelopeOf('s_tie_a', { queuedAt: '2026-09-01T09:00:03.000Z' });
      const earlier = envelopeOf('s_earlier', { queuedAt: '2026-09-01T09:00:01.000Z' });
      expect(await store.enqueue(later)).toBe('queued');
      expect(await store.enqueue(tieB)).toBe('queued');
      expect(await store.enqueue(tieA)).toBe('queued');
      expect(await store.enqueue(earlier)).toBe('queued');
      // Replay under a known id changes nothing, even when the retry carries different fields.
      expect(
        await store.enqueue(
          envelopeOf('s_earlier', {
            payload: { values: { f_choice: 'two' } },
            queuedAt: '2026-09-01T09:01:00.000Z',
          }),
        ),
      ).toBe('existing');

      const claim = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
      expect(claim?.submission.submissionId).toBe('s_earlier');
      expect(await store.markSent('t0', '2026-09-01T09:00:02.000Z')).toBe(true);

      const listed = await store.readSubmissions();
      expect(listed).toEqual([
        { status: 'sent', submission: earlier, sentAt: '2026-09-01T09:00:02.000Z' },
        { status: 'queued', submission: tieA },
        { status: 'queued', submission: tieB },
        { status: 'queued', submission: later },
      ]);
      for (const entry of listed) {
        expect('claimToken' in entry).toBe(false);
      }
    });

    it('claims one submission at a time, oldest first, and breaks ties by submission id', async () => {
      await store.enqueue(envelopeOf('s_b', { queuedAt: '2026-09-01T09:00:01.000Z' }));
      await store.enqueue(envelopeOf('s_a', { queuedAt: '2026-09-01T09:00:01.000Z' }));
      await store.enqueue(envelopeOf('s_c', { queuedAt: '2026-09-01T09:00:02.000Z' }));

      const first = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
      expect(first?.submission.submissionId).toBe('s_a');
      // A token that already owns a claim answers `undefined` rather than taking a second row.
      await expect(
        store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT }),
      ).resolves.toBeUndefined();

      const second = await store.claimNext({ claimant: 'other', claimToken: 't1', claimedAt: AT });
      expect(second?.submission.submissionId).toBe('s_b');
      const third = await store.claimNext({ claimant: 'other', claimToken: 't2', claimedAt: AT });
      expect(third?.submission.submissionId).toBe('s_c');
      await expect(
        store.claimNext({ claimant: 'other', claimToken: 't3', claimedAt: AT }),
      ).resolves.toBeUndefined();
    });

    it('completes a claim once and returns a live claim to the queue', async () => {
      await store.enqueue(envelopeOf('s_one', { queuedAt: '2026-09-01T09:00:01.000Z' }));
      await store.enqueue(envelopeOf('s_two', { queuedAt: '2026-09-01T09:00:02.000Z' }));

      const first = await store.claimNext({
        claimant: 'worker',
        claimToken: 't0',
        claimedAt: AT,
      });
      expect(first?.submission.submissionId).toBe('s_one');
      // A token that owns nothing cannot complete or requeue a claim.
      await expect(store.markSent('t_absent', AT)).resolves.toBe(false);
      await expect(store.requeue('t_absent')).resolves.toBe(false);

      // The live claimant returns its own row, and the same token then owns nothing.
      await expect(store.requeue('t0')).resolves.toBe(true);
      await expect(store.requeue('t0')).resolves.toBe(false);
      const reclaimed = await store.claimNext({
        claimant: 'worker',
        claimToken: 't1',
        claimedAt: AT,
      });
      expect(reclaimed?.submission.submissionId).toBe('s_one');
      await expect(store.markSent('t0', AT)).resolves.toBe(false);
      await expect(store.markSent('t1', '2026-09-01T09:00:03.000Z')).resolves.toBe(true);
      await expect(store.markSent('t1', '2026-09-01T09:00:04.000Z')).resolves.toBe(false);
      await expect(store.requeue('t1')).resolves.toBe(false);
    });

    it('reclaims stale claims by the host timestamp and invalidates the dead token', async () => {
      await store.enqueue(envelopeOf('s_old', { queuedAt: '2026-09-01T09:00:01.000Z' }));
      await store.enqueue(envelopeOf('s_fresh', { queuedAt: '2026-09-01T09:00:02.000Z' }));
      await store.enqueue(envelopeOf('s_done', { queuedAt: '2026-09-01T09:00:03.000Z' }));

      const dead = await store.claimNext({
        claimant: 'dead-worker',
        claimToken: 't-dead',
        claimedAt: '2026-09-01T09:00:10.000Z',
      });
      expect(dead?.submission.submissionId).toBe('s_old');
      const live = await store.claimNext({
        claimant: 'live-worker',
        claimToken: 't-live',
        claimedAt: '2026-09-01T09:01:00.000Z',
      });
      expect(live?.submission.submissionId).toBe('s_fresh');
      const done = await store.claimNext({
        claimant: 'done-worker',
        claimToken: 't-done',
        claimedAt: '2026-09-01T09:00:05.000Z',
      });
      expect(done?.submission.submissionId).toBe('s_done');
      expect(await store.markSent('t-done', '2026-09-01T09:00:06.000Z')).toBe(true);

      // The boundary is strictly earlier: `claimedAt === staleBefore` is not stale.
      await expect(
        store.reclaimStale({ staleBefore: '2026-09-01T09:00:10.000Z' }),
      ).resolves.toEqual([]);
      await expect(
        store.reclaimStale({
          staleBefore: '2026-09-01T09:00:45.000Z',
          submissionId: 's_fresh',
        }),
      ).resolves.toEqual([]);
      // One stale claim reopens; the live claim and the sent row are untouched.
      await expect(
        store.reclaimStale({ staleBefore: '2026-09-01T09:00:45.000Z' }),
      ).resolves.toEqual(['s_old']);
      await expect(store.markSent('t-dead', AT)).resolves.toBe(false);
      await expect(store.requeue('t-dead')).resolves.toBe(false);

      const recovered = await store.claimNext({
        claimant: 'recovered-worker',
        claimToken: 't-recovered',
        claimedAt: '2026-09-01T09:01:05.000Z',
      });
      expect(recovered?.submission.submissionId).toBe('s_old');
      // A targeted reclaim reopens only the named row, once its lease expires.
      await expect(
        store.reclaimStale({ staleBefore: '2026-09-01T09:02:00.000Z', submissionId: 's_fresh' }),
      ).resolves.toEqual(['s_fresh']);
      await expect(store.markSent('t-live', AT)).resolves.toBe(false);
    });

    it('returns several reclaimed submission ids in lexicographic order', async () => {
      await store.enqueue(envelopeOf('s_z_stale', { queuedAt: '2026-09-01T09:00:01.000Z' }));
      await store.enqueue(envelopeOf('s_a_stale', { queuedAt: '2026-09-01T09:00:02.000Z' }));
      await store.claimNext({
        claimant: 'worker',
        claimToken: 't_z_stale',
        claimedAt: '2026-09-01T09:00:03.000Z',
      });
      await store.claimNext({
        claimant: 'worker',
        claimToken: 't_a_stale',
        claimedAt: '2026-09-01T09:00:04.000Z',
      });

      await expect(
        store.reclaimStale({ staleBefore: '2026-09-01T09:00:05.000Z' }),
      ).resolves.toEqual(['s_a_stale', 's_z_stale']);
    });

    it('deletes a submission in any state and reports whether it held one', async () => {
      await store.enqueue(envelopeOf('s_sent', { queuedAt: '2026-09-01T09:00:01.000Z' }));
      await store.enqueue(envelopeOf('s_claimed', { queuedAt: '2026-09-01T09:00:02.000Z' }));
      await store.enqueue(envelopeOf('s_queued', { queuedAt: '2026-09-01T09:00:03.000Z' }));
      const sentClaim = await store.claimNext({
        claimant: 'worker',
        claimToken: 't_sent',
        claimedAt: AT,
      });
      expect(sentClaim?.submission.submissionId).toBe('s_sent');
      expect(await store.markSent('t_sent', '2026-09-01T09:00:04.000Z')).toBe(true);
      const claimed = await store.claimNext({
        claimant: 'worker',
        claimToken: 't_claimed',
        claimedAt: AT,
      });
      expect(claimed?.submission.submissionId).toBe('s_claimed');

      await expect(store.deleteSubmission('s_sent')).resolves.toBe(true);
      await expect(store.deleteSubmission('s_claimed')).resolves.toBe(true);
      await expect(store.deleteSubmission('s_queued')).resolves.toBe(true);
      await expect(store.deleteSubmission('s_sent')).resolves.toBe(false);
      await expect(store.deleteSubmission('s_claimed')).resolves.toBe(false);
      await expect(store.deleteSubmission('s_queued')).resolves.toBe(false);
      // The deleted claim's token owns nothing, so a late worker cannot complete it.
      await expect(store.markSent('t_claimed', AT)).resolves.toBe(false);
      await expect(store.readSubmissions()).resolves.toEqual([]);
    });

    it('records the principal a submission was queued under, and none when the envelope states none', async () => {
      const withPrincipal = envelopeOf('s_principal', { queuedAt: '2026-09-01T09:00:01.000Z' });
      const withoutPrincipal = envelopeOf('s_legacy', {
        queuedAt: '2026-09-01T09:00:02.000Z',
        principal: undefined,
      });
      await store.enqueue(withPrincipal);
      await store.enqueue(withoutPrincipal);

      const listed = await store.readSubmissions();
      expect(listed.map((entry) => entry.submission.principal)).toEqual(['principal-a', undefined]);
      // An absent authority round-trips as absent; it is never invented or spelled as text.
      expect('principal' in (listed[1]?.submission ?? {})).toBe(false);
    });
  });
}

/** Runs `body` against a durable store, restarting it when `body` asks. */
export function describeOfflineStoreRestartContract(
  name: string,
  open: OpenDurableOfflineStore,
): void {
  describe(`OfflineStore restart contract over ${name}`, () => {
    let active: DurableOfflineStoreFixture | undefined;

    function current(): DurableOfflineStoreFixture {
      if (active === undefined) throw new Error('the durable store fixture did not open');
      return active;
    }

    async function restart(): Promise<DurableOfflineStoreFixture> {
      const next = await current().restart();
      active = next;
      return next;
    }

    beforeEach(async () => {
      active = await open();
    });

    afterEach(async () => {
      await active?.close();
      active = undefined;
    });

    it('keeps the published artifact, its datasets, a draft, a sealed report and the queue across a restart', async () => {
      let fixture = current();
      const artifact = artifactOf();
      const pin = artifactPinOf(artifact);
      const sealed = sealedReport();
      await fixture.store.publish({
        artifact,
        expectedSha256: pin.sha256,
        datasets: [TABLE],
      });
      await fixture.store.saveDraft(draftOf({ f_name: 'kept' }));
      expect(await fixture.store.saveReport(storedReportOf(sealed))).toBe(true);
      expect(await fixture.store.enqueue(envelopeOf('s_restart', { queuedAt: AT }))).toBe('queued');

      fixture = await restart();

      await expect(fixture.store.readArtifact(pin)).resolves.toEqual({
        ...pin,
        document: artifact,
      });
      await expect(fixture.store.readDatasets([datasetPinOf(TABLE)])).resolves.toEqual([
        { ...datasetPinOf(TABLE), document: TABLE },
      ]);
      await expect(fixture.store.readDraft('draft_contract')).resolves.toEqual(
        draftOf({ f_name: 'kept' }),
      );
      await expect(fixture.store.readReport('report_contract')).resolves.toEqual(
        storedReportOf(sealed),
      );
      await expect(fixture.store.readSubmissions()).resolves.toEqual([
        { status: 'queued', submission: envelopeOf('s_restart', { queuedAt: AT }) },
      ]);
    });

    it('recovers a dead claimant across a restart and refuses the token it lost', async () => {
      let fixture = current();
      await fixture.store.enqueue(
        envelopeOf('s_crash', { queuedAt: '2026-09-01T09:00:00.000Z', principal: 'principal-a' }),
      );
      const dead = await fixture.store.claimNext({
        claimant: 'crashed-worker',
        claimToken: 'lost-token',
        claimedAt: '2026-09-01T09:00:01.000Z',
      });
      expect(dead?.submission.submissionId).toBe('s_crash');

      // The process dies before completing or requeueing, so the claim is all the next run sees.
      fixture = await restart();
      await expect(fixture.store.readSubmissions()).resolves.toEqual([
        {
          status: 'claimed',
          submission: envelopeOf('s_crash', {
            queuedAt: '2026-09-01T09:00:00.000Z',
            principal: 'principal-a',
          }),
          claimant: 'crashed-worker',
          claimedAt: '2026-09-01T09:00:01.000Z',
        },
      ]);
      await expect(
        fixture.store.reclaimStale({
          staleBefore: '2026-09-01T09:01:00.000Z',
          submissionId: 's_crash',
        }),
      ).resolves.toEqual(['s_crash']);

      const recovered = await fixture.store.claimNext({
        claimant: 'restarted-worker',
        claimToken: 'fresh-token',
        claimedAt: '2026-09-01T09:01:01.000Z',
      });
      expect(recovered?.submission.submissionId).toBe('s_crash');
      expect(recovered?.submission.principal).toBe('principal-a');
      await expect(fixture.store.markSent('lost-token', AT)).resolves.toBe(false);
      await expect(fixture.store.markSent('fresh-token', '2026-09-01T09:01:02.000Z')).resolves.toBe(
        true,
      );
    });
  });
}

/** Runs `body` against a durable store whose bytes this case can edit behind it. */
export function describeOfflineStoreCorruptionContract(
  name: string,
  open: OpenDurableOfflineStore,
): void {
  describe(`OfflineStore corruption contract over ${name}`, () => {
    let active: DurableOfflineStoreFixture | undefined;

    function current(): DurableOfflineStoreFixture {
      if (active === undefined) throw new Error('the durable store fixture did not open');
      return active;
    }

    beforeEach(async () => {
      active = await open();
    });

    afterEach(async () => {
      await active?.close();
      active = undefined;
    });

    it('refuses stored artifact bytes that are unreadable or no longer hash to their pin', async () => {
      const fixture = current();
      const artifact = artifactOf();
      const pin = artifactPinOf(artifact);
      await fixture.store.publish({ artifact, expectedSha256: pin.sha256 });

      // Canonical bytes that are not an artifact fail the authoritative reader before hashing.
      await fixture.editor.replaceArtifactDocument(pin, '{}');
      await expect(fixture.store.readArtifact(pin)).rejects.toThrow(/not readable/);

      await fixture.editor.replaceArtifactDocument(pin, canonicalizeRestricted(artifactOf(2, [])));
      // The row is still filed under the pin, so the mismatch is the bytes rather than a miss.
      await expect(fixture.store.readArtifact(pin)).rejects.toThrow(
        /does not hash to its recorded digest/,
      );
    });

    it('refuses stored dataset bytes that no longer hash to the pin that served them', async () => {
      const fixture = current();
      const artifact = artifactOf();
      await fixture.store.publish({
        artifact,
        expectedSha256: canonicalHash(artifact),
        datasets: [TABLE],
      });
      const pin = datasetPinOf(TABLE);
      await fixture.editor.replaceDatasetDocument(
        pin,
        canonicalizeRestricted({ ...TABLE, values: ['tampered'] }),
      );

      await expect(fixture.store.readDatasets([pin])).rejects.toThrow(
        /does not hash to its recorded digest/,
      );
    });

    it('refuses a stored dataset that is not a complete table document', async () => {
      const fixture = current();
      const artifact = artifactOf();
      await fixture.store.publish({
        artifact,
        expectedSha256: canonicalHash(artifact),
        datasets: [TABLE],
      });
      const pin = datasetPinOf(TABLE);
      await fixture.editor.replaceDatasetDocument(
        pin,
        canonicalizeRestricted({ ...TABLE, values: [] }),
      );

      await expect(fixture.store.readDatasets([pin])).rejects.toThrow(
        /not one this build can read/,
      );
    });

    it('reports a stored draft row it cannot read as unreadable, with the parse failure attached', async () => {
      const fixture = current();
      await fixture.store.saveDraft(draftOf({ f_name: 'kept' }));

      // Bytes that parsed and are not a draft, then bytes that do not parse at all. Both were
      // read, so the caller discards this draft; a store that could not read says so differently.
      await fixture.editor.replaceDraftValues('draft_contract', '[]');
      await expect(fixture.store.readDraft('draft_contract')).rejects.toBeInstanceOf(
        UnreadableDraftError,
      );

      await fixture.editor.replaceDraftValues('draft_contract', '{"f_name":"kept"}');
      await fixture.editor.replaceDraftRowKeys('draft_contract', '{"f_rows":[true]}');
      await expect(fixture.store.readDraft('draft_contract')).rejects.toBeInstanceOf(
        UnreadableDraftError,
      );

      await fixture.editor.replaceDraftValues('draft_contract', '{"f_name":');
      const malformed = await fixture.store
        .readDraft('draft_contract')
        .catch((error: unknown) => error);
      expect(malformed).toBeInstanceOf(UnreadableDraftError);
      if (!(malformed instanceof UnreadableDraftError)) {
        throw new Error('the store refused unreadable bytes with something else');
      }
      expect(malformed.cause).toBeInstanceOf(Error);
    });

    it('refuses a stored report whose body no longer matches its seal', async () => {
      const fixture = current();
      const sealed = sealedReport();
      expect(await fixture.store.saveReport(storedReportOf(sealed))).toBe(true);
      await fixture.editor.replaceReportBody(
        'report_contract',
        canonicalizeRestricted({ ...sealed, status: 'FAIL' }),
      );

      await expect(fixture.store.readReport('report_contract')).rejects.toThrow(/not sealed/);
    });

    it('refuses a stored report whose recorded row digest no longer matches its sealed body', async () => {
      const fixture = current();
      const sealed = sealedReport();
      expect(await fixture.store.saveReport(storedReportOf(sealed))).toBe(true);
      await fixture.editor.replaceReportHash('report_contract', 'f'.repeat(64));

      await expect(fixture.store.readReport('report_contract')).rejects.toThrow(
        /does not match its recorded digest/,
      );
    });
  });
}
