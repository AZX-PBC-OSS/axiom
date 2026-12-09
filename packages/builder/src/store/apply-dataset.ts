import {
  AxiomError,
  assertNever,
  canonicalizeRestricted,
  daysFromCivil,
  parsePlainDate,
  toWireValue,
  wireDeclarationOfColumn,
} from '@azx-pbc/axiom-runtime';
import type { DatasetColumn, Outcome, ScalarWireValue, WireValue } from '@azx-pbc/axiom-runtime';
import type {
  AuthoredDatasetBinding,
  AuthoredDatasetDocument,
  AuthoredDecisionRow,
  AuthoredHitPolicy,
  AuthoredLookupRow,
  AuthoredSetTable,
} from '../schema/dataset.js';
import { isDatasetScalar } from '../schema/dataset.js';
import type {
  AddDatasetRowCommand,
  DatasetCellInput,
  DatasetColumnSpec,
  DatasetCommand,
  DatasetRowSpec,
  RemoveDatasetRowCommand,
  ReplaceDatasetRowCommand,
  SetDatasetCellCommand,
  SetDatasetColumnsCommand,
  SetDatasetEffectiveRangeCommand,
  SetDatasetHitPolicyCommand,
  SetDatasetValuesCommand,
} from './commands.js';
import { datasetRefusal } from './refusals.js';
import type { AuthoringRefusal, DatasetRefusalSubject } from './refusals.js';
import { unchanged } from './unchanged.js';

/**
 * Applying one dataset command to one table.
 *
 * Each command is a pure rewrite, so the undo chain shares every untouched subtree exactly as the
 * schema store's does. The checks here decide the command's own intent — a table id that is not the
 * one the store holds, a row or column the table does not declare, a cell that is not its column's
 * primitive, a duplicate key under `UNIQUE` — while the candidate gate beside this module decides
 * whether the *result* is a document the dataset compiler admits. Neither re-implements the other:
 * the compiler remains the authority on the closed contract, and these refusals name the row, the
 * column and the repair an author works with.
 */

type KeyedTable = Extract<AuthoredDatasetDocument, { kind: 'lookup' | 'decision_table' }>;
type AuthoredRow = AuthoredLookupRow | AuthoredDecisionRow;

/** The document a command produced, or the refusal that names why it produced none. */
export type DatasetApplyResult =
  | { readonly ok: true; readonly document: AuthoredDatasetDocument }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function refuse(
  code: AuthoringRefusal['code'],
  path: string,
  detail: string,
  subject: DatasetRefusalSubject = {},
): DatasetApplyResult {
  return { ok: false, refusal: datasetRefusal(code, path, detail, subject) };
}

function applied(document: AuthoredDatasetDocument): DatasetApplyResult {
  return { ok: true, document };
}

/** The identity every rewrite carries through, so no command invents a new one. */
function identityOf(document: AuthoredDatasetDocument): {
  readonly tableId: string;
  readonly tableVersion: number;
} {
  return { tableId: document.tableId, tableVersion: document.tableVersion };
}

/** The clock binding, restated as the union arm the document's own members state. */
function bindingOf(document: AuthoredDatasetDocument): AuthoredDatasetBinding {
  return document.binding === 'data'
    ? { binding: 'data', effectiveFrom: document.effectiveFrom, effectiveTo: document.effectiveTo }
    : { binding: 'behavior' };
}

/** The hit policy, restated as the union arm the document's own members state. */
function policyOf(document: KeyedTable): AuthoredHitPolicy {
  return document.hitPolicy === 'COLLECT'
    ? { hitPolicy: 'COLLECT', collectLimit: document.collectLimit }
    : { hitPolicy: document.hitPolicy };
}

/**
 * A keyed table's rows as the one row type a rewrite reads.
 *
 * A lookup row and a decision row are different values, and a union of two array types has no
 * callable `map`; reading them as the common `{ rowId, key }` shape the rewrites share keeps one
 * walk. The authored union is restored by `checkedRow`, which is the only place the per-kind
 * contract is decided.
 */
function rowsOf(document: KeyedTable): readonly AuthoredRow[] {
  return document.rows;
}

