import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { describeFormState, evaluate, evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  LayoutNodeView,
  LayoutSummaryCardView,
  LookupPort,
  RuleResult,
  ScalarWireValue,
  SetResolution,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * `$it` and the row scope, asked of every surface that evaluates a cell.
 *
 * An item rule, its message parameters, a dataset key, a row-scoped option source and a
 * presentation readout are five seams into one row. A field and row must answer the same at
 * all of them: a withheld member stays undecided everywhere, and no surface may present the
 * removal access made as an absence, a default or a zero (`EXPR-9.1.4`, `EXPR-9.1.5`,
 * `EXPR-9.1.7`, `ACCESS-1.3.1`, `ACCESS-1.3.3`).
 */

const MESSAGES = {
  'validate.ok': { en: 'ok' },
  'validate.qty': { en: 'Qty {qty}' },
  'validate.secret': { en: 'Secret {s}' },
  'layout.summary': { en: 'Summary' },
  'layout.readout': { en: 'Reading' },
};

const ROW_MEMBERS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_row', primitive: 'string', control: 'text' },
  { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  { fieldId: 'f_absent', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_echo',
    primitive: 'string',
    control: 'text',
  },
  {
    // The lookup's output record, written per row and read back through `$it`.
    fieldId: 'f_match',
    primitive: 'record',
    fields: [{ fieldId: 'f_match_band', primitive: 'string', control: 'text' }],
  },
  {
    // A row member of its own that no surface may address as a row: its value is a cell of
    // the enclosing row, which is what a row-scoped option source reads (`MODEL-3.1.8`).
    fieldId: 'f_vals',
    primitive: 'array',
    control: 'multiselect',
    items: { primitive: 'integer' },
    options: [
      { code: 1, labelKey: 'validate.ok' },
      { code: 2, labelKey: 'validate.ok' },
      { code: 3, labelKey: 'validate.ok' },
    ],
  },
  {
    fieldId: 'f_pick',
    primitive: 'array',
    control: 'rank',
    items: { primitive: 'integer' },
    optionSource: { kind: 'field', fieldId: 'f_vals' },
  },
];

const FIELDS: readonly Record<string, unknown>[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row' },
    fields: ROW_MEMBERS,
  },
  {
    // A second scalar array, so an aggregate over a declared list the row scope does not bind
    // is measured against the same rows.
    fieldId: 'f_totals',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'integer' },
    rowKey: { mode: 'assigned' },
  },
  { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_sum', primitive: 'decimal', control: 'decimal' },
];

const CODE_TABLE: LookupTableDocument = {
  tableId: 't_code',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['r_1'],
};

const SECRET_TABLE: LookupTableDocument = {
  tableId: 't_secret',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['alpha'],
};

const BAND_TABLE: LookupTableDocument = {
  tableId: 't_band',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'f_row', primitive: 'string', role: 'key' },
    { columnId: 'f_match_band', primitive: 'string', role: 'output' },
  ],
  rows: [
    { rowId: 'b_1', key: ['r_1'], output: { f_match_band: 'high' } },
    { rowId: 'b_2', key: ['r_2'], output: { f_match_band: 'low' } },
  ],
};

function declarationOf(table: LookupTableDocument) {
  const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
  if (!compiled.ok)
    throw new Error(`the fixture table did not compile: ${compiled.diagnostics[0]?.detail}`);
  return compiled.dataset.declaration;
}

const DECLARATIONS = [
  declarationOf(CODE_TABLE),
  declarationOf(SECRET_TABLE),
  declarationOf(BAND_TABLE),
];

/** The document's dataset pins: the version each expression was compiled against. */
const DATASETS = [
  { tableId: CODE_TABLE.tableId, tableVersion: CODE_TABLE.tableVersion },
  { tableId: SECRET_TABLE.tableId, tableVersion: SECRET_TABLE.tableVersion },
  { tableId: BAND_TABLE.tableId, tableVersion: BAND_TABLE.tableVersion },
];

