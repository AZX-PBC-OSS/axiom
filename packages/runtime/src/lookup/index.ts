/**
 * The lookup seam, specified in `spec/semantics/datasets-v1.md` (`[DATA-1.1.1]`–`[DATA-4.1.6]`).
 *
 * A lookup table is a pure artifact: the store resolves set membership, composite keys and
 * decision rows against the versions it was given, records the provenance a report needs to
 * reproduce every resolution seven years later — hit, miss or stale — and refuses anything it
 * cannot resolve. Storage, signing and visit pins belong to the host.
 *
 * Three things decide a resolution and none of them may be guessed: which table, which
 * version of it, and which row. A `data` table is selected by the host-supplied record date
 * alone; a version whose window does not cover that date makes the table
 * stale rather than falling back to a neighbour. A behavior table pins to
 * the case and takes no date at all.
 *
 * The entry re-exports one capability per module: the closed document reader in `document.ts`,
 * the installed store in `store.ts`, its resolution algorithms in `resolve.ts`, version selection
 * in `readiness.ts`, report provenance in `provenance.ts`, catalog validation in `install.ts` and
 * the pinned-version identity in `pins.ts`.
 */

export type {
  DatasetColumn,
  DatasetDeclaration,
  HitPolicy,
  LookupMissReason,
  LookupPort,
  LookupProvenance,
  LookupResolution,
  LookupRow,
  LookupTableDocument,
  ResolvedLookupProvenance,
  ResolvedTable,
  ScalarPrimitive,
  SetResolution,
  StaleLookupProvenance,
  TableBinding,
  TableKind,
} from '../model/types.js';

export type { DatasetInstallationProblem, MemoryLookupStoreRefusal } from './install.js';
export { datasetInstallationProblems } from './install.js';
// The authoritative dataset bounds, shared with the compiler so the two doors cannot drift apart.
export type { DatasetLimits } from './limits.js';
export { DATASET_LIMITS } from './limits.js';
// The closed dataset contract's own reader: a browser or Hermes host parses untrusted table text
// and narrows an unknown value without reaching for the compiler, and the store admits through
// the same reader.
export type { LookupTableParseResult } from './document.js';
export { isLookupTableDocument, parseLookupTableDocument } from './document.js';
// The one mismatch shape and comparison the offline door and the evaluation path share, plus
// the optional capability a custom store states to have its held bytes verified at pairing.
export type { DatasetDigestMismatch, DigestBearingPort } from './digest.js';
export { datasetDigestMismatch } from './digest.js';
export type { MemoryLookupStoreResult } from './store.js';
export { createMemoryLookupStore, MemoryLookupStore } from './store.js';
export { toProvenance } from './provenance.js';
// The artifact's data identity: every table it pins, resolved against the documents a caller
// holds. A decision bound to these hashes is bound to the data it was made on, and the answer
// is the artifact's rather than whichever rules happened to read which table.
export { resolveDatasetPins } from './pins.js';
export type {
  BoundDatasetPin,
  DatasetPinMissReason,
  MissedDatasetPin,
  ResolvedDatasetPin,
} from './pins.js';