/** The command names the table this store holds, or the refusal that says which one it holds. */
function wrongTable(
  document: AuthoredDatasetDocument,
  tableId: string,
): DatasetApplyResult | undefined {
  if (document.tableId === tableId) return undefined;
  return refuse(
    'UNKNOWN_TABLE',
    '$.tableId',
    `this store holds table \`${document.tableId}\`; the command names \`${tableId}\`, and a command never rewrites a table it was not sent to`,
  );
}

function notKeyed(document: AuthoredSetTable, command: string): DatasetApplyResult {
  return refuse(
    'INVALID_TABLE',
    '$.kind',
    `table \`${document.tableId}\` is a \`set\`; \`${command}\` writes a \`lookup\` or \`decision_table\`, and a set's domain is written with \`setDatasetValues\``,
  );
}

function notSet(document: KeyedTable, command: string): DatasetApplyResult {
  return refuse(
    'INVALID_TABLE',
    '$.kind',
    `table \`${document.tableId}\` is a \`${document.kind}\`; \`${command}\` writes a \`set\`, whose membership domain has no columns or rows`,
  );
}

/** The row's composite key as the canonical JSON text a refusal and a grid address it by. */
function keyText(key: readonly ScalarWireValue[]): string {
  return canonicalizeRestricted(key);
}

function keyColumnsOf(document: KeyedTable): readonly DatasetColumn[] {
  return document.columns.filter((column) => column.role === 'key');
}

function outputColumnsOf(document: KeyedTable): readonly DatasetColumn[] {
  return document.columns.filter((column) => column.role === 'output');
}

/* ------------------------------------------------------------------------------------ *
 * Cell reading.
 * ------------------------------------------------------------------------------------ */

/** One cell's canonical value, or the refusal that names the row, the column and the type. */
type CellRead =
  | { readonly ok: true; readonly value: ScalarWireValue }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * One typed cell against the column it is written into.
 *
 * The command states the primitive it means, so a value entered in a text column is refused rather
 * than coerced; the runtime's wire reader then decides whether the value is the canonical spelling
 * of that primitive, which is the same reader the dataset compiler uses. One authority answers both
 * doors, so a cell the store accepted is a cell the compiler accepts.
 */
function readCell(
  input: DatasetCellInput,
  column: DatasetColumn,
  path: string,
  subject: DatasetRefusalSubject,
): CellRead {
  if (input.kind !== column.primitive) {
    return {
      ok: false,
      refusal: datasetRefusal(
        'INVALID_CELL',
        path,
        `column \`${column.columnId}\` holds \`${column.primitive}\` values and the cell is stated as \`${input.kind}\``,
        subject,
      ),
    };
  }
  try {
    // The column's own declaration — including a quantity's unit domain and scale — is the
    // reader's authority, so the store refuses a cell the dataset compiler would refuse and the
    // two doors cannot disagree about what a column holds.
    const value: WireValue = toWireValue(input.value, path, wireDeclarationOfColumn(column));
    if (!isDatasetScalar(value)) {
      return {
        ok: false,
        refusal: datasetRefusal(
          'INVALID_CELL',
          path,
          `column \`${column.columnId}\` holds a \`${column.primitive}\` scalar; the cell is empty`,
          subject,
        ),
      };
    }
    return { ok: true, value };
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return { ok: false, refusal: datasetRefusal('INVALID_CELL', path, cause.message, subject) };
  }
}

/* ------------------------------------------------------------------------------------ *
 * Row building.
 * ------------------------------------------------------------------------------------ */

/**
 * One row as a rewrite holds it while its cells are read.
 *
 * The members are required (a member that is not stated is `undefined` rather than absent) because a
 * cell edit mutates one of them and the checked row states the rest; the authored union is built
 * once, at the end, by `checkedRow`.
 */
interface RowDraft {
  readonly rowId: string;
  readonly key: readonly ScalarWireValue[];
  readonly outcome: Outcome | undefined;
  readonly output: Readonly<Record<string, ScalarWireValue>> | undefined;
}

type RowCheck<Row> =
  | { readonly ok: true; readonly row: Row }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/** The row an edit starts from, as the draft the cell helpers rewrite. */
