import Papa from 'papaparse';
import { AxiomError, parseRestrictedJson, toWireValue } from '@azx-pbc/axiom-runtime';
import type {
  DatasetColumn,
  HitPolicy,
  LookupRow,
  LookupTableDocument,
  Outcome,
  TableBinding,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { parseCanonicalScalarCell } from '../csv/scalar.js';
import type { CellResult } from '../csv/scalar.js';
import { nonTextSourceDetail } from '../ingest/document.js';
import { exceedsUtf8Bytes, utf8Crossing } from '../ingest/utf8.js';
import { stripUndefinedMembers } from '../input-types.js';
import type { AllowUndefinedOptionals } from '../input-types.js';
import { OUTCOME_NAMES, isOutcome } from '../vocabulary.js';
import { validateDatasetDocument } from './document.js';
import type { DatasetCompileResult, DatasetDiagnostic } from './diagnostics.js';
import {
  MAX_DATASET_CELL_BYTES,
  MAX_DATASET_COLUMNS,
  MAX_DATASET_INPUT_BYTES,
  MAX_DATASET_ROWS,
} from './limits.js';

/**
 * The CSV front-end of the dataset compiler.
 *
 * A CSV file carries rows and nothing else, so the table's own metadata — id, version,
 * clock binding, kind, hit policy and declared columns — is supplied by the caller as a
 * declaration. The header row then names `rowId`, each declared column in declaration order,
 * and `outcome` for a decision table; every data cell is read against its column's primitive.
 *
 * The assembled document goes through the same metaschema and semantic checks as a JSON
 * dataset, so the two formats cannot disagree about what a valid table is. A cell that is
 * not the canonical spelling of its primitive is refused with the row and column it is in,
 * never coerced.
 *
 * The file is held whole by the caller, so it enforces the unified dataset bounds declared in
 * `datasets/limits.ts`: the input's bytes are counted before the byte-order mark is removed,
 * the parse stops at the row bound, and the header's width and every cell are refused with the
 * row and column an author must open.
 */

/** One caller-supplied column declaration in a CSV dataset, admitting explicit `undefined` optionals. */
export type DatasetColumnInput = AllowUndefinedOptionals<DatasetColumn>;

/** What a CSV file cannot state about itself. */
export interface CsvDatasetDeclaration {
  readonly tableId: string;
  readonly tableVersion: number;
  readonly binding: TableBinding;
  /** A CSV holds rows, so it can compile a keyed table and never a set. */
  readonly kind: 'lookup' | 'decision_table';
  readonly hitPolicy: HitPolicy;
  readonly collectLimit?: number | undefined;
  readonly effectiveFrom?: string | undefined;
  readonly effectiveTo?: string | undefined;
  /** The declared columns, in the order the CSV columns appear after `rowId`. */
  readonly columns: readonly DatasetColumnInput[];
}

/** The reserved header cells a row's identity and outcome occupy. */
const ROW_ID_COLUMN = 'rowId';
const OUTCOME_COLUMN = 'outcome';

function refused(detail: string): CellResult {
  return { ok: false, detail };
}

function parseCell(text: string, column: DatasetColumn): CellResult {
  // A dataset reads the cell text raw. A scenario matrix requires a JSON string literal for a
  // text value and decodes it before the same scalar admission runs; only that dialect differs.
  if (column.primitive !== 'money') return parseCanonicalScalarCell(text, column.primitive);
  // A money cell is its canonical wire object in JSON text: a CSV has no second dimension in
  // which to spell minor units, currency and scale apart from the data.
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(text);
  } catch {
    return refused('money cells are a canonical JSON money object as text');
  }
  try {
    return { ok: true, value: toWireValue(parsed, '$', { primitive: 'money' }) };
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return refused(cause.message);
  }
}

/** The header a validated table requires, in order. */
function expectedHeader(table: LookupTableDocument): readonly string[] {
  return [
    ROW_ID_COLUMN,
    ...(table.columns ?? []).map((column) => column.columnId),
    ...(table.kind === 'decision_table' ? [OUTCOME_COLUMN] : []),
  ];
}

function diagnostic(
  code: DatasetDiagnostic['code'],
  path: string,
  detail: string,
  row?: number,
  column?: string,
): DatasetDiagnostic {
  return {
    code,
    path,
    detail,
    ...(row === undefined ? {} : { row }),
    ...(column === undefined ? {} : { column }),
  };
}

