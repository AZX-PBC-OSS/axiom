import type { DatasetRef } from '../model/schema.js';
import { AxiomError } from '../model/errors.js';
import type { LookupPort } from '../model/types.js';

/**
 * A pinned table whose held copy is not the copy the artifact pins.
 *
 * The members are the ones `admitOfflineArtifact`'s `table_digest_mismatch` refusal states, so a
 * host that renders one refusal renders the other and a diagnosis names the same four facts
 * whichever door refused.
 */
export interface DatasetDigestMismatch {
  readonly tableId: string;
  readonly tableVersion: number;
  /** The digest the artifact pins. */
  readonly expected: string;
  /** The digest the held document hashes to. */
  readonly actual: string;
}

/**
 * The one comparison the cache and evaluation paths share: the artifact's pin against the digest
 * the held copy hashes to. `undefined` when they agree, so a caller branches on the mismatch
 * rather than comparing digests itself and inventing a second definition of agreement.
 *
 * The cache and evaluation paths compute `actual` with `canonicalHash` over the held document,
 * and external callers should do the same: that is the canonicaliser that produced the pin, so a
 * difference here is a difference in bytes, never in spelling. `MemoryLookupStore` already holds
 * that digest for every version it installed.
 */
export function datasetDigestMismatch(
  pin: Pick<DatasetRef, 'tableId' | 'tableVersion' | 'sha256'>,
  actual: string,
): DatasetDigestMismatch | undefined {
  if (pin.sha256 === actual) return undefined;
  return { tableId: pin.tableId, tableVersion: pin.tableVersion, expected: pin.sha256, actual };
}

/**
 * The refusal sentence one mismatch states, in the vocabulary offline admission uses
 * (`table <id> version <n>`, `expected`, `actual`). The evaluation path is a thrown
 * `AxiomError` rather than a returned refusal, so this is the one place its words are decided.
 */
function datasetDigestMismatchMessage(mismatch: DatasetDigestMismatch): string {
  return (
    `table ${mismatch.tableId} version ${String(mismatch.tableVersion)} canonical digest ` +
    `mismatch: expected ${mismatch.expected}, actual ${mismatch.actual}`
  );
}

/** Refuses an artifact/store pairing whose held bytes are not the bytes the artifact pins. */
export function refuseDatasetDigestMismatch(mismatch: DatasetDigestMismatch): never {
  throw new AxiomError('ENGINE_ERROR', datasetDigestMismatchMessage(mismatch), mismatch.tableId);
}

/**
 * A port that can state the canonical digest of a version it holds.
 *
 * `MemoryLookupStore` implements it, so every evaluation that pairs this package's store with an
 * artifact verifies the pinned bytes before a rule reads one. A custom store may implement it
 * too; a port that cannot leaves its documents outside what this package can see, and admission
 * is then the only door that verified them.
 */
export interface DigestBearingPort {
  /** The canonical digest of the held version, or `undefined` when this port holds none. */
  tableDigest(tableId: string, tableVersion: number): string | undefined;
}

/**
 * The digest capability one port states, read structurally because the port contract is owned by
 * the store seam and `tableDigest` is optional: a store that implements it answers here and a
 * store that does not simply cannot be checked at pairing.
 *
 * A malformed answer is ignored like no answer, so a hostile or buggy port cannot make the
 * pairing believe it verified bytes it cannot state.
 */
export function digestReaderOf(
  port: LookupPort,
): ((tableId: string, tableVersion: number) => string | undefined) | undefined {
  const read: unknown = Reflect.get(port, 'tableDigest');
  if (typeof read !== 'function') return undefined;
  return (tableId: string, tableVersion: number) => {
    const digest: unknown = Reflect.apply(read, port, [tableId, tableVersion]);
    return typeof digest === 'string' ? digest : undefined;
  };
}
