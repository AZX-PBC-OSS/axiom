import { canonicalizeRestricted, copyRestricted, parseRestrictedJson } from '../canonical/jcs.js';
import {
  describePrototype,
  memberPath,
  objectShapeViolation,
  prototypeOf,
} from '../canonical/restricted.js';
import { daysFromCivil, parsePlainDate } from '../expr/plain-date.js';
import {
  AxiomError,
  JsonIngestError,
  LateBoundTypeMismatch,
  assertNever,
} from '../model/errors.js';
import { isRecord } from '../model/guards.js';
import { isSafeInteger } from '../model/integer.js';
import {
  DATASET_SCALAR_PRIMITIVES,
  IDENTIFIER_PATTERN,
  isScalarPrimitive,
  UNIT_CODE_PATTERN,
} from '../model/types.js';
import { isScalarWireValue, isWireValue } from '../model/values.js';
import { toHostWireValue, wireDeclarationOfColumn } from '../model/wire.js';
import { DATASET_LIMITS } from './limits.js';
import { exceedsUtf8Bytes, utf8CrossingOffset } from './utf8.js';
import type {
  DatasetColumn,
  HitPolicy,
  LookupRow,
  LookupTableDocument,
  Outcome,
  TableBinding,
  TableKind,
  WireValue,
} from '../model/types.js';

/**
 * The closed dataset document reader, `spec/metaschema/dataset.v1.json`.
 *
 * A browser or Hermes host receives a lookup table as untrusted text and cannot run the
 * compiler, so this module is the one reader for that boundary: it ingests restricted JSON,
 * refuses a document no store could resolve against, and hands the value back as
 * `LookupTableDocument`. The store admits through it too, so the text a client parses and the
 * document the store indexes are judged by one reader rather than two that drift apart.
 *
 * Every value is read through the wire boundary's own readers (`toHostWireValue`,
 * `wireDeclarationOfColumn`), so a cell this reader admits is a cell the evaluator compares and
 * the store indexes. Dates go through the civil-date parser, which refuses a spelling the
 * calendar does not have, and records and lists are held to the restricted profile's own shape
 * rules, so nothing here admits a document the canonical copier would then refuse.
 */

const ROOT = '$';
const MIN_TABLE_VERSION = 1;
/** The row cap a `COLLECT` hit declares, `DATA-3.1.5`, matching the metaschema's own bounds. */
const COLLECT_LIMIT_MIN = 1;
const COLLECT_LIMIT_MAX = 1000;
/** The largest fractional scale a `quantity` column declares, `MODEL-2.1.21`. */
const MAX_COLUMN_SCALE = 6;
/**
 * The widest own-member set any dataset object can legitimately state.
 *
 * A row's output carries one cell per declared output column, and the declared column count is the
 * widest object the contract admits, while a `money` or `quantity` cell carries at most three, so
 * this ceiling cannot refuse a document the contract accepts. Counting the members before the
 * restricted profile reflects them is what keeps a hostile value from making the reader allocate a
 * name list for a width it could never admit.
 */
const MAX_OBJECT_MEMBERS = DATASET_LIMITS.maxColumns;
/**
 * The text members a `money` or `quantity` cell carries, `MODEL-2.1.15` and `MODEL-2.1.21`.
 *
 * A cell is bounded before its shape is read, so the members are named here rather than taken from
 * a declaration the shape reader has not reached yet.
 */
const CELL_TEXT_MEMBERS = ['minor', 'currency', 'value', 'unit'] as const;

/** The members a dataset document, a column and a row may state, and no others. */
const DOCUMENT_MEMBER_INDEX = {
  tableId: true,
  tableVersion: true,
  binding: true,
  kind: true,
  values: true,
  columns: true,
  rows: true,
  hitPolicy: true,
  collectLimit: true,
  effectiveFrom: true,
  effectiveTo: true,
} as const satisfies Readonly<Record<keyof LookupTableDocument, true>>;

const COLUMN_MEMBER_INDEX = {
  columnId: true,
  primitive: true,
  role: true,
  units: true,
  scale: true,
} as const satisfies Readonly<Record<keyof DatasetColumn, true>>;

const ROW_MEMBER_INDEX = {
  rowId: true,
  key: true,
  outcome: true,
  output: true,
} as const satisfies Readonly<Record<keyof LookupRow, true>>;

/**
 * The closed vocabularies, each written as a `Record<Union, true>` so a member added to a union
 * without a line here fails typecheck. Each derived set is the runtime membership test.
 */
