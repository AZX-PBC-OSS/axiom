import { canonicalizeRestricted, compareCodePoints } from '@azx-pbc/axiom-runtime';
import type { LookupRow, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import type { DatasetDiagnostic } from './diagnostics.js';

/**
 * A deterministic summary of what changed between two versions of one table.
 *
 * The summary names identities, not positions: a row is added or removed by `rowId`, a
 * column by `columnId`, and a set value by its canonical text. Two runs over the same pair
 * of documents therefore produce the same summary, byte for byte, which is what lets a CI
 * lane report a dataset change without a stored state to diff against.
 */
export interface DatasetDiff {
  readonly tableId: string;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly addedColumns: readonly string[];
  readonly removedColumns: readonly string[];
  readonly changedColumns: readonly string[];
  readonly addedRows: readonly string[];
  readonly removedRows: readonly string[];
  readonly changedRows: readonly string[];
  readonly addedValues: readonly string[];
  readonly removedValues: readonly string[];
  readonly hitPolicyChanged: boolean;
  /** The cap on rows a `COLLECT` hit returns, which bounds a real result. */
  readonly collectLimitChanged: boolean;
  /**
   * `set`, `lookup` or `decision_table`. A kind change usually moves the rows too, but an
   * empty table moves only this member.
   */
  readonly kindChanged: boolean;
  readonly windowChanged: boolean;
}

/** A diff, or the reason the two documents are not two versions of one table. */
export type DatasetDiffResult =
  | { readonly kind: 'diff'; readonly diff: DatasetDiff }
  | { readonly kind: 'refused'; readonly diagnostics: readonly DatasetDiagnostic[] };

/**
 * Names in the canonical code-point order (`CANON-1.1.8`).
 *
 * A set value's canonical text can carry an astral character, and there the order of UTF-16
 * code units is not the order of code points: the two disagree for a value above `U+FFFF` beside
 * one in `U+E000`–`U+FFFF`. Sorting with `<` would make this summary's order an artefact of the
 * host's string representation rather than the ordering the runtime hashes by.
 */
function sorted(names: Iterable<string>): readonly string[] {
  return [...names].sort(compareCodePoints);
}

/** A row's meaning as canonical text, so a reordered member is not a change. */
function rowText(row: LookupRow): string {
  return canonicalizeRestricted({
    key: row.key,
    ...(row.outcome === undefined ? {} : { outcome: row.outcome }),
    ...(row.output === undefined ? {} : { output: row.output }),
  });
}

function columnText(document: LookupTableDocument, columnId: string): string | undefined {
  const column = (document.columns ?? []).find((entry) => entry.columnId === columnId);
  return column === undefined ? undefined : `${column.role}:${column.primitive}`;
}

function byId<T extends { readonly columnId: string }>(
  entries: readonly T[],
): ReadonlyMap<string, T> {
  return new Map(entries.map((entry) => [entry.columnId, entry]));
}

/**
 * Compares two versions of one table. A pair that names different tables is refused rather
 * than reported as a diff of nothing in common.
 */
export function diffDatasets(
  previous: LookupTableDocument,
  next: LookupTableDocument,
): DatasetDiffResult {
  if (previous.tableId !== next.tableId) {
    return {
      kind: 'refused',
      diagnostics: [
        {
          code: 'DATASET_INVALID',
          path: '$',
          detail: `a diff compares one table with itself, but these name ${previous.tableId} and ${next.tableId}`,
        },
      ],
    };
  }

  const previousColumns = byId(previous.columns ?? []);
  const nextColumns = byId(next.columns ?? []);
  const addedColumns = sorted([...nextColumns.keys()].filter((id) => !previousColumns.has(id)));
  const removedColumns = sorted([...previousColumns.keys()].filter((id) => !nextColumns.has(id)));
  const changedColumns = sorted(
    [...nextColumns.keys()].filter(
      (id) => previousColumns.has(id) && columnText(previous, id) !== columnText(next, id),
    ),
  );

  const previousRows = new Map((previous.rows ?? []).map((row) => [row.rowId, row]));
  const nextRows = new Map((next.rows ?? []).map((row) => [row.rowId, row]));
  const addedRows = sorted([...nextRows.keys()].filter((id) => !previousRows.has(id)));
  const removedRows = sorted([...previousRows.keys()].filter((id) => !nextRows.has(id)));
  const changedRows = sorted(
    [...nextRows.keys()].filter((id) => {
      const before = previousRows.get(id);
      const after = nextRows.get(id);
      return before !== undefined && after !== undefined && rowText(before) !== rowText(after);
    }),
  );

  const previousValues = new Set(
    (previous.values ?? []).map((value) => canonicalizeRestricted(value)),
  );
  const nextValues = new Set((next.values ?? []).map((value) => canonicalizeRestricted(value)));
  const addedValues = sorted([...nextValues].filter((value) => !previousValues.has(value)));
  const removedValues = sorted([...previousValues].filter((value) => !nextValues.has(value)));

  return {
    kind: 'diff',
    diff: {
      tableId: previous.tableId,
      fromVersion: previous.tableVersion,
      toVersion: next.tableVersion,
      addedColumns,
      removedColumns,
      changedColumns,
      addedRows,
      removedRows,
      changedRows,
      addedValues,
      removedValues,
      hitPolicyChanged: previous.hitPolicy !== next.hitPolicy,
      collectLimitChanged: previous.collectLimit !== next.collectLimit,
      kindChanged: previous.kind !== next.kind,
      windowChanged:
        previous.effectiveFrom !== next.effectiveFrom || previous.effectiveTo !== next.effectiveTo,
    },
  };
}
