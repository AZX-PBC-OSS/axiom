import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import {
  AxiomError,
  DATASET_SCALAR_PRIMITIVES,
  isRecord,
  isScalarPrimitive,
  isWireValue,
  JsonIngestError,
  canonicalizeRestricted,
  canonicalHash,
  compareCodePoints,
  daysFromCivil,
  parsePlainDate,
  parseRestrictedJson,
  toWireValue,
  wireDeclarationOfColumn,
} from '@azx-pbc/axiom-runtime';
import { datasetInstallationProblems } from '@azx-pbc/axiom-runtime/lookup';
import type {
  DatasetColumn,
  LookupRow,
  LookupTableDocument,
  WireDeclaration,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { isUnknownArray } from '../document-read.js';
import { documentPath } from '../document-path.js';
import { nonTextSourceDetail } from '../ingest/document.js';
import { exceedsUtf8Bytes, utf8Crossing } from '../ingest/utf8.js';
import { collapseValidatorErrors } from '../schema/collapse.js';
import { DATASET_V1 } from '../schema/schema-v1.generated.js';
import { boundedDiagnosticLabel } from './diagnostics.js';
import type {
  CompiledDatasetDeclaration,
  DatasetCompileResult,
  DatasetDiagnostic,
} from './diagnostics.js';
import {
  MAX_DATASET_CELL_BYTES,
  MAX_DATASET_COLUMNS,
  MAX_DATASET_INPUT_BYTES,
  MAX_DATASET_ROWS,
  reservedDatasetColumnCount,
} from './limits.js';

/**
 * The dataset compiler's document checks: ingestion, the closed dataset metaschema, and the
 * cross-references `spec/semantics/datasets-v1.md` makes the compiler's job because no JSON
 * Schema keyword can see them — key arity, output members, canonical cell spellings, unique
 * column and row ids, duplicate keys under `UNIQUE`, and the two-clock binding.
 *
 * Everything here is browser-safe: the same checks run in a browser preview, in a build
 * step, and behind the CLI. Rows are addressed the way an author reads them, so a refusal
 * names the row and the column rather than only a JSON path.
 */

/**
 * Returns a shallow copy of the dataset metaschema with `uniqueItems` omitted from
 * `$defs.column.properties.units`.
 *
 * `@cfworker/json-schema` implements `uniqueItems` with a nested quadratic loop, which makes a
 * large unit domain on a quantity column expensive before any semantic check runs. Uniqueness of
 * `columns[].units` is enforced in O(N) via `Set<string>` inside `validateDatasetDocument`.
 */
function withoutColumnUnitsUniqueItems(schema: Schema): Schema {
  const defs: unknown = schema.$defs;
  if (!isRecord(defs)) throw new Error('dataset metaschema is missing $defs');
  const column: unknown = defs['column'];
  if (!isRecord(column)) throw new Error('dataset metaschema is missing $defs.column');
  const properties: unknown = column['properties'];
  if (!isRecord(properties)) {
    throw new Error('dataset metaschema is missing $defs.column.properties');
  }
  const units: unknown = properties['units'];
  if (!isRecord(units)) {
    throw new Error('dataset metaschema is missing $defs.column.properties.units');
  }
  const unitsWithoutUniqueItems: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(units)) {
    if (key !== 'uniqueItems') unitsWithoutUniqueItems[key] = entry;
  }
  return {
    ...schema,
    $defs: {
      ...defs,
      column: {
        ...column,
        properties: {
          ...properties,
          units: unitsWithoutUniqueItems,
        },
      },
    },
  };
}

const DATASET_VALIDATOR_SCHEMA: Schema = withoutColumnUnitsUniqueItems(DATASET_V1);

const datasetValidator: Validator = new Validator(DATASET_VALIDATOR_SCHEMA, '2020-12', false);

