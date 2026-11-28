import type {
  HitPolicy,
  LookupProvenance,
  LookupResolution,
  LookupRow,
  ResolvedTable,
  SetResolution,
} from '../model/types.js';
import type { PreparedVersion } from './install.js';

/** The identity of the version that answered. */
export function resolvedTable(version: PreparedVersion, asOf: string | undefined): ResolvedTable {
  const document = version.document;
  return {
    tableId: document.tableId,
    tableVersion: document.tableVersion,
    tableSha256: version.digest,
    ...(version.document.binding === 'data' && asOf !== undefined ? { asOfDate: asOf } : {}),
  };
}

/**
 * The row ids one resolution's matched rows state, in the shape its hit policy fixes.
 *
 * One id for `UNIQUE` and `FIRST`, the ordered ids for `COLLECT`, and `null` only when no row
 * matched. A collection is always a list, decided or not, so the report's shape does not depend
 * on how many rows a resolution happened to reach.
 */
function matchedRowId(
  rows: readonly LookupRow[],
  hitPolicy: HitPolicy,
): string | readonly string[] | null {
  const [first] = rows;
  if (first === undefined) return null;
  return hitPolicy === 'COLLECT' ? rows.map((row) => row.rowId) : first.rowId;
}

/**
 * The report entry one resolution produces.
 *
 * Every resolution between them states what a seven-year-old report needs to reproduce the
 * answer: a resolved entry carries the table identity, the canonical query key and whether the
 * query matched; a `STALE` entry carries the table that could not resolve and why, because no
 * document resolved and therefore no version or digest exists to record. `hit`,
 * `matchedRowId` and single-versus-collection are derived from `rows` here, so the resolution
 * and the report cannot disagree about them.
 *
 * A resolution whose verdict is undetermined states the rows whose key matched. Reporting it as
 * a query that matched nothing would be a claim the opposite of what the engine observed, and a
 * replay seven years later could not tell it from a genuine miss (`DATA-4.1.1`, `DATA-4.1.3`).
 *
 * `undefined` when no query was formed at all: a `decide` whose input record omits a key column
 * asked the store nothing, and an entry would describe a lookup nobody made.
 */
export function toProvenance(
  resolution: SetResolution | LookupResolution,
): LookupProvenance | undefined {
  switch (resolution.outcome) {
    case 'STALE':
      return { tableId: resolution.tableId, reason: resolution.reason };
    case 'MEMBER':
    case 'ABSENT':
      return {
        ...resolution.table,
        key: resolution.key,
        hit: resolution.outcome === 'MEMBER',
        matchedRowId: null,
      };
    case 'HIT': {
      const [first] = resolution.rows;
      if (first === undefined) return undefined;
      return {
        ...resolution.table,
        key: resolution.key,
        hit: true,
        matchedRowId: matchedRowId(resolution.rows, resolution.hitPolicy),
      };
    }
    case 'MISS':
      return { ...resolution.table, key: resolution.key, hit: false, matchedRowId: null };
    case 'UNDETERMINED': {
      const { table, key, hitPolicy, rows } = resolution;
      // The four members are stated together by a resolution that formed a query. Without them
      // there is no table, key or row to reproduce, so the call records no entry rather than
      // one that claims the query matched nothing.
      if (table === undefined || key === undefined || hitPolicy === undefined || rows === undefined)
        return undefined;
      const matched = matchedRowId(rows, hitPolicy);
      return { ...table, key, hit: matched !== null, matchedRowId: matched };
    }
  }
}
