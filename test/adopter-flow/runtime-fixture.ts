import type {
  AccessOverlay,
  CompiledSchema,
  LookupTableDocument,
  MoneyValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The deployment facts an adopter holds after authoring: the schema identity, the table version
 * the artifact pins, the host's access policy and the records a case submits.
 *
 * Nothing here imports the authoring store or the compiler. The reproduction module reads this
 * file, so a report can be regenerated from the persisted deployment alone.
 */

export const SCHEMA_ID = 'adopter_clearance';
export const TABLE_ID = 't_band';
export const TABLE_VERSION = 1;
export const RECORD_DATE = '2026-11-24';

/** Sentinels the export test looks for: neither may reach a projection. */
export const WITHHELD_SENTINEL = 'write-only-secret-not-exported';
export const EXCLUDED_SENTINEL = 'legacy-note-not-exported';

/**
 * The decision table the artifact pins: a `behavior` table, so it takes no window and no clock.
 *
 * The keys are canonical decimal text because the table declares a `decimal` key column, and the
 * compute rule that reads it sums an integer member into a decimal field.
 */
const BAND_TABLE: LookupTableDocument = {
  tableId: TABLE_ID,
  tableVersion: TABLE_VERSION,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'points', primitive: 'decimal', role: 'key' },
    { columnId: 'band', primitive: 'string', role: 'output' },
  ],
  rows: [
    { rowId: 'row_low', key: ['0'], outcome: 'PASS', output: { band: 'LOW' } },
    { rowId: 'row_high', key: ['30'], outcome: 'PASS', output: { band: 'HIGH' } },
  ],
};

/** The authored text the dataset compiler reads; JSON is the one front door a table needs. */
export const BAND_TABLE_TEXT = `${JSON.stringify(BAND_TABLE, null, 2)}\n`;

/**
 * The host's resolved access policy. `f_secret` is `write_only`, so a stateless export may not
 * carry the hydrated value; every other field keeps the fail-closed `read_only` default.
 */
export const OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_only',
  rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
};

/** One money value in the amount the artifact's money field declares. */
export function money(minor: string): MoneyValue {
  return { minor, currency: 'USD', scale: 2 };
}

/**
 * A complete, realistic record: a case reference, a standard kind, an amount, the two values the
 * export must withhold, and one priced row.
 */
export function completeRecord(): Readonly<Record<string, WireValue>> {
  return {
    f_case_ref: 'CASE-1',
    f_kind: 'STANDARD',
    f_amount: money('100'),
    f_legacy_note: EXCLUDED_SENTINEL,
    f_secret: WITHHELD_SENTINEL,
    f_items: [{ f_code: 'A', f_qty: 30 }],
  };
}

/** The same record with one row's required member missing: the `BLOCKED` case. */
export function incompleteRecord(): Readonly<Record<string, WireValue>> {
  return { ...completeRecord(), f_items: [{ f_code: 'A' }] };
}

/** The same record with a negative amount: the server-tier rule's failing branch. */
export function negativeAmountRecord(): Readonly<Record<string, WireValue>> {
  return { ...completeRecord(), f_amount: money('-100') };
}

/** Whether a value is a plain JSON object, the only container a persisted fixture may be. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A fixture boundary, not the artifact's validator: it states the members this suite reads so a
 * file that is not an artifact is refused before it reaches the evaluator.
 */
function isCompiledSchema(value: unknown): value is CompiledSchema {
  if (!isRecord(value)) return false;
  const rules = value['rules'];
  const datasets = value['datasets'];
  return (
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields']) &&
    (rules === undefined || Array.isArray(rules)) &&
    (datasets === undefined || Array.isArray(datasets))
  );
}

/** The artifact a persisted file must hold, refused by name when it does not. */
export function asCompiledSchema(value: unknown, at: string): CompiledSchema {
  if (!isCompiledSchema(value)) throw new Error(`${at} is not a compiled artifact`);
  return value;
}

/** The same boundary for a table document. */
function isLookupTableDocument(value: unknown): value is LookupTableDocument {
  if (!isRecord(value)) return false;
  const binding = value['binding'];
  const kind = value['kind'];
  return (
    typeof value['tableId'] === 'string' &&
    typeof value['tableVersion'] === 'number' &&
    (binding === 'behavior' || binding === 'data') &&
    (kind === 'set' || kind === 'lookup' || kind === 'decision_table') &&
    (Array.isArray(value['rows']) || Array.isArray(value['values'])) &&
    (kind === 'set' || typeof value['hitPolicy'] === 'string')
  );
}

/** The table a persisted file must hold, refused by name when it does not. */
export function asLookupTable(value: unknown, at: string): LookupTableDocument {
  if (!isLookupTableDocument(value)) throw new Error(`${at} is not a lookup table document`);
  return value;
}

/** The record values a persisted projection must hold. */
export function asValues(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} is not a record`);
  return value;
}

/** The digests a persisted deployment is replayed against. */
export interface PersistedPin {
  readonly artifactSha256: string;
  readonly tableSha256: string;
  /** Present on a pin filed beside a report, absent on an admission-only pin. */
  readonly reportHash?: string;
}

/** A pin with both deployment digests, and the report digest when the pin states one. */
export function asPin(value: unknown, at: string): PersistedPin {
  const record = asValues(value, at);
  const artifactSha256 = record['artifactSha256'];
  const tableSha256 = record['tableSha256'];
  const reportHash = record['reportHash'];
  if (typeof artifactSha256 !== 'string' || typeof tableSha256 !== 'string') {
    throw new Error(`${at} does not state the artifact and table digests`);
  }
  if (reportHash !== undefined && typeof reportHash !== 'string') {
    throw new Error(`${at} states a report digest that is not text`);
  }
  return {
    artifactSha256,
    tableSha256,
    ...(reportHash === undefined ? {} : { reportHash }),
  };
}
