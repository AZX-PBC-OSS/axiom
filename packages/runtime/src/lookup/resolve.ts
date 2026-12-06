import type {
  LookupResolution,
  LookupRow,
  ScalarWireValue,
  SetResolution,
  WireRecord,
} from '../model/types.js';
import { assertNever } from '../model/errors.js';
import { isScalarWireValue } from '../model/values.js';
import type { PreparedTable, PreparedVersion } from './install.js';
import { canonicalKey, dateToDay, refuseTable } from './install.js';
import { resolvedTable } from './provenance.js';
import { selectVersion, selectWindow } from './readiness.js';

/**
 * The resolution algorithms behind `MemoryLookupStore`: set membership for every kind of
 * set, composite-key lookup, and decision-row selection. They read a prepared catalog and
 * never hold one, so the store owns the only copy of the installed versions.
 */
export function containsMember(
  tables: ReadonlyMap<string, PreparedTable>,
  tableId: string,
  value: ScalarWireValue,
  recordDate?: string,
): SetResolution {
  const table = tables.get(tableId);
  if (table === undefined) return { outcome: 'STALE', reason: 'missing_table', tableId };
  const version = table.versions[0];
  if (version === undefined) return { outcome: 'STALE', reason: 'missing_table', tableId };
  const members = version.members;
  if (members === undefined) {
    refuseTable(tableId, `table ${tableId} is a ${version.document.kind}, not a set`);
  }
  const key: readonly ScalarWireValue[] = [value];
  // The membership index is keyed by the value's canonical text; the provenance key is
  // the same value as the one-entry key vector a keyed table would record.
  const query = canonicalKey(value, `in_set(${tableId})`);
  // A behavior table takes no date from anyone: membership is the same
  // for every day, so a supplied record date is ignored rather than made a refusal.
  if (version.document.binding === 'behavior') {
    return {
      outcome: members.has(query) ? 'MEMBER' : 'ABSENT',
      table: resolvedTable(version, undefined),
      key,
    };
  }
  // A data-bound set resolves against a supplied date and nothing else.
  // The evaluation decides which date that is — an `asOf` the call names, or the host's
  // record date — so an as-of-less call answers only when the host supplied its own.
  if (recordDate === undefined) {
    return { outcome: 'STALE', reason: 'missing_as_of', tableId };
  }
  const selected = selectWindow(table.versions, dateToDay(recordDate, tableId));
  if (selected === undefined) return { outcome: 'STALE', reason: 'out_of_range', tableId };
  const selectedMembers = selected.members;
  if (selectedMembers === undefined) {
    refuseTable(tableId, `table ${tableId} is a ${selected.document.kind}, not a set`);
  }
  return {
    outcome: selectedMembers.has(query) ? 'MEMBER' : 'ABSENT',
    table: resolvedTable(selected, recordDate),
    key,
  };
}

/** `lookup(table, keys, asOf?)`: one keyed call against a lookup table. */
export function resolveKeyed(
  tables: ReadonlyMap<string, PreparedTable>,
  tableId: string,
  keys: readonly ScalarWireValue[],
  asOf?: string,
): LookupResolution {
  return byKey(tables, tableId, 'lookup', keys, asOf);
}

/**
 * `decide(table, inputs, asOf?)`: a decision row matches when every key
 * column's input equals the row's key entry in the same domain. The key is assembled in
 * column order and resolved through the same index a lookup uses, so a decision table is
 * one map hit whatever its row count — the policy is applied to the rows sharing the key.
 */
export function decideInputs(
  tables: ReadonlyMap<string, PreparedTable>,
  tableId: string,
  inputs: WireRecord,
  asOf?: string,
): LookupResolution {
  const version = selectVersion(tables, tableId, 'decision_table', asOf);
  if ('outcome' in version) return version;
  const key: ScalarWireValue[] = [];
  for (const column of version.keyColumns) {
    // An own member, never an inherited one: a column id is a name the caller may have chosen,
    // and `constructor` is one an artifact may declare. Reading it through the prototype chain
    // would answer `Object.prototype.constructor` for a record that carries nothing.
    const supplied = Object.hasOwn(inputs, column.columnId) ? inputs[column.columnId] : undefined;
    // An input the record does not carry — or carries as an empty or non-scalar value —
    // cannot rule any row out, so nothing can be decided, and never a match found by
    // skipping it. No query was formed, so the
    // resolution names no key: a partial key would describe a lookup nobody made.
    if (supplied === undefined || !isScalarWireValue(supplied)) {
      return { outcome: 'UNDETERMINED', value: 'UNKNOWN' };
    }
    key.push(supplied);
  }
  return match(version, key, asOf);
}

/**
 * `decide_keys(table, keys, asOf?)`: the key vector a decision table is
 * queried with, in declaration order. The language has no record literal, so a caller that
 * holds the key values can name them directly instead of fabricating an input record.
 */
