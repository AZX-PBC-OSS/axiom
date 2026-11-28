import { describe, expect, it } from 'vitest';
import { evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledExpression,
  CompiledSchema,
  DatasetColumn,
  ExpressionDeclarations,
  ExprNode,
  LookupPort,
  LookupResolution,
  LookupTableDocument,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { compareOrdered } from '../eval/expr/compare.js';
import { valueOf } from '../eval/expr/value.js';

/**
 * Aggregate and ordering answers follow the *declared* domain, not the JavaScript type of a
 * value.
 *
 * A decision table hands back bare output records, so `"200"` from a `decimal` column used to
 * reach `max(...)` with no domain; the aggregate returned it unchanged and `<` compared the
 * two strings by code point. `decimal "1000" <= max("200")` was therefore true — a silent
 * pass in an out-of-range safety check. The regression cases below run that exact decision
 * through `decide_keys`, and the domain cases pin what each aggregate returns and what the
 * comparator refuses.
 */

const COLUMNS: readonly DatasetColumn[] = [
  { columnId: 'asset_id', primitive: 'string', role: 'key' },
  { columnId: 'min_reading', primitive: 'decimal', role: 'output' },
  { columnId: 'max_reading', primitive: 'decimal', role: 'output' },
];

const OUTPUT: Readonly<Record<string, WireValue>> = { min_reading: '0', max_reading: '200' };

/**
 * A lookup port that resolves one `COLLECT` row, with the table's declared columns.
 *
 * A real store answers the same resolution; `columns` is the capability the store seam must
 * state so the evaluator can keep a column's primitive (`LookupPort` owns the contract, and
 * `MemoryLookupStore` the stored columns — the exact edits are reported with this change).
 */
function store(statement: {
  readonly columns?: readonly DatasetColumn[];
  readonly output?: Readonly<Record<string, WireValue>>;
}): LookupPort {
  const hit: LookupResolution = {
    outcome: 'HIT',
    hitPolicy: 'COLLECT',
    rows: [
      {
        rowId: 'row_1',
        key: ['PUMP-1'],
        outcome: 'PASS',
        output: statement.output ?? OUTPUT,
      },
    ],
    table: { tableId: 't_asset_range', tableVersion: 1, tableSha256: 'sha' },
    key: ['PUMP-1'],
  };
  const port = {
    contains: () => ({ outcome: 'ABSENT' as const, table: hit.table, key: [] }),
    resolve: () => hit,
    decide: () => hit,
    decideKeys: () => hit,
  };
  if (statement.columns === undefined) return port;
  const capable = { ...port, columns: () => statement.columns };
  return capable;
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const decimal = (value: string): ExprNode => ({ kind: 'literal', domain: 'decimal', value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const date = (value: string): ExprNode => ({ kind: 'literal', domain: 'date', value });

/** `max(r in decide_keys(t_asset_range, ["PUMP-1"], date "2026-09-10"): r.max_reading)`. */
function tableMax(): ExprNode {
  return {
    kind: 'call',
    op: 'max',
    args: [
      {
        kind: 'comprehension',
        binder: { name: 'r' },
        source: {
          kind: 'call',
          op: 'decide_keys',
          args: [
            path('t_asset_range'),
            { kind: 'list', items: [string('PUMP-1')] },
            date('2026-09-10'),
          ],
        },
        valueExpr: path('r.max_reading'),
      },
    ],
  };
}

const ROWS: CompiledSchema['fields'] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'assigned' },
    fields: [
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      { fieldId: 'f_reading', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_when', primitive: 'date', control: 'date' },
      { fieldId: 'f_limit', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      { fieldId: 'f_limit_nzd', primitive: 'money', currency: 'NZD', scale: 2, control: 'money' },
    ],
  },
];

/** `max(r in f_rows: r.f_reading)` over a declared decimal array member. */
function fieldAggregate(op: 'min' | 'max' | 'sum', member: string): ExprNode {
  return {
    kind: 'call',
    op,
    args: [
      {
        kind: 'comprehension',
        binder: { name: 'r' },
        source: path('f_rows'),
        valueExpr: path(`r.${member}`),
      },
    ],
  };
}

function schema(expr: ExprNode): CompiledSchema {
  return {
    schemaId: 'aggregate_domains',
    schemaVersion: 1,
    exprVersion: 1,
    fields: ROWS,
    messages: { m: { en: 'ok' } },
    datasets: [{ tableId: 't_asset_range', tableVersion: 1, sha256: 'a'.repeat(64) }],
    rules: [
      {
        ruleId: 'r_check',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm',
        expr,
      },
    ],
  };
}

/** The verdict of the one rule, and the diagnostic codes it reported. */
function decide(
  expr: ExprNode,
  lookup?: LookupPort,
  values: Readonly<Record<string, WireValue>> = {},
): { readonly status: string; readonly codes: readonly string[] } {
  const document = schema(expr);
  const report = evaluate(
    document,
    { values: { f_rows: [], ...values } },
    lookup === undefined ? {} : { lookup },
  );
  const rule = report.rules.find((entry) => entry.ruleId === 'r_check');
  return {
    status: rule?.status ?? 'missing',
    codes: [...new Set(report.diagnostics.map((entry) => entry.code))],
  };
}

function compare(op: '==' | '<=' | '>=', left: ExprNode, right: ExprNode): ExprNode {
  return { kind: 'compare', op, args: [left, right] };
}

describe('a table-read decimal keeps its column domain', () => {
  it('refuses an out-of-range reading instead of passing it as text', () => {
    // 1000 <= "200" is true for the strings and false for the decimals: the defect.
    expect(decide(compare('<=', decimal('1000'), tableMax()), store({ columns: COLUMNS }))).toEqual(
      {
        status: 'FAIL',
        codes: [],
      },
    );
  });

  it('passes an in-range reading against the same column', () => {
    expect(decide(compare('<=', decimal('50'), tableMax()), store({ columns: COLUMNS }))).toEqual({
      status: 'PASS',
      codes: [],
    });
  });

  it('answers undecided rather than comparing text when the store states no columns', () => {
    // The capability is absent, so `r.max_reading` has no domain. The safe answer is an
    // undecided check, never the code-point comparison that accepts a dangerous reading.
    expect(decide(compare('<=', decimal('1000'), tableMax()), store({}))).toEqual({
      status: 'UNKNOWN',
      codes: [],
    });
  });

  it('refuses a typed operand compared with a domainless member', () => {
    // The direct comparison (not the aggregate) is the comparator's own rule: one operand
    // states decimal, the other states nothing, so it is an engine error naming both.
    const expr = {
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'r' },
          source: {
            kind: 'call',
            op: 'decide_keys',
            args: [
              path('t_asset_range'),
              { kind: 'list', items: [string('PUMP-1')] },
              date('2026-09-10'),
            ],
          },
          predicate: compare('<=', decimal('1000'), path('r.max_reading')),
        },
      ],
    } satisfies ExprNode;
    expect(decide(expr, store({}))).toEqual({ status: 'UNKNOWN', codes: ['ENGINE_ERROR'] });
  });
});