function draftOfRow(row: AuthoredRow): RowDraft {
  return {
    rowId: row.rowId,
    key: row.key,
    outcome: 'outcome' in row ? row.outcome : undefined,
    output: row.output,
  };
}

/** One key vector read against the key columns, in declaration order (`DATA-1.2.3`). */
function readKey(
  document: KeyedTable,
  spec: DatasetRowSpec,
  path: string,
): RowCheck<readonly ScalarWireValue[]> {
  const columns = keyColumnsOf(document);
  if (spec.key.length !== columns.length) {
    return {
      ok: false,
      refusal: datasetRefusal(
        'INVALID_ROW',
        `${path}.key`,
        `row \`${spec.rowId}\` states ${String(spec.key.length)} key values for ${String(columns.length)} key columns; state one value per key column, in declaration order`,
        { rowId: spec.rowId },
      ),
    };
  }
  const key: ScalarWireValue[] = [];
  for (const [index, input] of spec.key.entries()) {
    const column = columns[index];
    if (column === undefined) {
      return {
        ok: false,
        refusal: datasetRefusal(
          'INVALID_ROW',
          `${path}.key[${String(index)}]`,
          `the table declares no key column at position ${String(index)}`,
          { rowId: spec.rowId },
        ),
      };
    }
    const read = readCell(input, column, `${path}.key[${String(index)}]`, {
      rowId: spec.rowId,
      column: column.columnId,
    });
    if (!read.ok) return read;
    key.push(read.value);
  }
  return { ok: true, row: key };
}

/** One output record read against the output columns, in declaration order (`DATA-1.2.4`). */
function readOutput(
  document: KeyedTable,
  spec: DatasetRowSpec,
  path: string,
  rowKey: readonly ScalarWireValue[],
): RowCheck<Readonly<Record<string, ScalarWireValue>> | undefined> {
  const columns = outputColumnsOf(document);
  if (spec.output === undefined) return { ok: true, row: undefined };
  for (const name of Object.keys(spec.output)) {
    if (!columns.some((column) => column.columnId === name)) {
      return {
        ok: false,
        refusal: datasetRefusal(
          'UNKNOWN_COLUMN',
          `${path}.output.${name}`,
          `row \`${spec.rowId}\` states output member \`${name}\`, which is not an output column of table \`${document.tableId}\``,
          { rowId: spec.rowId, rowKey: keyText(rowKey), column: name },
        ),
      };
    }
  }
  const members: [string, ScalarWireValue][] = [];
  for (const column of columns) {
    const input = spec.output[column.columnId];
    if (input === undefined) {
      return {
        ok: false,
        refusal: datasetRefusal(
          'INVALID_ROW',
          `${path}.output`,
          `row \`${spec.rowId}\` states no value for output column \`${column.columnId}\`; a row states one value per output column, and the member set is closed`,
          { rowId: spec.rowId, rowKey: keyText(rowKey), column: column.columnId },
        ),
      };
    }
    const read = readCell(input, column, `${path}.output.${column.columnId}`, {
      rowId: spec.rowId,
      rowKey: keyText(rowKey),
      column: column.columnId,
    });
    if (!read.ok) return read;
    members.push([column.columnId, read.value]);
  }
  // Define own properties rather than assigning them, so a `__proto__` column id stays data.
  return { ok: true, row: Object.fromEntries(members) };
}

/** The draft a row spec states, with its cells read against the table's declared columns. */
function draftFromSpec(
  document: KeyedTable,
  spec: DatasetRowSpec,
  path: string,
): RowCheck<RowDraft> {
  const key = readKey(document, spec, path);
  if (!key.ok) return key;
  const output = readOutput(document, spec, path, key.row);
  if (!output.ok) return output;
  return {
    ok: true,
    row: { rowId: spec.rowId, key: key.row, outcome: spec.outcome, output: output.row },
  };
}

