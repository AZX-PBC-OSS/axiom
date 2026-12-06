import { canonicalizeRestricted, canonicalHash } from '../canonical/jcs.js';
import { daysFromCivil, parsePlainDate } from '../expr/plain-date.js';
import { AxiomError, LateBoundTypeMismatch } from '../model/errors.js';
import type { DatasetColumn, HitPolicy, LookupRow, LookupTableDocument } from '../model/types.js';
import { readLookupTableDocument } from './document.js';
import type { LookupTableRefusal, ReadLookupTableDocument } from './document.js';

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

function problem(
  kind: DatasetInstallationProblem['kind'],
  tableId: string,
  detail: string,
): DatasetInstallationProblem {
  return { kind, tableId, detail };
}

/**
 * Reads an own non-empty string `tableId` data property from an untrusted value without invoking
 * accessors or throwing on non-objects or revoked proxies.
 */
function ownTableIdOf(document: unknown): string | undefined {
  if (typeof document !== 'object' || document === null) return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(document, 'tableId');
    if (descriptor === undefined || descriptor.get !== undefined || descriptor.set !== undefined) {
      return undefined;
    }
    return typeof descriptor.value === 'string' && descriptor.value !== ''
      ? descriptor.value
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The reader's refusal as the store's own: the table named in the error path, or the one value
 * whose wire form was read, and the late-bound code when a cell belongs to another domain than
 * its column declares.
 */
function documentRefusalError(
  tableId: string | undefined,
  refusal: LookupTableRefusal,
): AxiomError {
  // `$.rows[0].key[0]` becomes `t_x.rows[0].key[0]`: a refused value is named inside its table.
  const path =
    tableId === undefined
      ? refusal.path || '$'
      : refusal.at === 'value'
        ? `${tableId}${refusal.path.slice(1)}`
        : tableId;
  const domains = refusal.domains;
  return domains === undefined
    ? new AxiomError('ENGINE_ERROR', refusal.reason, path)
    : new LateBoundTypeMismatch(path, domains.declared, domains.received, refusal.reason);
}

/**
 * Reads every document against the closed dataset contract, refuses the first that cannot answer
 * a call, then refuses a set of versions that cannot be one installation. Both checks run before
 * any version is prepared, so a refused catalog leaves no half-installed store.
 */
export function prepareInstallation(
  documents: readonly LookupTableDocument[],
): ReadonlyMap<string, PreparedTable> {
  const read: ReadLookupTableDocument[] = [];
  for (const document of documents) {
    const reading = readLookupTableDocument(document);
    if (!reading.ok) throw documentRefusalError(ownTableIdOf(document), reading);
    read.push(reading.document);
  }
  const problems = datasetInstallationProblems(read);
  const first = problems[0];
  if (first !== undefined) refuseTable(first.tableId, first.detail);
  const tables = new Map<string, PreparedTable>();
  for (const document of read) addDocument(tables, prepare(document));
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

/**
 * One version's resolution facts, derived once when the table is added: the key columns a query is
 * matched against, the window it covers in epoch days, and its rows indexed by canonical key so a
 * resolution is one map lookup rather than a scan.
 */
function prepare(document: ReadLookupTableDocument): PreparedVersion {
  const window = {
    effectiveFrom:
      document.effectiveFrom === undefined
        ? undefined
        : dateToDay(document.effectiveFrom, document.tableId),
    effectiveTo:
      document.effectiveTo === undefined
        ? undefined
        : dateToDay(document.effectiveTo, document.tableId),
  };
  if (document.kind === 'set') {
    const members = new Set<string>();
    for (const value of document.values) members.add(canonicalKey(value, document.tableId));
    return {
      document,
      hitPolicy: 'UNIQUE',
      keyColumns: [],
      ...window,
      digest: canonicalHash(document),
      rowsByKey: new Map(),
      members,
    };
  }

  const keyColumns = document.columns.filter((column) => column.role === 'key');
  const rowsByKey = new Map<string, LookupRow[]>();
  for (const row of document.rows) {
    const key = canonicalKey(row.key, document.tableId);
    const matching = rowsByKey.get(key);
    if (matching === undefined) rowsByKey.set(key, [row]);
    // `FIRST` and `COLLECT` keep every row under one key, in source order: the first match and
    // the collected list are exactly the order the policy promises.
    else matching.push(row);
  }
  return {
    document,
    hitPolicy: document.hitPolicy,
    keyColumns,
    ...window,
    digest: canonicalHash(document),
    rowsByKey,
    members: undefined,
  };
}
