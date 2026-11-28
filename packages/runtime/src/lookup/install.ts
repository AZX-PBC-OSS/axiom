import { canonicalizeRestricted, canonicalHash } from '../canonical/jcs.js';
import { daysFromCivil, parsePlainDate } from '../expr/plain-date.js';
import { AxiomError, LateBoundTypeMismatch } from '../model/errors.js';
import type {
  DatasetColumn,
  HitPolicy,
  LookupRow,
  LookupTableDocument,
  WireValue,
} from '../model/types.js';
import { toHostWireValue, wireDeclarationOfColumn } from '../model/wire.js';

/**
 * The row-count bounds a bounded `COLLECT` hit may declare, `DATA-3.1.5`: the metaschema's
 * `collectLimit` states the same `minimum` and `maximum`, so a document outside them is already
 * one the compiler refuses. The runtime restates the bound rather than trusting the document,
 * because a store may be handed one no compiler produced.
 */
const COLLECT_LIMIT_MIN = 1;
const COLLECT_LIMIT_MAX = 1000;

/** Canonical text of a key or member, with the table named in any refusal. */
export function canonicalKey(value: unknown, context: string): string {
  try {
    return canonicalizeRestricted(value);
  } catch (error) {
    if (error instanceof AxiomError) {
      throw new AxiomError(error.code, `${context}: ${error.message}`, error.path);
    }
    throw error;
  }
}

/** A plain date as epoch days, with the table named in any refusal. */
export function dateToDay(text: string, context: string): number {
  const date = parsePlainDate(text, context);
  return daysFromCivil(date.year, date.month, date.day);
}

/** Refuses a table the store cannot answer from, naming it in the error path. */
export function refuseTable(tableId: string, message: string): never {
  throw new AxiomError('ENGINE_ERROR', message, tableId);
}

/** One table version's resolution facts, derived once when the table is added. */
export interface PreparedVersion {
  readonly document: LookupTableDocument;
  readonly hitPolicy: HitPolicy;
  readonly keyColumns: readonly DatasetColumn[];
  /** Inclusive start and exclusive end of a data-bound window, in epoch days. */
  readonly effectiveFrom: number | undefined;
  readonly effectiveTo: number | undefined;
  readonly digest: string;
  /** Rows by canonical key, in source order, so `COLLECT` can return every match. */
  readonly rowsByKey: ReadonlyMap<string, readonly LookupRow[]>;
  /** Set members, when this version is a set table. */
  readonly members: ReadonlySet<string> | undefined;
}

/** One table's versions, ordered by the start of their effective window. */
export interface PreparedTable {
  readonly versions: readonly PreparedVersion[];
}

/**
 * A way one dataset document cannot answer a call: its clock binding and its window are the
 * two members a store cannot repair/.
 */
interface DatasetDocumentProblem {
  readonly tableId: string;
  readonly detail: string;
}

/** A way a set of table versions cannot be installed together. */
export interface DatasetInstallationProblem {
  readonly kind:
    | 'duplicate_version'
    | 'overlapping_window'
    | 'multiple_behavior_versions'
    | 'version_order'
    | 'inconsistent_table';
  readonly tableId: string;
  readonly detail: string;
}

function documentProblem(document: LookupTableDocument, detail: string): DatasetDocumentProblem {
  return { tableId: document.tableId, detail };
}

function problem(
  kind: DatasetInstallationProblem['kind'],
  tableId: string,
  detail: string,
): DatasetInstallationProblem {
  return { kind, tableId, detail };
}

/**
 * Checks every document, refuses the first that cannot answer a call, then refuses a set of
 * versions that cannot be one installation. Both checks run before any version is prepared,
 * so a refused catalog leaves no half-installed store.
 */