/** One lookup row: an output on every row and no verdict at all (`DATA-1.2.4`). */
function checkedRow(
  document: Extract<KeyedTable, { kind: 'lookup' }>,
  draft: RowDraft,
  path: string,
): RowCheck<AuthoredLookupRow>;
/** One decision row: a verdict on every row, and an output on a `PASS` row. */
function checkedRow(
  document: Extract<KeyedTable, { kind: 'decision_table' }>,
  draft: RowDraft,
  path: string,
): RowCheck<AuthoredDecisionRow>;
function checkedRow(document: KeyedTable, draft: RowDraft, path: string): RowCheck<AuthoredRow> {
  if (document.kind === 'lookup') {
    if (draft.outcome !== undefined) {
      return {
        ok: false,
        refusal: datasetRefusal(
          'INVALID_ROW',
          path,
          `row \`${draft.rowId}\` states outcome \`${draft.outcome}\`; a lookup row declares no outcome, because a keyed lookup either resolves or does not`,
          { rowId: draft.rowId, rowKey: keyText(draft.key) },
        ),
      };
    }
    if (draft.output === undefined) {
      return {
        ok: false,
        refusal: datasetRefusal(
          'INVALID_ROW',
          `${path}.output`,
          `row \`${draft.rowId}\` states no output; every lookup row carries one, because a hit returns it`,
          { rowId: draft.rowId, rowKey: keyText(draft.key) },
        ),
      };
    }
    return { ok: true, row: { rowId: draft.rowId, key: draft.key, output: draft.output } };
  }
  if (draft.outcome === undefined) {
    return {
      ok: false,
      refusal: datasetRefusal(
        'INVALID_ROW',
        path,
        `row \`${draft.rowId}\` states no outcome; a decision-table row declares its verdict`,
        { rowId: draft.rowId, rowKey: keyText(draft.key) },
      ),
    };
  }
  if (draft.outcome === 'PASS') {
    if (draft.output === undefined) {
      return {
        ok: false,
        refusal: datasetRefusal(
          'INVALID_ROW',
          `${path}.output`,
          `row \`${draft.rowId}\` decides PASS and states no output; a PASS row produces the result a hit returns`,
          { rowId: draft.rowId, rowKey: keyText(draft.key) },
        ),
      };
    }
    return {
      ok: true,
      row: { rowId: draft.rowId, key: draft.key, outcome: 'PASS', output: draft.output },
    };
  }
  return {
    ok: true,
    row: {
      rowId: draft.rowId,
      key: draft.key,
      outcome: draft.outcome,
      ...(draft.output === undefined ? {} : { output: draft.output }),
    },
  };
}

/**
 * The row another row already states this key with, under `UNIQUE`.
 *
 * A repeated key is legal under `FIRST` and `COLLECT`, which promise the first match and the
 * collected list respectively; `UNIQUE` promises at most one row, so the store refuses the edit
 * rather than picking the row a store happens to order first (`DATA-3.1.1`).
 */
function duplicateKey(
  document: KeyedTable,
  key: readonly ScalarWireValue[],
  exceptRowId: string,
): AuthoredRow | undefined {
  if (document.hitPolicy !== 'UNIQUE') return undefined;
  const text = keyText(key);
  return rowsOf(document).find((row) => row.rowId !== exceptRowId && keyText(row.key) === text);
}

function duplicateRefusal(
  document: KeyedTable,
  row: { readonly rowId: string; readonly key: readonly ScalarWireValue[] },
  other: AuthoredRow,
  path: string,
): DatasetApplyResult {
  return refuse(
    'DUPLICATE_KEY',
    `${path}.key`,
    `row \`${row.rowId}\` states key ${keyText(row.key)}, which row \`${other.rowId}\` already states; table \`${document.tableId}\` resolves \`UNIQUE\`, so at most one matching row is legal`,
    { rowId: row.rowId, rowKey: keyText(row.key) },
  );
}

/* ------------------------------------------------------------------------------------ *
 * The commands.
 * ------------------------------------------------------------------------------------ */

