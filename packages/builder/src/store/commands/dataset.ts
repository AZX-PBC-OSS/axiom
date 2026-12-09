import {
  AxiomError,
  assertNever,
  IDENTIFIER_PATTERN,
  parsePlainDate,
  toMoneyValue,
} from '@azx-pbc/axiom-runtime';
import type {
  DatasetColumn,
  MoneyValue,
  QuantityValue,
  ScalarWireValue,
} from '@azx-pbc/axiom-runtime';
import type { AuthoredHitPolicy } from '../../schema/dataset.js';
import {
  DATASET_COLUMN_ROLES,
  DATASET_HIT_POLICIES,
  DATASET_OUTCOMES,
  DATASET_PRIMITIVES,
  isQuantityValue,
} from '../../schema/dataset.js';
import { authoringRefusal } from '../refusals.js';
import type { AuthoringRefusal } from '../refusals.js';
import type { ParseDraft } from './readers.js';
import {
  draft,
  fail,
  hasDefinedOwn,
  onlyMembers,
  readBoolean,
  readChoice,
  readIdentifier,
  readInteger,
  readOptionalInteger,
  readRecord,
  readText,
  readUnitList,
  describe,
} from './readers.js';
import { DATASET_COMMAND_KINDS } from './shapes.js';
import type { DatasetCellInput, DatasetCommand, DatasetRowSpec } from './shapes.js';

/**
 * Narrowing a dataset command, and the readers its members state.
 *
 * One door, as for the schema union: a host hands `parseDatasetCommand` what a form state or a
 * stored command holds, and it answers a total command or the first reason the value is not one.
 * Nothing downstream re-validates, so a malformed cell cannot reach a table.
 */

/** The result of narrowing untrusted input into a dataset command. */
export type DatasetCommandParse =
  | { readonly ok: true; readonly command: DatasetCommand }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function finish(draftIn: ParseDraft, command: DatasetCommand | undefined): DatasetCommandParse {
  if (draftIn.refusal !== undefined) return { ok: false, refusal: draftIn.refusal };
  if (command === undefined) {
    throw new Error('a dataset command parse produced neither a command nor a refusal');
  }
  return { ok: true, command };
}

/** One civil date a command states, as the calendar reads it. */
function readDatasetDate(draftIn: ParseDraft, value: unknown, path: string): string | undefined {
  if (typeof value !== 'string') {
    return fail(draftIn, path, `a civil date is text; received ${describe(value)}`);
  }
  try {
    parsePlainDate(value, path);
    return value;
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return fail(draftIn, path, cause.message);
  }
}

/** One money cell, read by the runtime's own money reader so the domain has one authority. */
function readMoneyValue(draftIn: ParseDraft, value: unknown, path: string): MoneyValue | undefined {
  try {
    return toMoneyValue(value, path);
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return fail(draftIn, path, cause.message);
  }
}

/** One quantity cell, read from the pair the metaschema's `quantity` states. */
function readQuantityValue(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): QuantityValue | undefined {
  if (isQuantityValue(value)) return value;
  return fail(
    draftIn,
    path,
    'a quantity cell is `{ value, unit }`: canonical decimal text and a lower-case unit code, with no other member',
  );
}

/** One money object or quantity pair, read as the scalar the metaschema states. */
function readObjectScalar(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): MoneyValue | QuantityValue | undefined {
  try {
    return toMoneyValue(value, path);
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
  }
  if (isQuantityValue(value)) return value;
  return fail(
    draftIn,
    path,
    'a dataset object cell is money (`minor`, `currency`, `scale`) or a quantity (`value`, `unit`); a record or a list is not a value a table holds',
  );
}

/**
 * One dataset scalar, as a set's membership value or a row's cell is stated.
 *
 * The metaschema's `scalar` is the domain: text, a boolean, a canonical integer, a money object or
 * a measured quantity. A `null`, a list and an arbitrary record are not values a table holds, so
 * they are refused here rather than by the compiler the store would have to compile a known-bad
 * document to reach.
 */