export function prepareInstallation(
  documents: readonly LookupTableDocument[],
): ReadonlyMap<string, PreparedTable> {
  for (const document of documents) {
    const problems = documentProblems(document);
    const first = problems[0];
    if (first !== undefined) refuseTable(first.tableId, first.detail);
  }
  const problems = datasetInstallationProblems(documents);
  const first = problems[0];
  if (first !== undefined) refuseTable(first.tableId, first.detail);
  const tables = new Map<string, PreparedTable>();
  for (const document of documents) addDocument(tables, prepare(document));
  return tables;
}

/** Adds one prepared version to its table, keeping versions ordered by window start. */
function addDocument(tables: Map<string, PreparedTable>, prepared: PreparedVersion): void {
  const document = prepared.document;
  const known = tables.get(document.tableId);
  if (known === undefined) {
    tables.set(document.tableId, { versions: [prepared] });
    return;
  }
  const versions = [...known.versions, prepared].sort((a, b) => {
    const left = a.effectiveFrom ?? 0;
    const right = b.effectiveFrom ?? 0;
    return left - right;
  });
  tables.set(document.tableId, { versions });
}

/** A problem one dataset document has on its own, before any version is compared. */
function documentProblems(document: LookupTableDocument): readonly DatasetDocumentProblem[] {
  const problems: DatasetDocumentProblem[] = [];
  const from = document.effectiveFrom;
  const to = document.effectiveTo;
  if (document.binding === 'behavior') {
    if (from !== undefined || to !== undefined) {
      problems.push(
        documentProblem(
          document,
          `table ${document.tableId} is behavior-bound and declares no effective range`,
        ),
      );
    }
    return problems;
  }
  if (from === undefined || to === undefined) {
    problems.push(
      documentProblem(
        document,
        `table ${document.tableId} is data-bound and must declare effectiveFrom and effectiveTo`,
      ),
    );
    return problems;
  }
  // The metaschema checks the spelling of a date, not that it is one, and says nothing about
  // the order of the two bounds.
  const start = dateToDay(from, document.tableId);
  const end = dateToDay(to, document.tableId);
  if (start >= end) {
    problems.push(
      documentProblem(document, `table ${document.tableId} has an empty effective range`),
    );
  }
  return problems;
}

/**
 * The invariants a set of table versions must satisfy to be one installation.
 *
 * A table id names one table; a data-bound table's versions are distinguished by their
 * half-open windows, so two versions covering one date would make a resolution ambiguous
 * and two versions sharing a number would make provenance unreproducible. The check is
 * exported because the compiler refuses the same catalog at publish time: the store cannot
 * be the first place an operator learns that two published windows overlap.
 */
