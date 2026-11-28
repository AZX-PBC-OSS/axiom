import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  DatasetColumn,
  EvaluationEnv,
  ExprEvaluation,
  ExpressionDeclarations,
  LookupPort,
  LookupResolution,
} from '@azx-pbc/axiom-runtime';

/**
 * The language audit's aggregate, sequence and distinctness findings, one test each.
 *
 * Every case is compiled through the public `compileExpr` door and evaluated through
 * `evaluateExpr`, so the parser, the checker and the evaluator answer one language. Where a
 * finding depends on a store capability, the port either states its `columns` or omits it,
 * exactly as a real store may.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    },
    {
      fieldId: 'f_qtys',
      primitive: 'array',
      items: { primitive: 'quantity', units: ['kg', 'lb'], scale: 2 },
    },
    {
      fieldId: 'f_household',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_hh_key' },
      fields: [
        { fieldId: 'f_hh_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_income', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      ],
    },
  ],
  datasets: [
    {
      tableId: 't_vals',
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'string', role: 'key' },
        { columnId: 'amount', primitive: 'decimal', role: 'output' },
        { columnId: 'name', primitive: 'string', role: 'output' },
      ],
    },
    {
      tableId: 't_money',
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: 'COLLECT',
      columns: [
        { columnId: 'k', primitive: 'string', role: 'key' },
        { columnId: 'amount', primitive: 'money', role: 'output' },
      ],
    },
  ],
};

const ROWS = [
  { f_code: 'a', f_amount: '1.5', f_secret: 'first' },
  { f_code: 'b', f_amount: '2.5', f_secret: 'second' },
] as const;

/** The members the reader withholds when access forbids `f_secret`. */
const SECRET_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_only',
  rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
};

function compile(source: string) {
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression;
}

function evaluate(
  source: string,
  values: Readonly<Record<string, unknown>> = {},
  env: EvaluationEnv = {},
  input: { readonly overlay?: AccessOverlay } = {},
): ExprEvaluation {
  return evaluateExpr(compile(source), { values, ...input }, env);
}

/** The value a compiled expression produced, failing loudly when it refused instead. */
function value(
  source: string,
  values: Readonly<Record<string, unknown>> = {},
  env: EvaluationEnv = {},
  input: { readonly overlay?: AccessOverlay } = {},
): unknown {
  const result = evaluate(source, values, env, input);
  if (result.kind === 'failed') {
    throw new Error(`\`${source}\` failed: ${result.diagnostic.code}`);
  }
  return result.value;
}

/** The outcome a compiled expression decided, or the engine failure it refused with. */
function outcomeOf(
  source: string,
  values: Readonly<Record<string, unknown>> = {},
  env: EvaluationEnv = {},
  input: { readonly overlay?: AccessOverlay } = {},
): string {
  const result = evaluate(source, values, env, input);
  if (result.kind === 'failed') return result.diagnostic.code;
  return result.kind === 'outcome' ? result.outcome : 'VALUE';
}

const SHARED_TABLE = { tableId: 't_vals', tableVersion: 1, tableSha256: 'sha' };
const MONEY_TABLE = { tableId: 't_money', tableVersion: 1, tableSha256: 'sha' };

type HitResolution = Extract<LookupResolution, { readonly outcome: 'HIT' }>;

function resolution(
  table: HitResolution['table'],
  hitPolicy: HitResolution['hitPolicy'],
  rows: HitResolution['rows'],
): HitResolution {
  return { outcome: 'HIT', hitPolicy, rows, table, key: ['k'] };
}

/**
 * A port that answers one value row but states no `columns` capability, so the runtime cannot
 * know that `amount` is a decimal or `name` is text.
 */