const BINDING_INDEX = { behavior: true, data: true } as const satisfies Record<TableBinding, true>;
const KIND_INDEX = {
  set: true,
  lookup: true,
  decision_table: true,
} as const satisfies Record<TableKind, true>;
const HIT_POLICY_INDEX = {
  UNIQUE: true,
  FIRST: true,
  COLLECT: true,
} as const satisfies Record<HitPolicy, true>;
const OUTCOME_INDEX = {
  PASS: true,
  FAIL: true,
  UNKNOWN: true,
  DEFERRED: true,
} as const satisfies Record<Outcome, true>;
const ROLE_INDEX = {
  key: true,
  output: true,
} as const satisfies Record<DatasetColumn['role'], true>;

/** The members a `set` does not carry, and the one member a keyed table does not carry. */
const SET_FORBIDDEN = ['columns', 'rows', 'hitPolicy', 'collectLimit'] as const;
const KEYED_FORBIDDEN = ['values'] as const;

/**
 * A document the reader accepted, with the members its kind requires now known to be present.
 *
 * The reader is what makes these promises, so the installer reads its result as one of these
 * instead of restating the same checks against optional members it has already validated.
 */
interface SetLookupTableDocument extends LookupTableDocument {
  readonly kind: 'set';
  readonly values: readonly WireValue[];
}

interface KeyedLookupTableDocument extends LookupTableDocument {
  readonly kind: 'lookup' | 'decision_table';
  readonly columns: readonly DatasetColumn[];
  readonly rows: readonly LookupRow[];
  readonly hitPolicy: HitPolicy;
}

/** One document the reader accepted, in the shape its kind promises. */
export type ReadLookupTableDocument = SetLookupTableDocument | KeyedLookupTableDocument;

/**
 * The value domains of a cell that belongs to another domain than its column declares. The
 * store reports that as the catchable late-bound host code rather than as a form error.
 */
interface ValueDomains {
  readonly declared: string;
  readonly received: string;
}

/**
 * Where a refusal belongs on the store's own error path: the table as a whole, or the one value
 * whose wire form was read and refused.
 */
type RefusalAt = 'table' | 'value';

/** Why one document could not be read, and the member a reader must repair. */
export interface LookupTableRefusal {
  /** The JSON path of the refused member or value. */
  readonly path: string;
  /** What is wrong, phrased as the repair. */
  readonly reason: string;
  readonly at: RefusalAt;
  readonly domains?: ValueDomains;
}

/** One document a caller already holds as a value: its table contract, or the refusal. */
export type LookupTableReading =
  | { readonly ok: true; readonly document: ReadLookupTableDocument }
  | ({ readonly ok: false } & LookupTableRefusal);

/**
 * What `parseLookupTableDocument` answers: the document the text carried, or the path and
 * reason that tell the reader of that document what to repair.
 */
export type LookupTableParseResult =
  | { readonly ok: true; readonly document: LookupTableDocument }
  | { readonly ok: false; readonly path: string; readonly reason: string };

/**
 * A refusal a reader step raises and the entry above converts to a tagged result.
 *
 * Expected failure is part of `readLookupTableDocument`'s signature, but threading a result
 * through every membership and range check would bury those checks in plumbing. The signal
 * never escapes this module: the entry point converts it, so a caller of untrusted text never
 * sees a throw.
 */
class DocumentRefusal extends Error {
  readonly path: string;
  readonly reason: string;
  readonly at: RefusalAt;
  readonly domains: ValueDomains | undefined;

  constructor(path: string, reason: string, at: RefusalAt, domains?: ValueDomains) {
    super(reason);
    this.name = 'DocumentRefusal';
    this.path = path;
    this.reason = reason;
    this.at = at;
    this.domains = domains;
  }
}

function refuse(path: string, reason: string): never {
  throw new DocumentRefusal(path, reason, 'table');
}

/** A refusal of one value whose wire form could not be read, reported at the value's path. */
function refuseValue(path: string, reason: string, domains?: ValueDomains): never {
  throw new DocumentRefusal(path, reason, 'value', domains);
}

function isMemberOf<T extends string>(
  index: Readonly<Record<T, true>>,
  value: unknown,
): value is T {
  return typeof value === 'string' && Object.hasOwn(index, value);
}

/**
 * One own data member of an untrusted object, or `undefined` when it carries none.
 *
 * Read from its descriptor so an accessor is never invoked. {@link ownMember} reads a document
 * member only after the profile has refused every accessor; this reads a raw cell member before
 * that refusal, so it must not be the code that runs a getter.
 */