describe('a declared field keeps its member domain', () => {
  it('refuses an out-of-range reading of a decimal array member', () => {
    expect(
      decide(compare('<=', decimal('1000'), fieldAggregate('max', 'f_reading')), undefined, {
        f_rows: [{ f_code: 'a', f_reading: '200' }],
      }),
    ).toEqual({ status: 'FAIL', codes: [] });
  });

  it('passes an in-range reading of the same member', () => {
    expect(
      decide(compare('<=', decimal('50'), fieldAggregate('max', 'f_reading')), undefined, {
        f_rows: [{ f_code: 'a', f_reading: '200' }],
      }),
    ).toEqual({ status: 'PASS', codes: [] });
  });
});

describe('aggregates fold by the domain they are declared with', () => {
  it('minimises a decimal column numerically, not by spelling', () => {
    // Code-point ordering picks "100" here; decimal ordering picks "9".
    expect(
      decide(compare('==', fieldAggregate('min', 'f_reading'), decimal('9')), undefined, {
        f_rows: [
          { f_code: 'a', f_reading: '100' },
          { f_code: 'b', f_reading: '9' },
        ],
      }),
    ).toEqual({ status: 'PASS', codes: [] });
  });

  it('maximises a decimal column numerically', () => {
    // Code-point ordering picks "2" here; decimal ordering picks "10".
    expect(
      decide(compare('==', fieldAggregate('max', 'f_reading'), decimal('10')), undefined, {
        f_rows: [
          { f_code: 'a', f_reading: '2' },
          { f_code: 'b', f_reading: '10' },
        ],
      }),
    ).toEqual({ status: 'PASS', codes: [] });
  });

  it('sums a decimal column exactly', () => {
    expect(
      decide(compare('==', fieldAggregate('sum', 'f_reading'), decimal('0.3')), undefined, {
        f_rows: [
          { f_code: 'a', f_reading: '0.1' },
          { f_code: 'b', f_reading: '0.2' },
        ],
      }),
    ).toEqual({ status: 'PASS', codes: [] });
  });

  it('sums an integer column into the decimal the signature states', () => {
    expect(
      decide(compare('==', fieldAggregate('sum', 'f_count'), decimal('3')), undefined, {
        f_rows: [
          { f_code: 'a', f_count: 1 },
          { f_code: 'b', f_count: 2 },
        ],
      }),
    ).toEqual({ status: 'PASS', codes: [] });
  });

  it('minimises an integer column exactly', () => {
    expect(
      decide(compare('==', fieldAggregate('min', 'f_count'), integer(2)), undefined, {
        f_rows: [
          { f_code: 'a', f_count: 10 },
          { f_code: 'b', f_count: 2 },
        ],
      }),
    ).toEqual({ status: 'PASS', codes: [] });
  });

  it('maximises a date column', () => {
    expect(
      decide(compare('==', fieldAggregate('max', 'f_when'), date('2026-12-01')), undefined, {
        f_rows: [
          { f_code: 'a', f_when: '2026-01-01' },
          { f_code: 'b', f_when: '2026-12-01' },
        ],
      }),
    ).toEqual({ status: 'PASS', codes: [] });
  });

  it('minimises money of one currency and scale', () => {
    const money = (minor: string): WireValue => ({ minor, currency: 'AUD', scale: 2 });
    expect(
      decide(
        compare('==', fieldAggregate('min', 'f_limit'), {
          kind: 'literal',
          domain: 'money',
          value: money('100'),
        }),
        undefined,
        {
          f_rows: [
            { f_code: 'a', f_limit: money('1050') },
            { f_code: 'b', f_limit: money('100') },
          ],
        },
      ),
    ).toEqual({ status: 'PASS', codes: [] });
  });

  it('refuses a mixed-currency money list rather than summing or ordering across it', () => {
    const expr = {
      kind: 'call',
      op: 'sum',
      args: [
        {
          kind: 'list',
          items: [
            {
              kind: 'literal',
              domain: 'money',
              value: { minor: '100', currency: 'AUD', scale: 2 },
            },
            {
              kind: 'literal',
              domain: 'money',
              value: { minor: '100', currency: 'NZD', scale: 2 },
            },
          ],
        },
      ],
    } satisfies ExprNode;
    expect(decide(expr)).toEqual({ status: 'UNKNOWN', codes: ['ENGINE_ERROR'] });
  });

  it('keeps the documented empty answers', () => {
    expect(decide(compare('==', fieldAggregate('sum', 'f_reading'), decimal('0')))).toEqual({
      status: 'PASS',
      codes: [],
    });
    expect(decide(compare('==', fieldAggregate('max', 'f_reading'), decimal('0')))).toEqual({
      status: 'UNKNOWN',
      codes: [],
    });
    // `sum([])` is decimal zero for a numeric element type (`EXPR-10.2.2`); a money list has
    // no currency to name, so its empty sum stays undetermined.
    expect(decide(compare('==', fieldAggregate('sum', 'f_reading'), decimal('0')))).toEqual({
      status: 'PASS',
      codes: [],
    });
  });

  it('answers undecided when an element states no domain', () => {
    // `f_rows` declares no item declaration, so the list is open: the aggregate cannot prove
    // the members are numbers and does not sum their spellings. Undecided, and no engine
    // error either — a missing declaration is not a malformed value.
    const open: CompiledSchema = {
      ...schema(compare('==', fieldAggregate('sum', 'f_count'), decimal('3'))),
      fields: [{ fieldId: 'f_rows', primitive: 'array', rowKey: { mode: 'assigned' } }],
    };
    const report = evaluate(open, { values: { f_rows: [{ f_count: '1' }, { f_count: '2' }] } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([]);
  });
});

describe('the comparator requires a stated domain', () => {
  it('names both domains and the path instead of comparing text', () => {
    expect.assertions(2);
    try {
      compareOrdered(valueOf('200', 'decimal'), valueOf('200'), '$.f_reading');
    } catch (error) {
      expect(error).toMatchObject({ path: '$.f_reading' });
      if (error instanceof Error) {
        expect(error.message).toContain('got decimal and undeclared');
      }
    }
  });

  it('orders two domainless strings, the one case a value states its own domain', () => {
    expect(compareOrdered(valueOf('2'), valueOf('10'), '')).toBeGreaterThan(0);
  });

  it('orders integer against decimal numerically, the documented cross-domain pair', () => {
    expect(compareOrdered(valueOf(10, 'integer'), valueOf('9.5', 'decimal'), '')).toBeGreaterThan(
      0,
    );
  });

  it('refuses two unrelated declared domains', () => {
    expect(() => compareOrdered(valueOf('2026-01-01', 'date'), valueOf('a', 'string'), '')).toThrow(
      /requires one domain, got date and string/u,
    );
  });

  it('refuses a domain with no order', () => {
    expect(compareOrdered(valueOf(true, 'boolean'), valueOf(false, 'boolean'), '')).toBeUndefined();
  });
});

/**
 * A numeric sum answers decimal text, whatever the element domains were.
 *
 * `spec/semantics/expr-v1.md` states `list<decimal | integer> -> decimal`, and the compiler's
 * type table says the same. A fold that returns its first element unchanged made a one-element
 * integer list answer an integer (`8900`), while an empty list answered decimal `"0"` — the two
 * branches disagreeing about the operator's own return type. A money list keeps its currency
 * and scale instead, and `min`/`max` are the opposite of both: they return the winning element
 * and its domain.
 */
describe('a numeric sum answers decimal text, whatever the element domains', () => {
  const COLUMNS: readonly DatasetColumn[] = [
    { columnId: 'asset_id', primitive: 'string', role: 'key' },
    { columnId: 'floor_minor', primitive: 'integer', role: 'output' },
    { columnId: 'ratio', primitive: 'decimal', role: 'output' },
    { columnId: 'seen_on', primitive: 'date', role: 'output' },
    { columnId: 'limit', primitive: 'money', role: 'output' },
  ];
  const TABLE: LookupTableDocument = {
    tableId: 'tf',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'decision_table',
    hitPolicy: 'COLLECT',
    collectLimit: 1000,
    columns: COLUMNS,
    rows: [
      {
        rowId: 'row_1',
        key: ['repair'],
        outcome: 'PASS',
        output: {
          floor_minor: 8900,
          ratio: '0.25',
          seen_on: '2026-02-01',
          limit: { minor: '1050', currency: 'AUD', scale: 2 },
        },
      },
      {
        rowId: 'row_2',
        key: ['repair'],
        outcome: 'PASS',
        output: {
          floor_minor: 100,
          ratio: '1.5',
          seen_on: '2026-03-01',
          limit: { minor: '950', currency: 'AUD', scale: 2 },
        },
      },
    ],
  };
  const DECLARATIONS: ExpressionDeclarations = {
    datasets: [
      {
        tableId: 'tf',
        kind: 'decision_table',
        binding: 'behavior',
        hitPolicy: 'COLLECT',
        columns: COLUMNS,
      },
    ],
  };
  const lookup = new MemoryLookupStore([TABLE]);

  function aggregate(op: 'sum' | 'min' | 'max', member: string): CompiledExpression {
    return {
      exprVersion: 1,
      declarations: DECLARATIONS,
      expr: {
        kind: 'call',
        op,
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'r' },
            source: {
              kind: 'call',
              op: 'decide_keys',
              args: [path('tf'), { kind: 'list', items: [string('repair')] }],
            },
            valueExpr: path(`r.${member}`),
          },
        ],
      },
    };
  }

  function value(expression: CompiledExpression): unknown {
    const result = evaluateExpr(expression, { values: {} }, { lookup });
    return result.kind === 'value' || result.kind === 'outcome' ? result.value : result;
  }

  it('sums a one-element integer column into canonical decimal text', () => {
    // The e2e case: one row, integer column, `'8900'` and never the number `8900`.
    const expression: CompiledExpression = {
      exprVersion: 1,
      declarations: DECLARATIONS,
      expr: {
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'r' },
            source: {
              kind: 'call',
              op: 'decide_keys',
              args: [path('tf'), { kind: 'list', items: [string('repair')] }],
            },
            valueExpr: path('r.floor_minor'),
          },
        ],
      },
    };
    const rows = TABLE.rows?.slice(0, 1);
    if (rows === undefined) throw new Error('the fixture states no rows');
    const only: LookupTableDocument = { ...TABLE, rows };
    const single = new MemoryLookupStore([only]);
    const result = evaluateExpr(expression, { values: {} }, { lookup: single });
    expect(result).toEqual({ kind: 'value', value: '8900', diagnostics: [] });
  });

  it('sums the whole integer column into decimal text', () => {
    expect(value(aggregate('sum', 'floor_minor'))).toBe('9000');
  });

  it('sums a decimal column into decimal text', () => {
    expect(value(aggregate('sum', 'ratio'))).toBe('1.75');
  });

  it('sums a mixed integer/decimal list into one decimal', () => {
    const expression: CompiledExpression = {
      exprVersion: 1,
      declarations: DECLARATIONS,
      expr: {
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'list',
            items: [integer(1), { kind: 'literal', domain: 'decimal', value: '2.5' }],
          },
        ],
      },
    };
    expect(value(expression)).toBe('3.5');
  });

  it('keeps an empty numeric sum at decimal zero', () => {
    const empty = (op: 'sum'): CompiledExpression => ({
      exprVersion: 1,
      declarations: {},
      expr: { kind: 'call', op, args: [{ kind: 'list', items: [] }] },
    });
    expect(value(empty('sum'))).toBe('0');
  });

  it('keeps the winning element and its domain for min/max', () => {
    // Integer stays an integer number, decimal stays decimal text, a date stays its text,
    // money stays the money object — `min`/`max` are `list<T> -> T`, unlike a numeric `sum`.
    expect(value(aggregate('max', 'floor_minor'))).toBe(8900);
    expect(value(aggregate('max', 'ratio'))).toBe('1.5');
    expect(value(aggregate('max', 'seen_on'))).toBe('2026-03-01');
    expect(value(aggregate('min', 'limit'))).toEqual({
      minor: '950',
      currency: 'AUD',
      scale: 2,
    });
  });

  it('refuses a money column whose rows disagree on currency', () => {
    const mixed: LookupTableDocument = {
      ...TABLE,
      rows: [
        TABLE.rows?.[0] ?? { rowId: 'a', key: ['repair'], outcome: 'PASS' },
        {
          rowId: 'row_nzd',
          key: ['repair'],
          outcome: 'PASS',
          output: {
            floor_minor: 100,
            ratio: '0.25',
            seen_on: '2026-04-01',
            limit: { minor: '100', currency: 'NZD', scale: 2 },
          },
        },
      ],
    };
    const store = new MemoryLookupStore([mixed]);
    const result = evaluateExpr(aggregate('sum', 'limit'), { values: {} }, { lookup: store });
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['ENGINE_ERROR']);
  });

  it('answers UNKNOWN for a key the table does not hold', () => {
    // A miss is an undetermined read, never a zero floor.
    const miss: CompiledExpression = {
      exprVersion: 1,
      declarations: DECLARATIONS,
      expr: {
        kind: 'call',
        op: 'max',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'r' },
            source: {
              kind: 'call',
              op: 'decide_keys',
              args: [path('tf'), { kind: 'list', items: [string('solar')] }],
            },
            valueExpr: path('r.floor_minor'),
          },
        ],
      },
    };
    expect(value(miss)).toEqual({ undetermined: 'UNKNOWN' });
  });
});
