import { AxiomError } from '../../model/errors.js';
import type {
  ExprNode,
  LiteralDomain,
  LookupPort,
  LookupResolution,
  LookupRow,
  ScalarWireValue,
  SetResolution,
  Undetermined,
  WireRecord,
} from '../../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../../model/types.js';
import { isScalarWireValue, isWireArray } from '../../model/values.js';
import type { LookupHost } from './host.js';
import { foldUndetermined } from './operands.js';
import { valueOf } from './value.js';
import type { Evaluated } from './value.js';

/** The dataset built-ins that answer from a store rather than the record. */
type DatasetOperator = 'in_set' | 'lookup' | 'decide_keys';

/**
 * The declared domain of each output member of one table, as the store states them.
 *
 * A table read hands back canonical wire values: the store's `output` record carries no
 * declaration, so `"200"` is indistinguishable from a string the author meant as text. The
 * store that resolved the table is the one place that knows its columns, and `LookupHost`
 * carries that statement into the expression. A host with no columns capability leaves the
 * members domainless, which the strict comparator and the domain-driven aggregates then
 * answer as undecided rather than comparing a spelling.
 */
function outputMemberDomains(
  context: DatasetContext,
  tableId: string,
): Readonly<Record<string, LiteralDomain>> | undefined {
  const columns = context.lookups.columnsOf?.(tableId);
  if (columns === undefined) return undefined;
  const domains: Record<string, LiteralDomain> = {};
  for (const column of columns) {
    if (column.role !== 'output') continue;
    domains[column.columnId] = column.primitive;
  }
  return Object.keys(domains).length === 0 ? undefined : domains;
}

/** The evaluator operations the dataset built-ins need. */
export interface DatasetContext {
  evaluate(node: ExprNode): Evaluated;
  /**
   * The position of every stream a quoted value can arrive through: the reader's taint log and
   * the binder reads built before it.
   */
  quoteMark(): QuoteMark;
  /** Whether a read since `mark` named a value a payload may not quote. */
  quotedSince(mark: QuoteMark): boolean;
  readonly lookups: LookupHost;
  recordResolution(resolution: SetResolution | LookupResolution): void;
}

/**
 * One position in the two disclosure streams, taken together.
 *
 * A dataset operand becomes `lookups[].key`, `keys` or `asOf` in a sealed report, so it asks the
 * quoting question about both: a declared path taints the reader's log, and a member a binder
 * scope bound before this window opened taints the binder's counter. One mark covers both so a
 * caller cannot measure one window against the other's stream.
 */
export interface QuoteMark {
  readonly reader: number;
  readonly binder: number;
}

/** The output record a decided row returns: a `PASS` row always carries one. */
function rowOutput(row: LookupRow, tableId: string): WireRecord {
  if (row.output === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `table ${tableId} row ${row.rowId} produced a hit with no output`,
      tableId,
    );
  }
  return row.output;
}

/**
 * `in_set(table, v, asOf?)`, `lookup(table, keys, asOf?)` and
 * `decide_keys(table, keys, asOf?)`, `spec/semantics/expr-v1.md` section 15 and
 * `spec/semantics/datasets-v1.md` section 4.
 *
 * The first argument is a table name rather than a read, so it is never evaluated as a
 * path. The other operands are evaluated first, so an expression the engine cannot decide
 * still reports its own cause; only then does a table the store does not hold answer as a
 * required version that is missing — `UNKNOWN` with `STALE_DATA`, never an empty answer
 * Every resolution records the provenance a report keeps, hit or miss
 * ().
 */
export function datasetCall(
  context: DatasetContext,
  op: DatasetOperator,
  args: readonly ExprNode[],
): Evaluated {
  const tableId = tableName(op, args[0]);
  const port = context.lookups.port;
  switch (op) {
    case 'in_set':
      return setMembership(context, port, tableId, args[1], args[2]);
    case 'lookup':
      return lookupKeys(context, port, tableId, args[1], args[2]);
    case 'decide_keys':
      return decideKeyVector(context, port, tableId, args[1], args[2]);
  }
}

