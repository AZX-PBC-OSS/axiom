import { compileDataset } from '@azx-pbc/axiom-compiler';
import type { DatasetDiagnostic } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  canonicalHash,
  DATASET_SCALAR_PRIMITIVES,
  daysFromCivil,
  IDENTIFIER_PATTERN,
  isRecord,
  parsePlainDate,
  toMoneyValue,
  tryDecimalString,
  UNIT_CODE_PATTERN,
} from '@azx-pbc/axiom-runtime';
import type {
  DatasetColumn,
  HitPolicy,
  LookupRow,
  Outcome,
  QuantityValue,
  ScalarWireValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { authoringRefusal, datasetDiagnosticRefusal } from '../store/refusals.js';
import type { AuthoringRefusal } from '../store/refusals.js';
import { AuthoringError } from './error.js';

/**
 * The authored dataset document, as an authoring store holds it.
 *
 * It is `spec/metaschema/dataset.v1.json` in the author's own state: the table's identity, its
 * clock binding, its kind and — for a keyed table — the declared columns, the rows and the hit
 * policy. The shape is the closed contract rather than a second one, and the two facts the
 * metaschema states conditionally are stated by the type instead of left to a runtime check:
 *
 * - a `data` table carries `[effectiveFrom, effectiveTo)` and a `behavior` table carries no range
 *   at all (`DATA-2.1.2`, `DATA-2.1.3`), so the binding is a discriminated union;
 * - `COLLECT` carries its `collectLimit` and the other policies carry none (`DATA-3.1.5`);
 * - a `PASS` decision row carries its `output` and a lookup row carries no `outcome`
 *   (`DATA-1.2.4`).
 *
 * A value no state of the contract admits is therefore unrepresentable here, and the compiler's
 * own dataset stage is the candidate gate the store holds every rewrite to.
 */

/** The identity every table states, `DATA-1.1.1`. */
export interface AuthoredDatasetIdentity {
  readonly tableId: string;
  readonly tableVersion: number;
}

/** Which clock a table binds to, and the half-open window a `data` table must declare. */
export type AuthoredDatasetBinding =
  | { readonly binding: 'behavior' }
  | {
      readonly binding: 'data';
      /** The first civil date the table answers for, inclusive. */
      readonly effectiveFrom: string;
      /** The first civil date it no longer answers for, exclusive. */
      readonly effectiveTo: string;
    };

/** The hit policy a keyed table resolves with, and the cap `COLLECT` must state. */
export type AuthoredHitPolicy =
  | { readonly hitPolicy: 'UNIQUE' }
  | { readonly hitPolicy: 'FIRST' }
  | { readonly hitPolicy: 'COLLECT'; readonly collectLimit: number };

/** One lookup row: a composite key and the output every hit returns. */
export interface AuthoredLookupRow {
  readonly rowId: string;
  /** One scalar per key column, in declaration order. */
  readonly key: readonly ScalarWireValue[];
  readonly output: Readonly<Record<string, ScalarWireValue>>;
}

/**
 * One decision-table row.
 *
 * A `PASS` row states an output because it is the row that decides a result; another verdict may
 * carry one, because the metaschema admits it, but need not.
 */
export type AuthoredDecisionRow =
  | {
      readonly rowId: string;
      readonly key: readonly ScalarWireValue[];
      readonly outcome: 'PASS';
      readonly output: Readonly<Record<string, ScalarWireValue>>;
    }
  | {
      readonly rowId: string;
      readonly key: readonly ScalarWireValue[];
      readonly outcome: Exclude<Outcome, 'PASS'>;
      readonly output?: Readonly<Record<string, ScalarWireValue>>;
    };

/** A `set` table: its closed membership domain and nothing else (`DATA-1.2.1`). */
export type AuthoredSetTable = AuthoredDatasetIdentity &
  AuthoredDatasetBinding & {
    readonly kind: 'set';
    readonly values: readonly ScalarWireValue[];
  };

/** A keyed table that resolves without a verdict: every row carries an output. */
export type AuthoredLookupTable = AuthoredDatasetIdentity &
  AuthoredDatasetBinding &
  AuthoredHitPolicy & {
    readonly kind: 'lookup';
    readonly columns: readonly DatasetColumn[];
    readonly rows: readonly AuthoredLookupRow[];
  };

/** A keyed table whose rows state a verdict. */
export type AuthoredDecisionTable = AuthoredDatasetIdentity &
  AuthoredDatasetBinding &
  AuthoredHitPolicy & {
    readonly kind: 'decision_table';
    readonly columns: readonly DatasetColumn[];
    readonly rows: readonly AuthoredDecisionRow[];
  };

/** Every dataset document the authoring store holds. */
export type AuthoredDatasetDocument =
  | AuthoredSetTable
  | AuthoredLookupTable
  | AuthoredDecisionTable;

/**
 * What a caller states to start a table.
 *
 * The kind, the clock binding and the hit policy are design decisions, so they are constructor
 * arguments rather than edits: a published table's policy is part of what its rows mean, and
 * `binding` decides whether a range exists at all. The `set` arm states no policy because a set has
 * no rows to resolve; the keyed arm must state one.
 */
export type CreateDatasetOptions = AuthoredDatasetIdentity &
  (
    | ({ readonly kind: 'set' } & AuthoredDatasetBinding)
    | ({ readonly kind: 'lookup' | 'decision_table' } & AuthoredDatasetBinding & AuthoredHitPolicy)
  );

/** One civil date a command or the constructor states, as its own refusal names it. */
function civilDay(member: string, text: string): number {
  try {
    const date = parsePlainDate(text, member);
    return daysFromCivil(date.year, date.month, date.day);
  } catch {
    throw new AuthoringError(
      `\`${member}\` is \`${text}\`; write a civil date that exists, as \`2026-01-31\`.`,
    );
  }
}

/** The window a `data` binding states, which is half-open and therefore non-empty. */
function checkedWindow(effectiveFrom: string, effectiveTo: string): void {
  if (civilDay('effectiveFrom', effectiveFrom) >= civilDay('effectiveTo', effectiveTo)) {
    throw new AuthoringError(
      `\`effectiveFrom\` is \`${effectiveFrom}\` and \`effectiveTo\` is \`${effectiveTo}\`; the range is half-open \`[effectiveFrom, effectiveTo)\` and must not be empty.`,
    );
  }
}

/** The cap a `COLLECT` policy states: the metaschema bounds it to 1–1000. */
function checkedCollectLimit(collectLimit: number): number {
  if (!Number.isSafeInteger(collectLimit) || collectLimit < 1 || collectLimit > 1000) {
    throw new AuthoringError(
      `\`collectLimit\` is ${String(collectLimit)}; a \`COLLECT\` table states a whole number from 1 to 1000.`,
    );
  }
  return collectLimit;
}

/**
 * Starts a table in an explicit identity, binding and policy.
 *
 * The document it returns is a draft, not a table a compiler admits: a `set` has no `values` yet
 * and a keyed table declares no `columns`, so the first `setDatasetValues` or `setDatasetColumns`
 * is the dispatch that completes it. That is the same starting state `createEmptySchema` states,
 * and the store reports what the compiler says about it rather than inventing a default domain.
 */
export function createDatasetTable(options: CreateDatasetOptions): AuthoredDatasetDocument {
  const { tableId, tableVersion } = options;
  if (!IDENTIFIER_PATTERN.test(tableId)) {
    throw new AuthoringError(
      `\`tableId\` is \`${tableId}\`; write a lower-case identifier: a letter first, then up to 63 lower-case letters, digits or underscores.`,
    );
  }
  if (!Number.isSafeInteger(tableVersion) || tableVersion < 1) {
    throw new AuthoringError(
      `\`tableVersion\` is ${String(tableVersion)}; write a positive whole number.`,
    );
  }
  const identity: AuthoredDatasetIdentity = { tableId, tableVersion };
  const binding: AuthoredDatasetBinding =
    options.binding === 'data'
      ? {
          binding: 'data',
          effectiveFrom: options.effectiveFrom,
          effectiveTo: options.effectiveTo,
        }
      : { binding: 'behavior' };
  if (binding.binding === 'data') checkedWindow(binding.effectiveFrom, binding.effectiveTo);
  if (options.kind === 'set') {
    return { ...identity, ...binding, kind: 'set', values: [] };
  }
  const policy: AuthoredHitPolicy =
    options.hitPolicy === 'COLLECT'
      ? { hitPolicy: 'COLLECT', collectLimit: checkedCollectLimit(options.collectLimit) }
      : { hitPolicy: options.hitPolicy };
  return { ...identity, ...binding, ...policy, kind: options.kind, columns: [], rows: [] };
}

/**
 * The restricted-JCS SHA-256 of the document, `DATA-4.1.2`.
 *
 * This is the digest an artifact pins and a resolution records. The authored document states the
 * metaschema's own members, so the hash is computed over the document itself by the one canonical
 * authority in the repository rather than a second serializer.
 */
export function datasetDigest(document: AuthoredDatasetDocument): string {
  return canonicalHash(document);
}

/** One loaded dataset document, or the reason the text is not one. */
export type DatasetDocumentRead =
  | { readonly ok: true; readonly document: AuthoredDatasetDocument }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function unreadable(detail: string): DatasetDocumentRead {
  return { ok: false, refusal: authoringRefusal('INVALID_STRUCTURE', '$', detail) };
}

/** One wire cell as a dataset scalar, or `undefined` when it is outside the scalar set. */
function scalarCell(value: WireValue | undefined): ScalarWireValue | undefined {
  return value !== undefined && isDatasetScalar(value) ? value : undefined;
}

/**
 * A measured quantity as a dataset scalar states it, `MODEL-2.1.21`.
 *
 * The dataset declares no unit domain on a column, so the value carries its own unit and the
 * metaschema checks the pair's spelling only: canonical decimal text and a lower-case unit code.
 * The member set is closed, because `unevaluatedProperties: false` is the contract's.
 */
export function isQuantityValue(value: unknown): value is QuantityValue {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 2 || !Object.hasOwn(value, 'value') || !Object.hasOwn(value, 'unit')) {
    return false;
  }
  const text = value['value'];
  const unit = value['unit'];
  return (
    typeof text === 'string' &&
    tryDecimalString(text) !== undefined &&
    typeof unit === 'string' &&
    UNIT_CODE_PATTERN.test(unit)
  );
}

