import { afterAll, describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type {
  CompileOptions,
  CompiledDatasetDeclaration,
  SchemaDiagnostic,
} from '@azx-pbc/axiom-compiler';
import {
  evaluate,
  type CompiledSchema,
  type EvaluationEnv,
  type LookupTableDocument,
  type Outcome,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The DSL acceptance table: one cell per capability an adopter reads in the documentation.
 *
 * Each row is a complete, minimal document plus a record. The document is compiled once, at
 * collection, and evaluated in the case; the assertion names the exact value the record
 * produced or the exact diagnostic code the compile (or the evaluation) refused with. A row
 * is never a compile-only claim: a value cell states the value, and a refusal cell states the
 * code and, where the code alone is ambiguous, its parameters.
 *
 * ## The built-in signatures this table pins
 *
 * The strings and dates groups pin the operators the builtin-completion lane adds, with the
 * signatures the acceptance contract states:
 *
 *     abs(x)                       ceil(x)                     floor(x)
 *     avg(xs)                      median(xs)                  first(xs)   last(xs)
 *     replace(s, find, with)       split(s, separator)         join(xs, separator)
 *     substring(s, start, length)  index_of(s, part)           add_years(date, n)
 *     start_of_day(instant)
 *
 * `substring` counts code points from `start` and takes `length` — the SQL/Excel-shaped form,
 * not JavaScript's `(start, end)`. `start_of_day` answers the UTC day start, because the
 * language carries no timezone database.
 *
 * ## Gaps
 *
 * A capability the build does not implement yet must still be recorded, not hidden. A row
 * with a `lane` is expected to fail while the compiler refuses the capability as unknown or
 * throws before it can type it; that row registers with `it.fails(... — owner: <lane>)`. The
 * check is narrow: a compile that throws, or a diagnostic `UNKNOWN_IDENTIFIER` naming the
 * capability, is a gap. A `TYPE_MISMATCH` is never a gap — it means the build has an opinion
 * that disagrees with this contract, and the suite must fail and say so. Once the capability
 * compiles, the row registers as an ordinary test and a wrong answer fails the suite.
 */

type Field = Record<string, unknown>;
type Document = Record<string, unknown>;

const SCHEMA_ID = 'dsl_acceptance';
const SCHEMA_VERSION = 1;
const OUT_ID = 'f_out';
const RULE_ID = 'r_out';

/** The exact assertion a row makes. */
type Expected =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'rule'; readonly status: Outcome }
  | { readonly kind: 'compile'; readonly code: string }
  | {
      readonly kind: 'diagnostic';
      readonly code: string;
      readonly params?: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: 'gate';
      readonly gateId: string;
      readonly itemId: string;
      readonly status: Outcome;
    };

interface RowEnv {
  readonly capabilities?: readonly string[];
  readonly recordDate?: string;
  /** `false` compiles the pin but hands the evaluation no store: the missing-table case. */
  readonly withStore?: boolean;
}

interface CaseRow {
  readonly name: string;
  /** The operator or surface this cell proves; used only for the gap message. */
  readonly capability: string;
  readonly document: Document;
  readonly record: Readonly<Record<string, unknown>>;
  readonly expression: string;
  readonly expected: Expected;
  readonly env?: RowEnv;
  readonly tables?: readonly LookupTableDocument[];
  readonly ruleId?: string;
  /** The builtin-completion lane, present only while the capability is expected to be absent. */
  readonly lane?: string;
}

// ---------------------------------------------------------------------------------------------
// Field and document builders.
// ---------------------------------------------------------------------------------------------

const text = (fieldId = 'f_text'): Field => ({ fieldId, primitive: 'string', control: 'text' });
const integer = (fieldId = 'f_count'): Field => ({
  fieldId,
  primitive: 'integer',
  control: 'integer',
});
const decimal = (fieldId = 'f_amount'): Field => ({
  fieldId,
  primitive: 'decimal',
  control: 'decimal',
});
const boolean = (fieldId = 'f_flag'): Field => ({
  fieldId,
  primitive: 'boolean',
  control: 'checkbox',
});
const stringArray = (fieldId = 'f_tags'): Field => ({
  fieldId,
  primitive: 'array',
  control: 'tags',
  items: { primitive: 'string' },
  rowKey: { mode: 'assigned' },
});
const decimalArray = (fieldId = 'f_scores'): Field => ({
  fieldId,
  primitive: 'array',
  control: 'tags',
  items: { primitive: 'decimal' },
  rowKey: { mode: 'assigned' },
});
const moneyArray = (fieldId = 'f_fees'): Field => ({
  fieldId,
  primitive: 'array',
  control: 'tags',
  items: { primitive: 'money', currency: 'AUD', scale: 2 },
  rowKey: { mode: 'assigned' },
});
const rowsArray = (): Field => ({
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_code' },
  fields: [
    { fieldId: 'f_code', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  ],
});

const outString = (): Field => ({ fieldId: OUT_ID, primitive: 'string', control: 'text' });
const outInteger = (): Field => ({ fieldId: OUT_ID, primitive: 'integer', control: 'integer' });
const outDecimal = (): Field => ({ fieldId: OUT_ID, primitive: 'decimal', control: 'decimal' });
const outBoolean = (): Field => ({ fieldId: OUT_ID, primitive: 'boolean', control: 'checkbox' });
const outDate = (): Field => ({ fieldId: OUT_ID, primitive: 'date', control: 'date' });
const outInstant = (): Field => ({ fieldId: OUT_ID, primitive: 'instant', control: 'datetime' });
const outMoney = (): Field => ({
  fieldId: OUT_ID,
  primitive: 'money',
  currency: 'AUD',
  scale: 2,
  control: 'money',
});
const outStrings = (): Field => ({
  fieldId: OUT_ID,
  primitive: 'array',
  control: 'tags',
  items: { primitive: 'string' },
  rowKey: { mode: 'assigned' },
});

/** A document whose single rule computes `expression` into `out`. */
function computeDocument(
  expression: string,
  out: Field,
  inputs: readonly Field[] = [],
  datasets: readonly LookupTableDocument[] = [],
  contextRoots: readonly Field[] = [],
): Document {
  return {
    schemaId: SCHEMA_ID,
    schemaVersion: SCHEMA_VERSION,
    exprVersion: 1,
    fields: [...inputs, out],
    ...(contextRoots.length === 0 ? {} : { context: { roots: contextRoots } }),
    ...(datasets.length === 0
      ? {}
      : {
          datasets: datasets.map((table) => ({
            tableId: table.tableId,
            tableVersion: table.tableVersion,
          })),
        }),
    rules: [
      {
        ruleId: RULE_ID,
        kind: 'compute',
        scope: 'field',
        fieldId: OUT_ID,
        evaluateOn: 'client',
        expr: expression,
      },
    ],
  };
}

interface RowOptions {
  readonly record?: Readonly<Record<string, unknown>>;
  readonly inputs?: readonly Field[];
  readonly contextRoots?: readonly Field[];
  readonly lane?: string;
  readonly env?: RowEnv;
  readonly tables?: readonly LookupTableDocument[];
}

/** A row that compiles and evaluates `expression` to `value`. */
function valueCase(
  name: string,
  capability: string,
  expression: string,
  out: Field,
  value: unknown,
  options: RowOptions = {},
): CaseRow {
  return {
    name,
    capability,
    document: computeDocument(
      expression,
      out,
      options.inputs,
      options.tables,
      options.contextRoots,
    ),
    record: options.record ?? {},
    expression,
    expected: { kind: 'value', value },
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.tables === undefined ? {} : { tables: options.tables }),
    ...(options.lane === undefined ? {} : { lane: options.lane }),
  };
}

/** A row whose expression is decided but not by a value: the empty folds answer `UNKNOWN`. */
function statusCase(
  name: string,
  capability: string,
  expression: string,
  out: Field,
  status: Outcome,
  options: RowOptions = {},
): CaseRow {
  return {
    name,
    capability,
    document: computeDocument(
      expression,
      out,
      options.inputs,
      options.tables,
      options.contextRoots,
    ),
    record: options.record ?? {},
    expression,
    expected: { kind: 'rule', status },
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.tables === undefined ? {} : { tables: options.tables }),
    ...(options.lane === undefined ? {} : { lane: options.lane }),
  };
}

