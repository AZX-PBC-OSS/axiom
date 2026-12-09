import type {
  CallNode,
  CompiledField,
  DatasetColumn,
  DatasetDeclaration,
  ExprNode,
  TableKind,
} from '@azx-pbc/axiom-runtime';
import { DATASET_SCALAR_PRIMITIVE_SET, isScalarPrimitive } from '@azx-pbc/axiom-runtime';
import { withArticle } from '../../article.js';
import { ExpressionCompileError } from '../diagnostics.js';
import { closestNames } from '../suggest.js';
import { boundedDiagnosticLabel } from '../values/code-points.js';
import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import { isPrimitive, primitiveType, typeName } from './types.js';

/** The dataset built-ins: membership, lookup and decision tables. */
export type DatasetOperator = 'in_set' | 'lookup' | 'decide_keys';

/**
 * The domains a set can hold, `spec/metaschema/dataset.v1.json` `$defs/scalarPrimitive`.
 *
 * A `decimal`, `date` or `instant` is a string on the wire, so its declared domain is allowed
 * even though the wire scalar union names no member for it; `media_ref`, `signature_ref`,
 * `duration`, `record`, `array` and `null` are not. The runtime's registry is the only list —
 * the same one the installer and the CSV reader read — so a primitive the metaschema admits is
 * a primitive the checker admits, and no alias restates it here.
 */

export function datasetType(
  ctx: CheckContext,
  op: DatasetOperator,
  node: CallNode,
  operands: Operands,
): StaticType {
  switch (op) {
    case 'in_set': {
      const table = datasetTable(ctx, op, operands.nodeAt(0), 'set');
      // A set holds dataset scalars (`dataset.v1.jsonscalar`), so a
      // record or a list can never be a member: refusing it here is the typing rule's
      // `table, T -> boolean`, and it keeps a key the report cannot
      // express out of the artifact in the first place.
      const valueType = ctx.check(operands.nodeAt(1));
      if (
        valueType.kind !== 'primitive' ||
        !isScalarPrimitive(valueType.primitive) ||
        !DATASET_SCALAR_PRIMITIVE_SET.has(valueType.primitive)
      ) {
        throw ctx.mismatch(
          operands.nodeAt(1),
          `\`in_set\` tests one dataset scalar against \`${table.tableId}\`, but this operand is ${typeName(valueType)}`,
        );
      }
      // A set carries no date of its own; an explicit one overrides the host's record date
      // for this call, and with neither a data-bound set stays stale.
      asOfType(ctx, table, node, 'optional');
      return primitiveType('boolean');
    }
    case 'lookup': {
      const table = datasetTable(ctx, op, operands.nodeAt(0), 'lookup');
      keyTypes(ctx, table, operands.nodeAt(1), op);
      asOfType(ctx, table, node, 'required');
      return datasetResultType(table);
    }
    case 'decide_keys': {
      const table = datasetTable(ctx, op, operands.nodeAt(0), 'decision_table');
      keyTypes(ctx, table, operands.nodeAt(1), op);
      asOfType(ctx, table, node, 'required');
      return datasetResultType(table);
    }
  }
}

/**
 * The declaration a dataset built-in names: the first argument is a table
 * identifier rather than a read, so it resolves against the declared datasets and never
 * against a field of that name.
 */
function datasetTable(
  ctx: CheckContext,
  op: string,
  arg: ExprNode,
  expected: TableKind,
): DatasetDeclaration {
  if (arg.kind !== 'path' || arg.path.includes('.')) {
    throw ctx.mismatch(
      arg,
      `\`${op}\` requires a declared table name as its first argument; name it`,
    );
  }
  const table = ctx.datasets.get(arg.path);
  if (table === undefined) {
    throw new ExpressionCompileError(
      'TABLE_NOT_DECLARED',
      ctx.offsetOf(arg),
      `\`${op}\` names table \`${boundedDiagnosticLabel(arg.path)}\`, which the artifact does not declare; declare it in \`datasets\`, or correct the table id`,
      closestNames(arg.path, [...ctx.datasets.keys()]),
    );
  }
  if (table.kind !== expected) {
    throw ctx.mismatch(
      arg,
      `\`${op}\` requires a ${expected} table, but \`${table.tableId}\` is a ${table.kind}`,
    );
  }
  return table;
}