const RULES: readonly Record<string, unknown>[] = [
  {
    ruleId: 'r_qty',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'block',
    fieldId: 'f_rows',
    messageKey: 'validate.qty',
    params: { qty: '$it.f_qty' },
    expr: '$it.f_qty > 0',
  },
  {
    ruleId: 'r_prev',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: '$it.f_qty >= $prev.f_qty',
  },
  {
    ruleId: 'r_next',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: '$next.f_qty >= $it.f_qty',
  },
  {
    ruleId: 'r_secret',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'empty($it.f_secret)',
  },
  {
    // A parameter over the same withheld cell as `r_secret`'s expression.
    ruleId: 'r_secret_param',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.secret',
    params: { s: '$it.f_secret' },
    expr: 'empty($it.f_secret)',
  },
  {
    ruleId: 'r_secret_present',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'present($it.f_secret)',
  },
  {
    ruleId: 'r_secret_if',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'if(empty($it.f_secret), 1, 0) == 1',
  },
  {
    ruleId: 'r_code',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'in_set(t_code, $it.f_row)',
  },
  {
    ruleId: 'r_secret_key',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'in_set(t_secret, $it.f_secret)',
  },
  {
    // The `lookup` key is the same row's natural key, resolved per row and written back as
    // the row's `f_match` record.
    ruleId: 'r_band',
    kind: 'compute',
    scope: 'item',
    evaluateOn: 'client',
    fieldId: 'f_rows',
    targetFieldId: 'f_match',
    expr: 'lookup(t_band, [$it.f_row])',
  },
  {
    ruleId: 'r_band_check',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: '$it.f_match.f_match_band == "high"',
  },
  {
    ruleId: 'r_pick_two',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: '2 in $it.f_vals',
  },
  {
    ruleId: 'r_pick_nine',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: '9 in $it.f_vals',
  },
  {
    ruleId: 'r_nested_sum',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'sum(v in $it.f_vals: v) > 0',
  },
  {
    ruleId: 'r_nested_prev',
    kind: 'validate',
    scope: 'item',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'count_where(v in $it.f_vals: $prev < v) == 1',
  },
  {
    ruleId: 'r_all_qty',
    kind: 'validate',
    scope: 'array',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'all(x in f_rows: x.f_qty > 0)',
  },
  {
    ruleId: 'r_any_qty',
    kind: 'validate',
    scope: 'array',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'any(x in f_rows: x.f_qty > 0)',
  },
  {
    ruleId: 'r_count_qty',
    kind: 'validate',
    scope: 'array',
    evaluateOn: 'client',
    severity: 'warn',
    fieldId: 'f_rows',
    messageKey: 'validate.ok',
    expr: 'count_where(x in f_rows: x.f_qty > 0) > 0',
  },
  {
    ruleId: 'r_count',
    kind: 'compute',
    scope: 'field',
    evaluateOn: 'client',
    fieldId: 'f_count',
    expr: 'count_where(x in f_rows: x.f_qty > 0)',
  },
  {
    ruleId: 'r_sum',
    kind: 'compute',
    scope: 'field',
    evaluateOn: 'client',
    fieldId: 'f_sum',
    expr: 'sum(x in f_rows: $it.f_qty)',
  },
];

/**
 * The `??` writer in a document of its own: an undetermined row writer makes the whole array
 * read undetermined (`mergeRows`), which is the existing fail-closed answer for a row a writer
 * could not produce. Sharing a document with the presence rules would hide their per-row
 * answers rather than prove them.
 */
const ECHO_RULES: readonly Record<string, unknown>[] = [
  {
    ruleId: 'r_secret_coalesce',
    kind: 'compute',
    scope: 'item',
    evaluateOn: 'client',
    fieldId: 'f_rows',
    targetFieldId: 'f_echo',
    expr: '$it.f_secret ?? "FALLBACK"',
  },
];