/**
 * A table the call cannot resolve: `UNKNOWN` plus `STALE_DATA`, never an empty answer, with
 * the same stale provenance a store that holds no such table would record.
 */
function missingTable(context: DatasetContext, tableId: string): Evaluated {
  context.lookups.recordStaleData(tableId, 'missing_table');
  context.recordResolution({ outcome: 'STALE', tableId, reason: 'missing_table' });
  return valueOf(UNKNOWN);
}

/** The table a dataset built-in names. */
function tableName(op: string, node: ExprNode | undefined): string {
  if (node === undefined || node.kind !== 'path') {
    throw new AxiomError('ENGINE_ERROR', `${op} requires a table name as its first argument`);
  }
  return node.path;
}

function setMembership(
  context: DatasetContext,
  port: LookupPort | undefined,
  tableId: string,
  valueNode: ExprNode | undefined,
  asOfNode: ExprNode | undefined,
): Evaluated {
  if (valueNode === undefined) throw new AxiomError('ENGINE_ERROR', 'in_set takes two operands');
  const valueMark = context.quoteMark();
  const operand = context.evaluate(valueNode);
  // The membership value becomes `lookups[].key`, so a value the report must withhold — hidden
  // and excluded, refused by access, or a `write_only` value this session wrote — is not a key it
  // can state: the question goes undecided and no provenance is recorded.
  if (context.quotedSince(valueMark)) return valueOf(UNKNOWN);
  if (operand.kind === 'absent') return valueOf(UNKNOWN);
  if (isUndetermined(operand.value)) return operand;
  // A table the store cannot reach is `STALE_DATA` whichever shape the operand has: the
  // record could not be checked against it, and that outranks a shape complaint. An operand
  // the engine cannot decide was settled above, and a broken one threw before this point.
  if (port === undefined) return missingTable(context, tableId);
  // A set holds dataset scalars, so an empty or structured value is not a
  // member and is not the empty answer either: it is an operand the membership question
  // cannot be asked of, and asking would record a key the report contract
  // does not admit.
  if (!isScalarWireValue(operand.value)) return valueOf(UNKNOWN);
  const asOf = asOfValue(context, asOfNode);
  if (asOf.kind === 'undetermined') return asOf.value;
  // An explicit `asOf` overrides the host's record date for this call; with neither, a
  // data-bound set is stale and a behavior-bound one answers regardless.
  const resolution = port.contains(
    tableId,
    operand.value,
    asOf.value ?? context.lookups.recordDate,
  );
  context.recordResolution(resolution);
  switch (resolution.outcome) {
    case 'MEMBER':
      return valueOf(true, 'boolean');
    case 'ABSENT':
      return valueOf(false, 'boolean');
    case 'STALE':
      context.lookups.recordStaleData(tableId, resolution.reason);
      return valueOf(UNKNOWN);
  }
}

function decideKeyVector(
  context: DatasetContext,
  port: LookupPort | undefined,
  tableId: string,
  keysNode: ExprNode | undefined,
  asOfNode: ExprNode | undefined,
): Evaluated {
  const keys = keyValues(context, keysNode);
  if (keys.kind === 'undetermined') return keys.value;
  const asOf = asOfValue(context, asOfNode);
  if (asOf.kind === 'undetermined') return asOf.value;
  if (port === undefined) return missingTable(context, tableId);
  return datasetResult(context, port.decideKeys(tableId, keys.values, asOf.value), tableId);
}

function lookupKeys(
  context: DatasetContext,
  port: LookupPort | undefined,
  tableId: string,
  keysNode: ExprNode | undefined,
  asOfNode: ExprNode | undefined,
): Evaluated {
  const keys = keyValues(context, keysNode);
  if (keys.kind === 'undetermined') return keys.value;
  const asOf = asOfValue(context, asOfNode);
  if (asOf.kind === 'undetermined') return asOf.value;
  if (port === undefined) return missingTable(context, tableId);
  return datasetResult(context, port.resolve(tableId, keys.values, asOf.value), tableId);
}

