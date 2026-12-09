import { AxiomError } from '../model/errors.js';
import type {
  DatasetColumn,
  LookupPort,
  LookupResolution,
  LookupTableDocument,
  ScalarWireValue,
  SetResolution,
  WireRecord,
} from '../model/types.js';
import type { DigestBearingPort } from './digest.js';
import type { MemoryLookupStoreRefusal, PreparedTable } from './install.js';
import { prepareInstallation, tableRefusalOf } from './install.js';
import { containsMember, decideInputs, decideKeyVector, resolveKeyed } from './resolve.js';

/** Result of constructing an in-memory lookup store through `createMemoryLookupStore`. */
export type MemoryLookupStoreResult =
  | { readonly ok: true; readonly store: MemoryLookupStore }
  | { readonly ok: false; readonly refusal: MemoryLookupStoreRefusal };

/**
 * Non-throwing factory for {@link MemoryLookupStore}.
 *
 * Returns `{ ok: true, store }` when every supplied table document satisfies the closed dataset
 * contract and installation invariants, or `{ ok: false, refusal }` carrying the offending
 * `tableIndex` and `tableId` (when known) instead of throwing `AxiomError`.
 */
export function createMemoryLookupStore(
  tables: readonly LookupTableDocument[],
): MemoryLookupStoreResult {
  try {
    return { ok: true, store: new MemoryLookupStore(tables) };
  } catch (error) {
    if (error instanceof AxiomError) {
      return { ok: false, refusal: tableRefusalOf(error) };
    }
    throw error;
  }
}

/**
 * A columnar in-memory store. It owns set membership, composite-key
 * resolution and decision-row selection for every kind of table; a larger backing store
 * implements `LookupPort` instead, and Expr never learns which one answered.
 *
 * Keys and membership are indexed by canonical text, so a resolution is one map hit and a
 * date selection is one binary search, whatever the table's size.
 *
 * The store retains exactly the catalog it was constructed with — one prepared index per
 * installed document — and nothing per call: a resolution builds its answer and returns it, so
 * a long-lived store's footprint is the tables it holds, not the queries made against them.
 */
export class MemoryLookupStore implements LookupPort, DigestBearingPort {
  private readonly tables: ReadonlyMap<string, PreparedTable>;

  constructor(tables: readonly LookupTableDocument[]) {
    this.tables = prepareInstallation(tables);
  }

  /**
   * The canonical digest this store installed for one table version, or `undefined` when it
   * holds no such version.
   *
   * This is what lets the evaluation path verify an artifact's pins at pairing: the store
   * holds the document, so it can state the digest the document hashes to without the caller
   * re-canonicalising it. A custom port may answer the same question to receive the same check.
   */
  tableDigest(tableId: string, tableVersion: number): string | undefined {
    return this.tables
      .get(tableId)
      ?.versions.find((version) => version.document.tableVersion === tableVersion)?.digest;
  }

  /**
   * The primitives this store can answer for a table's columns.
   *
   * Answered only when every retained version declares the same columns with the same primitives,
   * so a member's domain never comes from a version the evaluation did not resolve. A table whose
   * versions disagree is `undefined`, which leaves the value domainless and the aggregate
   * undecided rather than typed by a guess.
   */
  columns(tableId: string): readonly DatasetColumn[] | undefined {
    const versions = this.tables.get(tableId)?.versions;
    const first = versions?.[0]?.document.columns;
    if (versions === undefined || first === undefined) return undefined;
    for (const version of versions) {
      const columns = version.document.columns;
      if (columns === undefined || columns.length !== first.length) return undefined;
      for (const [index, column] of columns.entries()) {
        const declared = first[index];
        if (declared === undefined) return undefined;
        if (column.columnId !== declared.columnId || column.primitive !== declared.primitive) {
          return undefined;
        }
      }
    }
    return first;
  }

  contains(tableId: string, value: ScalarWireValue, recordDate?: string): SetResolution {
    return containsMember(this.tables, tableId, value, recordDate);
  }

  resolve(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution {
    return resolveKeyed(this.tables, tableId, keys, asOf);
  }

  decide(tableId: string, inputs: WireRecord, asOf?: string): LookupResolution {
    return decideInputs(this.tables, tableId, inputs, asOf);
  }

  decideKeys(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution {
    return decideKeyVector(this.tables, tableId, keys, asOf);
  }
}