/** One refusal of a bound the CSV front-ends share, naming the row/column or byte offset. */
function boundsExceeded(
  path: string,
  detail: string,
  row?: number,
  column?: string,
): DatasetDiagnostic {
  return diagnostic('CSV_BOUNDS', path, detail, row, column);
}

/**
 * The rows of a file up to `limit` data rows, or the fact that there are more.
 *
 * The step parser hands over one row at a time, so the walk stops at the first row past the limit
 * instead of materialising the file, and blank lines are skipped by the same reader the first pass
 * used. The collected rows are complete whenever `over` is false — the reason a capped parse
 * cannot simply be reused is that blank lines count toward its preview, so a table whose rows are
 * interleaved with them would otherwise be compiled with its tail missing.
 */
function readCappedRows(
  text: string,
  limit: number,
): {
  readonly rows: readonly string[][];
  readonly errors: readonly DatasetDiagnostic[];
  readonly over: boolean;
} {
  const rows: string[][] = [];
  const errors: DatasetDiagnostic[] = [];
  let over = false;
  Papa.parse<string[]>(text, {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: 'greedy',
    delimiter: ',',
    step: (results, parser) => {
      for (const error of results.errors) {
        errors.push(
          diagnostic(
            'INVALID_ROW',
            '$.rows',
            `${error.code}: ${error.message}`,
            error.row === undefined ? undefined : error.row + 1,
          ),
        );
      }
      rows.push(results.data);
      if (rows.length <= limit + 1) return;
      over = true;
      parser.abort();
    },
  });
  return { rows, errors, over };
}

/**
 * Compiles one CSV dataset against its declaration.
 *
 * The file's byte bound is read first, on the text the caller holds and before its byte-order
 * mark is removed: a document that is already too large is refused without copying it. The
 * declaration is checked next, as a table with no rows, so a bad binding, window, collect limit
 * or duplicate column is reported before any cell is read. The data rows are then typed cell by
 * cell and the assembled document is validated exactly as a JSON dataset is.
 */