/**
 * The composite key a `lookup` resolves with: one value per key column, in
 * declaration order. A member this device cannot read makes the result undetermined, with
 * `UNKNOWN` beating `DEFERRED`, because a key it does not hold could
 * still match.
 */
function keyValues(
  context: DatasetContext,
  node: ExprNode | undefined,
):
  | { readonly kind: 'values'; readonly values: readonly ScalarWireValue[] }
  | {
      readonly kind: 'undetermined';
      readonly value: Evaluated;
    } {
  if (node === undefined) throw new AxiomError('ENGINE_ERROR', 'lookup requires a key list');
  if (node.kind === 'list') {
    const values: ScalarWireValue[] = [];
    let undetermined: Undetermined | undefined;
    for (const item of node.items) {
      const mark = context.quoteMark();
      const evaluated = context.evaluate(item);
      // A key member the report must withhold is a key it cannot state: the lookup is
      // undecided and records no provenance, rather than resolving on a withheld value.
      if (context.quotedSince(mark)) {
        undetermined = foldUndetermined(undetermined, UNKNOWN);
        continue;
      }
      // A key member this device does not hold — absent, empty or undetermined — could
      // still match a row, so the lookup is undecided rather than a miss
      //
      if (evaluated.kind === 'absent') {
        undetermined = foldUndetermined(undetermined, UNKNOWN);
        continue;
      }
      if (isUndetermined(evaluated.value)) {
        undetermined = foldUndetermined(undetermined, evaluated.value);
        continue;
      }
      // A key is a dataset scalar: no column holds a record, a list or
      // the empty value, so one of them cannot decide the query either way.
      if (!isScalarWireValue(evaluated.value)) {
        undetermined = foldUndetermined(undetermined, UNKNOWN);
        continue;
      }
      values.push(evaluated.value);
    }
    return undetermined === undefined
      ? { kind: 'values', values }
      : { kind: 'undetermined', value: valueOf(undetermined) };
  }
  const mark = context.quoteMark();
  const evaluated = context.evaluate(node);
  if (context.quotedSince(mark)) {
    return { kind: 'undetermined', value: valueOf(UNKNOWN) };
  }
  if (evaluated.kind === 'absent') {
    return { kind: 'undetermined', value: valueOf(UNKNOWN) };
  }
  if (isUndetermined(evaluated.value)) return { kind: 'undetermined', value: evaluated };
  if (!isWireArray(evaluated.value)) {
    throw new AxiomError('ENGINE_ERROR', 'lookup requires a list of key values');
  }
  const keys: ScalarWireValue[] = [];
  for (const key of evaluated.value) {
    if (!isScalarWireValue(key)) return { kind: 'undetermined', value: valueOf(UNKNOWN) };
    keys.push(key);
  }
  return { kind: 'values', values: keys };
}

/**
 * The record date a `data`-bound table resolves against.
 *
 * It is read from the expression and never from a clock, and a behavior-bound table is
 * refused by the store when one is supplied.
 */
function asOfValue(
  context: DatasetContext,
  node: ExprNode | undefined,
):
  | { readonly kind: 'values'; readonly value: string | undefined }
  | {
      readonly kind: 'undetermined';
      readonly value: Evaluated;
    } {
  if (node === undefined) return { kind: 'values', value: undefined };
  const mark = context.quoteMark();
  const evaluated = context.evaluate(node);
  // An as-of date travels in the provenance, so a withheld value for it makes the call
  // undecided rather than quoting what the report must withhold.
  if (context.quotedSince(mark)) {
    return { kind: 'undetermined', value: valueOf(UNKNOWN) };
  }
  if (evaluated.kind === 'absent' || evaluated.value === null) {
    return { kind: 'undetermined', value: valueOf(UNKNOWN) };
  }
  if (isUndetermined(evaluated.value)) return { kind: 'undetermined', value: evaluated };
  if (typeof evaluated.value !== 'string') {
    throw new AxiomError('ENGINE_ERROR', 'an as-of value must be a date');
  }
  return { kind: 'values', value: evaluated.value };
}