/** A row whose document must be refused at compile time with `code`. */
function compileCase(
  name: string,
  capability: string,
  expression: string,
  out: Field,
  code: string,
  options: RowOptions = {},
): CaseRow {
  return {
    name,
    capability,
    document: computeDocument(
      expression,
      out,
      options.inputs,
      options.tables,
      options.contextRoots,
    ),
    record: options.record ?? {},
    expression,
    expected: { kind: 'compile', code },
    ...(options.tables === undefined ? {} : { tables: options.tables }),
    ...(options.lane === undefined ? {} : { lane: options.lane }),
  };
}

// ---------------------------------------------------------------------------------------------
// Tables and the documents that read them.
// ---------------------------------------------------------------------------------------------

const BAND_TABLE: LookupTableDocument = {
  tableId: 't_band',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'kind', primitive: 'string', role: 'key' },
    { columnId: 'points', primitive: 'decimal', role: 'output' },
  ],
  rows: [{ rowId: 'row_a', key: ['a'], output: { points: '1.5' } }],
};

const CODE_SET: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['alpha', 'beta'],
};

const SCORE_ONE_KEY: LookupTableDocument = {
  tableId: 't_score',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'kind', primitive: 'string', role: 'key' },
    { columnId: 'points', primitive: 'decimal', role: 'output' },
  ],
  rows: [{ rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '2' } }],
};

const SCORE_TWO_KEYS: LookupTableDocument = {
  tableId: 't_score2',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'kind', primitive: 'string', role: 'key' },
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'points', primitive: 'decimal', role: 'output' },
  ],
  rows: [{ rowId: 'row_a', key: ['a', 'METRO'], outcome: 'PASS', output: { points: '2.5' } }],
};

/** A `data` table whose window no supplied as-of date below 2026 reaches. */
const WINDOW_TABLE: LookupTableDocument = {
  tableId: 't_window',
  tableVersion: 1,
  binding: 'data',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
  columns: [
    { columnId: 'kind', primitive: 'string', role: 'key' },
    { columnId: 'points', primitive: 'decimal', role: 'output' },
  ],
  rows: [{ rowId: 'row_a', key: ['a'], output: { points: '1.5' } }],
};

const LOOKUP_DOCUMENT = computeDocument(
  'lookup(t_band, [f_kind]).points',
  outDecimal(),
  [text('f_kind')],
  [BAND_TABLE],
);

const IN_SET_DOCUMENT = computeDocument(
  'in_set(t_codes, f_name)',
  outBoolean(),
  [text('f_name')],
  [CODE_SET],
);

const DECIDE_ONE_DOCUMENT = computeDocument(
  'decide_keys(t_score, [f_kind]).points',
  outDecimal(),
  [text('f_kind')],
  [SCORE_ONE_KEY],
);

const DECIDE_MULTI_DOCUMENT = computeDocument(
  'decide_keys(t_score2, [f_kind, f_region]).points',
  outDecimal(),
  [text('f_kind'), text('f_region')],
  [SCORE_TWO_KEYS],
);

const STALE_AS_OF_DOCUMENT = computeDocument(
  'lookup(t_window, [f_kind], date "2025-06-01").points',
  outDecimal(),
  [text('f_kind')],
  [WINDOW_TABLE],
);

// ---------------------------------------------------------------------------------------------
// Gate, step and signature documents.
// ---------------------------------------------------------------------------------------------

const GATE_MESSAGES = {
  'validate.check': { en: 'The check must hold.' },
  'gate.blocked': { en: 'The gate is closed.' },
  'gate.rule_ok': { en: 'The referenced rule passes.' },
  'gate.no_blocking': { en: 'Nothing blocks.' },
};

const GATE_DOCUMENT: Document = {
  schemaId: SCHEMA_ID,
  schemaVersion: SCHEMA_VERSION,
  exprVersion: 1,
  primaryGateId: 'r_gate',
  fields: [boolean('f_flag')],
  rules: [
    {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.check',
      expr: 'f_flag',
    },
    {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'gate.blocked',
      expr: 'true',
      gate: {
        hard: true,
        items: [
          { itemId: 'g_ok', expr: 'rule_ok("r_check")', messageKey: 'gate.rule_ok' },
          { itemId: 'g_nb', expr: 'no_blocking("validate")', messageKey: 'gate.no_blocking' },
        ],
      },
    },
  ],
  messages: GATE_MESSAGES,
};

const STEP_MESSAGES = {
  'layout.step': { en: 'Details' },
  'gate.blocked': { en: 'The gate is closed.' },
  'gate.required_in': { en: 'Every required value in the step is present.' },
  'gate.rule_ok_in': { en: 'Every rule in the step passes.' },
  'required.name': { en: 'A name is required.' },
  'validate.name': { en: 'The name must not be empty.' },
};

const STEP_DOCUMENT: Document = {
  schemaId: SCHEMA_ID,
  schemaVersion: SCHEMA_VERSION,
  exprVersion: 1,
  primaryGateId: 'r_gate',
  fields: [text('f_name')],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'step_one',
          titleKey: 'layout.step',
          children: [{ kind: 'field', fieldId: 'f_name', colSpan: 1 }],
        },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      messageKey: 'required.name',
      expr: 'true',
    },
    {
      ruleId: 'r_name_shape',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.name',
      expr: 'len(f_name ?? "") > 0',
    },
    {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'gate.blocked',
      expr: 'true',
      gate: {
        hard: true,
        items: [
          { itemId: 'g_req', expr: 'required_in("step_one")', messageKey: 'gate.required_in' },
          { itemId: 'g_ok', expr: 'rule_ok_in("step_one")', messageKey: 'gate.rule_ok_in' },
        ],
      },
    },
  ],
  messages: STEP_MESSAGES,
};

