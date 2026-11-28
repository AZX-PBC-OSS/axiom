import { Validator } from '@cfworker/json-schema';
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
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { documentPath } from '../document-path.js';
import { nonTextSourceDetail } from '../ingest/document.js';
import { collapseValidatorErrors } from '../schema/collapse.js';
import { DATASET_V1 } from '../schema/schema-v1.generated.js';
import type {
  CompiledDatasetDeclaration,
  DatasetCompileResult,
  DatasetDiagnostic,
} from './diagnostics.js';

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

const datasetValidator: Validator = new Validator(DATASET_V1, '2020-12', false);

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
  if (!Array.isArray(value)) refuseDocument(`${key} is not a list`);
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
          units: listAt(value, 'units').map((unit) =>
            typeof unit === 'string' ? unit : refuseDocument('a unit code is not text'),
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
function cellDiagnostic(value: unknown, column: DatasetColumn): string | undefined {
  try {
    toWireValue(value, '$', wireDeclarationOfColumn(column));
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
  const keyColumns = columns.filter((column) => column.role === 'key');
  const outputColumns = columns.filter((column) => column.role === 'output');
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
  const declaredOutputs = outputColumns.map((column) => column.columnId).sort(compareCodePoints);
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
    keyColumns.forEach((column, keyIndex) => {
      const detail = cellDiagnostic(row.key[keyIndex], column);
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
      for (const column of outputColumns) {
        if (!Object.hasOwn(row.output, column.columnId)) continue;
        const detail = cellDiagnostic(row.output[column.columnId], column);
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
  return isRecord(value) && Array.isArray(value['tables'])
    ? [
        diagnostic(
          'DATASET_INVALID',
          '$',
          'a catalog is what `compile-dataset` emits; name each table document',
        ),
      ]
    : [];
}

/**
 * Ingests and checks one dataset document that is already a value: the path the CSV
 * front-end joins, so both formats pass through one set of semantic checks.
 */
export function inspectDatasetDocument(value: unknown): DatasetCompileResult {
  const validation = datasetValidator.validate(value);
  if (!validation.valid) {
    // The validator states one mistake as the stack of keywords it failed, from the root
    // `properties` down to the leaf that disagreed. Collapse it the way a schema refusal is
    // collapsed, so a table author reads the member to repair rather than the keyword path the
    // metaschema happens to use.
    return {
      ok: false,
      diagnostics: [
        ...catalogGuide(value),
        ...collapseValidatorErrors(validation.errors, DATASET_V1).map((error) =>
          diagnostic(
            'DATASET_INVALID',
            documentPath(error.instanceLocation, value),
            `${error.keyword}: ${error.error}`,
          ),
        ),
      ],
    };
  }
  if (!isRecord(value)) refuseDocument('the document is not an object');
  const document = readTable(value);
  const diagnostics = tableDiagnostics(document);
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, dataset: { document, declaration: datasetDeclaration(document) } };
}

/** Ingests and checks one dataset document written as JSON text. */
export function inspectDatasetText(source: string): DatasetCompileResult {
  const nonText = nonTextSourceDetail(source, 'the dataset');
  if (nonText !== undefined) {
    return { ok: false, diagnostics: [diagnostic('JSON_INGEST_ERROR', '$', nonText)] };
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