/**
 * Whether a value is a dataset scalar, `spec/metaschema/dataset.v1.json` `$defs/scalar`.
 *
 * The runtime decides this for its own store, but the predicate is not on its public entry; the
 * decision is restated here through the runtime's own money reader, so a value the wire boundary
 * refuses as money is refused here too. Anything that is not an `AxiomError` is a programmer error
 * in the reader and is rethrown rather than reported as "not a scalar".
 */
export function isDatasetScalar(value: unknown): value is ScalarWireValue {
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isSafeInteger(value) && !Object.is(value, -0);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    toMoneyValue(value);
    return true;
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return isQuantityValue(value);
  }
}

function outputRecord(
  output: Readonly<Record<string, WireValue>>,
): Readonly<Record<string, ScalarWireValue>> | undefined {
  const members: [string, ScalarWireValue][] = [];
  for (const [name, value] of Object.entries(output)) {
    const cell = scalarCell(value);
    if (cell === undefined) return undefined;
    members.push([name, cell]);
  }
  // Define own properties rather than assigning them, so a `__proto__` member stays data.
  return Object.fromEntries(members);
}

function loadedRow(row: {
  readonly rowId: string;
  readonly key: readonly WireValue[];
}): readonly ScalarWireValue[] | undefined {
  const key: ScalarWireValue[] = [];
  for (const value of row.key) {
    const cell = scalarCell(value);
    if (cell === undefined) return undefined;
    key.push(cell);
  }
  return key;
}