function addRow(
  document: AuthoredDatasetDocument,
  command: AddDatasetRowCommand,
): DatasetApplyResult {
  if (document.kind === 'set') return notKeyed(document, command.kind);
  const path = `$.rows[${String(document.rows.length)}]`;
  if (rowsOf(document).some((row) => row.rowId === command.row.rowId)) {
    return refuse(
      'DUPLICATE_ID',
      `${path}.rowId`,
      `row \`${command.row.rowId}\` is already declared; a row id identifies one row of its table, because provenance names a hit by it`,
      { rowId: command.row.rowId },
    );
  }
  const draft = draftFromSpec(document, command.row, path);
  if (!draft.ok) return draft;
  if (document.kind === 'lookup') {
    const checked = checkedRow(document, draft.row, path);
    if (!checked.ok) return checked;
    const other = duplicateKey(document, checked.row.key, checked.row.rowId);
    if (other !== undefined) return duplicateRefusal(document, checked.row, other, path);
    return applied({ ...document, rows: [...document.rows, checked.row] });
  }
  const checked = checkedRow(document, draft.row, path);
  if (!checked.ok) return checked;
  const other = duplicateKey(document, checked.row.key, checked.row.rowId);
  if (other !== undefined) return duplicateRefusal(document, checked.row, other, path);
  return applied({ ...document, rows: [...document.rows, checked.row] });
}

function replaceRow(
  document: AuthoredDatasetDocument,
  command: ReplaceDatasetRowCommand,
): DatasetApplyResult {
  if (document.kind === 'set') return notKeyed(document, command.kind);
  if (command.row.rowId !== command.rowId) {
    return refuse(
      'MALFORMED_COMMAND',
      '#.row.rowId',
      `the command names row \`${command.rowId}\` and the replacement states \`${command.row.rowId}\`; a replacement changes one row and never its identity`,
      { rowId: command.rowId },
    );
  }
  const index = rowsOf(document).findIndex((row) => row.rowId === command.rowId);
  const prior = rowsOf(document)[index];
  if (prior === undefined) {
    return refuse(
      'UNKNOWN_ROW',
      '$.rows',
      `table \`${document.tableId}\` holds no row \`${command.rowId}\`; name a row the table holds, or add it with \`addDatasetRow\``,
      { rowId: command.rowId },
    );
  }
  const path = `$.rows[${String(index)}]`;
  const draft = draftFromSpec(document, command.row, path);
  if (!draft.ok) return draft;
  if (document.kind === 'lookup') {
    const checked = checkedRow(document, draft.row, path);
    if (!checked.ok) return checked;
    const other = duplicateKey(document, checked.row.key, checked.row.rowId);
    if (other !== undefined) return duplicateRefusal(document, checked.row, other, path);
    return applied({
      ...document,
      rows: document.rows.map((row, at) => (at === index ? checked.row : row)),
    });
  }
  const checked = checkedRow(document, draft.row, path);
  if (!checked.ok) return checked;
  const other = duplicateKey(document, checked.row.key, checked.row.rowId);
  if (other !== undefined) return duplicateRefusal(document, checked.row, other, path);
  return applied({
    ...document,
    rows: document.rows.map((row, at) => (at === index ? checked.row : row)),
  });
}

function removeRow(
  document: AuthoredDatasetDocument,
  command: RemoveDatasetRowCommand,
): DatasetApplyResult {
  if (document.kind === 'set') return notKeyed(document, command.kind);
  const index = rowsOf(document).findIndex((row) => row.rowId === command.rowId);
  if (index < 0) {
    return refuse(
      'UNKNOWN_ROW',
      '$.rows',
      `table \`${document.tableId}\` holds no row \`${command.rowId}\``,
      { rowId: command.rowId },
    );
  }
  if (document.kind === 'lookup') {
    return applied({
      ...document,
      rows: document.rows.filter((_row, at) => at !== index),
    });
  }
  return applied({
    ...document,
    rows: document.rows.filter((_row, at) => at !== index),
  });
}