/**
 * The digest of the coverage `[f_amount]` holding `"5"` at schema version 1, pinning
 * CANON-4.1.1 independently of the implementation:
 * `sha256(canonical({ coveredTargets: [{ fieldId: "f_amount" }], dataHash:
 * sha256(canonical([{ fieldId: "f_amount", valueDigest: sha256(canonical("5")) }])),
 * schemaVersion: 1 }))`.
 */
const DIGEST_OF_AMOUNT_FIVE = 'af9f646d8cf950e56863815e1138ab1256e8134466d29e81d4089e63939a4973';

const DIGEST_DOCUMENT = computeDocument('digest([f_amount], context.schema_version)', outString(), [
  decimal('f_amount'),
  {
    fieldId: 'f_signature',
    primitive: 'signature_ref',
    control: 'signature_capture',
    covers: ['f_amount'],
  },
]);

// ---------------------------------------------------------------------------------------------
// The table.
// ---------------------------------------------------------------------------------------------

const CASES: readonly CaseRow[] = [
  // -------------------------------------------------------------------------------------------
  // Strings
  // -------------------------------------------------------------------------------------------
  valueCase('strings.length counts code points', 'len', 'len(f_text)', outInteger(), 6, {
    inputs: [text('f_text')],
    record: { f_text: 'héllo😀' },
  }),
  valueCase('strings.lower is ASCII-only', 'lower', 'lower(f_text)', outString(), 'Äbc', {
    inputs: [text('f_text')],
    record: { f_text: 'ÄBC' },
  }),
  valueCase('strings.upper is ASCII-only', 'upper', 'upper(f_text)', outString(), 'äBC', {
    inputs: [text('f_text')],
    record: { f_text: 'äbc' },
  }),
  valueCase('strings.trim removes ASCII whitespace', 'trim', 'trim(f_text)', outString(), 'x', {
    inputs: [text('f_text')],
    record: { f_text: ' \t x\r\n' },
  }),
  valueCase(
    'strings.starts_with is a literal prefix test',
    'starts_with',
    'starts_with(f_text, "ABC")',
    outBoolean(),
    true,
    { inputs: [text('f_text')], record: { f_text: 'ABC-1' } },
  ),
  valueCase(
    'strings.ends_with is a literal suffix test',
    'ends_with',
    'ends_with(f_text, ".csv")',
    outBoolean(),
    true,
    {
      inputs: [text('f_text')],
      record: { f_text: 'report.csv' },
    },
  ),
  valueCase(
    'strings.contains is a literal substring test',
    'contains',
    'contains(f_text, "ell")',
    outBoolean(),
    true,
    {
      inputs: [text('f_text')],
      record: { f_text: 'hello' },
    },
  ),
  valueCase(
    'strings.ascii_match supports anchors, classes and bounded quantifiers',
    'ascii_match',
    'ascii_match(f_text, "^ABC-[0-9]{3}$")',
    outBoolean(),
    true,
    { inputs: [text('f_text')], record: { f_text: 'ABC-123' } },
  ),
  valueCase(
    'strings.ascii_match supports a negated character class',
    'ascii_match',
    'ascii_match(f_text, "^a[^0-9]c$")',
    outBoolean(),
    true,
    { inputs: [text('f_text')], record: { f_text: 'abc' } },
  ),
  valueCase(
    'strings.ascii_match supports groups and alternation',
    'ascii_match',
    'ascii_match(f_text, "^(ab|cd)+$")',
    outBoolean(),
    true,
    { inputs: [text('f_text')], record: { f_text: 'abcd' } },
  ),
  valueCase(
    'strings.ascii_match supports a repeated range',
    'ascii_match',
    'ascii_match(f_text, "^[a-z]{2,3}$")',
    outBoolean(),
    true,
    { inputs: [text('f_text')], record: { f_text: 'abc' } },
  ),
  valueCase(
    'strings.ascii_match supports an escaped dot',
    'ascii_match',
    'ascii_match(f_text, "^a\\\\.c$")',
    outBoolean(),
    true,
    { inputs: [text('f_text')], record: { f_text: 'a.c' } },
  ),
  compileCase(
    'strings.ascii_match refuses lookaround',
    'ascii_match',
    'ascii_match(f_text, "(?=x)")',
    outBoolean(),
    'PATTERN_UNSUPPORTED',
    { inputs: [text('f_text')], record: { f_text: 'x' } },
  ),
  compileCase(
    'strings.ascii_match refuses a shorthand escape',
    'ascii_match',
    'ascii_match(f_text, "\\\\d+")',
    outBoolean(),
    'PATTERN_UNSUPPORTED',
    { inputs: [text('f_text')], record: { f_text: '123' } },
  ),
  valueCase(
    'strings.replace substitutes text',
    'replace',
    'replace(f_text, "b", "X")',
    outString(),
    'aXc',
    { inputs: [text('f_text')], record: { f_text: 'abc' }, lane: 'builtin-completion/strings' },
  ),
  valueCase(
    'strings.split divides on a separator',
    'split',
    'split(f_text, ",")',
    outStrings(),
    ['a', 'b', 'c'],
    { inputs: [text('f_text')], record: { f_text: 'a,b,c' }, lane: 'builtin-completion/strings' },
  ),
  valueCase(
    'strings.join joins with a separator',
    'join',
    'join(f_tags, "/")',
    outString(),
    'a/b/c',
    {
      inputs: [stringArray('f_tags')],
      record: { f_tags: ['a', 'b', 'c'] },
      lane: 'builtin-completion/strings',
    },
  ),
  valueCase(
    'strings.substring takes start and length',
    'substring',
    'substring(f_text, 1, 3)',
    outString(),
    'bcd',
    { inputs: [text('f_text')], record: { f_text: 'abcdef' }, lane: 'builtin-completion/strings' },
  ),
  valueCase(
    'strings.index_of reports a code-point offset',
    'index_of',
    'index_of(f_text, "cd")',
    outInteger(),
    2,
    { inputs: [text('f_text')], record: { f_text: 'abcdef' }, lane: 'builtin-completion/strings' },
  ),
  valueCase(
    'strings.is_email accepts an address',
    'is_email',
    'is_email(f_text)',
    outBoolean(),
    true,
    {
      inputs: [text('f_text')],
      record: { f_text: 'adopter@example.com' },
    },
  ),
  valueCase('strings.is_phone accepts E.164', 'is_phone', 'is_phone(f_text)', outBoolean(), true, {
    inputs: [text('f_text')],
    record: { f_text: '+61412345678' },
  }),
  valueCase('strings.is_url accepts an HTTPS URL', 'is_url', 'is_url(f_text)', outBoolean(), true, {
    inputs: [text('f_text')],
    record: { f_text: 'https://example.com/a?b=1' },
  }),
  valueCase(
    'strings.parse_integer reads canonical integer text',
    'parse_integer',
    'parse_integer(f_text)',
    outInteger(),
    42,
    { inputs: [text('f_text')], record: { f_text: '42' } },
  ),
  valueCase(
    'strings.parse_integer answers null for non-canonical text',
    'parse_integer',
    'parse_integer(f_text)',
    outInteger(),
    null,
    { inputs: [text('f_text')], record: { f_text: '4.2' } },
  ),
  valueCase(
    'strings.parse_decimal reads canonical decimal text',
    'parse_decimal',
    'parse_decimal(f_text)',
    outDecimal(),
    '42.5',
    { inputs: [text('f_text')], record: { f_text: '42.5' } },
  ),
  valueCase(
    'strings.to_string renders an integer',
    'to_string',
    'to_string(f_count)',
    outString(),
    '42',
    {
      inputs: [integer('f_count')],
      record: { f_count: 42 },
    },
  ),

  // -------------------------------------------------------------------------------------------
  // Numbers
  // -------------------------------------------------------------------------------------------
  valueCase('numbers.add widens exactly', '+', 'f_count + 2', outInteger(), 6, {
    inputs: [integer('f_count')],
    record: { f_count: 4 },
  }),
  valueCase('numbers.subtract is exact', '-', 'f_count - 2', outInteger(), 2, {
    inputs: [integer('f_count')],
    record: { f_count: 4 },
  }),
  valueCase('numbers.multiply is exact', '*', 'f_count * 3', outInteger(), 12, {
    inputs: [integer('f_count')],
    record: { f_count: 4 },
  }),
  valueCase(
    'numbers.floor division rounds toward negative infinity',
    '//',
    '-7 // 2',
    outInteger(),
    -4,
  ),
  valueCase('numbers.floor remainder keeps the divisor sign', '%', '-7 % 2', outInteger(), 1),
  valueCase('numbers.pow is exact', 'pow', 'pow(decimal "2", 10)', outDecimal(), '1024'),
  compileCase(
    'numbers.pow refuses a scale and rounding argument',
    'pow',
    'pow(decimal "2", 10, 0, "half_up")',
    outDecimal(),
    'TYPE_MISMATCH',
  ),
  compileCase(
    'numbers.round refuses a rounding-mode argument',
    'round',
    'round(decimal "2.5", 0, "half_up")',
    outDecimal(),
    'TYPE_MISMATCH',
  ),
  valueCase(
    'numbers.round_up rounds away from zero',
    'round_up',
    'round_up(decimal "2.5", 0)',
    outDecimal(),
    '3',
  ),
  valueCase(
    'numbers.round_down rounds toward zero',
    'round_down',
    'round_down(decimal "2.5", 0)',
    outDecimal(),
    '2',
  ),
  valueCase(
    'numbers.round_up steps a negative away from zero',
    'round_up',
    'round_up(decimal "-2.5", 0)',
    outDecimal(),
    '-3',
  ),
  valueCase(
    'numbers.round_down steps a negative toward zero',
    'round_down',
    'round_down(decimal "-2.5", 0)',
    outDecimal(),
    '-2',
  ),
  valueCase('numbers.round is half_up', 'round', 'round(decimal "2.5", 0)', outDecimal(), '3'),
  valueCase(
    'numbers.round_even is banker’s rounding',
    'round_even',
    'round_even(decimal "2.5", 0)',
    outDecimal(),
    '2',
  ),
  valueCase('numbers.round of a quotient', 'round', 'round(1 / 3, 2)', outDecimal(), '0.33'),
  valueCase(
    'numbers.abs is the magnitude',
    'abs',
    'to_string(abs(decimal "-2.5"))',
    outString(),
    '2.5',
    { lane: 'builtin-completion/numbers' },
  ),
  valueCase(
    'numbers.ceil rounds toward positive infinity',
    'ceil',
    'to_string(ceil(decimal "2.1"))',
    outString(),
    '3',
    { lane: 'builtin-completion/numbers' },
  ),
  valueCase(
    'numbers.floor rounds toward negative infinity',
    'floor',
    'to_string(floor(decimal "-2.1"))',
    outString(),
    '-3',
    { lane: 'builtin-completion/numbers' },
  ),
  valueCase(
    'numbers.between includes both bounds',
    'between',
    'between(3, 1, 3)',
    outBoolean(),
    true,
  ),
  valueCase(
    'numbers.negative round_even is symmetric',
    'round_even',
    'round_even(decimal "-2.5", 0)',
    outDecimal(),
    '-2',
  ),
  valueCase(
    'numbers.negative round_up of a quotient steps away from zero',
    'round_up',
    'round_up(decimal "-1" / 3, 2)',
    outDecimal(),
    '-0.34',
  ),

  // -------------------------------------------------------------------------------------------
  // Aggregates — values and the empty-list answer
  // -------------------------------------------------------------------------------------------
  valueCase('aggregates.sum sums decimals', 'sum', 'sum(f_scores)', outDecimal(), '6', {
    inputs: [decimalArray('f_scores')],
    record: { f_scores: ['1', '2', '3'] },
  }),
  valueCase(
    'aggregates.sum of an empty list is decimal zero',
    'sum',
    'sum(f_scores)',
    outDecimal(),
    '0',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: [] },
    },
  ),
  valueCase(
    'aggregates.avg is the arithmetic mean',
    'avg',
    'to_string(avg(f_scores))',
    outString(),
    '2',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: ['1', '2', '3'] },
      lane: 'builtin-completion/aggregates',
    },
  ),
  statusCase(
    'aggregates.avg of an empty list is UNKNOWN',
    'avg',
    'to_string(avg(f_scores))',
    outString(),
    'UNKNOWN',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: [] },
      lane: 'builtin-completion/aggregates',
    },
  ),
  valueCase('aggregates.min chooses the least decimal', 'min', 'min(f_scores)', outDecimal(), '1', {
    inputs: [decimalArray('f_scores')],
    record: { f_scores: ['1', '2', '3'] },
  }),
  statusCase(
    'aggregates.min of an empty list is UNKNOWN',
    'min',
    'min(f_scores)',
    outDecimal(),
    'UNKNOWN',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: [] },
    },
  ),
  valueCase(
    'aggregates.max chooses the greatest decimal',
    'max',
    'max(f_scores)',
    outDecimal(),
    '3',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: ['1', '2', '3'] },
    },
  ),
  statusCase(
    'aggregates.max of an empty list is UNKNOWN',
    'max',
    'max(f_scores)',
    outDecimal(),
    'UNKNOWN',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: [] },
    },
  ),
  valueCase(
    'aggregates.median chooses the middle value',
    'median',
    'to_string(median(f_scores))',
    outString(),
    '2',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: ['1', '2', '3'] },
      lane: 'builtin-completion/aggregates',
    },
  ),
  statusCase(
    'aggregates.median of an empty list is UNKNOWN',
    'median',
    'to_string(median(f_scores))',
    outString(),
    'UNKNOWN',
    {
      inputs: [decimalArray('f_scores')],
      record: { f_scores: [] },
      lane: 'builtin-completion/aggregates',
    },
  ),
  valueCase(
    'aggregates.first chooses the first element',
    'first',
    'first(f_tags)',
    outString(),
    'a',
    {
      inputs: [stringArray('f_tags')],
      record: { f_tags: ['a', 'b'] },
      lane: 'builtin-completion/aggregates',
    },
  ),
  valueCase(
    'aggregates.first of an empty list is null',
    'first',
    'first(f_tags)',
    outString(),
    null,
    {
      inputs: [stringArray('f_tags')],
      record: { f_tags: [] },
      lane: 'builtin-completion/aggregates',
    },
  ),
  valueCase('aggregates.last chooses the last element', 'last', 'last(f_tags)', outString(), 'b', {
    inputs: [stringArray('f_tags')],
    record: { f_tags: ['a', 'b'] },
    lane: 'builtin-completion/aggregates',
  }),
  valueCase('aggregates.last of an empty list is null', 'last', 'last(f_tags)', outString(), null, {
    inputs: [stringArray('f_tags')],
    record: { f_tags: [] },
    lane: 'builtin-completion/aggregates',
  }),
  valueCase(
    'aggregates.all is true when every element holds',
    'all',
    'all(r in f_rows: r.f_qty > 0)',
    outBoolean(),
    true,
    {
      inputs: [rowsArray()],
      record: {
        f_rows: [
          { f_code: 'a', f_qty: 1 },
          { f_code: 'b', f_qty: 2 },
        ],
      },
    },
  ),
  valueCase(
    'aggregates.all of an empty list is true',
    'all',
    'all(r in f_rows: r.f_qty > 0)',
    outBoolean(),
    true,
    {
      inputs: [rowsArray()],
      record: { f_rows: [] },
    },
  ),
  valueCase(
    'aggregates.any is true when one element holds',
    'any',
    'any(r in f_rows: r.f_qty > 1)',
    outBoolean(),
    true,
    {
      inputs: [rowsArray()],
      record: {
        f_rows: [
          { f_code: 'a', f_qty: 1 },
          { f_code: 'b', f_qty: 2 },
        ],
      },
    },
  ),
  valueCase(
    'aggregates.any of an empty list is false',
    'any',
    'any(r in f_rows: r.f_qty > 1)',
    outBoolean(),
    false,
    {
      inputs: [rowsArray()],
      record: { f_rows: [] },
    },
  ),
  valueCase(
    'aggregates.count_where counts matching rows',
    'count_where',
    'count_where(r in f_rows: r.f_qty > 1)',
    outInteger(),
    1,
    {
      inputs: [rowsArray()],
      record: {
        f_rows: [
          { f_code: 'a', f_qty: 1 },
          { f_code: 'b', f_qty: 2 },
        ],
      },
    },
  ),
  valueCase(
    'aggregates.count_where of an empty list is zero',
    'count_where',
    'count_where(r in f_rows: r.f_qty > 1)',
    outInteger(),
    0,
    { inputs: [rowsArray()], record: { f_rows: [] } },
  ),
  valueCase(
    'aggregates.count_distinct counts equality classes',
    'count_distinct',
    'count_distinct(f_tags)',
    outInteger(),
    2,
    {
      inputs: [stringArray('f_tags')],
      record: { f_tags: ['a', 'b', 'a'] },
    },
  ),
  valueCase(
    'aggregates.count_distinct of an empty list is zero',
    'count_distinct',
    'count_distinct(f_tags)',
    outInteger(),
    0,
    {
      inputs: [stringArray('f_tags')],
      record: { f_tags: [] },
    },
  ),
  valueCase(
    'aggregates.is_unique compares a member key',
    'is_unique',
    'is_unique(f_rows, f_code)',
    outBoolean(),
    true,
    {
      inputs: [rowsArray()],
      record: {
        f_rows: [
          { f_code: 'a', f_qty: 1 },
          { f_code: 'b', f_qty: 2 },
        ],
      },
    },
  ),
  valueCase(
    'aggregates.is_unique of an empty list is true for a member key',
    'is_unique',
    'is_unique(f_rows, f_code)',
    outBoolean(),
    true,
    { inputs: [rowsArray()], record: { f_rows: [] } },
  ),
  valueCase(
    'aggregates.is_unique compares a comprehension key',
    'is_unique',
    'is_unique(r in f_rows: r.f_code)',
    outBoolean(),
    true,
    {
      inputs: [rowsArray()],
      record: {
        f_rows: [
          { f_code: 'a', f_qty: 1 },
          { f_code: 'b', f_qty: 2 },
        ],
      },
    },
  ),
  valueCase(
    'aggregates.is_unique of an empty list is true for a comprehension key',
    'is_unique',
    'is_unique(r in f_rows: r.f_code)',
    outBoolean(),
    true,
    { inputs: [rowsArray()], record: { f_rows: [] } },
  ),

  // -------------------------------------------------------------------------------------------
  // Dates
  // -------------------------------------------------------------------------------------------
  valueCase(
    'dates.add_days crosses a month boundary',
    'add_days',
    'add_days(date "2026-01-31", 1)',
    outDate(),
    '2026-02-01',
  ),
  valueCase(
    'dates.add_months clamps to the last day of the target month',
    'add_months',
    'add_months(date "2026-01-31", 1)',
    outDate(),
    '2026-02-28',
  ),
  valueCase(
    'dates.add_months clamps to a leap February date',
    'add_months',
    'add_months(date "2024-01-31", 1)',
    outDate(),
    '2024-02-29',
  ),
  valueCase(
    'dates.add_years clamps a leap day to the ordinary year',
    'add_years',
    'add_years(date "2024-02-29", 1)',
    outDate(),
    '2025-02-28',
    { lane: 'builtin-completion/dates' },
  ),
  valueCase(
    'dates.add_years keeps a leap day when the target year is a leap year',
    'add_years',
    'add_years(date "2024-02-29", 4)',
    outDate(),
    '2028-02-29',
    { lane: 'builtin-completion/dates' },
  ),
  valueCase(
    'dates.add_minutes shifts an instant',
    'add_minutes',
    'add_minutes(instant "2026-01-01T00:00:00.000Z", 90)',
    outInstant(),
    '2026-01-01T01:30:00.000Z',
  ),
  valueCase(
    'dates.days_between counts whole days',
    'days_between',
    'days_between(date "2026-01-31", date "2026-03-01")',
    outInteger(),
    29,
  ),
  valueCase(
    'dates.months_between counts whole months',
    'months_between',
    'months_between(date "2026-01-31", date "2026-04-30")',
    outInteger(),
    3,
  ),
  valueCase(
    'dates.minutes_between counts whole minutes',
    'minutes_between',
    'minutes_between(instant "2026-01-01T00:00:00.000Z", instant "2026-01-01T01:30:00.000Z")',
    outInteger(),
    90,
  ),
  valueCase(
    'dates.start_of_day answers the UTC day start',
    'start_of_day',
    'start_of_day(instant "2026-03-01T13:45:30.000Z")',
    outInstant(),
    '2026-03-01T00:00:00.000Z',
    { lane: 'builtin-completion/dates' },
  ),
  valueCase(
    'dates.between includes both date bounds',
    'between',
    'between(date "2026-03-01", date "2026-02-01", date "2026-03-31")',
    outBoolean(),
    true,
  ),

  // -------------------------------------------------------------------------------------------
  // Money
  // -------------------------------------------------------------------------------------------
  valueCase(
    'money.add keeps the spelling',
    '+',
    'money { "minor": "1050", "currency": "AUD", "scale": 2 } + money { "minor": "250", "currency": "AUD", "scale": 2 }',
    outMoney(),
    { minor: '1300', currency: 'AUD', scale: 2 },
  ),
  valueCase(
    'money.subtract keeps the spelling',
    '-',
    'money { "minor": "1050", "currency": "AUD", "scale": 2 } - money { "minor": "250", "currency": "AUD", "scale": 2 }',
    outMoney(),
    { minor: '800', currency: 'AUD', scale: 2 },
  ),
  valueCase(
    'money.sum totals a money list',
    'sum',
    'sum([money { "minor": "100", "currency": "AUD", "scale": 2 }, money { "minor": "250", "currency": "AUD", "scale": 2 }])',
    outMoney(),
    { minor: '350', currency: 'AUD', scale: 2 },
  ),
  statusCase(
    'money.sum of an empty list is UNKNOWN because money has no zero',
    'sum',
    'sum(f_fees)',
    outMoney(),
    'UNKNOWN',
    { inputs: [moneyArray('f_fees')], record: { f_fees: [] } },
  ),
  valueCase(
    'money.money_minor reads the minor amount',
    'money_minor',
    'money_minor(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
    outDecimal(),
    '1050',
  ),
  valueCase(
    'money.money_from_minor rounds into minor units',
    'money_from_minor',
    'money_from_minor(decimal "13.5", "AUD", 2, "half_up")',
    outMoney(),
    { minor: '14', currency: 'AUD', scale: 2 },
  ),
  valueCase(
    'money.money_currency reads the currency',
    'money_currency',
    'money_currency(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
    outString(),
    'AUD',
  ),
  valueCase(
    'money.money_scale reads the scale',
    'money_scale',
    'money_scale(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
    outInteger(),
    2,
  ),
  compileCase(
    'money.refuses a mixed currency',
    'money_add',
    'money { "minor": "100", "currency": "AUD", "scale": 2 } + money { "minor": "100", "currency": "NZD", "scale": 2 }',
    outMoney(),
    'TYPE_MISMATCH',
  ),
  compileCase(
    'money.refuses a mixed scale',
    'money_add',
    'money { "minor": "100", "currency": "AUD", "scale": 2 } + money { "minor": "100", "currency": "AUD", "scale": 3 }',
    outMoney(),
    'TYPE_MISMATCH',
  ),

  // -------------------------------------------------------------------------------------------
  // Logic
  // -------------------------------------------------------------------------------------------
  valueCase(
    'logic.if selects the true branch',
    'if',
    'if(f_flag, f_text, "no")',
    outString(),
    'yes',
    {
      inputs: [boolean('f_flag'), text('f_text')],
      record: { f_flag: true, f_text: 'yes' },
    },
  ),
  valueCase('logic.and is true when both hold', 'and', 'f_flag and f_other', outBoolean(), true, {
    inputs: [boolean('f_flag'), boolean('f_other')],
    record: { f_flag: true, f_other: true },
  }),
  valueCase('logic.or is true when one holds', 'or', 'f_flag or f_other', outBoolean(), true, {
    inputs: [boolean('f_flag'), boolean('f_other')],
    record: { f_flag: true, f_other: false },
  }),
  valueCase('logic.not negates', 'not', 'not f_flag', outBoolean(), false, {
    inputs: [boolean('f_flag')],
    record: { f_flag: true },
  }),
  valueCase(
    'logic.coalesce replaces absence',
    '??',
    'f_text ?? "fallback"',
    outString(),
    'fallback',
    {
      inputs: [text('f_text')],
      record: {},
    },
  ),
  statusCase(
    'logic.and propagates UNKNOWN',
    'and',
    'f_flag and f_missing',
    outBoolean(),
    'UNKNOWN',
    { inputs: [boolean('f_flag'), boolean('f_missing')], record: { f_flag: true } },
  ),
  statusCase('logic.or propagates UNKNOWN', 'or', 'f_flag or f_missing', outBoolean(), 'UNKNOWN', {
    inputs: [boolean('f_flag'), boolean('f_missing')],
    record: { f_flag: false },
  }),
  statusCase('logic.not propagates UNKNOWN', 'not', 'not f_missing', outBoolean(), 'UNKNOWN', {
    inputs: [boolean('f_missing')],
    record: {},
  }),
  statusCase(
    'logic.if propagates an UNKNOWN condition',
    'if',
    'if(f_missing, 1, 2)',
    outInteger(),
    'UNKNOWN',
    { inputs: [boolean('f_missing')], record: {} },
  ),
  statusCase(
    'logic.coalesce never replaces UNKNOWN',
    '??',
    'context.region ?? "fallback"',
    outString(),
    'UNKNOWN',
    {
      contextRoots: [{ path: 'region', primitive: 'string', nullability: 'required' }],
      record: {},
    },
  ),

  // -------------------------------------------------------------------------------------------
  // Presence
  // -------------------------------------------------------------------------------------------
  valueCase('presence.empty is true for null', 'empty', 'empty(f_nullable)', outBoolean(), true, {
    inputs: [text('f_nullable')],
    record: { f_nullable: null },
  }),
  valueCase('presence.empty is true for absence', 'empty', 'empty(f_text)', outBoolean(), true, {
    inputs: [text('f_text')],
    record: {},
  }),
  valueCase(
    'presence.empty is true for an empty string',
    'empty',
    'empty(f_text)',
    outBoolean(),
    true,
    {
      inputs: [text('f_text')],
      record: { f_text: '' },
    },
  ),
  valueCase(
    'presence.empty is true for an empty list',
    'empty',
    'empty(f_list)',
    outBoolean(),
    true,
    {
      inputs: [stringArray('f_list')],
      record: { f_list: [] },
    },
  ),
  valueCase('presence.empty is false for a zero', 'empty', 'empty(f_count)', outBoolean(), false, {
    inputs: [integer('f_count')],
    record: { f_count: 0 },
  }),
  valueCase('presence.empty is false for a false', 'empty', 'empty(f_flag)', outBoolean(), false, {
    inputs: [boolean('f_flag')],
    record: { f_flag: false },
  }),
  // `null` is the empty value, not a present one: `present` is false and `absent` is also
  // false, because the field was recorded and simply holds nothing.
  valueCase(
    'presence.present is false for null',
    'present',
    'present(f_nullable)',
    outBoolean(),
    false,
    {
      inputs: [text('f_nullable')],
      record: { f_nullable: null },
    },
  ),
  valueCase(
    'presence.present is false for absence',
    'present',
    'present(f_text)',
    outBoolean(),
    false,
    {
      inputs: [text('f_text')],
      record: {},
    },
  ),
  valueCase(
    'presence.present is true for an empty string',
    'present',
    'present(f_text)',
    outBoolean(),
    true,
    {
      inputs: [text('f_text')],
      record: { f_text: '' },
    },
  ),
  valueCase(
    'presence.present is true for an empty list',
    'present',
    'present(f_list)',
    outBoolean(),
    true,
    {
      inputs: [stringArray('f_list')],
      record: { f_list: [] },
    },
  ),
  valueCase(
    'presence.absent is false for null',
    'absent',
    'absent(f_nullable)',
    outBoolean(),
    false,
    {
      inputs: [text('f_nullable')],
      record: { f_nullable: null },
    },
  ),
  valueCase('presence.absent is true for absence', 'absent', 'absent(f_text)', outBoolean(), true, {
    inputs: [text('f_text')],
    record: {},
  }),
  valueCase(
    'presence.absent is false for an empty string',
    'absent',
    'absent(f_text)',
    outBoolean(),
    false,
    {
      inputs: [text('f_text')],
      record: { f_text: '' },
    },
  ),
  valueCase(
    'presence.absent is false for an empty list',
    'absent',
    'absent(f_list)',
    outBoolean(),
    false,
    {
      inputs: [stringArray('f_list')],
      record: { f_list: [] },
    },
  ),

  // -------------------------------------------------------------------------------------------
  // Tables
  // -------------------------------------------------------------------------------------------
  {
    name: 'tables.lookup resolves a declared table',
    capability: 'lookup',
    document: LOOKUP_DOCUMENT,
    record: { f_kind: 'a' },
    expression: 'lookup(t_band, [f_kind]).points',
    expected: { kind: 'value', value: '1.5' },
    tables: [BAND_TABLE],
  },
  {
    name: 'tables.in_set answers membership',
    capability: 'in_set',
    document: IN_SET_DOCUMENT,
    record: { f_name: 'alpha' },
    expression: 'in_set(t_codes, f_name)',
    expected: { kind: 'value', value: true },
    tables: [CODE_SET],
  },
  {
    name: 'tables.decide_keys resolves a one-key decision table',
    capability: 'decide_keys',
    document: DECIDE_ONE_DOCUMENT,
    record: { f_kind: 'a' },
    expression: 'decide_keys(t_score, [f_kind]).points',
    expected: { kind: 'value', value: '2' },
    tables: [SCORE_ONE_KEY],
  },
  {
    name: 'tables.decide_keys resolves a composite key',
    capability: 'decide_keys',
    document: DECIDE_MULTI_DOCUMENT,
    record: { f_kind: 'a', f_region: 'METRO' },
    expression: 'decide_keys(t_score2, [f_kind, f_region]).points',
    expected: { kind: 'value', value: '2.5' },
    tables: [SCORE_TWO_KEYS],
  },
  {
    name: 'tables.a stale as-of date is a STALE_DATA out_of_range refusal',
    capability: 'lookup',
    document: STALE_AS_OF_DOCUMENT,
    record: { f_kind: 'a' },
    expression: 'lookup(t_window, [f_kind], date "2025-06-01").points',
    expected: {
      kind: 'diagnostic',
      code: 'STALE_DATA',
      params: { tableId: 't_window', reason: 'out_of_range' },
    },
    tables: [WINDOW_TABLE],
  },
  {
    name: 'tables.a missing store is a STALE_DATA missing_table refusal',
    capability: 'lookup',
    document: LOOKUP_DOCUMENT,
    record: { f_kind: 'a' },
    expression: 'lookup(t_band, [f_kind]).points',
    expected: {
      kind: 'diagnostic',
      code: 'STALE_DATA',
      params: { tableId: 't_band', reason: 'missing_table' },
    },
    tables: [BAND_TABLE],
    env: { withStore: false },
  },

  // -------------------------------------------------------------------------------------------
  // Rules and meta
  // -------------------------------------------------------------------------------------------
  {
    name: 'rules.rule_ok folds a passing rule',
    capability: 'rule_ok',
    document: GATE_DOCUMENT,
    record: { f_flag: true },
    expression: 'rule_ok("r_check")',
    expected: { kind: 'gate', gateId: 'r_gate', itemId: 'g_ok', status: 'PASS' },
  },
  {
    name: 'rules.no_blocking answers when no block rule blocks',
    capability: 'no_blocking',
    document: GATE_DOCUMENT,
    record: { f_flag: true },
    expression: 'no_blocking("validate")',
    expected: { kind: 'gate', gateId: 'r_gate', itemId: 'g_nb', status: 'PASS' },
  },
  {
    name: 'rules.required_in reports a fired requirement with no value',
    capability: 'required_in',
    document: STEP_DOCUMENT,
    record: {},
    expression: 'required_in("step_one")',
    expected: { kind: 'gate', gateId: 'r_gate', itemId: 'g_req', status: 'FAIL' },
  },
  {
    name: 'rules.rule_ok_in folds every rule the step places',
    capability: 'rule_ok_in',
    document: STEP_DOCUMENT,
    record: { f_name: 'Adopter' },
    expression: 'rule_ok_in("step_one")',
    expected: { kind: 'gate', gateId: 'r_gate', itemId: 'g_ok', status: 'PASS' },
  },
  valueCase(
    'rules.has_cap reads the environment',
    'has_cap',
    'has_cap("export")',
    outBoolean(),
    true,
    {
      env: { capabilities: ['export'] },
    },
  ),
  {
    name: 'rules.digest reproduces the declared coverage binding',
    capability: 'digest',
    document: DIGEST_DOCUMENT,
    record: { f_amount: '5' },
    expression: 'digest([f_amount], context.schema_version)',
    expected: { kind: 'value', value: DIGEST_OF_AMOUNT_FIVE },
  },
];

