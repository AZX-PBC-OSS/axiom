import type { AuthoredDatasetDocument } from '../schema/dataset.js';
import { datasetDigest } from '../schema/dataset.js';
import { serializeDocument } from '../schema/document.js';
import { datasetRefusal } from './refusals.js';
import type { AuthoringRefusal } from './refusals.js';

/**
 * Whether the table a store holds is the table a schema pinned.
 *
 * A schema's `datasetRef` names a version (`DATA-4.1.4`) and the artifact's pin adds the digest of
 * the bytes that version resolved (`DATA-4.1.6`), so "the pin still matches" is two questions:
 * whether the store's document states the pinned edition, and whether its restricted-JCS digest is
 * the one the artifact pins. A store that edited the rows of a published version answers *no* to the
 * second without changing the version, and that is exactly the state an authoring surface must show
 * rather than serialise over: the same `tableVersion` with different bytes is an edit in place,
 * which `DATA-1.1.2` forbids.
 *
 * The answer is a discriminated union rather than a boolean, because each arm carries the facts the
 * surface reports — both versions, both digests, or the table that was served instead.
 */

/** A pin as the schema or the published artifact states it. */
export interface DatasetPin {
  readonly tableId: string;
  readonly tableVersion: number;
  /**
   * The restricted-JCS SHA-256 the artifact pinned, when the caller holds one. A schema's own
   * `datasetRef` states only the version, so a check against a draft's pin omits this and compares
   * versions alone.
   */
  readonly sha256?: string | undefined;
}

/** The ways the document a store holds answers, or fails to answer, a pin. */
export type DatasetPinCheck =
  | {
      readonly status: 'match';
      readonly tableId: string;
      readonly tableVersion: number;
      readonly sha256: string;
    }
  | {
      readonly status: 'version_mismatch';
      readonly tableId: string;
      readonly pinnedTableVersion: number;
      readonly servedTableVersion: number;
      readonly servedSha256: string;
    }
  | {
      readonly status: 'digest_mismatch';
      readonly tableId: string;
      readonly tableVersion: number;
      readonly pinnedSha256: string;
      readonly servedSha256: string;
    }
  | {
      readonly status: 'other_table';
      readonly pinnedTableId: string;
      readonly servedTableId: string;
      readonly servedTableVersion: number;
      readonly servedSha256: string;
    }
  | {
      readonly status: 'unserved';
      readonly tableId: string;
      readonly tableVersion: number;
    };

/**
 * The pin's answer for one document, or `unserved` when the store holds no document for it.
 *
 * The table id is checked before the version so a document wired to the wrong pin is reported as
 * that, rather than as an edition mismatch the author would chase in the wrong table.
 */
export function checkDatasetPin(
  pin: DatasetPin,
  document: AuthoredDatasetDocument | undefined,
): DatasetPinCheck {
  if (document === undefined) {
    return { status: 'unserved', tableId: pin.tableId, tableVersion: pin.tableVersion };
  }
  const sha256 = datasetDigest(document);
  if (document.tableId !== pin.tableId) {
    return {
      status: 'other_table',
      pinnedTableId: pin.tableId,
      servedTableId: document.tableId,
      servedTableVersion: document.tableVersion,
      servedSha256: sha256,
    };
  }
  if (document.tableVersion !== pin.tableVersion) {
    return {
      status: 'version_mismatch',
      tableId: pin.tableId,
      pinnedTableVersion: pin.tableVersion,
      servedTableVersion: document.tableVersion,
      servedSha256: sha256,
    };
  }
  if (pin.sha256 !== undefined && pin.sha256 !== sha256) {
    return {
      status: 'digest_mismatch',
      tableId: pin.tableId,
      tableVersion: pin.tableVersion,
      pinnedSha256: pin.sha256,
      servedSha256: sha256,
    };
  }
  return { status: 'match', tableId: pin.tableId, tableVersion: pin.tableVersion, sha256 };
}

/**
 * Every pin a draft states, answered against the documents a store holds.
 *
 * A Studio shows one row per pin — `match` as a note, every other arm as a repair — and a pin whose
 * table the store does not hold is `unserved` rather than absent, so the surface cannot silently
 * show nothing where the schema depends on a table.
 */
export function datasetPinChecks(
  pins: readonly DatasetPin[],
  served: readonly AuthoredDatasetDocument[],
): readonly DatasetPinCheck[] {
  return pins.map((pin) =>
    checkDatasetPin(
      pin,
      served.find((document) => document.tableId === pin.tableId),
    ),
  );
}

/** The bytes a table publishes, or the reason they are not the bytes the pin names. */
export type DatasetPublication =
  | {
      readonly ok: true;
      readonly text: string;
      readonly sha256: string;
      /** The answer the pin received, absent when the caller stated no pin. */
      readonly pin?: DatasetPinCheck;
    }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * The document's text as a publication, refused when the pin no longer answers it.
 *
 * This is the door that keeps the pin honest. Serialising the document and letting the caller carry
 * on would publish rows under a version and digest they are not; a `digest_mismatch` is the edit in
 * place `DATA-1.1.2` forbids, and the refusal names both digests so the author can repin the schema
 * or advance the edition. With no pin stated there is nothing to contradict, so the bytes are
 * returned and the caller's own publish gate judges them.
 */
export function publishDataset(
  document: AuthoredDatasetDocument,
  pin?: DatasetPin,
): DatasetPublication {
  const text = serializeDocument(document);
  const sha256 = datasetDigest(document);
  if (pin === undefined) return { ok: true, text, sha256 };
  const check = checkDatasetPin(pin, document);
  if (check.status === 'match') return { ok: true, text, sha256, pin: check };
  return { ok: false, refusal: pinRefusal(check) };
}

/** The refusal one non-matching pin earns, naming both facts the author repins. */
function pinRefusal(
  check: Exclude<DatasetPinCheck, { readonly status: 'match' }>,
): AuthoringRefusal {
  switch (check.status) {
    case 'other_table':
      return datasetRefusal(
        'DATASET_PIN_MISMATCH',
        '$.tableId',
        `the pin names table \`${check.pinnedTableId}\` and the document states \`${check.servedTableId}\`; a table version is published under the id it was written for`,
      );
    case 'version_mismatch':
      return datasetRefusal(
        'DATASET_PIN_MISMATCH',
        '$.tableVersion',
        `the pin names table \`${check.tableId}\` version ${String(check.pinnedTableVersion)} and the document states version ${String(check.servedTableVersion)}; a published version is never edited in place`,
      );
    case 'digest_mismatch':
      return datasetRefusal(
        'DATASET_PIN_MISMATCH',
        '$',
        `the document hashes to \`${check.servedSha256}\` and the pin names \`${check.pinnedSha256}\` for table \`${check.tableId}\` version ${String(check.tableVersion)}; the rows changed after the pin was taken`,
      );
    case 'unserved':
      return datasetRefusal(
        'UNKNOWN_TABLE',
        '$.tableId',
        `this store holds no document for table \`${check.tableId}\` version ${String(check.tableVersion)}`,
      );
  }
}