function ownDataValue(value: Record<string, unknown>, name: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, name);
  if (descriptor === undefined || descriptor.get !== undefined || descriptor.set !== undefined) {
    return undefined;
  }
  return descriptor.value;
}

/**
 * Whether an untrusted object states more own enumerable members than any dataset object holds.
 *
 * `for...in` reads names lazily and never invokes a getter, so the count stops at the ceiling
 * instead of allocating a name list for a width no dataset object could carry. On a proxy the
 * engine calls `ownKeys` once and stops asking for descriptors where this count stops. It counts
 * the enumerable data members the profile admits; a non-enumerable member is refused by the shape
 * check that follows and costs only what the caller spent defining it.
 */
function exceedsObjectWidth(value: object): boolean {
  let members = 0;
  for (const name in value) {
    if (!Object.hasOwn(value, name)) continue;
    members += 1;
    if (members > MAX_OBJECT_MEMBERS) return true;
  }
  return false;
}

/**
 * Bounds one scalar cell before its shape is read: the width an object cell may state, then the
 * UTF-8 bytes of its text.
 *
 * A `money` or `quantity` cell spells its text in an own member, so the member is checked through
 * its descriptor and refused at the cell's own path. The store reports that path with the table
 * named, which is the cell an author has to shorten, and a hostile accessor is never invoked.
 */
function checkCell(value: unknown, path: string, what: string): void {
  if (typeof value === 'string') {
    if (exceedsUtf8Bytes(value, DATASET_LIMITS.maxCellBytes)) {
      refuseValue(
        path,
        `${what} exceeds the ${String(DATASET_LIMITS.maxCellBytes)}-byte (64 KiB) cell limit`,
      );
    }
    return;
  }
  if (!isRecord(value)) return;
  if (exceedsObjectWidth(value)) {
    refuseValue(
      path,
      `${what} states more than ${String(MAX_OBJECT_MEMBERS)} own members, so it is not a scalar cell`,
    );
  }
  for (const name of CELL_TEXT_MEMBERS) {
    const member = ownDataValue(value, name);
    if (typeof member === 'string' && exceedsUtf8Bytes(member, DATASET_LIMITS.maxCellBytes)) {
      refuseValue(
        path,
        `${what}: the ${name} member exceeds the ${String(DATASET_LIMITS.maxCellBytes)}-byte (64 KiB) cell limit`,
      );
    }
  }
}

/**
 * An own member of a document record, or `undefined` when the record does not state one.
 *
 * Read after `objectAt` refused every accessor, so the read can only reach a data member; a
 * prototype cannot supply a member the record does not state. A cell member read before that
 * refusal goes through `ownDataValue` instead, which never invokes a getter.
 */
function ownMember(members: Readonly<Record<string, unknown>>, name: string): unknown {
  return Object.hasOwn(members, name) ? Reflect.get(members, name) : undefined;
}

/**
 * One object member the restricted profile admits: a plain record with enumerable data members
 * and no accessor, symbol key or callable `toJSON` the canonical copier would refuse. The
 * profile's own predicate decides the second half, so a document and a wire value cannot
 * disagree about what a plain object is.
 */
function objectAt(value: unknown, path: string, what: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) refuse(path, `${what} must be a JSON object`);
  const prototype = prototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) {
    refuse(path, `${what} is ${describePrototype(value)}; a dataset member is a plain JSON object`);
  }
  // `for...in` reads own enumerable names lazily and never invokes a getter, so counting here
  // bounds the reflective walk below without allocating the full name list first.
  if (exceedsObjectWidth(value)) {
    refuse(
      path,
      `${what} states more than ${String(MAX_OBJECT_MEMBERS)} own members; a dataset object holds one member per logical column at most`,
    );
  }
  const violation = objectShapeViolation(value);
  if (violation !== undefined) {
    refuse(path, `${what} carries ${violation}; a dataset member is a plain JSON object`);
  }
  for (const name of Object.keys(value)) {
    if (ownMember(value, name) === undefined) {
      refuse(
        memberPath(path, name),
        `${what} member ${JSON.stringify(name)} must not be undefined`,
      );
    }
  }
  return value;
}

/**
 * One list member: a dense plain array carrying nothing but its indices. A named member and a
 * hole are both refused, the rule the canonical copier states, so a document this reader admits
 * is one the canonical hasher accepts.
 */