function domainlessPort(): LookupPort {
  const hit = resolution(SHARED_TABLE, 'UNIQUE', [
    { rowId: 'row_1', key: ['k'], outcome: 'PASS', output: { amount: '1.5', name: 'x' } },
  ]);
  return {
    contains: () => ({ outcome: 'ABSENT' as const, table: SHARED_TABLE, key: [] }),
    resolve: () => hit,
    decide: () => hit,
    decideKeys: () => hit,
  };
}

/** A port that states its table's columns and returns two money rows of different scales. */
function moneyPort(columns: readonly DatasetColumn[]): LookupPort {
  const hit = resolution(MONEY_TABLE, 'COLLECT', [
    {
      rowId: 'row_1',
      key: ['k'],
      outcome: 'PASS',
      output: { amount: { minor: '100', currency: 'AUD', scale: 2 } },
    },
    {
      rowId: 'row_2',
      key: ['k'],
      outcome: 'PASS',
      output: { amount: { minor: '100', currency: 'AUD', scale: 3 } },
    },
  ]);
  return {
    columns: () => columns,
    contains: () => ({ outcome: 'ABSENT' as const, table: MONEY_TABLE, key: [] }),
    resolve: () => hit,
    decide: () => hit,
    decideKeys: () => hit,
  };
}

const MONEY_COLUMNS: readonly DatasetColumn[] = [
  { columnId: 'k', primitive: 'string', role: 'key' },
  { columnId: 'amount', primitive: 'money', role: 'output' },
];

describe('slice and reverse keep the element declarations and the access sidebands', () => {
  it('sums a sliced record projection exactly as the unsliced list does', () => {
    expect(value('sum(r in slice(f_rows, 0, 2): r.f_amount)', { f_rows: ROWS })).toBe('4');
  });

  it('sums a reversed record projection exactly as the unsliced list does', () => {
    expect(value('sum(r in reverse(f_rows): r.f_amount)', { f_rows: ROWS })).toBe('4');
  });

  it('minimises the sliced projection by the declared decimal domain', () => {
    expect(value('min(r in slice(f_rows, 0, 2): r.f_amount)', { f_rows: ROWS })).toBe('1.5');
  });

  it('decides a comparison inside a sliced projection', () => {
    expect(
      value('count_where(r in slice(f_rows, 0, 2): r.f_amount > decimal "0")', { f_rows: ROWS }),
    ).toBe(2);
  });

  it('keeps a withheld member undecided through slice instead of reading its removal as absence', () => {
    expect(
      outcomeOf(
        'first(r in slice(f_rows, 0, 1): r.f_secret ?? "fallback")',
        { f_rows: ROWS },
        {},
        { overlay: SECRET_OVERLAY },
      ),
    ).toBe('UNKNOWN');
  });

  it('keeps a withheld member undecided through reverse instead of reading its removal as absence', () => {
    expect(
      outcomeOf(
        'first(r in reverse(f_rows): r.f_secret ?? "fallback")',
        { f_rows: ROWS },
        {},
        { overlay: SECRET_OVERLAY },
      ),
    ).toBe('UNKNOWN');
  });
});

describe('avg and median never read a domainless element spelling', () => {
  it.each(['avg', 'median'] as const)(
    '%s answers UNKNOWN when an element states no domain, as sum does',
    (op) => {
      const source = `${op}([lookup(t_vals, ["k"]).amount, decimal "2"])`;
      expect(outcomeOf(source, {}, { lookup: domainlessPort() })).toBe('UNKNOWN');
      const sum = outcomeOf(
        'sum([lookup(t_vals, ["k"]).amount, decimal "2"])',
        {},
        {
          lookup: domainlessPort(),
        },
      );
      expect(sum).toBe('UNKNOWN');
    },
  );
});