function refuseDocument(message: string): never {
  // The metaschema just accepted this document, so a member it requires is missing or of
  // another type only if the validator and this reader disagree. Loud, not silent.
  throw new Error(`dataset metaschema accepted a document this reader cannot read: ${message}`);
}

function textAt(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') refuseDocument(`${key} is not text`);
  return value;
}

function numberAt(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== 'number') refuseDocument(`${key} is not a number`);
  return value;
}

function listAt(record: Record<string, unknown>, key: string): readonly unknown[] {
  const value = record[key];
  if (value === undefined) return [];
  if (!isUnknownArray(value)) refuseDocument(`${key} is not a list`);
  return value;
}

function checkColumn(value: unknown): DatasetColumn {
  if (!isRecord(value)) return refuseDocument('a column is not an object');
  const primitive = textAt(value, 'primitive');
  const role = textAt(value, 'role');
  if (!isScalarPrimitive(primitive)) {
    refuseDocument(
      `a column primitive ${primitive} is outside the scalar set ${DATASET_SCALAR_PRIMITIVES.join(', ')}`,
    );
  }
  if (role !== 'key' && role !== 'output') refuseDocument(`a column role ${role} is invalid`);
  const units = value['units'];
  const scale = value['scale'];
  return {
    columnId: textAt(value, 'columnId'),
    primitive,
    role,
    ...(units === undefined
      ? {}
      : {
          units: Object.freeze(
            listAt(value, 'units').map((unit) =>
              typeof unit === 'string' ? unit : refuseDocument('a unit code is not text'),
            ),
          ),
        }),
    ...(scale === undefined ? {} : { scale: numberAt(value, 'scale') }),
  };
}

function checkRow(value: unknown): LookupRow {
  if (!isRecord(value)) return refuseDocument('a row is not an object');
  const key = listAt(value, 'key').map(readWireValue);
  const outcome = value['outcome'];
  if (
    outcome !== undefined &&
    outcome !== 'PASS' &&
    outcome !== 'FAIL' &&
    outcome !== 'UNKNOWN' &&
    outcome !== 'DEFERRED'
  ) {
    refuseDocument('a row outcome is outside the outcome domain');
  }
  const output = value['output'];
  let members: Readonly<Record<string, WireValue>> | undefined;
  if (output !== undefined) {
    if (!isRecord(output)) refuseDocument('a row output is not an object');
    const checked: Record<string, WireValue> = {};
    for (const [name, member] of Object.entries(output)) checked[name] = readWireValue(member);
    members = checked;
  }
  return {
    rowId: textAt(value, 'rowId'),
    key,
    ...(outcome === undefined ? {} : { outcome }),
    ...(members === undefined ? {} : { output: members }),
  };
}

/** One restricted-JSON value the metaschema admitted, as the wire domain's type. */
function readWireValue(value: unknown): WireValue {
  if (!isWireValue(value)) return refuseDocument('a value is outside the wire domain');
  return value;
}

/**
 * The validated document as the runtime's table contract.
 *
 * The metaschema closed the shape, so this walk only restates it in the types the rest of
 * the compiler reads. A member the metaschema requires but this reader cannot find is a
 * disagreement between the two, which is a repository bug and reported as one.
 */