function listAt(value: unknown, path: string, what: string, maxLength: number): readonly unknown[] {
  if (!Array.isArray(value)) refuse(path, `${what} must be a JSON array`);
  if (prototypeOf(value) !== Array.prototype) refuse(path, `${what} must be a plain JSON array`);
  // Checked before the profile reflects the array: a value path carries no input text, so an array
  // answering a length it does not hold must be refused without walking or listing its indices.
  if (value.length > maxLength) {
    refuse(
      `${path}[${String(maxLength)}]`,
      `${what} states ${String(value.length)} values; a dataset list holds at most ${String(maxLength)}`,
    );
  }
  const violation = objectShapeViolation(value);
  if (violation !== undefined) {
    refuse(path, `${what} carries ${violation}; a list is a plain JSON array`);
  }
  if (Object.getOwnPropertyNames(value).length !== value.length + 1) {
    refuse(
      path,
      `${what} carries a member other than its indices; a list holds one value at every index`,
    );
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      refuse(
        `${path}[${String(index)}]`,
        `${what} is sparse; a list holds one value at every index`,
      );
    }
  }
  return value;
}

/** Refuses the first member a kind does not carry, naming the member. */
function refuseForbidden(
  members: Readonly<Record<string, unknown>>,
  forbidden: readonly string[],
  tableId: string,
  kind: TableKind,
): void {
  for (const name of forbidden) {
    if (Object.hasOwn(members, name)) {
      refuse(memberPath(ROOT, name), `table ${tableId} is a ${kind} and cannot declare ${name}`);
    }
  }
}

/** Refuses the first member outside the closed set, naming it. */
function refuseUnknownMembers(
  members: Readonly<Record<string, unknown>>,
  allowed: Readonly<Record<string, true>>,
  path: string,
  what: string,
): void {
  for (const name of Object.keys(members)) {
    if (!Object.hasOwn(allowed, name)) {
      refuse(memberPath(path, name), `${what} declares unknown member ${JSON.stringify(name)}`);
    }
  }
}

function identifierAt(
  members: Readonly<Record<string, unknown>>,
  name: string,
  path: string,
): string {
  const value = ownMember(members, name);
  // Bounds first, so an oversized identifier is reported as the cell it is rather than as one that
  // failed the spelling rule the byte ceiling already ruled out.
  if (typeof value === 'string' && exceedsUtf8Bytes(value, DATASET_LIMITS.maxCellBytes)) {
    refuse(
      memberPath(path, name),
      `${name} exceeds the ${String(DATASET_LIMITS.maxCellBytes)}-byte (64 KiB) cell limit`,
    );
  }
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    refuse(
      memberPath(path, name),
      `${name} must be a lower-case identifier: a letter first, then up to 63 lower-case letters, digits or underscores`,
    );
  }
  return value;
}

/** One declared effective bound, as the epoch day of the civil date it spells. */
function readBound(
  members: Readonly<Record<string, unknown>>,
  name: 'effectiveFrom' | 'effectiveTo',
): number | undefined {
  const value = ownMember(members, name);
  if (value === undefined) return undefined;
  const path = memberPath(ROOT, name);
  if (typeof value !== 'string') refuse(path, `${name} must be a plain date`);
  try {
    const date = parsePlainDate(value, path);
    return daysFromCivil(date.year, date.month, date.day);
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    refuse(path, `${name}: ${error.detail}`);
  }
}

/**
 * The clock binding's window: a `data` table states the half-open range its version covers and
 * a `behavior` table states none, because it pins to its case rather than to the clock.
 */
function checkWindow(
  members: Readonly<Record<string, unknown>>,
  binding: TableBinding,
  tableId: string,
): void {
  const from = readBound(members, 'effectiveFrom');
  const to = readBound(members, 'effectiveTo');
  switch (binding) {
    case 'behavior':
      if (from !== undefined || to !== undefined) {
        refuse(
          memberPath(ROOT, from === undefined ? 'effectiveTo' : 'effectiveFrom'),
          `table ${tableId} is behavior-bound and declares no effective range`,
        );
      }
      return;
    case 'data':
      if (from === undefined || to === undefined) {
        refuse(
          memberPath(ROOT, from === undefined ? 'effectiveFrom' : 'effectiveTo'),
          `table ${tableId} is data-bound and must declare effectiveFrom and effectiveTo`,
        );
      }
      if (from >= to) {
        refuse(
          memberPath(ROOT, 'effectiveTo'),
          `table ${tableId} has an empty effective range; declare effectiveTo after effectiveFrom`,
        );
      }
      return;
    default:
      assertNever(binding);
  }
}