function readScalarValue(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): ScalarWireValue | undefined {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && !Object.is(value, -0)) return value;
    return fail(draftIn, path, `a whole-number cell is a safe integer; received ${String(value)}`);
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return readObjectScalar(draftIn, value, path);
  }
  return fail(
    draftIn,
    path,
    'a dataset scalar is text, a boolean, a whole number, a money object or a quantity; a list, an arbitrary record and `null` are not values a table holds',
  );
}

/** One typed cell: the primitive it is stated for, and the canonical value of that primitive. */
function readCellInput(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): DatasetCellInput | undefined {
  const input = readRecord(draftIn, value, path, 'a cell');
  if (input === undefined) return undefined;
  onlyMembers(draftIn, input, ['kind', 'value'], path);
  const kind = readChoice(draftIn, input, 'kind', path, DATASET_PRIMITIVES);
  if (kind === undefined) return undefined;
  const at = `${path}.value`;
  switch (kind) {
    case 'string':
    case 'decimal':
    case 'date':
    case 'instant': {
      const text = readText(draftIn, input, 'value', path);
      return text === undefined ? undefined : { kind, value: text };
    }
    case 'boolean': {
      const flag = readBoolean(draftIn, input, 'value', path);
      return flag === undefined ? undefined : { kind, value: flag };
    }
    case 'integer': {
      const integer = readInteger(draftIn, input, 'value', path);
      return integer === undefined ? undefined : { kind, value: integer };
    }
    case 'money': {
      const money = readMoneyValue(draftIn, input['value'], at);
      return money === undefined ? undefined : { kind, value: money };
    }
    case 'quantity': {
      const quantity = readQuantityValue(draftIn, input['value'], at);
      return quantity === undefined ? undefined : { kind, value: quantity };
    }
    default:
      // Every `DatasetColumn['primitive']` has a cell kind, so a new one fails here rather than
      // reaching a table as a value the store cannot read.
      return assertNever(kind);
  }
}

/** One cell per key column, in declaration order. */
function readKeyCells(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): readonly DatasetCellInput[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(
      draftIn,
      path,
      'a row states its key as one cell per key column, in declaration order',
    );
  }
  const cells: DatasetCellInput[] = [];
  for (const [index, entry] of value.entries()) {
    const cell = readCellInput(draftIn, entry, `${path}[${String(index)}]`);
    if (cell === undefined) return undefined;
    cells.push(cell);
  }
  return cells;
}

/** One row's output record: the cells keyed by each output column's `columnId`. */
function readOutputCells(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): Readonly<Record<string, DatasetCellInput>> | undefined {
  const output = readRecord(draftIn, value, path, 'a row output');
  if (output === undefined) return undefined;
  const members: [string, DatasetCellInput][] = [];
  for (const [name, entry] of Object.entries(output)) {
    if (!IDENTIFIER_PATTERN.test(name)) {
      return fail(
        draftIn,
        `${path}.${name}`,
        `\`${name}\` is not a column id; an output member is named by an output column's \`columnId\``,
      );
    }
    const cell = readCellInput(draftIn, entry, `${path}.${name}`);
    if (cell === undefined) return undefined;
    members.push([name, cell]);
  }
  // Define own properties rather than assigning them, so a `__proto__` member stays data.
  return Object.fromEntries(members);
}

/** One row a command adds or replaces. */
function readRowSpec(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): DatasetRowSpec | undefined {
  const row = readRecord(draftIn, value, path, 'a row');
  if (row === undefined) return undefined;
  onlyMembers(draftIn, row, ['rowId', 'key', 'outcome', 'output'], path);
  const rowId = readIdentifier(draftIn, row, 'rowId', path);
  const key = readKeyCells(draftIn, row['key'], `${path}.key`);
  const outcome = hasDefinedOwn(row, 'outcome')
    ? readChoice(draftIn, row, 'outcome', path, DATASET_OUTCOMES)
    : undefined;
  const output = hasDefinedOwn(row, 'output')
    ? readOutputCells(draftIn, row['output'], `${path}.output`)
    : undefined;
  if (rowId === undefined || key === undefined) return undefined;
  if (outcome === undefined && hasDefinedOwn(row, 'outcome')) return undefined;
  if (output === undefined && hasDefinedOwn(row, 'output')) return undefined;
  return {
    rowId,
    key,
    ...(outcome === undefined ? {} : { outcome }),
    ...(output === undefined ? {} : { output }),
  };
}