function setCell(
  document: AuthoredDatasetDocument,
  command: SetDatasetCellCommand,
): DatasetApplyResult {
  if (document.kind === 'set') return notKeyed(document, command.kind);
  const index = rowsOf(document).findIndex((row) => row.rowId === command.rowId);
  const prior = rowsOf(document)[index];
  if (prior === undefined) {
    return refuse(
      'UNKNOWN_ROW',
      '$.rows',
      `table \`${document.tableId}\` holds no row \`${command.rowId}\``,
      { rowId: command.rowId },
    );
  }
  const column = document.columns.find((declared) => declared.columnId === command.columnId);
  if (column === undefined) {
    return refuse(
      'UNKNOWN_COLUMN',
      '$.columns',
      `table \`${document.tableId}\` declares no column \`${command.columnId}\`; declare it with \`setDatasetColumns\` first`,
      { rowId: command.rowId, column: command.columnId },
    );
  }
  let draft = draftOfRow(prior);
  const path = `$.rows[${String(index)}]`;
  const read = readCell(command.input, column, `${path}.${column.columnId}`, {
    rowId: command.rowId,
    rowKey: keyText(draft.key),
    column: column.columnId,
  });
  if (!read.ok) return read;
  if (column.role === 'key') {
    const keyIndex = keyColumnsOf(document).findIndex(
      (declared) => declared.columnId === column.columnId,
    );
    if (keyIndex < 0) {
      return refuse(
        'INVALID_COLUMNS',
        '$.columns',
        `column \`${column.columnId}\` states the \`key\` role and no key position; the table's columns are not the ones its rows are addressed by`,
        { rowId: command.rowId, column: column.columnId },
      );
    }
    const key = [...draft.key];
    key[keyIndex] = read.value;
    draft = { ...draft, key };
  } else {
    if (draft.output === undefined) {
      return refuse(
        'INVALID_ROW',
        `${path}.output`,
        `row \`${command.rowId}\` declares no output; give it one with \`replaceDatasetRow\` before writing a cell of it`,
        { rowId: command.rowId, rowKey: keyText(draft.key), column: column.columnId },
      );
    }
    draft = { ...draft, output: { ...draft.output, [column.columnId]: read.value } };
  }
  if (document.kind === 'lookup') {
    const checked = checkedRow(document, draft, path);
    if (!checked.ok) return checked;
    const other = duplicateKey(document, checked.row.key, checked.row.rowId);
    if (other !== undefined) return duplicateRefusal(document, checked.row, other, path);
    return applied({
      ...document,
      rows: document.rows.map((row, at) => (at === index ? checked.row : row)),
    });
  }
  const checked = checkedRow(document, draft, path);
  if (!checked.ok) return checked;
  const other = duplicateKey(document, checked.row.key, checked.row.rowId);
  if (other !== undefined) return duplicateRefusal(document, checked.row, other, path);
  return applied({
    ...document,
    rows: document.rows.map((row, at) => (at === index ? checked.row : row)),
  });
}

/** Whether two column declarations address rows the same way, member for member and in order. */
function sameColumns(left: readonly DatasetColumn[], right: readonly DatasetColumn[]): boolean {
  return (
    left.length === right.length &&
    left.every((column, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        column.columnId === other.columnId &&
        column.primitive === other.primitive &&
        column.role === other.role
      );
    })
  );
}

function toDatasetColumn(spec: DatasetColumnSpec): DatasetColumn {
  return {
    columnId: spec.columnId,
    primitive: spec.primitive,
    role: spec.role,
    ...(spec.units === undefined ? {} : { units: spec.units }),
    ...(spec.scale === undefined ? {} : { scale: spec.scale }),
  };
}

function setColumns(
  document: AuthoredDatasetDocument,
  command: SetDatasetColumnsCommand,
): DatasetApplyResult {
  if (document.kind === 'set') return notKeyed(document, command.kind);
  const columns = command.columns.map(toDatasetColumn);
  if (!columns.some((column) => column.role === 'key')) {
    return refuse(
      'INVALID_COLUMNS',
      '$.columns',
      `table \`${document.tableId}\` is a \`${document.kind}\` and declares no \`key\` column; a keyed table declares at least one, because its rows are addressed by a composite key`,
    );
  }
  if (document.rows.length > 0 && !sameColumns(document.columns, columns)) {
    return refuse(
      'INVALID_COLUMNS',
      '$.columns',
      `table \`${document.tableId}\` holds ${String(document.rows.length)} rows addressed by its declared columns; remove them with \`removeDatasetRow\` before changing a column id, primitive, role or order`,
    );
  }
  if (document.kind === 'lookup') return applied({ ...document, columns });
  return applied({ ...document, columns });
}