/**
 * The `asOf` argument: a date when the call names one, forbidden for a
 * `behavior` table, which pins to the case. A `data` table resolves against a date, so a
 * `lookup` or `decide_keys` must name one; an `in_set` may leave it to the host's record date,
 * which is the one call form whose date the environment may supply.
 */
function asOfType(
  ctx: CheckContext,
  table: DatasetDeclaration,
  node: CallNode,
  requirement: 'required' | 'optional',
): void {
  const argument = node.args[2];
  if (table.binding === 'behavior') {
    if (argument !== undefined) {
      throw ctx.mismatch(
        argument,
        `\`${table.tableId}\` is behavior-bound; remove the as-of date, because the table pins to the case`,
      );
    }
    return;
  }
  if (argument === undefined) {
    if (requirement === 'optional') return;
    throw ctx.mismatch(node, `\`${table.tableId}\` is data-bound; supply the as-of record date`);
  }
  const type = ctx.check(argument);
  if (!isPrimitive(type, 'date')) {
    throw ctx.mismatch(argument, `an as-of argument must be a date, got ${typeName(type)}`);
  }
}

/**
 * The key vector of `lookup(table, keys)` and `decide_keys(table, keys)`:
 * one key value per key column, in declaration order.
 * A list literal is checked column by column; a computed list is checked when it resolves,
 * because its members carry no declaration here.
 */
function keyTypes(ctx: CheckContext, table: DatasetDeclaration, node: ExprNode, op: string): void {
  const keyColumns = columnsOf(table, 'key');
  if (node.kind === 'list') {
    if (node.items.length !== keyColumns.length) {
      throw ctx.mismatch(
        node,
        `\`${table.tableId}\` takes ${String(keyColumns.length)} key value${keyColumns.length === 1 ? '' : 's'}, found ${String(node.items.length)}`,
      );
    }
    node.items.forEach((item, index) => {
      const column = keyColumns[index];
      if (column === undefined) return;
      const type = ctx.check(item);
      if (!isPrimitive(type, column.primitive)) {
        throw ctx.mismatch(
          item,
          `key column \`${column.columnId}\` of \`${table.tableId}\` is ${withArticle(column.primitive)}, not ${typeName(type)}`,
        );
      }
    });
    return;
  }
  const type = ctx.check(node);
  if (type.kind !== 'list') {
    throw ctx.mismatch(node, `\`${op}\` requires a list of key values, got ${typeName(type)}`);
  }
  // A composite key is a list of canonical scalars; a record or a nested
  // list can never equal a key entry, so it is refused rather than resolved as a miss.
  if (type.element !== undefined && type.element.kind !== 'primitive') {
    throw ctx.mismatch(node, `\`${op}\` key values are scalars, not ${typeName(type.element)}`);
  }
}

/** The record a hit returns, or the ordered list a `COLLECT` hit returns. */
function datasetResultType(table: DatasetDeclaration): StaticType {
  const fields: readonly CompiledField[] = columnsOf(table, 'output').map((column) => ({
    fieldId: column.columnId,
    primitive: column.primitive,
  }));
  const record: StaticType = { kind: 'record', fields, open: false };
  return table.hitPolicy === 'COLLECT' ? { kind: 'list', element: record, open: false } : record;
}

/** The declared columns of one role, in declaration order. */
function columnsOf(
  table: DatasetDeclaration,
  role: DatasetColumn['role'],
): readonly DatasetColumn[] {
  return (table.columns ?? []).filter((column) => column.role === role);
}