/** One membership value: a canonical scalar, never a record or a list. */
function checkMember(value: unknown, path: string): void {
  checkCell(value, path, 'a set member');
  let copied: unknown;
  try {
    copied = copyRestricted(value, path);
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    refuseValue(path, error.detail);
  }
  if (!isWireValue(copied) || !isScalarWireValue(copied)) {
    refuseValue(path, 'a set member must be a scalar value, never a record or a list');
  }
}

/** A set's membership domain: the closed list a membership test answers from. */
function checkMembers(members: Readonly<Record<string, unknown>>, tableId: string): void {
  const path = memberPath(ROOT, 'values');
  const stated = ownMember(members, 'values');
  const list = stated === undefined ? [] : listAt(stated, path, 'values', DATASET_LIMITS.maxRows);
  if (list.length === 0) {
    refuse(path, `table ${tableId} is a set and declares no membership values`);
  }
  list.forEach((member, index) => checkMember(member, `${path}[${String(index)}]`));
}

/** One declared column, `spec/metaschema/dataset.v1.json` `$defs/column`. */
function readColumn(value: unknown, path: string, tableId: string): DatasetColumn {
  const members = objectAt(value, path, 'a column');
  refuseUnknownMembers(members, COLUMN_MEMBER_INDEX, path, 'a column');
  const columnId = identifierAt(members, 'columnId', path);
  const primitive = ownMember(members, 'primitive');
  if (!isScalarPrimitive(primitive)) {
    refuse(
      memberPath(path, 'primitive'),
      `table ${tableId} column ${columnId} primitive must be one of ${DATASET_SCALAR_PRIMITIVES.join(', ')}`,
    );
  }
  const role = ownMember(members, 'role');
  if (!isMemberOf(ROLE_INDEX, role)) {
    refuse(
      memberPath(path, 'role'),
      `table ${tableId} column ${columnId} role must be "key" or "output"`,
    );
  }
  if (primitive !== 'quantity') {
    for (const name of ['units', 'scale'] as const) {
      if (Object.hasOwn(members, name)) {
        refuse(
          memberPath(path, name),
          `table ${tableId} column ${columnId} is a ${primitive} column and declares no ${name}; only a quantity column declares units or scale`,
        );
      }
    }
    return { columnId, primitive, role };
  }
  const units = ownMember(members, 'units');
  const scale = ownMember(members, 'scale');
  return {
    columnId,
    primitive,
    role,
    ...(units === undefined
      ? {}
      : { units: readUnits(units, memberPath(path, 'units'), tableId, columnId) }),
    ...(scale === undefined
      ? {}
      : { scale: readScale(scale, memberPath(path, 'scale'), tableId, columnId) }),
  };
}

/** The non-empty, duplicate-free unit domain a `quantity` column may declare. */
function readUnits(
  value: unknown,
  path: string,
  tableId: string,
  columnId: string,
): readonly string[] {
  // A unit domain has no declared cardinality ceiling, so it is bounded by the input ceiling the
  // contract does state: every entry costs at least one byte of the text a document is read from,
  // so the bound cannot refuse a document that fits.
  const list = listAt(value, path, 'units', DATASET_LIMITS.maxInputBytes);
  if (list.length === 0) {
    refuse(path, `table ${tableId} column ${columnId} units must name at least one unit code`);
  }
  const seen = new Set<string>();
  return list.map((unit, index) => {
    if (typeof unit !== 'string' || !UNIT_CODE_PATTERN.test(unit)) {
      refuse(
        `${path}[${String(index)}]`,
        `table ${tableId} column ${columnId} unit must be a lower-case unit code: a letter first, then up to 15 lower-case letters, digits or underscores`,
      );
    }
    if (seen.has(unit)) {
      refuse(
        `${path}[${String(index)}]`,
        `table ${tableId} column ${columnId} declares unit ${unit} twice`,
      );
    }
    seen.add(unit);
    return unit;
  });
}

/** The largest fractional digit count a `quantity` column's cells may carry. */
function readScale(value: unknown, path: string, tableId: string, columnId: string): number {
  if (typeof value !== 'number' || !isSafeInteger(value) || value < 0 || value > MAX_COLUMN_SCALE) {
    refuse(
      path,
      `table ${tableId} column ${columnId} scale must be a whole number 0..${String(MAX_COLUMN_SCALE)}`,
    );
  }
  return value;
}

/**
 * One cell against its declared column, read through the wire boundary so a value this reader
 * admits is a value the evaluator compares. A cell of another domain keeps the late-bound
 * refusal the store reports as a host bug rather than a form error.
 */