function setValues(
  document: AuthoredDatasetDocument,
  command: SetDatasetValuesCommand,
): DatasetApplyResult {
  if (document.kind !== 'set') return notSet(document, command.kind);
  return applied({ ...document, values: command.values });
}

function setPolicy(
  document: AuthoredDatasetDocument,
  command: SetDatasetHitPolicyCommand,
): DatasetApplyResult {
  if (document.kind === 'set') return notKeyed(document, command.kind);
  const identity = identityOf(document);
  const binding = bindingOf(document);
  if (document.kind === 'lookup') {
    return applied({
      ...identity,
      ...binding,
      ...command.policy,
      kind: 'lookup',
      columns: document.columns,
      rows: document.rows,
    });
  }
  return applied({
    ...identity,
    ...binding,
    ...command.policy,
    kind: 'decision_table',
    columns: document.columns,
    rows: document.rows,
  });
}

function setRange(
  document: AuthoredDatasetDocument,
  command: SetDatasetEffectiveRangeCommand,
): DatasetApplyResult {
  if (document.binding !== 'data') {
    return refuse(
      'INVALID_TABLE',
      '$.binding',
      `table \`${document.tableId}\` binds to \`behavior\` and carries no effective range; a behavior table pins to the case, and only a \`data\` table versions by date`,
    );
  }
  const from = civilDay('effectiveFrom', command.effectiveFrom);
  const to = civilDay('effectiveTo', command.effectiveTo);
  if (from >= to) {
    return refuse(
      'INVALID_TABLE',
      '$.effectiveTo',
      `table \`${document.tableId}\` would state \`[${command.effectiveFrom}, ${command.effectiveTo})\`, which is empty; the range is half-open and its end is after its start`,
    );
  }
  const identity = identityOf(document);
  const binding: AuthoredDatasetBinding = {
    binding: 'data',
    effectiveFrom: command.effectiveFrom,
    effectiveTo: command.effectiveTo,
  };
  if (document.kind === 'set') {
    return applied({ ...identity, ...binding, kind: 'set', values: document.values });
  }
  if (document.kind === 'lookup') {
    return applied({
      ...identity,
      ...binding,
      ...policyOf(document),
      kind: 'lookup',
      columns: document.columns,
      rows: document.rows,
    });
  }
  return applied({
    ...identity,
    ...binding,
    ...policyOf(document),
    kind: 'decision_table',
    columns: document.columns,
    rows: document.rows,
  });
}

/** One civil date as the day number the half-open comparison reads. */
function civilDay(member: string, text: string): number {
  const date = parsePlainDate(text, member);
  return daysFromCivil(date.year, date.month, date.day);
}

/** Applies one validated dataset command to one table. */
export function applyDatasetCommand(
  document: AuthoredDatasetDocument,
  command: DatasetCommand,
): DatasetApplyResult {
  const result = applyDatasetCommandToTable(document, command);
  if (!result.ok || result.document === document) return result;
  // A command that restates the table builds a new tree with identical content. Return the table
  // it was handed so the store's no-edit guard sees one snapshot instead of committing an undo
  // step between two byte-identical tables; the walk stops at every shared subtree.
  return unchanged(result.document, document) ? applied(document) : result;
}

function applyDatasetCommandToTable(
  document: AuthoredDatasetDocument,
  command: DatasetCommand,
): DatasetApplyResult {
  const mismatch = wrongTable(document, command.tableId);
  if (mismatch !== undefined) return mismatch;
  switch (command.kind) {
    case 'addDatasetRow':
      return addRow(document, command);
    case 'replaceDatasetRow':
      return replaceRow(document, command);
    case 'removeDatasetRow':
      return removeRow(document, command);
    case 'setDatasetCell':
      return setCell(document, command);
    case 'setDatasetColumns':
      return setColumns(document, command);
    case 'setDatasetValues':
      return setValues(document, command);
    case 'setDatasetHitPolicy':
      return setPolicy(document, command);
    case 'setDatasetEffectiveRange':
      return setRange(document, command);
    default:
      return assertNever(command);
  }
}
