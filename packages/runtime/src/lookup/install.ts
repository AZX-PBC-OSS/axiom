import { canonicalizeRestricted, canonicalHash } from '../canonical/jcs.js';
import { daysFromCivil, parsePlainDate } from '../expr/plain-date.js';
import { AxiomError, LateBoundTypeMismatch } from '../model/errors.js';
import { isUnknownArray } from '../model/guards.js';
import type { DatasetColumn, HitPolicy, LookupRow, LookupTableDocument } from '../model/types.js';
import { refusalOf } from '../model/wire.js';
import type { BoundaryRefusal } from '../model/wire.js';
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

/** One installation problem paired with the zero-based index of the offending document. */
interface IndexedInstallationProblem extends DatasetInstallationProblem {
  readonly tableIndex: number;
}

function indexedProblem(
  kind: DatasetInstallationProblem['kind'],
  tableId: string,
  detail: string,
  tableIndex: number,
): IndexedInstallationProblem {
  return { kind, tableId, detail, tableIndex };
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

/** Refusal carried by `createMemoryLookupStore` when a table cannot be installed. */
export interface MemoryLookupStoreRefusal extends BoundaryRefusal {
  /** Zero-based index of the offending table document in the supplied array. */
  readonly tableIndex: number;
  /** The table identifier when the offending document or installation problem names one. */
  readonly tableId?: string;
}

interface TableRefusalContext {
  readonly tableIndex: number;
  readonly tableId?: string;
}

/**
 * Associates an installation `AxiomError` with the offending table index and optional table id so
 * `createMemoryLookupStore` can report structured context without altering `new MemoryLookupStore`
 * error classes (`AxiomError` / `LateBoundTypeMismatch`).
 */
const TABLE_REFUSAL_CONTEXT: WeakMap<AxiomError, TableRefusalContext> = new WeakMap();

function tagTableRefusal(
  error: AxiomError,
  tableIndex: number,
  tableId: string | undefined,
): AxiomError {
  TABLE_REFUSAL_CONTEXT.set(error, {
    tableIndex,
    ...(tableId === undefined ? {} : { tableId }),
  });
  return error;
}

/** Converts an installation `AxiomError` into a `MemoryLookupStoreRefusal`. */
export function tableRefusalOf(error: AxiomError): MemoryLookupStoreRefusal {
  const base = refusalOf(error);
  const context = TABLE_REFUSAL_CONTEXT.get(error);
  return {
    ...base,
    tableIndex: context?.tableIndex ?? 0,
    ...(context?.tableId === undefined ? {} : { tableId: context.tableId }),
  };
}

/**
 * Reads every document against the closed dataset contract, refuses the first that cannot answer
 * a call, then refuses a set of versions that cannot be one installation. Both checks run before
 * any version is prepared, so a refused catalog leaves no half-installed store.
 */
export function prepareInstallation(
  documents: readonly LookupTableDocument[],
): ReadonlyMap<string, PreparedTable> {
  if (!isUnknownArray(documents)) {
    throw tagTableRefusal(
      new AxiomError('ENGINE_ERROR', 'lookup tables must be an array', '$'),
      0,
      undefined,
    );
  }
  const read: ReadLookupTableDocument[] = [];
  for (let tableIndex = 0; tableIndex < documents.length; tableIndex += 1) {
    const document = documents[tableIndex];
    const reading = readLookupTableDocument(document);
    if (!reading.ok) {
      const tableId = ownTableIdOf(document);
      throw tagTableRefusal(documentRefusalError(tableId, reading), tableIndex, tableId);
    }
    read.push(reading.document);
  }
  const problems = findInstallationProblems(read);
  const first = problems[0];
  if (first !== undefined) {
    throw tagTableRefusal(
      new AxiomError('ENGINE_ERROR', first.detail, first.tableId),
      first.tableIndex,
      first.tableId,
    );
  }
  const tables = new Map<string, PreparedTable>();
  for (let tableIndex = 0; tableIndex < read.length; tableIndex += 1) {
    const document = read[tableIndex];
    if (document === undefined) continue;
    try {
      addDocument(tables, prepare(document));
    } catch (error) {
      if (error instanceof AxiomError) {
        throw tagTableRefusal(error, tableIndex, document.tableId);
      }
      throw error;
    }
  }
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
 * Single-pass installation invariant check that captures the exact offending document index
 * at detection time so `prepareInstallation` and `datasetInstallationProblems` share one authority.
 */
function findInstallationProblems(
  documents: readonly LookupTableDocument[],
): readonly IndexedInstallationProblem[] {
  const problems: IndexedInstallationProblem[] = [];
  const versions = new Map<
    string,
    { readonly document: LookupTableDocument; readonly tableIndex: number }[]
  >();
  for (let tableIndex = 0; tableIndex < documents.length; tableIndex += 1) {
    const document = documents[tableIndex];
    if (document === undefined) continue;
    const known = versions.get(document.tableId);
    if (known === undefined) versions.set(document.tableId, [{ document, tableIndex }]);
    else known.push({ document, tableIndex });
  }
  for (const [tableId, group] of versions) {
    const first = group[0];
    if (first === undefined) continue;
    // A table id names one table, so its versions agree on what kind of table it is and how
    // it is clocked. A catalog that mixes them would let `in_set`, `lookup`
    // or `decide` answer from a version of another kind.
    const kinds = new Set<LookupTableDocument['kind']>();
    const bindings = new Set<LookupTableDocument['binding']>();
    let firstKindMismatch: number | undefined;
    let firstBindingMismatch: number | undefined;
    for (const entry of group) {
      kinds.add(entry.document.kind);
      bindings.add(entry.document.binding);
      if (firstKindMismatch === undefined && entry.document.kind !== first.document.kind) {
        firstKindMismatch = entry.tableIndex;
      }
      if (firstBindingMismatch === undefined && entry.document.binding !== first.document.binding) {
        firstBindingMismatch = entry.tableIndex;
      }
    }
    if (kinds.size > 1) {
      problems.push(
        indexedProblem(
          'inconsistent_table',
          tableId,
          `table ${tableId} is declared as more than one kind (${[...kinds].sort().join(', ')}); makes the table id name one table`,
          firstKindMismatch ?? first.tableIndex,
        ),
      );
    }
    if (bindings.size > 1) {
      problems.push(
        indexedProblem(
          'inconsistent_table',
          tableId,
          `table ${tableId} declares more than one clock binding (${[...bindings].sort().join(', ')}); makes the table id name one table`,
          firstBindingMismatch ?? first.tableIndex,
        ),
      );
    }
    const numbers = new Set<number>();
    for (const entry of group) {
      if (numbers.has(entry.document.tableVersion)) {
        problems.push(
          indexedProblem(
            'duplicate_version',
            tableId,
            `table ${tableId} version ${String(entry.document.tableVersion)} is declared twice`,
            entry.tableIndex,
          ),
        );
      }
      numbers.add(entry.document.tableVersion);
    }
    if (group.some((entry) => entry.document.binding === 'behavior') && group.length > 1) {
      problems.push(
        indexedProblem(
          'multiple_behavior_versions',
          tableId,
          `table ${tableId} is behavior-bound and pins to the case, so it declares one version`,
          group[1]?.tableIndex ?? first.tableIndex,
        ),
      );
      continue;
    }
    const windowsByVersion = new Map<
      number,
      {
        readonly tableIndex: number;
        readonly version: number;
        readonly from: number;
        readonly to: number;
      }
    >();
    for (const entry of group) {
      const from = entry.document.effectiveFrom;
      const to = entry.document.effectiveTo;
      // A repeated version number is already a problem of its own; comparing it with itself
      // would report the same mistake twice.
      if (from === undefined || to === undefined) continue;
      if (!windowsByVersion.has(entry.document.tableVersion)) {
        windowsByVersion.set(entry.document.tableVersion, {
          tableIndex: entry.tableIndex,
          version: entry.document.tableVersion,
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
          indexedProblem(
            'overlapping_window',
            tableId,
            `table ${tableId} versions ${String(previous.version)} and ${String(current.version)} have overlapping effective windows`,
            current.tableIndex,
          ),
        );
      }
      // A version's number increases with the window it covers, so an
      // older window carrying a higher number is a publication that went backwards.
      if (current.version <= previous.version) {
        problems.push(
          indexedProblem(
            'version_order',
            tableId,
            `table ${tableId} version ${String(current.version)} covers a later window than version ${String(previous.version)}; makes the version increase with each publication`,
            current.tableIndex,
          ),
        );
      }
    }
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
  return findInstallationProblems(documents).map(({ kind, tableId, detail }) => ({
    kind,
    tableId,
    detail,
  }));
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