/** One resolution as the value the expression sees. */
function datasetResult(
  context: DatasetContext,
  resolution: LookupResolution,
  tableId: string,
): Evaluated {
  // Every resolution that reached a table records where it resolved, hit or miss
  // (), so a report reproduces the question as well as the
  // answer.
  context.recordResolution(resolution);
  switch (resolution.outcome) {
    case 'HIT': {
      // The table's declared output columns travel beside the values the store handed back,
      // so a member read through a comprehension is the decimal the column declares.
      const memberDomains = outputMemberDomains(context, tableId);
      // The output record is closed by the table's columns: its members are known even where a
      // store implements no `columns` capability, because the row itself states them. Attaching
      // the ordered names is what lets `keys`/`values` read a dataset row deterministically
      // instead of inferring a type from whatever a store chose to emit in one call.
      const closedMembers = memberDomains === undefined ? undefined : Object.keys(memberDomains);
      if (resolution.hitPolicy === 'COLLECT') {
        const outputs = resolution.rows.map((row) => rowOutput(row, tableId));
        const list = valueOf(outputs);
        return {
          ...list,
          ...(memberDomains === undefined
            ? {}
            : { elementMemberDomains: outputs.map(() => memberDomains) }),
          ...(closedMembers === undefined
            ? { elementClosedMembers: outputs.map((output) => Object.keys(output)) }
            : { elementClosedMembers: outputs.map(() => closedMembers) }),
        };
      }
      const [row, ...rest] = resolution.rows;
      if (row === undefined) {
        throw new AxiomError('ENGINE_ERROR', `table ${tableId} hit with no row`, tableId);
      }
      // One key resolves one row under `UNIQUE` and `FIRST`: a resolution that hands back two
      // is a table the policy cannot honour, and answering the first would let a store's row
      // order decide the result ( `DATA-3.1.1`). The store that holds the table refuses such a
      // document when it installs it; a store the caller wrote is refused here.
      if (rest.length > 0) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `table ${tableId} returned ${String(resolution.rows.length)} rows for one key under ${resolution.hitPolicy}`,
          tableId,
        );
      }
      const output = rowOutput(row, tableId);
      return {
        ...valueOf(output),
        ...(memberDomains === undefined ? {} : { memberDomains }),
        ...(closedMembers === undefined
          ? { closedMembers: Object.keys(output) }
          : { closedMembers }),
      };
    }
    case 'MISS':
      // An empty collection is a decided empty list; a missed single hit is a reading this
      // device does not hold, so it answers `UNKNOWN` rather than a fabricated row.
      return resolution.hitPolicy === 'COLLECT' ? valueOf([]) : valueOf(UNKNOWN);
    case 'UNDETERMINED': {
      // A store cannot hide two decided UNIQUE matches behind an undetermined verdict. One
      // decided match beside an undetermined row is valid; a second decided match is the
      // duplicate the policy refuses wherever it is applied (`DATA-3.1.1`, `DATA-3.1.2`).
      //
      // A decided match is a row whose own `outcome` is `PASS`. A row that states none states no
      // verdict — a `lookup` row declares no outcome at all (`DATA-1.2.4`) — so the guard does
      // not credit it as a decision the store never stated; the port contract is that a
      // `decision_table` row always carries one, and a store that leaves it out is answered as
      // undetermined rather than refused for a duplicate it did not report.
      const decided = resolution.rows?.filter((row) => row.outcome === 'PASS').length ?? 0;
      if (resolution.hitPolicy === 'UNIQUE' && decided > 1) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `table ${tableId} returned ${String(decided)} decided matches for one key under UNIQUE`,
          tableId,
        );
      }
      return valueOf(resolution.value === 'UNKNOWN' ? UNKNOWN : DEFERRED);
    }
    case 'STALE':
      context.lookups.recordStaleData(tableId, resolution.reason);
      return valueOf(UNKNOWN);
  }
}
