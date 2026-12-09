import type { LookupMissReason, LookupTableDocument } from '../model/types.js';
import type { CompiledSchema, DatasetRef } from '../model/schema.js';
import { compareCodePoints } from '../expr/strings.js';
import { prepareInstallation } from './install.js';
import type { PreparedTable } from './install.js';

/**
 * Why a declared dataset has no version hash to commit to: the two reasons a lookup can miss
 * without a document to name. The members are selected from `LookupMissReason`, so a pin and a
 * resolution cannot spell one reason two ways.
 */
export type DatasetPinMissReason = Extract<LookupMissReason, 'missing_table' | 'version_mismatch'>;

/** A dataset pin resolved against a matching installed table version, carrying its SHA-256 digest. */
export type BoundDatasetPin = {
  readonly tableId: string;
  readonly tableVersion: number;
  readonly tableSha256: string;
};

/** A dataset pin that could not be resolved against the supplied documents, carrying its miss reason. */
export type MissedDatasetPin = {
  readonly tableId: string;
  readonly reason: DatasetPinMissReason;
};

/**
 * One table the artifact pins, as an identity a caller can reproduce without evaluating.
 *
 * A resolved pin names the version the artifact was compiled against and the SHA-256 of the
 * document that answered, which is the same digest `install.ts` builds every resolution's
 * provenance from. A table the supplied documents cannot answer with the pinned version has
 * no digest to state, so the reason it could not is bound instead.
 */
export type ResolvedDatasetPin = BoundDatasetPin | MissedDatasetPin;

/**
 * Every table a compiled artifact pins, resolved against the documents a caller supplies.
 *
 * This is the artifact's data identity rather than an evaluation's: a caller that must bind a
 * decision to the tables it was resolved against asks here, so the answer does not depend on
 * which rules happened to read which table. `prepareInstallation` runs first, so a catalogue
 * that could not be installed at all is refused rather than half-hashed.
 */
export function resolveDatasetPins(
  compiled: CompiledSchema,
  documents: readonly LookupTableDocument[],
): readonly ResolvedDatasetPin[] {
  const declared = compiled.datasets ?? [];
  if (declared.length === 0) return [];
  // A document for a table the artifact does not pin cannot change the identity this states,
  // so it is not installed: an uninstallable catalogue it alone belongs to would otherwise
  // refuse a run whose data never mentioned it.
  const pinned = new Set(declared.map((ref) => ref.tableId));
  const tables = prepareInstallation(documents.filter((document) => pinned.has(document.tableId)));
  return [...declared]
    .sort((left, right) => compareCodePoints(left.tableId, right.tableId))
    .map((ref) => pinOf(ref, tables));
}

function pinOf(ref: DatasetRef, tables: ReadonlyMap<string, PreparedTable>): ResolvedDatasetPin {
  const table = tables.get(ref.tableId);
  const version = table?.versions.find(
    (candidate) => candidate.document.tableVersion === ref.tableVersion,
  );
  if (version === undefined) {
    return {
      tableId: ref.tableId,
      reason: table === undefined ? 'missing_table' : 'version_mismatch',
    };
  }
  return {
    tableId: ref.tableId,
    tableVersion: ref.tableVersion,
    tableSha256: version.digest,
  };
}
