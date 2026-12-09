import type { DatasetDiagnosticCode } from './diagnostics.js';

/**
 * The repair a dataset diagnostic names, keyed by the closed code union.
 *
 * The dataset compiler is the second front door `axiom-cli` prints, and its detail is usually
 * the row or cell that disagreed with the declaration. A row number is not a repair, so each
 * code carries the action that removes it; the gate in `__tests__/repair-gate.test.ts` holds
 * the table to the union and to an imperative phrase.
 */
export interface DatasetDiagnosticRepair {
  /** The action that removes the diagnostic, in a table author's vocabulary. */
  readonly repair: string;
  /** The phrase a detail carries when it already states this repair. */
  readonly anchor: string;
}

/**
 * Every dataset diagnostic code, as the tuple a gate names each by. The annotation refuses a name
 * the union does not state, and the repair table below is typed
 * `Record<DatasetDiagnosticCode, DatasetDiagnosticRepair>`, so the two cannot drift.
 */
export const DATASET_DIAGNOSTIC_CODES: readonly DatasetDiagnosticCode[] = [
  'JSON_INGEST_ERROR',
  'DATASET_INVALID',
  'DATASET_BOUNDS',
  'INVALID_HEADER',
  'INVALID_CELL',
  'INVALID_ROW',
  'CSV_BOUNDS',
  'DUPLICATE_IDENTIFIER',
  'DUPLICATE_KEY',
  'OVERLAPPING_WINDOW',
];

/** Every dataset diagnostic code and the repair a table author can act on. */
export const DATASET_DIAGNOSTIC_REPAIRS: Readonly<
  Record<DatasetDiagnosticCode, DatasetDiagnosticRepair>
> = {
  JSON_INGEST_ERROR: {
    anchor: 'correct the dataset json',
    repair:
      'Correct the dataset JSON text at the reported offset: state each member once, close and escape every string, and write no decimal as a JSON number.',
  },
  DATASET_INVALID: {
    anchor: 'change the table',
    repair:
      'Change the table member the detail names so it matches the dataset contract in `spec/semantics/datasets-v1.md`.',
  },
  DATASET_BOUNDS: {
    anchor: 'split the dataset',
    repair:
      'Split the dataset so the document, its rows or entries, its columns and each cell stay inside the declared limits.',
  },
  INVALID_HEADER: {
    anchor: 'spell the header',
    repair:
      "Spell the header in the order the table's declared `columnId` list states, with no missing or extra column.",
  },
  INVALID_CELL: {
    anchor: 'change the cell',
    repair:
      "Change the cell to the value its column's primitive admits, or leave it empty where the column allows absence.",
  },
  INVALID_ROW: {
    anchor: 'change the row',
    repair:
      "Change the row so its `rowId`, key cells and output cells match the table's declared columns.",
  },
  CSV_BOUNDS: {
    anchor: 'split the csv',
    repair:
      'Split the CSV so the file, each row, each column and each cell stay inside the declared limits.',
  },
  DUPLICATE_IDENTIFIER: {
    anchor: 'choose a',
    repair: 'Choose a `columnId` or `rowId` no other declaration in the table uses.',
  },
  DUPLICATE_KEY: {
    anchor: 'choose a key',
    repair: 'Choose a key no other row of the table states.',
  },
  OVERLAPPING_WINDOW: {
    anchor: 'change `effectivefrom`',
    repair:
      "Change `effectiveFrom` or `effectiveTo` so each version's window is disjoint from the others.",
  },
};

/** The repair row for one dataset code, total over the closed union. */
export function datasetDiagnosticRepair(code: DatasetDiagnosticCode): DatasetDiagnosticRepair {
  return DATASET_DIAGNOSTIC_REPAIRS[code];
}