describe('one equality token for distinctness', () => {
  const MIXED_UNITS = [
    { value: '1', unit: 'kg' },
    { value: '1', unit: 'lb' },
  ];

  it.each(['distinct', 'count_distinct', 'is_unique'] as const)(
    '%s refuses mixed quantity units exactly as == does',
    (op) => {
      expect(outcomeOf(`${op}(f_qtys)`, { f_qtys: MIXED_UNITS })).toBe('ENGINE_ERROR');
    },
  );

  it.each([
    'distinct(map(r in lookup(t_money, ["k"]): r.amount))',
    'count_distinct(map(r in lookup(t_money, ["k"]): r.amount))',
    'is_unique(map(r in lookup(t_money, ["k"]): r.amount))',
  ])('%s refuses mixed money scales', (source) => {
    expect(outcomeOf(source, {}, { lookup: moneyPort(MONEY_COLUMNS) })).toBe('ENGINE_ERROR');
  });

  it('answers one distinct class for a domainless value and the declared text it equals', () => {
    const env = { lookup: domainlessPort() };
    // `==` already answers true: the domainless member is the same text as the literal.
    expect(value('lookup(t_vals, ["k"]).name == "x"', {}, env)).toBe(true);
    expect(value('distinct([lookup(t_vals, ["k"]).name, "x"])', {}, env)).toEqual(['x']);
    expect(value('count_distinct([lookup(t_vals, ["k"]).name, "x"])', {}, env)).toBe(1);
    expect(value('is_unique([lookup(t_vals, ["k"]).name, "x"])', {}, env)).toBe(false);
  });
});

describe('the 34-digit budget applies to the answer, not the intermediate', () => {
  const big = '9'.repeat(34);

  it('averages two 34-digit decimals whose exact mean fits the budget', () => {
    expect(value(`avg([decimal "${big}", decimal "${big}"])`)).toBe(big);
  });

  it('takes the exact midpoint of two 34-digit decimals', () => {
    expect(value(`median([decimal "${big}", decimal "${big}"])`)).toBe(big);
  });

  it('still refuses a sum whose own result exceeds the budget', () => {
    expect(outcomeOf(`sum([decimal "${big}", decimal "${big}"])`)).toBe('ENGINE_ERROR');
  });

  it('still answers UNKNOWN for a mean with no finite decimal spelling', () => {
    expect(outcomeOf('avg([decimal "1", decimal "2", decimal "2"])')).toBe('UNKNOWN');
  });
});

/**
 * `f_rows ?? []` is the spelling the language gave authors for "no rows recorded". The fallback
 * is an empty literal that declares nothing, and reading the operand's declaration only from a
 * bare path lost the element domain: a money total over a populated coalesced list answered
 * `UNKNOWN`, and over an empty one it answered decimal `0` where `EXPR-10.2.2` states `UNKNOWN`.
 */
describe('a coalesced row set keeps the declaration its rows carry', () => {
  const HOUSEHOLD = [
    { f_hh_key: 'adult', f_income: { minor: '8000000', currency: 'AUD', scale: 2 } },
    { f_hh_key: 'child', f_income: { minor: '500000', currency: 'AUD', scale: 2 } },
  ];

  it('sums the money projection as the uncoalesced spelling does', () => {
    const coalesced = value('sum(r in (f_household ?? []): r.f_income)', {
      f_household: HOUSEHOLD,
    });
    expect(coalesced).toEqual(
      value('sum(r in f_household: r.f_income)', { f_household: HOUSEHOLD }),
    );
    expect(coalesced).toEqual({ minor: '8500000', currency: 'AUD', scale: 2 });
  });

  it('compares a projected member inside the comprehension instead of refusing it', () => {
    expect(
      value('count_where(r in (f_household ?? []): r.f_income > money "0.00" "AUD")', {
        f_household: HOUSEHOLD,
      }),
    ).toBe(2);
  });

  it('is undecided for an empty money total, never decimal zero', () => {
    expect(outcomeOf('sum(r in (f_household ?? []): r.f_income)')).toBe('UNKNOWN');
    expect(outcomeOf('sum(r in (f_household ?? []): r.f_income) == money "0.00" "AUD"')).toBe(
      'UNKNOWN',
    );
  });
});