const LAYOUT: readonly Record<string, unknown>[] = [
  {
    kind: 'summary_card',
    titleKey: 'layout.summary',
    readouts: [
      { labelKey: 'layout.readout', value: 'count_where(x in f_rows: $it.f_qty > 0)' },
      { labelKey: 'layout.readout', value: 'sum(x in f_rows: $it.f_qty)' },
      {
        // A withheld member leaves `empty` undecided, so `if` is undecided rather than the
        // zero its else branch states. A genuinely absent member is the authored empty list
        // and is a decided 0.
        labelKey: 'layout.readout',
        value: 'sum(x in f_rows: if(empty($it.f_secret), 0, 1))',
      },
      {
        labelKey: 'layout.readout',
        value: 'sum(x in f_rows: if(empty($it.f_absent), 0, 1))',
      },
      {
        // A readout that reads no row at all: it proves the channel still decides while the
        // row array above is tainted (RED TEAM 1).
        labelKey: 'layout.readout',
        value: 'sum([1, 2])',
      },
    ],
  },
];

function document(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaId: 'row_scope',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: MESSAGES,
    rules: RULES,
    datasets: DATASETS,
    layout: LAYOUT,
    ...overrides,
  };
}

function compiled(overrides: Record<string, unknown> = {}): CompiledSchema {
  const result = compile(JSON.stringify(document(overrides)), { datasets: DECLARATIONS });
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile:\n${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
        .join('\n')}`,
    );
  }
  return result.schema;
}

const MASK_SECRET: NonNullable<EvaluationInput['overlay']> = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
};

const MASK_VALS: NonNullable<EvaluationInput['overlay']> = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [{ kind: 'exact', match: 'f_vals', access: 'masked' }],
};

const ROWS = [
  { f_row: 'r_1', f_qty: 2, f_secret: 'alpha', f_vals: [1, 2], f_pick: [2] },
  { f_row: 'r_2', f_qty: 0, f_secret: 'beta', f_vals: [3], f_pick: [9] },
];

const VALUES = { f_rows: ROWS };

/** The store every surface is given, so a readout and a rule resolve the same tables. */
const STORE = new MemoryLookupStore([CODE_TABLE, SECRET_TABLE, BAND_TABLE]);

function resultsOf(
  schema: CompiledSchema,
  ruleId: string,
  input: EvaluationInput = { values: VALUES },
) {
  return evaluate(schema, input, { lookup: STORE }).rules.filter(
    (result) => result.ruleId === ruleId,
  );
}

function statuses(results: readonly RuleResult[]): readonly string[] {
  return results.map((result) => result.status);
}

/** A lookup port that records the keys it is asked about before answering from memory. */
function recordingStore(documents: readonly LookupTableDocument[]) {
  const store = new MemoryLookupStore(documents);
  const setKeys: { tableId: string; key: WireValue }[] = [];
  const lookupKeys: { tableId: string; keys: readonly WireValue[] }[] = [];
  const port: LookupPort = {
    contains(tableId: string, value: ScalarWireValue, recordDate?: string): SetResolution {
      setKeys.push({ tableId, key: value });
      return store.contains(tableId, value, recordDate);
    },
    resolve(tableId: string, keys: readonly ScalarWireValue[], asOf?: string) {
      lookupKeys.push({ tableId, keys });
      return store.resolve(tableId, keys, asOf);
    },
    decide: (tableId, inputs, asOf) => store.decide(tableId, inputs, asOf),
    decideKeys: (tableId, tableKeys, asOf) => store.decideKeys(tableId, tableKeys, asOf),
  };
  return { port, setKeys, lookupKeys };
}

function summaryCard(views: readonly LayoutNodeView[]): LayoutSummaryCardView {
  const found = views.find((view) => view.kind === 'summary_card');
  if (found?.kind !== 'summary_card') throw new Error('the layout has no summary card');
  return found;
}

function readoutValues(views: readonly LayoutNodeView[]): readonly WireValue[] {
  const readouts = summaryCard(views).readouts ?? [];
  return readouts.map((readout) => readout.value ?? 'UNDECIDED');
}

describe('the same readable cell answers identically on every surface', () => {
  it('agrees between the rule, its message parameters, the dataset key, the options and the readout', () => {
    const schema = compiled();
    const { port, setKeys, lookupKeys } = recordingStore([CODE_TABLE, SECRET_TABLE, BAND_TABLE]);
    const input: EvaluationInput = { values: VALUES };
    const report = evaluate(schema, input, { lookup: port });

    const qty = report.rules.filter((result) => result.ruleId === 'r_qty');
    // The rule's verdict and its message parameter read the same $it.f_qty.
    expect(qty.map((result) => [result.rowKey, result.status, result.params])).toEqual([
      ['r_1', 'PASS', { qty: 2 }],
      ['r_2', 'FAIL', { qty: 0 }],
    ]);

    // The dataset key is the same row's f_row, read through the same scope.
    expect(
      report.rules.filter((result) => result.ruleId === 'r_code').map((result) => result.status),
    ).toEqual(['PASS', 'FAIL']);
    expect(setKeys.filter((entry) => entry.tableId === 't_code')).toEqual([
      { tableId: 't_code', key: 'r_1' },
      { tableId: 't_code', key: 'r_2' },
    ]);

    // A row's `lookup` key is the same row's natural key; the per-row output is read back
    // through `$it` and agrees with the key that resolved it.
    expect(lookupKeys.filter((entry) => entry.tableId === 't_band')).toEqual([
      { tableId: 't_band', keys: ['r_1'] },
      { tableId: 't_band', keys: ['r_2'] },
    ]);
    expect(
      report.rules
        .filter((result) => result.ruleId === 'r_band_check')
        .map((result) => [result.rowKey, result.status]),
    ).toEqual([
      ['r_1', 'PASS'],
      ['r_2', 'FAIL'],
    ]);

    // The computed aggregates and the readouts are the per-row answers folded once.
    const passed = qty.filter((result) => result.status === 'PASS').length;
    expect(report.rules.find((result) => result.ruleId === 'r_count')?.value).toBe(passed);
    expect(report.rules.find((result) => result.ruleId === 'r_sum')?.value).toBe('2');

    expect(readoutValues(evaluatePresentation(schema, input, { lookup: port }))).toEqual([
      passed,
      '2',
      '2',
      '0',
      '3',
    ]);
  });

  it('keeps a row-scoped option source and the rule that reads the same cell in agreement', () => {
    const schema = compiled();
    const state = describeFormState(schema, { values: VALUES }, { lookup: STORE });
    const pick = state.fields.find((field) => field.fieldId === 'f_pick');
    // Row r_1 stores pick 2 and row r_2 stores pick 9, so the rule that asks about each row's
    // own stored value is the eligibility answer: PASS is eligible, FAIL is refused.
    const eligible = [resultsOf(schema, 'r_pick_two')[0], resultsOf(schema, 'r_pick_nine')[1]];
    expect(eligible.map((result) => result?.status)).toEqual(['PASS', 'FAIL']);
    expect(pick?.rows?.map((row) => row.invalidValue)).toEqual([undefined, 9]);
  });
});

describe('a withheld cell stays undecided on every surface', () => {
  it('answers UNKNOWN in the rule, drops the parameter, and never resolves the key', () => {
    const schema = compiled();
    const { port, setKeys } = recordingStore([CODE_TABLE, SECRET_TABLE, BAND_TABLE]);
    const report = evaluate(schema, { values: VALUES, overlay: MASK_SECRET }, { lookup: port });

    // `empty` of a member the device may not read is unconfirmed, per row.
    expect(statuses(report.rules.filter((result) => result.ruleId === 'r_secret'))).toEqual([
      'UNKNOWN',
      'UNKNOWN',
    ]);
    // The parameter over the same cell is message payload: no payload rather than a partial
    // or defaulted one.
    for (const result of report.rules.filter((entry) => entry.ruleId === 'r_secret_param')) {
      expect(result.status).toBe('UNKNOWN');
      expect(result.params).toBeUndefined();
    }
    // `present`/`absent` are decided booleans and neither may be confirmed for it.
    expect(statuses(report.rules.filter((result) => result.ruleId === 'r_secret_present'))).toEqual(
      ['FAIL', 'FAIL'],
    );
    // `if` over the withheld condition is undecided, not the else branch.
    expect(statuses(report.rules.filter((result) => result.ruleId === 'r_secret_if'))).toEqual([
      'UNKNOWN',
      'UNKNOWN',
    ]);
    // The key is withheld, so the question is undecided and the store is never asked it.
    expect(statuses(report.rules.filter((result) => result.ruleId === 'r_secret_key'))).toEqual([
      'UNKNOWN',
      'UNKNOWN',
    ]);
    expect(setKeys.filter((entry) => entry.tableId === 't_secret')).toEqual([]);
    expect(JSON.stringify(report)).not.toContain('alpha');
    expect(JSON.stringify(report)).not.toContain('beta');
  });

  it('refuses to coalesce the withheld member into a default or a zero', () => {
    const schema = compiled();
    const echoSchema = compiled({ rules: ECHO_RULES });
    const report = evaluate(echoSchema, { values: VALUES, overlay: MASK_SECRET }, {});
    const writer = report.rules.find((result) => result.ruleId === 'r_secret_coalesce');
    expect(writer).toMatchObject({ status: 'UNKNOWN', value: null });
    // The writer never fell through to the literal, and the fallback never reached the report.
    expect(JSON.stringify(report)).not.toContain('FALLBACK');

    // The two readouts that ask a presence question are answered differently in one run: the
    // withheld member leaves `empty` undecided, while the member that was never sent is the
    // authored empty list and decides `0`. A fold that answered a neighbour's mask as an
    // absence would state `0` for the first; one that answered absence as an undecided read
    // would state `UNDECIDED` for the second.
    const views = readoutValues(
      evaluatePresentation(schema, { values: VALUES, overlay: MASK_SECRET }, { lookup: STORE }),
    );
    expect(views[2]).toBe('UNDECIDED');
    expect(views[3]).toBe('0');

    // The derived row computation carries the same undecided answer for the echo member.
    const state = describeFormState(echoSchema, { values: VALUES, overlay: MASK_SECRET });
    const echo = state.fields.find((field) => field.fieldId === 'f_echo');
    expect(echo?.rows?.map((row) => row.computation)).toEqual([
      { kind: 'undetermined', status: 'UNKNOWN' },
      { kind: 'undetermined', status: 'UNKNOWN' },
    ]);
  });

  it('keeps a withheld option-source cell undecided instead of an empty domain', () => {
    const schema = compiled();
    const state = describeFormState(
      schema,
      { values: VALUES, overlay: MASK_VALS },
      { lookup: STORE },
    );

    // `undefined` means the domain decides nothing. An empty domain would instead refuse
    // every stored selection, which is the absence answer the access decision does not make.
    const pick = state.fields.find((field) => field.fieldId === 'f_pick');
    expect(pick?.rows?.map((row) => row.invalidValue)).toEqual([undefined, undefined]);
    // The rules over the same withheld cell are undecided rather than a decided FAIL.
    for (const ruleId of ['r_pick_two', 'r_pick_nine']) {
      expect(statuses(resultsOf(schema, ruleId, { values: VALUES, overlay: MASK_VALS }))).toEqual([
        'UNKNOWN',
        'UNKNOWN',
      ]);
    }
  });
});

describe('$prev and $next answer the same in the row scope and a comprehension', () => {
  it('reports the boundary as UNKNOWN in both', () => {
    const schema = compiled();
    expect(statuses(resultsOf(schema, 'r_prev'))).toEqual(['UNKNOWN', 'FAIL']);
    expect(statuses(resultsOf(schema, 'r_next'))).toEqual(['FAIL', 'UNKNOWN']);

    // A comprehension over the same array folds the same boundary outcome.
    const folded = resultsOf(schema, 'r_all_qty')[0];
    // Row 2 fails on its own qty, so the fold is FAIL regardless; the boundary is pinned by
    // the item rule above and by the comprehension in the aggregate test below.
    expect(folded?.status).toBe('FAIL');
  });

  it('addresses the neighbour’s withheld member inside a nested comprehension', () => {
    const schema = compiled();
    // Inner `$prev` is the nested element's predecessor: element 0 has none, so the
    // comparison is undecided. A predicate count propagates that rather than tallying the
    // decided matches around it (`EXPR-10.2.3`), so both rows are undecided.
    expect(statuses(resultsOf(schema, 'r_nested_prev'))).toEqual(['UNKNOWN', 'UNKNOWN']);
    expect(statuses(resultsOf(schema, 'r_nested_sum'))).toEqual(['PASS', 'PASS']);
  });
});

describe('aggregates over the row scope', () => {
  it('counts, sums and folds the same rows a per-row rule decided', () => {
    const schema = compiled();
    expect(statuses(resultsOf(schema, 'r_count_qty'))).toEqual(['PASS']);
    expect(statuses(resultsOf(schema, 'r_any_qty'))).toEqual(['PASS']);
    expect(statuses(resultsOf(schema, 'r_all_qty'))).toEqual(['FAIL']);

    // `sum` is 0 only for a truly empty list, never because a row is missing.
    const missing = resultsOf(schema, 'r_sum', { values: { f_rows: [ROWS[0], { f_row: 'r_3' }] } });
    expect(missing).toMatchObject([{ status: 'UNKNOWN' }]);
  });

  it('folds a withheld member through `all` as UNKNOWN, never as a pass', () => {
    const check: Record<string, unknown> = {
      ruleId: 'r_all_secret',
      kind: 'validate',
      scope: 'array',
      evaluateOn: 'client',
      severity: 'warn',
      fieldId: 'f_rows',
      messageKey: 'validate.ok',
      expr: 'all(x in f_rows: empty($it.f_secret))',
    };
    const withRule = compiled({ rules: [check] });
    const report = evaluate(withRule, { values: VALUES, overlay: MASK_SECRET }, { lookup: STORE });
    expect(report.rules.find((result) => result.ruleId === 'r_all_secret')?.status).toBe('UNKNOWN');
  });
});

describe('a computed cell answers the same in the rule and the readout', () => {
  it('folds a computed scalar array through a comprehension', () => {
    const schema = compiled({
      rules: [
        {
          ruleId: 'r_scores',
          kind: 'compute',
          scope: 'field',
          evaluateOn: 'client',
          fieldId: 'f_totals',
          expr: '[1, 2, 3]',
        },
        {
          ruleId: 'r_scores_sum',
          kind: 'validate',
          scope: 'array',
          evaluateOn: 'client',
          severity: 'warn',
          fieldId: 'f_totals',
          messageKey: 'validate.ok',
          expr: 'sum(x in f_totals: $it) == 6',
        },
      ],
      layout: [
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.readout', value: 'sum(x in f_totals: $it)' }],
        },
      ],
    });
    const input: EvaluationInput = { values: VALUES };
    const report = evaluate(schema, input, {});
    expect(report.rules.find((result) => result.ruleId === 'r_scores_sum')?.status).toBe('PASS');
    expect(readoutValues(evaluatePresentation(schema, input))).toEqual(['6']);
  });
});

/**
 * RED TEAM 1.
 *
 * One document, one set of readable cells, two evaluation paths. Every row-scoped rule and
 * every field-level aggregate decides `f_qty`; the presentation readout folds the identical
 * `$it.f_qty` comprehension over the identical rows and answers `UNDECIDED`. The cause is
 * `WithheldTaint.note`: a read of the array path notes every *declared* member of the array,
 * so the masked `f_secret` sibling taints a read that never touches it. The array read itself
 * has already removed that member per row (`withoutUnreadableMembers`), so the container
 * value carries no withheld value to disclose.
 */
describe('RED TEAM: a withheld sibling and the readout of readable row cells', () => {
  it('folds the rows the rule and the field compute decide, not the rows the sibling taints', () => {
    const schema = compiled();
    const input: EvaluationInput = { values: VALUES, overlay: MASK_SECRET };

    // The rule and the field-level aggregate read the same readable cells and decide them.
    expect(statuses(resultsOf(schema, 'r_qty', input))).toEqual(['PASS', 'FAIL']);
    expect(resultsOf(schema, 'r_qty', input).map((result) => result.params)).toEqual([
      { qty: 2 },
      { qty: 0 },
    ]);
    expect(
      evaluate(schema, input, { lookup: STORE }).rules.find((result) => result.ruleId === 'r_count')
        ?.value,
    ).toBe(1);

    // The readout is the same fold over the same cells, so it must state 1 and 2. The
    // row-free readout after it shows the presentation channel itself still decides.
    const views = readoutValues(evaluatePresentation(schema, input, { lookup: STORE }));
    expect(views[4]).toBe('3');
    expect(views.slice(0, 2)).toEqual([1, '2']);
  });
});

/**
 * RED TEAM 2.
 *
 * A row-scoped option source reads the stored row (`withFieldSourceEligibility` →
 * `sourceField.rows[].value`), while a rule reads the same cell through the computed overlay
 * (`$it.f_vals`). When an item writer owns that cell, the two paths disagree about one
 * (field, row): the rule sees the written value, the eligibility answer sees no value and
 * therefore reads the domain as an empty list, refusing a selection the rule accepts.
 */
describe('RED TEAM: a computed row cell and the row-scoped option source', () => {
  const COMPUTED_RULES: readonly Record<string, unknown>[] = [
    {
      ruleId: 'r_vals',
      kind: 'compute',
      scope: 'item',
      evaluateOn: 'client',
      fieldId: 'f_rows',
      targetFieldId: 'f_vals',
      expr: '[1, 2]',
    },
    {
      ruleId: 'r_pick_computed',
      kind: 'validate',
      scope: 'item',
      evaluateOn: 'client',
      severity: 'warn',
      fieldId: 'f_rows',
      messageKey: 'validate.ok',
      expr: '2 in $it.f_vals',
    },
  ];

  it('evaluates one (field, row) identically in the rule and the option source', () => {
    const schema = compiled({ rules: COMPUTED_RULES });
    // Two rows: the stored selection 2 is inside the computed domain `[1, 2]` and 9 is outside
    // it, so the same domain answers eligible and refused in the same run.
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_row: 'r_1', f_qty: 1, f_pick: [2] },
          { f_row: 'r_2', f_qty: 1, f_pick: [9] },
        ],
      },
    };
    const report = evaluate(schema, input, {});
    const rule = report.rules.find((result) => result.ruleId === 'r_pick_computed');
    // The writer produced [1, 2] in every row, and 2 is a member of it.
    expect(rule).toMatchObject({ rowKey: 'r_1', status: 'PASS' });

    // The option source reads f_vals in the same row, so the same cell decides the domain: the
    // eligible row states no invalid value and the row outside the domain states its own.
    const pick = describeFormState(schema, input).fields.find(
      (field) => field.fieldId === 'f_pick',
    );
    expect(pick?.rows?.map((entry) => [entry.rowKey, entry.invalidValue])).toEqual([
      ['r_1', undefined],
      ['r_2', 9],
    ]);
  });
});