/**
 * The authored document a `dataset.v1.json` states, or the reason the compiler refuses it.
 *
 * The compiler is the door: its restricted-JSON ingestion, closed metaschema and semantic checks
 * run before this walk, so an accepted document is one an editable store can hold. The walk then
 * states the closed shape as the authored union — the two conditional facts the metaschema cannot
 * express as a type are checked here, and a disagreement is a refusal rather than a cast.
 */
export function readDatasetDocument(source: string): DatasetDocumentRead {
  const compiled = compileDataset({ format: 'json', text: source });
  if (!compiled.ok) {
    const first: DatasetDiagnostic | undefined = compiled.diagnostics[0];
    if (first === undefined)
      return unreadable('the dataset compiler refused the text and stated no reason');
    return { ok: false, refusal: datasetDiagnosticRefusal(first) };
  }
  const table = compiled.dataset.document;
  const identity: AuthoredDatasetIdentity = {
    tableId: table.tableId,
    tableVersion: table.tableVersion,
  };
  const binding: AuthoredDatasetBinding | undefined =
    table.binding === 'data'
      ? table.effectiveFrom === undefined || table.effectiveTo === undefined
        ? undefined
        : { binding: 'data', effectiveFrom: table.effectiveFrom, effectiveTo: table.effectiveTo }
      : { binding: 'behavior' };
  if (binding === undefined) {
    return unreadable(
      `table ${table.tableId} binds to \`data\` and states no effective range; the compiler's metaschema admitted it, which is a disagreement between the two`,
    );
  }
  if (table.kind === 'set') {
    const values: ScalarWireValue[] = [];
    for (const value of table.values ?? []) {
      const cell = scalarCell(value);
      if (cell === undefined)
        return unreadable(`table ${table.tableId} states a non-scalar membership value`);
      values.push(cell);
    }
    return { ok: true, document: { ...identity, ...binding, kind: 'set', values } };
  }
  const columns = table.columns;
  const compiledRows = table.rows;
  const hitPolicy = table.hitPolicy;
  if (columns === undefined || compiledRows === undefined || hitPolicy === undefined) {
    return unreadable(
      `table ${table.tableId} is a \`${table.kind}\` and states no columns, rows or hit policy; the compiled document must carry all three`,
    );
  }
  const policy: AuthoredHitPolicy | undefined = hitPolicyFrom(table.collectLimit, hitPolicy);
  if (policy === undefined) {
    return unreadable(
      `table ${table.tableId} states \`collectLimit\` ${String(table.collectLimit)} for \`${hitPolicy}\`; only \`COLLECT\` states a cap and it states one`,
    );
  }
  if (table.kind === 'lookup') {
    const rows = lookupRows(compiledRows);
    if (rows === undefined) {
      return unreadable(
        `table ${table.tableId} states a row outside the lookup contract: every lookup row carries an output and no outcome`,
      );
    }
    return {
      ok: true,
      document: {
        ...identity,
        ...binding,
        ...policy,
        kind: 'lookup',
        columns,
        rows,
      },
    };
  }
  const rows = decisionRows(compiledRows);
  if (rows === undefined) {
    return unreadable(
      `table ${table.tableId} states a row outside the decision-table contract: every row carries an outcome, and a PASS row also carries an output`,
    );
  }
  return {
    ok: true,
    document: { ...identity, ...binding, ...policy, kind: 'decision_table', columns, rows },
  };
}