export function datasetInstallationProblems(
  documents: readonly LookupTableDocument[],
): readonly DatasetInstallationProblem[] {
  const problems: DatasetInstallationProblem[] = [];
  const versions = new Map<string, LookupTableDocument[]>();
  for (const document of documents) {
    const known = versions.get(document.tableId);
    if (known === undefined) versions.set(document.tableId, [document]);
    else known.push(document);
  }
  for (const [tableId, group] of versions) {
    // A table id names one table, so its versions agree on what kind of table it is and how
    // it is clocked. A catalog that mixes them would let `in_set`, `lookup`
    // or `decide` answer from a version of another kind.
    const kinds = new Set(group.map((document) => document.kind));
    const bindings = new Set(group.map((document) => document.binding));
    if (kinds.size > 1) {
      problems.push(
        problem(
          'inconsistent_table',
          tableId,
          `table ${tableId} is declared as more than one kind (${[...kinds].sort().join(', ')}); makes the table id name one table`,
        ),
      );
    }
    if (bindings.size > 1) {
      problems.push(
        problem(
          'inconsistent_table',
          tableId,
          `table ${tableId} declares more than one clock binding (${[...bindings].sort().join(', ')}); makes the table id name one table`,
        ),
      );
    }
    const numbers = new Set<number>();
    for (const document of group) {
      if (numbers.has(document.tableVersion)) {
        problems.push(
          problem(
            'duplicate_version',
            tableId,
            `table ${tableId} version ${String(document.tableVersion)} is declared twice`,
          ),
        );
      }
      numbers.add(document.tableVersion);
    }
    if (group.some((document) => document.binding === 'behavior') && group.length > 1) {
      problems.push(
        problem(
          'multiple_behavior_versions',
          tableId,
          `table ${tableId} is behavior-bound and pins to the case, so it declares one version`,
        ),
      );
      continue;
    }
    const windowsByVersion = new Map<number, { version: number; from: number; to: number }>();
    for (const document of group) {
      const from = document.effectiveFrom;
      const to = document.effectiveTo;
      // A repeated version number is already a problem of its own; comparing it with itself
      // would report the same mistake twice.
      if (from === undefined || to === undefined) continue;
      if (!windowsByVersion.has(document.tableVersion)) {
        windowsByVersion.set(document.tableVersion, {
          version: document.tableVersion,
          from: dateToDay(from, tableId),
          to: dateToDay(to, tableId),
        });
      }
    }
    const windows = [...windowsByVersion.values()];
    windows.sort((a, b) => a.from - b.from);
    for (let index = 1; index < windows.length; index += 1) {
      const previous = windows[index - 1];
      const current = windows[index];
      if (previous === undefined || current === undefined) continue;
      if (current.from < previous.to) {
        problems.push(
          problem(
            'overlapping_window',
            tableId,
            `table ${tableId} versions ${String(previous.version)} and ${String(current.version)} have overlapping effective windows`,
          ),
        );
      }
      // A version's number increases with the window it covers, so an
      // older window carrying a higher number is a publication that went backwards.
      if (current.version <= previous.version) {
        problems.push(
          problem(
            'version_order',
            tableId,
            `table ${tableId} version ${String(current.version)} covers a later window than version ${String(previous.version)}; makes the version increase with each publication`,
          ),
        );
      }
    }
  }
  return problems;
}

/** One column value against its declared primitive, with the row and column named. */
function checkColumnValue(
  document: LookupTableDocument,
  column: DatasetColumn,
  value: unknown,
  path: string,
): WireValue {
  try {
    return toHostWireValue(value, path, wireDeclarationOfColumn(column));
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    const detail = `table ${document.tableId} column ${column.columnId}: ${error.message}`;
    if (error instanceof LateBoundTypeMismatch) {
      // The dataset document is host data, so a wrong domain keeps the late-bound code and the
      // domains it names; only the table and column are added for the operator reading the log.
      throw new LateBoundTypeMismatch(path, error.declaredDomain, error.receivedDomain, detail);
    }
    throw new AxiomError(error.code, detail, path);
  }
}