function readCell(column: DatasetColumn, value: unknown, path: string, tableId: string): WireValue {
  // The general wire reader admits null as an empty field; the dataset scalar union does not.
  if (value === null) {
    refuseValue(
      path,
      `table ${tableId} column ${column.columnId}: a dataset cell must be a non-null scalar value`,
    );
  }
  checkCell(value, path, `table ${tableId} column ${column.columnId}`);
  try {
    return toHostWireValue(value, path, wireDeclarationOfColumn(column));
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    const reason = `table ${tableId} column ${column.columnId}: ${error.detail}`;
    if (error instanceof LateBoundTypeMismatch) {
      refuseValue(path, reason, {
        declared: error.declaredDomain,
        received: error.receivedDomain,
      });
    }
    refuseValue(path, reason);
  }
}

/**
 * One row's outcome: a lookup row states none, a decision row states one, and a `PASS` states
 * the output it decides.
 */
function checkOutcome(
  members: Readonly<Record<string, unknown>>,
  path: string,
  rowId: string,
  kind: 'lookup' | 'decision_table',
  tableId: string,
): void {
  const outcomePath = memberPath(path, 'outcome');
  const outcome = ownMember(members, 'outcome');
  if (outcome !== undefined && !isMemberOf(OUTCOME_INDEX, outcome)) {
    refuse(
      outcomePath,
      `table ${tableId} row ${rowId} outcome must be PASS, FAIL, UNKNOWN or DEFERRED`,
    );
  }
  if (kind === 'lookup') {
    if (outcome !== undefined) {
      refuse(
        outcomePath,
        `table ${tableId} row ${rowId} is a lookup row and must not declare an outcome`,
      );
    }
    if (ownMember(members, 'output') === undefined) {
      refuse(path, `table ${tableId} row ${rowId} declares no output`);
    }
    return;
  }
  if (outcome === undefined) {
    refuse(path, `table ${tableId} row ${rowId} is a decision row and declares no outcome`);
  }
  if (outcome === 'PASS' && ownMember(members, 'output') === undefined) {
    refuse(path, `table ${tableId} row ${rowId} is a PASS row and declares no output`);
  }
}

/**
 * One row's output record: exactly the declared output columns, each value read against its
 * column. The member set is the declaration rather than a list beside it, so a row cannot state
 * a member the table never declared nor omit one it did.
 */
function checkOutput(
  members: Readonly<Record<string, unknown>>,
  path: string,
  rowId: string,
  tableId: string,
  outputColumns: readonly DatasetColumn[],
): void {
  const value = ownMember(members, 'output');
  if (value === undefined) return;
  const outputPath = memberPath(path, 'output');
  const output = objectAt(value, outputPath, `table ${tableId} row ${rowId} output`);
  // Equal member counts plus every declared column present is the same statement as the two name
  // lists matching, because the column ids are unique. It costs one pass over the declaration
  // instead of a sort per row, which is what made a wide table pay O(C log C) on every row.
  if (
    Object.keys(output).length !== outputColumns.length ||
    outputColumns.some((column) => !Object.hasOwn(output, column.columnId))
  ) {
    refuse(
      outputPath,
      `table ${tableId} row ${rowId} output members do not match the declared output columns`,
    );
  }
  for (const column of outputColumns) {
    readCell(
      column,
      ownMember(output, column.columnId),
      memberPath(outputPath, column.columnId),
      tableId,
    );
  }
}

/** One row's key cells, read against the key columns in declaration order. */
function readKey(
  members: Readonly<Record<string, unknown>>,
  path: string,
  rowId: string,
  tableId: string,
  keyColumns: readonly DatasetColumn[],
): readonly WireValue[] {
  const keyPath = memberPath(path, 'key');
  const key = listAt(
    ownMember(members, 'key'),
    keyPath,
    `table ${tableId} row ${rowId} key`,
    DATASET_LIMITS.maxColumns,
  );
  if (key.length !== keyColumns.length) {
    refuse(
      keyPath,
      `table ${tableId} row ${rowId} carries ${String(key.length)} key values for ${String(keyColumns.length)} key columns`,
    );
  }
  const cells: WireValue[] = [];
  for (const [index, column] of keyColumns.entries()) {
    cells.push(readCell(column, key[index], `${keyPath}[${String(index)}]`, tableId));
  }
  return cells;
}

/**
 * One table row, `spec/metaschema/dataset.v1.json` `$defs/row`, returning its identity and
 * canonical key so a `UNIQUE` table can refuse a second row carrying the same one.
 */
