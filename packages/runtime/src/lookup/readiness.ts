import type { LookupResolution } from '../model/types.js';
import type { PreparedTable, PreparedVersion } from './install.js';
import { dateToDay, refuseTable } from './install.js';

/**
 * The one version a call resolves against: the behavior table itself, or the data-bound
 * version whose half-open window covers the supplied record date. A table that no version
 * can answer from is `STALE` with the reason, never a neighbour's answer.
 */
export function selectVersion(
  tables: ReadonlyMap<string, PreparedTable>,
  tableId: string,
  expectedKind: 'lookup' | 'decision_table',
  asOf: string | undefined,
): PreparedVersion | Extract<LookupResolution, { outcome: 'STALE' }> {
  const table = tables.get(tableId);
  const version = table?.versions[0];
  if (table === undefined || version === undefined) {
    return { outcome: 'STALE', reason: 'missing_table', tableId };
  }
  if (version.document.kind !== expectedKind) {
    // Every version of one table shares its kind, which `datasetInstallationProblems`
    // enforces, so the first version states the table's kind.
    refuseTable(tableId, `table ${tableId} is a ${version.document.kind}, not a ${expectedKind}`);
  }
  if (version.document.binding === 'behavior') {
    // A behavior table pins to the case and takes no date.
    if (asOf !== undefined) {
      refuseTable(tableId, `table ${tableId} is behavior-bound and does not take an as-of date`);
    }
    return version;
  }
  // A data-bound table resolves against the host's record date and never a clock
  //
  if (asOf === undefined) return { outcome: 'STALE', reason: 'missing_as_of', tableId };
  const day = dateToDay(asOf, tableId);
  const selected = selectWindow(table.versions, day);
  if (selected === undefined) return { outcome: 'STALE', reason: 'out_of_range', tableId };
  return selected;
}

/** The version whose window covers `day`, by binary search over disjoint windows. */
export function selectWindow(
  versions: readonly PreparedVersion[],
  day: number,
): PreparedVersion | undefined {
  let low = 0;
  let high = versions.length - 1;
  let candidate: PreparedVersion | undefined;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const version = versions[middle];
    if (version === undefined) return undefined;
    if ((version.effectiveFrom ?? 0) <= day) {
      candidate = version;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (candidate === undefined) return undefined;
  return day < (candidate.effectiveTo ?? 0) ? candidate : undefined;
}