/** Everything one document must satisfy before it can answer a call. */
function prepare(document: LookupTableDocument): PreparedVersion {
  if (document.kind === 'set') {
    const members = new Set<string>();
    for (const value of document.values ?? []) members.add(canonicalKey(value, document.tableId));
    return {
      document,
      hitPolicy: 'UNIQUE',
      keyColumns: [],
      effectiveFrom:
        document.effectiveFrom === undefined
          ? undefined
          : dateToDay(document.effectiveFrom, document.tableId),
      effectiveTo:
        document.effectiveTo === undefined
          ? undefined
          : dateToDay(document.effectiveTo, document.tableId),
      digest: canonicalHash(document),
      rowsByKey: new Map(),
      members,
    };
  }

  const hitPolicy = document.hitPolicy;
  if (hitPolicy === undefined) {
    refuseTable(document.tableId, `table ${document.tableId} declares no hitPolicy`);
  }
  if (hitPolicy === 'COLLECT') {
    // A collection is bounded by its declaration, never by how many rows happen to match
    //
    const limit = document.collectLimit;
    if (
      limit === undefined ||
      !Number.isSafeInteger(limit) ||
      limit < COLLECT_LIMIT_MIN ||
      limit > COLLECT_LIMIT_MAX
    ) {
      refuseTable(
        document.tableId,
        `table ${document.tableId} is COLLECT and declares no collectLimit of ${String(COLLECT_LIMIT_MIN)}..${String(COLLECT_LIMIT_MAX)}`,
      );
    }
  }
  const columns = document.columns ?? [];
  const columnIds = new Set<string>();
  for (const column of columns) {
    if (columnIds.has(column.columnId)) {
      refuseTable(
        document.tableId,
        `table ${document.tableId} declares column ${column.columnId} twice`,
      );
    }
    columnIds.add(column.columnId);
  }
  const keyColumns = columns.filter((column) => column.role === 'key');
  const outputColumns = columns.filter((column) => column.role === 'output');
  if (keyColumns.length === 0) {
    refuseTable(document.tableId, `table ${document.tableId} declares no key column`);
  }

  const rowsByKey = new Map<string, LookupRow[]>();
  const rowIds = new Set<string>();
  const documents = document.rows ?? [];
  documents.forEach((row, index) => {
    const path = `${document.tableId}.rows[${String(index)}]`;
    if (rowIds.has(row.rowId)) {
      refuseTable(document.tableId, `table ${document.tableId} declares rowId ${row.rowId} twice`);
    }
    rowIds.add(row.rowId);
    if (row.key.length !== keyColumns.length) {
      refuseTable(
        document.tableId,
        `table ${document.tableId} row ${row.rowId} carries ${String(row.key.length)} key values for ${String(keyColumns.length)} key columns`,
      );
    }
    keyColumns.forEach((column, keyIndex) => {
      checkColumnValue(document, column, row.key[keyIndex], `${path}.key[${String(keyIndex)}]`);
    });
    if (document.kind === 'lookup') {
      // A keyed lookup either resolves or does not, so every lookup row carries an output
      // and no outcome at all.
      if (row.outcome !== undefined) {
        refuseTable(
          document.tableId,
          `table ${document.tableId} row ${row.rowId} is a lookup row and declares no outcome`,
        );
      }
      if (row.output === undefined) {
        refuseTable(
          document.tableId,
          `table ${document.tableId} row ${row.rowId} declares no output`,
        );
      }
    } else {
      if (row.outcome === undefined) {
        refuseTable(
          document.tableId,
          `table ${document.tableId} row ${row.rowId} is a decision row and declares no outcome`,
        );
      }
      if (row.outcome === 'PASS' && row.output === undefined) {
        refuseTable(
          document.tableId,
          `table ${document.tableId} row ${row.rowId} is a PASS row and declares no output`,
        );
      }
    }
    if (row.output !== undefined) {
      const members = Object.keys(row.output).sort();
      const declared = outputColumns.map((column) => column.columnId).sort();
      if (
        members.length !== declared.length ||
        members.some((name, memberIndex) => name !== declared[memberIndex])
      ) {
        refuseTable(
          document.tableId,
          `table ${document.tableId} row ${row.rowId} output members do not match the declared output columns`,
        );
      }
      for (const column of outputColumns) {
        checkColumnValue(
          document,
          column,
          row.output[column.columnId],
          `${path}.output.${column.columnId}`,
        );
      }
    }
    const key = canonicalKey(row.key, document.tableId);
    const matching = rowsByKey.get(key);
    if (matching === undefined) {
      rowsByKey.set(key, [row]);
      return;
    }
    // Under `UNIQUE` a second row with the same key would make the answer depend on search
    // order, so the table is refused rather than compiled.
    if (hitPolicy === 'UNIQUE') {
      refuseTable(
        document.tableId,
        `table ${document.tableId} has two rows with the same key ${row.rowId} and ${matching[0]?.rowId ?? ''}`,
      );
    }
    matching.push(row);
  });

  return {
    document,
    hitPolicy,
    keyColumns,
    effectiveFrom:
      document.effectiveFrom === undefined
        ? undefined
        : dateToDay(document.effectiveFrom, document.tableId),
    effectiveTo:
      document.effectiveTo === undefined
        ? undefined
        : dateToDay(document.effectiveTo, document.tableId),
    digest: canonicalHash(document),
    rowsByKey,
    members: undefined,
  };
}