// ---------------------------------------------------------------------------------------------
// Compilation, once per document.
// ---------------------------------------------------------------------------------------------

type Compiled =
  | { readonly kind: 'ok'; readonly schema: CompiledSchema }
  | { readonly kind: 'refused'; readonly diagnostics: readonly SchemaDiagnostic[] }
  | { readonly kind: 'threw'; readonly error: Error };

const COMPILED = new WeakMap<Document, Compiled>();
const DECLARATIONS = new WeakMap<LookupTableDocument, CompiledDatasetDeclaration>();

function declarationOf(table: LookupTableDocument): CompiledDatasetDeclaration {
  const cached = DECLARATIONS.get(table);
  if (cached !== undefined) return cached;
  const result = compileDataset({ format: 'json', text: JSON.stringify(table) });
  if (!result.ok) {
    throw new Error(
      `${table.tableId} does not compile as a dataset: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}`)
        .join('; ')}`,
    );
  }
  DECLARATIONS.set(table, result.dataset.declaration);
  return result.dataset.declaration;
}

function compileRow(row: CaseRow): Compiled {
  try {
    const options: CompileOptions = {
      target: 'client',
      ...(row.tables === undefined
        ? {}
        : { datasets: row.tables.map((table) => declarationOf(table)) }),
    };
    const result = compile(JSON.stringify(row.document), options);
    if (result.ok) return { kind: 'ok', schema: result.schema };
    return { kind: 'refused', diagnostics: result.diagnostics };
  } catch (error) {
    return { kind: 'threw', error: error instanceof Error ? error : new Error(String(error)) };
  }
}

function compiledOf(row: CaseRow): Compiled {
  const cached = COMPILED.get(row.document);
  if (cached !== undefined) return cached;
  const compiled = compileRow(row);
  COMPILED.set(row.document, compiled);
  return compiled;
}

/** The reason a labelled row is an expected failure, or `undefined` when it must run. */
function gapOf(row: CaseRow): Error | undefined {
  if (row.lane === undefined) return undefined;
  const compiled = compiledOf(row);
  if (compiled.kind === 'threw') return compiled.error;
  if (compiled.kind !== 'refused') return undefined;
  const namesCapability = compiled.diagnostics.some(
    (diagnostic) =>
      diagnostic.code === 'UNKNOWN_IDENTIFIER' &&
      diagnostic.detail.toLowerCase().includes(row.capability.toLowerCase()),
  );
  if (!namesCapability) return undefined;
  return new Error(
    `the compiler does not implement \`${row.capability}\`: ${compiled.diagnostics
      .map((diagnostic) => `${diagnostic.code} ${diagnostic.detail}`)
      .join('; ')}`,
  );
}