/** One declared column, `DATA-1.2.2`. */
function readColumn(draftIn: ParseDraft, value: unknown, path: string): DatasetColumn | undefined {
  const column = readRecord(draftIn, value, path, 'a column');
  if (column === undefined) return undefined;
  onlyMembers(draftIn, column, ['columnId', 'primitive', 'role', 'units', 'scale'], path);
  const columnId = readIdentifier(draftIn, column, 'columnId', path);
  const primitive = readChoice(draftIn, column, 'primitive', path, DATASET_PRIMITIVES);
  const role = readChoice(draftIn, column, 'role', path, DATASET_COLUMN_ROLES);
  // A quantity column declares the unit domain and fractional scale its cells must satisfy
  // (`MODEL-2.1.21`, `DATA-1.2.2`). Both are members of that declaration only: a column of any
  // other primitive has no unit domain to state and no digits whose scale it could name.
  const units = hasDefinedOwn(column, 'units')
    ? readUnitList(draftIn, column['units'], `${path}.units`, '`units`')
    : undefined;
  const scale = readOptionalInteger(draftIn, column, 'scale', path);
  if (primitive !== undefined && primitive !== 'quantity') {
    if (units !== undefined) {
      fail(draftIn, `${path}.units`, 'only a `quantity` column states its unit domain');
    }
    if (scale !== undefined) {
      fail(draftIn, `${path}.scale`, 'only a `quantity` column states a scale');
    }
  }
  if (scale !== undefined && (scale < 0 || scale > 6)) {
    fail(
      draftIn,
      `${path}.scale`,
      'a quantity scale is between 0 and 6 fractional digits; a money value carries its own',
    );
  }
  if (columnId === undefined || primitive === undefined || role === undefined) return undefined;
  return {
    columnId,
    primitive,
    role,
    ...(units === undefined ? {} : { units }),
    ...(scale === undefined ? {} : { scale }),
  };
}

/** A table's declared columns: at least one, each id once. */
function readColumns(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): readonly DatasetColumn[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(draftIn, path, 'a keyed table declares at least one column');
  }
  const columns: DatasetColumn[] = [];
  for (const [index, entry] of value.entries()) {
    const at = `${path}[${String(index)}]`;
    const column = readColumn(draftIn, entry, at);
    if (column === undefined) return undefined;
    if (columns.some((declared) => declared.columnId === column.columnId)) {
      return fail(
        draftIn,
        `${at}.columnId`,
        `\`${column.columnId}\` is declared twice; a column id identifies one column in its table`,
      );
    }
    columns.push(column);
  }
  return columns;
}

/** A set table's membership domain: at least one scalar. */
function readValues(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): readonly ScalarWireValue[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(draftIn, path, 'a `set` table states at least one membership value');
  }
  const values: ScalarWireValue[] = [];
  for (const [index, entry] of value.entries()) {
    const scalar = readScalarValue(draftIn, entry, `${path}[${String(index)}]`);
    if (scalar === undefined) return undefined;
    values.push(scalar);
  }
  return values;
}