function readTable(document: Record<string, unknown>): LookupTableDocument {
  const binding = textAt(document, 'binding');
  const kind = textAt(document, 'kind');
  const hitPolicy = document['hitPolicy'];
  if (binding !== 'behavior' && binding !== 'data') {
    refuseDocument(`a binding ${binding} is invalid`);
  }
  if (kind !== 'set' && kind !== 'lookup' && kind !== 'decision_table') {
    refuseDocument(`a table kind ${kind} is invalid`);
  }
  if (
    hitPolicy !== undefined &&
    hitPolicy !== 'UNIQUE' &&
    hitPolicy !== 'FIRST' &&
    hitPolicy !== 'COLLECT'
  ) {
    // The metaschema closes the enum, so a value here is outside it only if the two disagree.
    refuseDocument('a hit policy is outside the closed set');
  }
  const values = listAt(document, 'values').map(readWireValue);
  const effectiveFrom = document['effectiveFrom'];
  const effectiveTo = document['effectiveTo'];
  const collectLimit = document['collectLimit'];
  return {
    tableId: textAt(document, 'tableId'),
    tableVersion: numberAt(document, 'tableVersion'),
    binding,
    kind,
    ...(document['values'] === undefined ? {} : { values }),
    ...(document['columns'] === undefined
      ? {}
      : { columns: listAt(document, 'columns').map(checkColumn) }),
    ...(document['rows'] === undefined ? {} : { rows: listAt(document, 'rows').map(checkRow) }),
    ...(hitPolicy === undefined ? {} : { hitPolicy }),
    ...(collectLimit === undefined ? {} : { collectLimit: numberAt(document, 'collectLimit') }),
    ...(effectiveFrom === undefined ? {} : { effectiveFrom: textAt(document, 'effectiveFrom') }),
    ...(effectiveTo === undefined ? {} : { effectiveTo: textAt(document, 'effectiveTo') }),
  };
}