function readRow(
  value: unknown,
  index: number,
  kind: 'lookup' | 'decision_table',
  tableId: string,
  keyColumns: readonly DatasetColumn[],
  outputColumns: readonly DatasetColumn[],
): { readonly rowId: string; readonly key: readonly WireValue[] } {
  const path = `${memberPath(ROOT, 'rows')}[${String(index)}]`;
  const members = objectAt(value, path, 'a row');
  refuseUnknownMembers(members, ROW_MEMBER_INDEX, path, 'a row');
  const rowId = identifierAt(members, 'rowId', path);
  const key = readKey(members, path, rowId, tableId, keyColumns);
  checkOutcome(members, path, rowId, kind, tableId);
  checkOutput(members, path, rowId, tableId, outputColumns);
  return { rowId, key };
}

/** The hit policy a keyed table resolves with, and the cap a `COLLECT` table declares. */
function readHitPolicy(members: Readonly<Record<string, unknown>>, tableId: string): HitPolicy {
  const value = ownMember(members, 'hitPolicy');
  if (value === undefined)
    refuse(memberPath(ROOT, 'hitPolicy'), `table ${tableId} declares no hitPolicy`);
  if (!isMemberOf(HIT_POLICY_INDEX, value)) {
    refuse(
      memberPath(ROOT, 'hitPolicy'),
      `table ${tableId} hitPolicy must be "UNIQUE", "FIRST" or "COLLECT"`,
    );
  }
  const limit = ownMember(members, 'collectLimit');
  const path = memberPath(ROOT, 'collectLimit');
  if (value !== 'COLLECT') {
    if (limit !== undefined) {
      refuse(
        path,
        `table ${tableId} is ${value} and cannot declare collectLimit; only a COLLECT table takes a cap`,
      );
    }
    return value;
  }
  if (
    typeof limit !== 'number' ||
    !isSafeInteger(limit) ||
    limit < COLLECT_LIMIT_MIN ||
    limit > COLLECT_LIMIT_MAX
  ) {
    refuse(
      path,
      `table ${tableId} is COLLECT and declares no collectLimit of ${String(COLLECT_LIMIT_MIN)}..${String(COLLECT_LIMIT_MAX)}`,
    );
  }
  return value;
}

/** One keyed table's columns, rows and hit policy, refusing what no resolution could answer. */
function checkKeyed(
  members: Readonly<Record<string, unknown>>,
  kind: 'lookup' | 'decision_table',
  tableId: string,
): void {
  const columnsPath = memberPath(ROOT, 'columns');
  // A keyed table's rows carry the reserved `rowId` (and `outcome`, for a decision table) beside
  // the declared columns, so the declared list is capped by what those reserved members leave.
  const reserved = kind === 'decision_table' ? 2 : 1;
  const columns = listAt(
    ownMember(members, 'columns'),
    columnsPath,
    'columns',
    DATASET_LIMITS.maxColumns - reserved,
  );
  if (columns.length === 0) {
    refuse(columnsPath, `table ${tableId} is a ${kind} and declares no columns`);
  }
  const declared = columns.map((column, index) =>
    readColumn(column, `${columnsPath}[${String(index)}]`, tableId),
  );
  const columnIds = new Set<string>();
  declared.forEach((column, index) => {
    if (columnIds.has(column.columnId)) {
      refuse(
        `${columnsPath}[${String(index)}].columnId`,
        `table ${tableId} declares column ${column.columnId} twice`,
      );
    }
    columnIds.add(column.columnId);
  });
  const keyColumns = declared.filter((column) => column.role === 'key');
  if (keyColumns.length === 0) refuse(columnsPath, `table ${tableId} declares no key column`);
  const outputColumns = declared.filter((column) => column.role === 'output');
  const hitPolicy = readHitPolicy(members, tableId);
  const rowsPath = memberPath(ROOT, 'rows');
  const rows = listAt(ownMember(members, 'rows'), rowsPath, 'rows', DATASET_LIMITS.maxRows);
  const rowIds = new Set<string>();
  const firstRowForKey = new Map<string, string>();
  for (const [index, row] of rows.entries()) {
    const read = readRow(row, index, kind, tableId, keyColumns, outputColumns);
    if (rowIds.has(read.rowId)) {
      refuse(
        `${rowsPath}[${String(index)}].rowId`,
        `table ${tableId} declares rowId ${read.rowId} twice`,
      );
    }
    rowIds.add(read.rowId);
    // A second row under the same key would make a `UNIQUE` answer depend on search order, which
    // is the one thing the policy promises it does not.
    if (hitPolicy !== 'UNIQUE') continue;
    const canonical = canonicalizeRestricted(read.key);
    const first = firstRowForKey.get(canonical);
    if (first === undefined) {
      firstRowForKey.set(canonical, read.rowId);
      continue;
    }
    refuse(
      `${rowsPath}[${String(index)}].key`,
      `table ${tableId} has two rows with the same key ${read.rowId} and ${first}`,
    );
  }
}

