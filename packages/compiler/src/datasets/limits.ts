/**
 * The declared bounds of the dataset compiler front-ends (both JSON and CSV).
 *
 * Every limit derives from `DATASET_LIMITS` on `@azx-pbc/axiom-runtime/lookup`, the one numeric
 * contract for the compiler front-ends and the runtime reader, so switching formats cannot bypass
 * input ceilings or break a valid table and neither door can drift from the other. Scenario CSV
 * matrices keep their own tighter limits in `csv/limits.ts`.
 */

import { DATASET_LIMITS } from '@azx-pbc/axiom-runtime/lookup';

/** The bound on dataset input text, in UTF-8 bytes (16 MiB). */
export const MAX_DATASET_INPUT_BYTES: number = DATASET_LIMITS.maxInputBytes;
/** The bound on dataset data rows (`lookup` / `decision_table`) or entries (`set` `values`). */
export const MAX_DATASET_ROWS: number = DATASET_LIMITS.maxRows;
/**
 * The bound on logical table columns: header-inclusive on CSV (`rowId`, declared columns, and
 * `outcome` for a `decision_table`), and declared columns plus those same reserved columns on JSON.
 */
export const MAX_DATASET_COLUMNS: number = DATASET_LIMITS.maxColumns;
/** The bound on one scalar string cell or value, in UTF-8 bytes (64 KiB). */
export const MAX_DATASET_CELL_BYTES: number = DATASET_LIMITS.maxCellBytes;

/** Reserved logical columns a table kind adds beside its declared `columns` array. */
export function reservedDatasetColumnCount(kind: unknown): number {
  if (kind === 'decision_table') return 2;
  if (kind === 'lookup') return 1;
  return 0;
}