export function compileCsvDataset(
  text: string,
  declaration: CsvDatasetDeclaration,
): DatasetCompileResult {
  const nonText = nonTextSourceDetail(text, 'the dataset');
  if (nonText !== undefined) {
    return { ok: false, diagnostics: [diagnostic('DATASET_INVALID', '$', nonText)] };
  }
  const crossing = utf8Crossing(text, MAX_DATASET_INPUT_BYTES);
  if (crossing !== undefined) {
    return {
      ok: false,
      diagnostics: [
        boundsExceeded(
          '$',
          `the dataset text exceeds the ${String(MAX_DATASET_INPUT_BYTES)}-byte (16 MiB) input limit at byte ${String(crossing.offset)}`,
        ),
      ],
    };
  }
  // RFC 8259 permits one leading byte-order mark; `axiom`'s reader strips one too. The bound
  // above measured the bytes the file actually carries, mark included.
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;

  // Strip explicit `undefined` optional members before invoking the JSON Schema validator:
  // `@cfworker/json-schema` throws on own properties whose value is `undefined`, while unknown or
  // non-undefined invalid members stay intact so the closed metaschema still refuses them.
  const template = validateDatasetDocument(stripUndefinedMembers({ ...declaration, rows: [] }));
  if (!template.ok) return template;
  const expected = expectedHeader(template.dataset.document);
  if (expected.length > MAX_DATASET_COLUMNS) {
    // The declaration fixes the header's width, so the bound is known before the file is parsed
    // and a table that could never fit is refused without allocating a row of it.
    return {
      ok: false,
      diagnostics: [
        boundsExceeded(
          `$.header[${String(MAX_DATASET_COLUMNS)}]`,
          `the table declares ${String(expected.length)} columns (header included); the limit is ${String(MAX_DATASET_COLUMNS)}, so header column ${String(MAX_DATASET_COLUMNS + 1)} is the first past it`,
          undefined,
          expected[MAX_DATASET_COLUMNS],
        ),
      ],
    };
  }

  const parsed = Papa.parse<string[]>(source, {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: 'greedy',
    // A dataset is comma-separated by contract; inferring a delimiter from the first line
    // would let a stray semicolon choose the format.
    delimiter: ',',
    // The parse is capped one record past the bound, so the tail of an oversized file is never
    // materialised: the header plus 50,001 data rows is enough to know the bound was crossed.
    preview: MAX_DATASET_ROWS + 2,
  });
  const parseDiagnostics = parsed.errors.map((error) =>
    diagnostic(
      'INVALID_ROW',
      '$.rows',
      `${error.code}: ${error.message}`,
      error.row === undefined ? undefined : error.row + 1,
    ),
  );
  if (parseDiagnostics.length > 0) return { ok: false, diagnostics: parseDiagnostics };

  let header = parsed.data[0] ?? [];
  let data = parsed.data.slice(1);
  // A capped parse reports `truncated` when it stopped at the preview, which blank lines can
  // reach on their own: `skipEmptyLines` drops them from the result but they still count as rows
  // of the file. When it did, the rows are read again one at a time, up to the bound, so the file
  // is either refused at the first row past the limit or compiled whole.
  if (parsed.meta.truncated) {
    const capped = readCappedRows(source, MAX_DATASET_ROWS);
    if (capped.errors.length > 0) return { ok: false, diagnostics: capped.errors };
    if (capped.over) {
      const firstPast = MAX_DATASET_ROWS + 1;
      return {
        ok: false,
        diagnostics: [
          boundsExceeded(
            `$.rows[${String(MAX_DATASET_ROWS)}]`,
            `the table carries more than ${String(MAX_DATASET_ROWS)} data rows; row ${String(firstPast)} is the first past the limit`,
            firstPast,
          ),
        ],
      };
    }
    header = capped.rows[0] ?? header;
    data = capped.rows.slice(1);
  } else if (data.length > MAX_DATASET_ROWS) {
    const firstPast = MAX_DATASET_ROWS + 1;
    return {
      ok: false,
      diagnostics: [
        boundsExceeded(
          `$.rows[${String(MAX_DATASET_ROWS)}]`,
          `the table carries more than ${String(MAX_DATASET_ROWS)} data rows; row ${String(firstPast)} is the first past the limit`,
          firstPast,
        ),
      ],
    };
  }
  if (header.length > MAX_DATASET_COLUMNS) {
    return {
      ok: false,
      diagnostics: [
        boundsExceeded(
          `$.header[${String(MAX_DATASET_COLUMNS)}]`,
          `the header declares ${String(header.length)} columns; the limit is ${String(MAX_DATASET_COLUMNS)}, so header column ${String(MAX_DATASET_COLUMNS + 1)} is the first past it`,
          undefined,
          header[MAX_DATASET_COLUMNS] ?? expected[MAX_DATASET_COLUMNS],
        ),
      ],
    };
  }

  const headerDiagnostics: DatasetDiagnostic[] = [];
  for (const [index, name] of header.entries()) {
    if (!exceedsUtf8Bytes(name, MAX_DATASET_CELL_BYTES)) continue;
    // The bound is stated before the name is compared or reported: a 64 KiB header cell would
    // otherwise travel through every diagnostic that quotes it.
    headerDiagnostics.push(
      boundsExceeded(
        `$.header[${String(index)}]`,
        `header column ${String(index + 1)} exceeds the ${String(MAX_DATASET_CELL_BYTES)}-byte cell limit`,
        undefined,
        expected[index],
      ),
    );
  }
  if (headerDiagnostics.length > 0) return { ok: false, diagnostics: headerDiagnostics };
  if (header.length !== expected.length) {
    const firstExtra = expected[Math.min(header.length, expected.length - 1)];
    headerDiagnostics.push(
      diagnostic(
        'INVALID_HEADER',
        '$.columns',
        `the header declares ${String(header.length)} columns but the declaration requires ${String(expected.length)}: ${expected.join(', ')}`,
        undefined,
        firstExtra,
      ),
    );
  }
  for (const [index, name] of expected.entries()) {
    const found = header[index];
    if (found === undefined || found === name) continue;
    headerDiagnostics.push(
      diagnostic(
        'INVALID_HEADER',
        `$.columns[${String(index)}].columnId`,
        `column ${String(index + 1)} of the header is ${JSON.stringify(found)} but the declaration requires ${JSON.stringify(name)}`,
        undefined,
        name,
      ),
    );
  }
  if (headerDiagnostics.length > 0) return { ok: false, diagnostics: headerDiagnostics };

  // The declaration passed the shared checks above, so the validated document's columns are
  // the ones the rows are read against. A column's cell is at its position in the declaration,
  // never at its rank within its role: orders the key columns among themselves
  // and the output columns among themselves, and says nothing about one role preceding the
  // other, so a declaration may interleave them.
  const columns = (template.dataset.document.columns ?? []).map((column, index) => ({
    column,
    cell: index + 1,
  }));
  const keyColumns = columns.filter((entry) => entry.column.role === 'key');
  const outputColumns = columns.filter((entry) => entry.column.role === 'output');
  const rows: LookupRow[] = [];
  const cellDiagnostics: DatasetDiagnostic[] = [];
  for (const [index, cells] of data.entries()) {
    const rowNumber = index + 1;
    const at = `$.rows[${String(index)}]`;
    if (cells.length !== expected.length) {
      cellDiagnostics.push(
        diagnostic(
          'INVALID_ROW',
          at,
          `row ${rowNumber} carries ${String(cells.length)} cells for ${String(expected.length)} columns`,
          rowNumber,
          expected[cells.length] ?? header[cells.length],
        ),
      );
      continue;
    }
    // Every cell is measured before any is typed: a 64 KiB value would otherwise be read into a
    // record the table could not publish and the terminal could not print.
    const oversized = cells.flatMap((cell, position) =>
      exceedsUtf8Bytes(cell, MAX_DATASET_CELL_BYTES)
        ? [
            boundsExceeded(
              `${at}['${header[position] ?? expected[position] ?? ''}']`,
              `row ${rowNumber}, column \`${header[position] ?? expected[position] ?? ''}\`: the cell exceeds the ${String(MAX_DATASET_CELL_BYTES)}-byte limit`,
              rowNumber,
              expected[position] ?? header[position],
            ),
          ]
        : [],
    );
    if (oversized.length > 0) {
      cellDiagnostics.push(...oversized);
      continue;
    }
    const key: WireValue[] = [];
    const output: Record<string, WireValue> = {};
    let rowValid = true;
    /** Reads one cell, recording the row and column when it is not its declared primitive. */
    const read = (column: DatasetColumn, cell: string, path: string): WireValue | undefined => {
      const result = parseCell(cell, column);
      if (result.ok) return result.value;
      cellDiagnostics.push(
        diagnostic('INVALID_CELL', path, result.detail, rowNumber, column.columnId),
      );
      rowValid = false;
      return undefined;
    };
    keyColumns.forEach((entry, keyIndex) => {
      const value = read(entry.column, cells[entry.cell] ?? '', `${at}.key[${String(keyIndex)}]`);
      if (value !== undefined) key.push(value);
    });
    const outputCells = outputColumns.map((entry) => cells[entry.cell] ?? '');
    const empty = outputCells.filter((cell) => cell === '').length;
    if (empty > 0 && empty < outputCells.length) {
      // A CSV has no way to spell "absent", so a row either declares its whole output or
      // none of it; a half-filled output would drop a member silently.
      const column = outputColumns[outputCells.indexOf('')]?.column;
      cellDiagnostics.push(
        diagnostic(
          'INVALID_ROW',
          `${at}.output`,
          `row ${rowNumber} fills some output columns and not others; fill every output column or leave them all empty`,
          rowNumber,
          column?.columnId,
        ),
      );
      rowValid = false;
    } else if (empty === 0) {
      outputColumns.forEach((entry, outputIndex) => {
        const value = read(
          entry.column,
          outputCells[outputIndex] ?? '',
          `${at}.output.${entry.column.columnId}`,
        );
        if (value !== undefined) output[entry.column.columnId] = value;
      });
    }
    let outcome: Outcome | undefined;
    if (declaration.kind === 'decision_table') {
      const cell = cells[expected.length - 1] ?? '';
      if (isOutcome(cell)) outcome = cell;
      else {
        cellDiagnostics.push(
          diagnostic(
            'INVALID_CELL',
            `${at}.outcome`,
            `an outcome cell is one of ${OUTCOME_NAMES.join(', ')}`,
            rowNumber,
            OUTCOME_COLUMN,
          ),
        );
        rowValid = false;
      }
    }
    if (!rowValid) continue;
    rows.push({
      rowId: cells[0] ?? '',
      key,
      ...(outcome === undefined ? {} : { outcome }),
      // An all-empty output section is how a CSV spells a row that produces no result
      // ( permits it where the row does not decide `PASS`).
      ...(empty > 0 ? {} : { output }),
    });
  }
  if (cellDiagnostics.length > 0) return { ok: false, diagnostics: cellDiagnostics };

  return validateDatasetDocument({ ...template.dataset.document, rows });
}