/** The declared shape an expression is checked against, without the rows it would not read. */
function datasetDeclaration(document: LookupTableDocument): CompiledDatasetDeclaration {
  return {
    tableId: document.tableId,
    tableVersion: document.tableVersion,
    // The same digest `prepareInstallation` records for a resolution and the artifact pins:
    // computed by `canonicalHash`, which is the one restricted-JCS authority in this repository.
    sha256: canonicalHash(document),
    kind: document.kind,
    binding: document.binding,
    ...(document.hitPolicy === undefined ? {} : { hitPolicy: document.hitPolicy }),
    ...(document.columns === undefined ? {} : { columns: document.columns }),
  };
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

/**
 * One cell against its declared column primitive/.
 *
 * The metaschema closes a scalar's shape but not its spelling, so a decimal written `1.50`,
 * a date that does not exist, or an instant without its fixed millisecond would otherwise
 * be indexed under a key no caller can reproduce.
 */
function cellDiagnostic(value: unknown, declaration: WireDeclaration): string | undefined {
  try {
    toWireValue(value, '$', declaration);
    return undefined;
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return cause.message;
  }
}

/** An effective bound that the metaschema's date pattern admits but no calendar does. */
function boundDay(
  text: string,
  path: string,
):
  | { readonly ok: true; readonly day: number }
  | { readonly ok: false; readonly diagnostic: DatasetDiagnostic } {
  try {
    const date = parsePlainDate(text, path);
    return { ok: true, day: daysFromCivil(date.year, date.month, date.day) };
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return { ok: false, diagnostic: diagnostic('DATASET_INVALID', path, cause.message) };
  }
}

/**
 * The cross-references one dataset document must satisfy.
 *
 * `UNIQUE` refuses a repeated key because the answer would otherwise depend on search
 * order; `FIRST` and `COLLECT` leave a repeated key legal, since the first match and the
 * collected list are exactly what those policies promise.
 */
function tableDiagnostics(table: LookupTableDocument): readonly DatasetDiagnostic[] {
  const diagnostics: DatasetDiagnostic[] = [];
  const { tableId } = table;

  if (
    table.binding === 'data' &&
    table.effectiveFrom !== undefined &&
    table.effectiveTo !== undefined
  ) {
    const from = boundDay(table.effectiveFrom, '$.effectiveFrom');
    const to = boundDay(table.effectiveTo, '$.effectiveTo');
    if (!from.ok) diagnostics.push(from.diagnostic);
    if (!to.ok) diagnostics.push(to.diagnostic);
    if (from.ok && to.ok && from.day >= to.day) {
      diagnostics.push(
        diagnostic(
          'DATASET_INVALID',
          '$.effectiveTo',
          `table ${tableId} has an empty effective range; declare \`effectiveTo\` after \`effectiveFrom\``,
        ),
      );
    }
  }

  if (table.kind === 'set') return diagnostics;

  const columns = table.columns ?? [];
  const keyColumns = columns
    .filter((column) => column.role === 'key')
    .map((column) => ({ column, declaration: wireDeclarationOfColumn(column) }));
  const outputColumns = columns
    .filter((column) => column.role === 'output')
    .map((column) => ({ column, declaration: wireDeclarationOfColumn(column) }));
  if (keyColumns.length === 0) {
    diagnostics.push(
      diagnostic(
        'DATASET_INVALID',
        '$.columns',
        `table ${tableId} declares no key column; declare at least one column with \`role: "key"\``,
      ),
    );
  }
  const columnIds = new Set<string>();
  columns.forEach((column, index) => {
    if (columnIds.has(column.columnId)) {
      diagnostics.push(
        diagnostic(
          'DUPLICATE_IDENTIFIER',
          `$.columns[${String(index)}].columnId`,
          `columnId \`${column.columnId}\` is declared more than once in table ${tableId}; choose a \`columnId\` no other column uses`,
        ),
      );
    }
    columnIds.add(column.columnId);
  });

  const rowIds = new Set<string>();
  const firstRowForKey = new Map<string, number>();
  const declaredOutputs = outputColumns
    .map(({ column }) => column.columnId)
    .sort(compareCodePoints);
  (table.rows ?? []).forEach((row, index) => {
    const rowNumber = index + 1;
    const at = `$.rows[${String(index)}]`;
    if (rowIds.has(row.rowId)) {
      diagnostics.push(
        diagnostic(
          'DUPLICATE_IDENTIFIER',
          `${at}.rowId`,
          `rowId \`${row.rowId}\` is declared more than once in table ${tableId}; choose a \`rowId\` no other row uses`,
          rowNumber,
        ),
      );
    }
    rowIds.add(row.rowId);
    if (row.key.length !== keyColumns.length) {
      diagnostics.push(
        diagnostic(
          'INVALID_ROW',
          `${at}.key`,
          `row ${row.rowId} carries ${String(row.key.length)} key values for ${String(keyColumns.length)} key columns; state one value per key column in declaration order`,
          rowNumber,
        ),
      );
    }
    keyColumns.forEach(({ column, declaration }, keyIndex) => {
      const detail = cellDiagnostic(row.key[keyIndex], declaration);
      if (detail !== undefined) {
        diagnostics.push(
          diagnostic(
            'INVALID_CELL',
            `${at}.key[${String(keyIndex)}]`,
            `row ${row.rowId}: ${detail}`,
            rowNumber,
            column.columnId,
          ),
        );
      }
    });
    if (table.kind === 'lookup') {
      if (row.outcome !== undefined) {
        diagnostics.push(
          diagnostic(
            'INVALID_ROW',
            at,
            `row ${row.rowId} declares outcome ${row.outcome}, but a lookup row has no outcome; remove \`outcome\`, or declare the table a \`decision_table\``,
            rowNumber,
          ),
        );
      }
      if (row.output === undefined) {
        diagnostics.push(
          diagnostic(
            'INVALID_ROW',
            at,
            `row ${row.rowId} declares no output; state an \`output\` on every lookup row`,
            rowNumber,
          ),
        );
      }
    } else {
      if (row.outcome === undefined) {
        diagnostics.push(
          diagnostic(
            'INVALID_ROW',
            at,
            `row ${row.rowId} declares no outcome; state an \`outcome\` on every decision row`,
            rowNumber,
          ),
        );
      }
      if (row.outcome === 'PASS' && row.output === undefined) {
        diagnostics.push(
          diagnostic(
            'INVALID_ROW',
            at,
            `row ${row.rowId} decides PASS and declares no output; state an \`output\` on a PASS row`,
            rowNumber,
          ),
        );
      }
    }
    if (row.output !== undefined) {
      const members = Object.keys(row.output).sort(compareCodePoints);
      if (
        members.length !== declaredOutputs.length ||
        members.some((name, memberIndex) => name !== declaredOutputs[memberIndex])
      ) {
        diagnostics.push(
          diagnostic(
            'INVALID_ROW',
            `${at}.output`,
            `the output members of row ${row.rowId} ([${members.join(', ')}]) do not match the declared output columns [${declaredOutputs.join(', ')}]; a row states exactly the declared output columns`,
            rowNumber,
          ),
        );
      }
      for (const { column, declaration } of outputColumns) {
        if (!Object.hasOwn(row.output, column.columnId)) continue;
        const detail = cellDiagnostic(row.output[column.columnId], declaration);
        if (detail !== undefined) {
          diagnostics.push(
            diagnostic(
              'INVALID_CELL',
              `${at}.output.${column.columnId}`,
              `row ${row.rowId}: ${detail}`,
              rowNumber,
              column.columnId,
            ),
          );
        }
      }
    }
    const keyText = keyTextOf(row.key);
    if (keyText !== undefined && table.hitPolicy === 'UNIQUE') {
      const first = firstRowForKey.get(keyText);
      if (first === undefined) firstRowForKey.set(keyText, rowNumber);
      else {
        diagnostics.push(
          diagnostic(
            'DUPLICATE_KEY',
            `${at}.key`,
            `row ${row.rowId} has the same key as row ${String(first)} in table ${tableId}; UNIQUE allows one row per key, so change one key or declare the table FIRST or COLLECT`,
            rowNumber,
          ),
        );
      }
    }
  });
  return diagnostics;
}

/** A row's key as canonical text, or `undefined` when the wire value cannot be canonicalised. */
function keyTextOf(key: readonly WireValue[]): string | undefined {
  try {
    return canonicalizeRestricted(key);
  } catch (cause) {
    // Every key cell has already passed the wire reader, so this is the defensive path for a
    // value the restricted profile refuses after that check. A programmer error must not be
    // mistaken for an unkeyable row.
    if (!(cause instanceof AxiomError)) throw cause;
    return undefined;
  }
}

/**
 * The guidance a catalog arriving as a table document deserves.
 *
 * A catalog is the wrapper `compile-dataset` emits: an object with a `tables` array. The
 * dataset metaschema describes one table, so a catalog handed over as a table document is
 * refused member by member with no table id or row to name. The sentence says which document
 * the operator should have named instead, because the refusals alone cannot.
 */
function catalogGuide(value: unknown): readonly DatasetDiagnostic[] {
  return isRecord(value) && isUnknownArray(value['tables'])
    ? [
        diagnostic(
          'DATASET_INVALID',
          '$',
          'a catalog is what `compile-dataset` emits; name each table document',
        ),
      ]
    : [];
}

function scalarExceedsCellBytes(cell: unknown): boolean {
  if (typeof cell === 'string') return exceedsUtf8Bytes(cell, MAX_DATASET_CELL_BYTES);
  if (isRecord(cell)) {
    for (const member of Object.values(cell)) {
      if (typeof member === 'string' && exceedsUtf8Bytes(member, MAX_DATASET_CELL_BYTES)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Raw structural bounds checked before JSON Schema validation.
 *
 * Uses plain indexed loops to avoid per-row closure allocations on up to 50,000 entries and
 * fails fast on row, entry, or column count overflow before walking cells or running the
 * metaschema validator.
 */
function datasetBoundsDiagnostics(value: unknown): readonly DatasetDiagnostic[] {
  if (!isRecord(value)) return [];
  const rawRows = value['rows'];
  if (isUnknownArray(rawRows) && rawRows.length > MAX_DATASET_ROWS) {
    const firstPast = MAX_DATASET_ROWS + 1;
    return [
      diagnostic(
        'DATASET_BOUNDS',
        `$.rows[${String(MAX_DATASET_ROWS)}]`,
        `the table carries more than ${String(MAX_DATASET_ROWS)} data rows; row ${String(firstPast)} is the first past the limit`,
        firstPast,
      ),
    ];
  }
  const rawValues = value['values'];
  if (isUnknownArray(rawValues) && rawValues.length > MAX_DATASET_ROWS) {
    const firstPast = MAX_DATASET_ROWS + 1;
    return [
      diagnostic(
        'DATASET_BOUNDS',
        `$.values[${String(MAX_DATASET_ROWS)}]`,
        `the set carries more than ${String(MAX_DATASET_ROWS)} entries; entry ${String(firstPast)} is the first past the limit`,
      ),
    ];
  }
  const rawColumns = value['columns'];
  if (isUnknownArray(rawColumns)) {
    const reserved = reservedDatasetColumnCount(value['kind']);
    const logicalWidth = rawColumns.length + reserved;
    if (logicalWidth > MAX_DATASET_COLUMNS) {
      const firstPastIndex = MAX_DATASET_COLUMNS - reserved;
      const offending = rawColumns[firstPastIndex];
      const columnId =
        isRecord(offending) && typeof offending['columnId'] === 'string'
          ? offending['columnId']
          : undefined;
      return [
        diagnostic(
          'DATASET_BOUNDS',
          `$.columns[${String(firstPastIndex)}]`,
          `the table declares ${String(logicalWidth)} logical columns (including reserved columns); the limit is ${String(MAX_DATASET_COLUMNS)}, so column ${String(MAX_DATASET_COLUMNS + 1)} is the first past it`,
          undefined,
          columnId,
        ),
      ];
    }
  }

  const cellDiagnostics: DatasetDiagnostic[] = [];
  if (isUnknownArray(rawColumns)) {
    for (let index = 0; index < rawColumns.length; index += 1) {
      const column = rawColumns[index];
      if (
        isRecord(column) &&
        typeof column['columnId'] === 'string' &&
        exceedsUtf8Bytes(column['columnId'], MAX_DATASET_CELL_BYTES)
      ) {
        cellDiagnostics.push(
          diagnostic(
            'DATASET_BOUNDS',
            `$.columns[${String(index)}].columnId`,
            `column ${String(index + 1)} identifier exceeds the ${String(MAX_DATASET_CELL_BYTES)}-byte cell limit`,
          ),
        );
      }
    }
  }
  if (isUnknownArray(rawValues)) {
    for (let index = 0; index < rawValues.length; index += 1) {
      if (scalarExceedsCellBytes(rawValues[index])) {
        cellDiagnostics.push(
          diagnostic(
            'DATASET_BOUNDS',
            `$.values[${String(index)}]`,
            `entry ${String(index + 1)} exceeds the ${String(MAX_DATASET_CELL_BYTES)}-byte cell limit`,
          ),
        );
      }
    }
  }
  if (isUnknownArray(rawRows)) {
    const keyColumnIds: (string | undefined)[] = [];
    if (isUnknownArray(rawColumns)) {
      for (let index = 0; index < rawColumns.length; index += 1) {
        const column = rawColumns[index];
        if (isRecord(column) && column['role'] === 'key') {
          keyColumnIds.push(
            typeof column['columnId'] === 'string' ? column['columnId'] : undefined,
          );
        }
      }
    }
    for (let index = 0; index < rawRows.length; index += 1) {
      const row = rawRows[index];
      if (!isRecord(row)) continue;
      const rowNumber = index + 1;
      const at = `$.rows[${String(index)}]`;
      if (
        typeof row['rowId'] === 'string' &&
        exceedsUtf8Bytes(row['rowId'], MAX_DATASET_CELL_BYTES)
      ) {
        cellDiagnostics.push(
          diagnostic(
            'DATASET_BOUNDS',
            `${at}.rowId`,
            `row ${String(rowNumber)}, column \`rowId\`: the cell exceeds the ${String(MAX_DATASET_CELL_BYTES)}-byte limit`,
            rowNumber,
            'rowId',
          ),
        );
      }
      const key = row['key'];
      if (isUnknownArray(key)) {
        if (key.length > MAX_DATASET_COLUMNS) {
          cellDiagnostics.push(
            diagnostic(
              'DATASET_BOUNDS',
              `${at}.key[${String(MAX_DATASET_COLUMNS)}]`,
              `row ${String(rowNumber)} carries ${String(key.length)} key cells; the limit is ${String(MAX_DATASET_COLUMNS)}`,
              rowNumber,
            ),
          );
        } else {
          for (let keyIndex = 0; keyIndex < key.length; keyIndex += 1) {
            if (scalarExceedsCellBytes(key[keyIndex])) {
              const columnId = keyColumnIds[keyIndex];
              cellDiagnostics.push(
                diagnostic(
                  'DATASET_BOUNDS',
                  `${at}.key[${String(keyIndex)}]`,
                  `row ${String(rowNumber)}${columnId === undefined ? '' : `, column \`${boundedDiagnosticLabel(columnId)}\``}: the cell exceeds the ${String(MAX_DATASET_CELL_BYTES)}-byte limit`,
                  rowNumber,
                  columnId,
                ),
              );
            }
          }
        }
      }
      const output = row['output'];
      if (isRecord(output)) {
        const entries = Object.entries(output);
        if (entries.length > MAX_DATASET_COLUMNS) {
          cellDiagnostics.push(
            diagnostic(
              'DATASET_BOUNDS',
              `${at}.output`,
              `row ${String(rowNumber)} carries ${String(entries.length)} output cells; the limit is ${String(MAX_DATASET_COLUMNS)}`,
              rowNumber,
            ),
          );
        } else {
          for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
            const entry = entries[entryIndex];
            if (entry === undefined) continue;
            const [name, cell] = entry;
            if (scalarExceedsCellBytes(cell)) {
              cellDiagnostics.push(
                diagnostic(
                  'DATASET_BOUNDS',
                  `${at}.output.${name}`,
                  `row ${String(rowNumber)}, column \`${boundedDiagnosticLabel(name)}\`: the cell exceeds the ${String(MAX_DATASET_CELL_BYTES)}-byte limit`,
                  rowNumber,
                  name,
                ),
              );
            }
          }
        }
      }
    }
  }
  return cellDiagnostics;
}

/**
 * Checks O(N) uniqueness of `columns[].units` with a `Set<string>` in place of `@cfworker/json-schema`'s
 * quadratic `uniqueItems` walk.
 */
function columnUnitsUniquenessDiagnostics(value: unknown): readonly DatasetDiagnostic[] {
  if (!isRecord(value)) return [];
  const columns = value['columns'];
  if (!isUnknownArray(columns)) return [];
  const diagnostics: DatasetDiagnostic[] = [];
  for (let index = 0; index < columns.length; index += 1) {
    const column = columns[index];
    if (!isRecord(column)) continue;
    const units = column['units'];
    if (!isUnknownArray(units)) continue;
    const seen = new Set<string>();
    const rawColumnId = column['columnId'];
    const columnId =
      typeof rawColumnId === 'string' && rawColumnId.length > 0 ? rawColumnId : undefined;
    for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
      const unit = units[unitIndex];
      if (typeof unit !== 'string') continue;
      if (seen.has(unit)) {
        diagnostics.push(
          diagnostic(
            'DATASET_INVALID',
            `$.columns[${String(index)}].units`,
            `uniqueItems: ${columnId === undefined ? `column ${String(index + 1)}` : `column \`${boundedDiagnosticLabel(columnId)}\``} declares duplicate unit code \`${boundedDiagnosticLabel(unit)}\`; list each unit code once`,
            undefined,
            columnId,
          ),
        );
        break;
      }
      seen.add(unit);
    }
  }
  return diagnostics;
}

/**
 * Validates one dataset document that has already passed input and structural bounds checks.
 * Shared by JSON ingestion (after `datasetBoundsDiagnostics`) and CSV ingestion (which enforces
 * the same bounds under `CSV_BOUNDS`).
 */
export function validateDatasetDocument(value: unknown): DatasetCompileResult {
  const validation = datasetValidator.validate(value);
  const duplicateUnits = columnUnitsUniquenessDiagnostics(value);
  if (!validation.valid || duplicateUnits.length > 0) {
    // The validator states one mistake as the stack of keywords it failed, from the root
    // `properties` down to the leaf that disagreed. Collapse it the way a schema refusal is
    // collapsed, so a table author reads the member to repair rather than the keyword path the
    // metaschema happens to use. Combine duplicate-unit diagnostics in the same pass so authors
    // see both metaschema and unit-uniqueness errors together.
    const schemaDiagnostics = validation.valid
      ? []
      : [
          ...catalogGuide(value),
          ...collapseValidatorErrors(validation.errors, DATASET_VALIDATOR_SCHEMA).map((error) =>
            diagnostic(
              'DATASET_INVALID',
              documentPath(error.instanceLocation, value),
              `${error.keyword}: ${error.error}`,
            ),
          ),
        ];
    return {
      ok: false,
      diagnostics: [...schemaDiagnostics, ...duplicateUnits],
    };
  }
  if (!isRecord(value)) refuseDocument('the document is not an object');
  const document = readTable(value);
  const diagnostics = tableDiagnostics(document);
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, dataset: { document, declaration: datasetDeclaration(document) } };
}

/**
 * Ingests and checks one dataset document that is already a value, enforcing dataset bounds
 * before metaschema validation.
 */
function inspectDatasetDocument(value: unknown): DatasetCompileResult {
  const bounds = datasetBoundsDiagnostics(value);
  if (bounds.length > 0) return { ok: false, diagnostics: bounds };
  return validateDatasetDocument(value);
}

/** Ingests and checks one dataset document written as JSON text. */
export function inspectDatasetText(source: string): DatasetCompileResult {
  const nonText = nonTextSourceDetail(source, 'the dataset');
  if (nonText !== undefined) {
    return { ok: false, diagnostics: [diagnostic('JSON_INGEST_ERROR', '$', nonText)] };
  }
  const crossing = utf8Crossing(source, MAX_DATASET_INPUT_BYTES);
  if (crossing !== undefined) {
    return {
      ok: false,
      diagnostics: [
        diagnostic(
          'DATASET_BOUNDS',
          '$',
          `the dataset text exceeds the ${String(MAX_DATASET_INPUT_BYTES)}-byte (16 MiB) input limit at byte ${String(crossing.offset)}`,
        ),
      ],
    };
  }
  let value: unknown;
  try {
    value = parseRestrictedJson(source);
  } catch (cause) {
    if (!(cause instanceof JsonIngestError)) throw cause;
    return {
      ok: false,
      diagnostics: [
        diagnostic(
          'JSON_INGEST_ERROR',
          cause.path === '' ? '$' : cause.path,
          `dataset: ${cause.message}`,
        ),
      ],
    };
  }
  return inspectDatasetDocument(value);
}

/** Maps one installation invariant onto the diagnostic that names it. */
export function installationDiagnostics(
  documents: readonly LookupTableDocument[],
): readonly DatasetDiagnostic[] {
  return datasetInstallationProblems(documents).map((entry) =>
    diagnostic(
      entry.kind === 'overlapping_window' ? 'OVERLAPPING_WINDOW' : 'DATASET_INVALID',
      `$.${entry.tableId}`,
      entry.detail,
    ),
  );
}
