/**
 * The declared bounds of the dataset compiler front-ends (both JSON and CSV), stated once.
 *
 * Datasets are compiled from whole text documents in CI, build scripts, and browser authoring
 * tools. Both JSON and CSV dataset front-ends enforce the same four bounds so switching formats
 * cannot bypass input ceilings or break a valid table, while scenario CSV matrices keep their own
 * tighter limits in `csv/limits.ts`.
 */

/** The 16 MiB bound on dataset input text, in UTF-8 bytes. */
export const MAX_DATASET_INPUT_BYTES: number = 16 * 1024 * 1024;
/** The bound on dataset data rows (`lookup` / `decision_table`) or entries (`set` `values`). */
export const MAX_DATASET_ROWS: number = 50_000;
/**
 * The bound on logical table columns: header-inclusive on CSV (`rowId`, declared columns, and
 * `outcome` for a `decision_table`), and declared columns plus those same reserved columns on JSON.
 */
export const MAX_DATASET_COLUMNS: number = 256;
/** The bound on one scalar string cell or value, in UTF-8 bytes. */
export const MAX_DATASET_CELL_BYTES: number = 64 * 1024;

/** Reserved logical columns a table kind adds beside its declared `columns` array. */
export function reservedDatasetColumnCount(kind: unknown): number {
  if (kind === 'decision_table') return 2;
  if (kind === 'lookup') return 1;
  return 0;
}