/** A keyed table's hit policy, and the cap `COLLECT` states. */
function readPolicy(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): AuthoredHitPolicy | undefined {
  const policy = readRecord(draftIn, value, path, 'a hit policy');
  if (policy === undefined) return undefined;
  onlyMembers(draftIn, policy, ['hitPolicy', 'collectLimit'], path);
  const hitPolicy = readChoice(draftIn, policy, 'hitPolicy', path, DATASET_HIT_POLICIES);
  if (hitPolicy === undefined) return undefined;
  if (hitPolicy !== 'COLLECT') {
    if (hasDefinedOwn(policy, 'collectLimit')) {
      return fail(
        draftIn,
        `${path}.collectLimit`,
        `\`${hitPolicy}\` resolves one row, so it states no \`collectLimit\`; only \`COLLECT\` states a cap`,
      );
    }
    return { hitPolicy };
  }
  const collectLimit = readInteger(draftIn, policy, 'collectLimit', path);
  if (collectLimit === undefined) {
    return fail(
      draftIn,
      `${path}.collectLimit`,
      'a `COLLECT` policy states the cap on returned rows',
    );
  }
  if (collectLimit < 1 || collectLimit > 1000) {
    return fail(
      draftIn,
      `${path}.collectLimit`,
      `\`collectLimit\` is ${String(collectLimit)}; the contract bounds a collection to 1–1000 rows`,
    );
  }
  return { hitPolicy, collectLimit };
}

/**
 * Narrows untrusted input into a dataset command, or states the first reason it is not one.
 *
 * The kind is read first because it decides the members; every other member is then read through
 * the same readers the schema commands use, so an identifier, a whole number and a text are one
 * vocabulary across both documents.
 */
export function parseDatasetCommand(value: unknown): DatasetCommandParse {
  const draftIn = draft();
  const command = readRecord(draftIn, value, '#', 'a dataset command');
  if (command === undefined) return finish(draftIn, undefined);
  const kind = readText(draftIn, command, 'kind', '#');
  if (kind === undefined) return finish(draftIn, undefined);
  switch (kind) {
    case 'addDatasetRow': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'row'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const row = readRowSpec(draftIn, command['row'], '#.row');
      if (tableId === undefined || row === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, tableId, row });
    }
    case 'replaceDatasetRow': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'rowId', 'row'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const rowId = readIdentifier(draftIn, command, 'rowId', '#');
      const row = readRowSpec(draftIn, command['row'], '#.row');
      if (tableId === undefined || rowId === undefined || row === undefined) {
        return finish(draftIn, undefined);
      }
      return finish(draftIn, { kind, tableId, rowId, row });
    }
    case 'removeDatasetRow': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'rowId'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const rowId = readIdentifier(draftIn, command, 'rowId', '#');
      if (tableId === undefined || rowId === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, tableId, rowId });
    }
    case 'setDatasetCell': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'rowId', 'columnId', 'input'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const rowId = readIdentifier(draftIn, command, 'rowId', '#');
      const columnId = readIdentifier(draftIn, command, 'columnId', '#');
      const input = readCellInput(draftIn, command['input'], '#.input');
      if (tableId === undefined || rowId === undefined || columnId === undefined) {
        return finish(draftIn, undefined);
      }
      if (input === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, tableId, rowId, columnId, input });
    }
    case 'setDatasetColumns': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'columns'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const columns = readColumns(draftIn, command['columns'], '#.columns');
      if (tableId === undefined || columns === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, tableId, columns });
    }
    case 'setDatasetValues': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'values'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const values = readValues(draftIn, command['values'], '#.values');
      if (tableId === undefined || values === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, tableId, values });
    }
    case 'setDatasetHitPolicy': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'policy'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const policy = readPolicy(draftIn, command['policy'], '#.policy');
      if (tableId === undefined || policy === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, tableId, policy });
    }
    case 'setDatasetEffectiveRange': {
      onlyMembers(draftIn, command, ['kind', 'tableId', 'effectiveFrom', 'effectiveTo'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      const effectiveFrom = readDatasetDate(draftIn, command['effectiveFrom'], '#.effectiveFrom');
      const effectiveTo = readDatasetDate(draftIn, command['effectiveTo'], '#.effectiveTo');
      if (tableId === undefined || effectiveFrom === undefined || effectiveTo === undefined) {
        return finish(draftIn, undefined);
      }
      return finish(draftIn, { kind, tableId, effectiveFrom, effectiveTo });
    }
    default:
      return {
        ok: false,
        refusal: authoringRefusal(
          'MALFORMED_COMMAND',
          '#',
          `\`kind\` is \`${kind}\`; the dataset commands are ${DATASET_COMMAND_KINDS.join(', ')}`,
        ),
      };
  }
}