function hitPolicyFrom(
  collectLimit: number | undefined,
  hitPolicy: HitPolicy,
): AuthoredHitPolicy | undefined {
  if (hitPolicy === 'COLLECT') {
    return collectLimit === undefined ? undefined : { hitPolicy, collectLimit };
  }
  return collectLimit === undefined ? { hitPolicy } : undefined;
}

function lookupRows(rows: readonly LookupRow[]): readonly AuthoredLookupRow[] | undefined {
  const loaded: AuthoredLookupRow[] = [];
  for (const row of rows) {
    if (row.outcome !== undefined || row.output === undefined) return undefined;
    const key = loadedRow(row);
    const output = outputRecord(row.output);
    if (key === undefined || output === undefined) return undefined;
    loaded.push({ rowId: row.rowId, key, output });
  }
  return loaded;
}

function decisionRows(rows: readonly LookupRow[]): readonly AuthoredDecisionRow[] | undefined {
  const loaded: AuthoredDecisionRow[] = [];
  for (const row of rows) {
    if (row.outcome === undefined) return undefined;
    const key = loadedRow(row);
    if (key === undefined) return undefined;
    const output = row.output === undefined ? undefined : outputRecord(row.output);
    if (row.output !== undefined && output === undefined) return undefined;
    if (row.outcome === 'PASS') {
      if (output === undefined) return undefined;
      loaded.push({ rowId: row.rowId, key, outcome: 'PASS', output });
      continue;
    }
    loaded.push({
      rowId: row.rowId,
      key,
      outcome: row.outcome,
      ...(output === undefined ? {} : { output }),
    });
  }
  return loaded;
}

/**
 * The primitives a dataset column may declare, from the runtime's one registry.
 *
 * A dataset scalar is the runtime's vocabulary (`DATASET_SCALAR_PRIMITIVES`, derived from the
 * metaschema enum), not a list this package maintains: a record or an array is never a column,
 * and `quantity` is a scalar a column may declare. The store's cell kinds read the same registry,
 * so a host can write every column the compiler admits.
 */
export const DATASET_PRIMITIVES: readonly DatasetColumn['primitive'][] = DATASET_SCALAR_PRIMITIVES;

/** The roles a column states, `DATA-1.2.2`. */
export const DATASET_COLUMN_ROLES: readonly DatasetColumn['role'][] = ['key', 'output'];

/** The hit policies the closed contract enumerates. */
export const DATASET_HIT_POLICIES: readonly HitPolicy[] = ['UNIQUE', 'FIRST', 'COLLECT'];

/** The outcomes a decision row states. */
export const DATASET_OUTCOMES: readonly Outcome[] = ['PASS', 'FAIL', 'UNKNOWN', 'DEFERRED'];