/** One dataset document, read against the closed contract its consumers depend on. */
function checkLookupTable(value: unknown): void {
  const members = objectAt(value, ROOT, 'the document');
  refuseUnknownMembers(members, DOCUMENT_MEMBER_INDEX, ROOT, 'the document');
  const tableId = identifierAt(members, 'tableId', ROOT);
  const version = ownMember(members, 'tableVersion');
  if (typeof version !== 'number' || !isSafeInteger(version) || version < MIN_TABLE_VERSION) {
    refuse(memberPath(ROOT, 'tableVersion'), 'tableVersion must be a whole number of at least 1');
  }
  const binding = ownMember(members, 'binding');
  if (!isMemberOf(BINDING_INDEX, binding)) {
    refuse(memberPath(ROOT, 'binding'), 'binding must be "behavior" or "data"');
  }
  const kind = ownMember(members, 'kind');
  if (!isMemberOf(KIND_INDEX, kind)) {
    refuse(memberPath(ROOT, 'kind'), 'kind must be "set", "lookup" or "decision_table"');
  }
  checkWindow(members, binding, tableId);
  switch (kind) {
    case 'set':
      refuseForbidden(members, SET_FORBIDDEN, tableId, kind);
      checkMembers(members, tableId);
      return;
    case 'lookup':
    case 'decision_table':
      refuseForbidden(members, KEYED_FORBIDDEN, tableId, kind);
      checkKeyed(members, kind, tableId);
      return;
    default:
      assertNever(kind);
  }
}

/**
 * Reads one dataset document a caller already holds as a value.
 *
 * Returns the document as the store's table contract, or the refusal that names the member to
 * repair. A value whose own property traps throw is refused like any other unreadable document:
 * a document is data, and a door that answers data must not let a caller's object escape as an
 * exception.
 */
export function readLookupTableDocument(value: unknown): LookupTableReading {
  try {
    checkLookupTable(value);
  } catch (error) {
    if (error instanceof DocumentRefusal) {
      const domains = error.domains;
      return {
        ok: false,
        path: error.path,
        reason: error.reason,
        at: error.at,
        ...(domains === undefined ? {} : { domains }),
      };
    }
    return {
      ok: false,
      path: ROOT,
      reason: 'the value is not a dataset document this runtime can read',
      at: 'table',
    };
  }
  // Every member and value the contract requires has been read above; the assertion records that
  // proof, the one place a caller's value becomes the type. It promises nothing about the
  // installation invariants across documents, which `datasetInstallationProblems` owns.
  return { ok: true, document: value as ReadLookupTableDocument };
}

/** Whether untrusted data is a dataset document the store can install. */
export function isLookupTableDocument(value: unknown): value is LookupTableDocument {
  return readLookupTableDocument(value).ok;
}

/**
 * Ingests lookup table JSON text and reads it against the closed dataset contract.
 *
 * The text is read as restricted JSON, so a duplicate member name, a float, an unpaired
 * surrogate or a hostile nesting depth is refused before a value exists. Nothing a caller
 * submits escapes as an exception: a malformed document, a non-string and an oversized document
 * are refusals with the JSON path and the repair, exactly as a structurally invalid one is.
 *
 * The input ceiling is checked before the JSON reader runs, so a hostile document is refused for
 * its size rather than for whichever syntax error its first 16 MiB happens to contain.
 */
export function parseLookupTableDocument(text: unknown): LookupTableParseResult {
  if (typeof text !== 'string') {
    return { ok: false, path: ROOT, reason: 'the dataset text must be a string' };
  }
  const crossing = utf8CrossingOffset(text, DATASET_LIMITS.maxInputBytes);
  if (crossing !== undefined) {
    return {
      ok: false,
      path: ROOT,
      reason: `the dataset text exceeds the ${String(DATASET_LIMITS.maxInputBytes)}-byte (16 MiB) input limit at byte ${String(crossing)}`,
    };
  }
  let value: unknown;
  try {
    value = parseRestrictedJson(text);
  } catch (error) {
    if (!(error instanceof JsonIngestError)) throw error;
    return { ok: false, path: error.path === '' ? ROOT : error.path, reason: error.message };
  }
  const reading = readLookupTableDocument(value);
  if (!reading.ok) return { ok: false, path: reading.path, reason: reading.reason };
  return { ok: true, document: reading.document };
}