// Compile every document at collection, so one document is compiled once for both the gap
// decision and the case body.
for (const row of CASES) compiledOf(row);

// ---------------------------------------------------------------------------------------------
// Execution.
// ---------------------------------------------------------------------------------------------

function environmentOf(row: CaseRow): EvaluationEnv {
  const withStore = row.env?.withStore !== false;
  return {
    tier: 'client',
    ...(row.env?.capabilities === undefined ? {} : { capabilities: row.env.capabilities }),
    ...(row.env?.recordDate === undefined ? {} : { recordDate: row.env.recordDate }),
    ...(row.tables === undefined || !withStore
      ? {}
      : { lookup: new MemoryLookupStore(row.tables) }),
  };
}

function reportCompileRefusal(row: CaseRow): void {
  const compiled = compiledOf(row);
  if (compiled.kind === 'threw') throw compiled.error;
  if (compiled.kind === 'ok') {
    throw new Error(`\`${row.expression}\` compiled, but the case expects a refusal`);
  }
  const expected = row.expected;
  if (expected.kind !== 'compile') return;
  const codes = compiled.diagnostics.map((entry) => entry.code);
  expect(codes).toContain(expected.code);
}

function runRow(row: CaseRow): void {
  const expected = row.expected;
  if (expected.kind === 'compile') {
    reportCompileRefusal(row);
    return;
  }

  const compiled = compiledOf(row);
  if (compiled.kind === 'threw') throw compiled.error;
  if (compiled.kind === 'refused') {
    throw new Error(
      `\`${row.expression}\` did not compile: ${compiled.diagnostics
        .map((entry) => `${entry.code} at ${entry.path}: ${entry.detail}`)
        .join(' | ')}`,
    );
  }

  const report = evaluate(compiled.schema, { values: row.record }, environmentOf(row));

  switch (expected.kind) {
    case 'value': {
      const rule = report.rules.find((entry) => entry.ruleId === (row.ruleId ?? RULE_ID));
      if (rule === undefined) throw new Error(`no rule \`${row.ruleId ?? RULE_ID}\` in the report`);
      expect(rule.status, row.name).toBe('PASS');
      expect(rule.value, row.name).toEqual(expected.value);
      return;
    }
    case 'rule': {
      const rule = report.rules.find((entry) => entry.ruleId === (row.ruleId ?? RULE_ID));
      if (rule === undefined) throw new Error(`no rule \`${row.ruleId ?? RULE_ID}\` in the report`);
      expect(rule.status, row.name).toBe(expected.status);
      return;
    }
    case 'diagnostic': {
      const rule = report.rules.find((entry) => entry.ruleId === (row.ruleId ?? RULE_ID));
      if (rule === undefined) throw new Error(`no rule \`${row.ruleId ?? RULE_ID}\` in the report`);
      expect(rule.status, row.name).toBe('UNKNOWN');
      expect(report.diagnostics, row.name).toContainEqual(
        expect.objectContaining({
          code: expected.code,
          ...(expected.params === undefined ? {} : { params: expected.params }),
        }),
      );
      return;
    }
    case 'gate': {
      const gate = report.gates?.[expected.gateId];
      if (gate === undefined) throw new Error(`no gate \`${expected.gateId}\` in the report`);
      if (!('items' in gate)) throw new Error(`gate \`${expected.gateId}\` is inactive`);
      const item = gate.items.find((entry) => entry.itemId === expected.itemId);
      if (item === undefined) throw new Error(`no item \`${expected.itemId}\` in the gate`);
      expect(item.status, row.name).toBe(expected.status);
      return;
    }
    default:
      return assertNever(expected);
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled expectation: ${JSON.stringify(value)}`);
}

// ---------------------------------------------------------------------------------------------
// Registration and the completeness witnesses.
// ---------------------------------------------------------------------------------------------

const executed = new Set<string>();

describe('the DSL acceptance table', () => {
  it('declares a non-empty, uniquely named case for every capability', () => {
    expect(CASES.length).toBeGreaterThan(0);
    const names = CASES.map((row) => row.name);
    expect(new Set(names).size).toBe(names.length);
    for (const row of CASES) {
      expect(row.document, row.name).toBeTypeOf('object');
      expect(row.expression.length, row.name).toBeGreaterThan(0);
    }
  });

  // A lane row whose capability this build does not implement is registered as an expected
  // failure: the gap is visible in the counts and named by its owner, rather than skipped or
  // silently absent. A row that compiles is an ordinary test, so a wrong answer fails.
  const liveCases = CASES.filter((row) => gapOf(row) === undefined);
  const gapCases = CASES.filter((row) => gapOf(row) !== undefined);

  it.each(liveCases)('$name', (row) => {
    executed.add(row.name);
    expect(row.capability.length, row.name).toBeGreaterThan(0);
    runRow(row);
  });

  it.fails.each(gapCases)('$name — owner: $lane', (row) => {
    executed.add(row.name);
    expect(row.capability.length, row.name).toBeGreaterThan(0);
    runRow(row);
  });

  // The completeness check runs after every case in the file whatever order the shuffle chose.
  // As an ordinary case it could be drawn first, which would fail on the shuffle rather than on
  // a case that never ran.
  afterAll(() => {
    const declared = CASES.map((row) => row.name).sort();
    const ran = [...executed].sort();
    if (ran.length !== declared.length || ran.some((name, index) => name !== declared[index])) {
      throw new Error(
        `the acceptance table ran ${String(ran.length)} of ${String(declared.length)} cases: ${ran.join(', ')}`,
      );
    }
  });
});