export function decideKeyVector(
  tables: ReadonlyMap<string, PreparedTable>,
  tableId: string,
  keys: readonly ScalarWireValue[],
  asOf?: string,
): LookupResolution {
  return byKey(tables, tableId, 'decision_table', keys, asOf);
}

/**
 * The rows sharing one canonical key, and the policy applied to them.
 * The key is indexed by canonical text, so a resolution is one map hit whatever the
 * table's size.
 */
function match(
  version: PreparedVersion,
  keys: readonly ScalarWireValue[],
  asOf: string | undefined,
): LookupResolution {
  const rows = version.rowsByKey.get(canonicalKey(keys, version.document.tableId)) ?? [];
  return applyPolicy(version, rows, asOf, keys);
}

/** One keyed call against a table of the expected kind. */
function byKey(
  tables: ReadonlyMap<string, PreparedTable>,
  tableId: string,
  expectedKind: 'lookup' | 'decision_table',
  keys: readonly ScalarWireValue[],
  asOf: string | undefined,
): LookupResolution {
  const version = selectVersion(tables, tableId, expectedKind, asOf);
  if ('outcome' in version) return version;
  if (keys.length !== version.keyColumns.length) {
    refuseTable(
      tableId,
      `table ${tableId} takes ${String(version.keyColumns.length)} key values but received ${String(keys.length)}`,
    );
  }
  return match(version, keys, asOf);
}

/**
 * The hit policy applied to the rows that share one key.
 *
 * A row's declared outcome decides what it contributes: `PASS` is a hit, `FAIL` is a
 * non-matching row a `FIRST` scan passes over, and an undetermined row makes the answer
 * undetermined rather than skipped. A `UNIQUE` key matches at most one row — the installer
 * refuses a second (`DATA-1.2.5`) — so its answer is that row's own outcome. The order-independent
 * fold is `COLLECT`'s: `UNKNOWN` beats `DEFERRED` whichever order the rows are declared in, and a
 * collection is never returned partially (`DATA-3.1.2`, `DATA-3.1.4`). A resolution that could not
 * decide still states the rows whose key matched, so the report records the match it observed
 * (`DATA-4.1.1`).
 */
function applyPolicy(
  version: PreparedVersion,
  rows: readonly LookupRow[],
  asOf: string | undefined,
  key: readonly ScalarWireValue[],
): LookupResolution {
  const table = resolvedTable(version, asOf);
  const policy = version.hitPolicy;
  switch (policy) {
    case 'COLLECT': {
      const hits: LookupRow[] = [];
      const matched: LookupRow[] = [];
      let undetermined: 'UNKNOWN' | 'DEFERRED' | undefined;
      for (const row of rows) {
        const outcome = row.outcome ?? 'PASS';
        if (outcome === 'FAIL') continue;
        matched.push(row);
        if (outcome === 'PASS') {
          hits.push(row);
          continue;
        }
        if (outcome === 'UNKNOWN') undetermined = 'UNKNOWN';
        else undetermined ??= 'DEFERRED';
      }
      if (undetermined !== undefined) {
        return {
          outcome: 'UNDETERMINED',
          table,
          key,
          hitPolicy: policy,
          rows: matched,
          value: undetermined,
        };
      }
      const limit = version.document.collectLimit;
      if (limit !== undefined && hits.length > limit) {
        refuseTable(
          version.document.tableId,
          `table ${version.document.tableId} matched ${String(hits.length)} rows, beyond its collectLimit of ${String(limit)}`,
        );
      }
      return hits.length === 0
        ? { outcome: 'MISS', table, key, hitPolicy: policy }
        : { outcome: 'HIT', table, key, hitPolicy: policy, rows: hits };
    }
    case 'UNIQUE':
    case 'FIRST': {
      // `FIRST` is the first row that matches, not the first row present: a `FAIL` row is a
      // non-match and the scan passes over it. An
      // undetermined row stops the scan rather than being skipped, because promoting a later,
      // weaker row would silently turn "cannot decide" into a decision.
      //
      // A `UNIQUE` table has at most one row per key — the installer refuses a second
      // (`DATA-1.2.5`) — so this same scan can never see a second match under it. A resolution
      // a caller hands in with two matches is refused where it is applied, not here: the
      // resolver applies the rows a store gives it, and only the consumer can see a store's
      // malformed answer as one.
      for (const row of rows) {
        const outcome = row.outcome ?? 'PASS';
        switch (outcome) {
          case 'PASS':
            return { outcome: 'HIT', table, key, hitPolicy: policy, rows: [row] };
          case 'FAIL':
            break;
          case 'UNKNOWN':
          case 'DEFERRED':
            return {
              outcome: 'UNDETERMINED',
              table,
              key,
              hitPolicy: policy,
              rows: [row],
              value: outcome,
            };
        }
      }
      return { outcome: 'MISS', table, key, hitPolicy: policy };
    }
    default:
      return assertNever(policy);
  }
}
