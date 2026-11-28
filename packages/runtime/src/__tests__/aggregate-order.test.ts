import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CallOperator, CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * `all`/`any` and an element that raises, `spec/semantics/expr-v1.md` `EXPR-10.2.3`,
 * `EXPR-9.1.1`.
 *
 * The aggregate folds its elements with the same lattice the `and`/`or` connectives use, and the
 * fold stops where the connectives stop: a `FAIL` for `all`, a `PASS` for `any`. An element that
 * raises is therefore reachable only while the fold is still undecided; a fold already decided
 * before it is not turned undecided by an element that was never reached. The elements stay in
 * source order, so the same raising element first still decides nothing.
 */

const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const call = (op: CallOperator, args: readonly ExprNode[]): ExprNode => ({
  kind: 'call',
  op,
  args,
});

/** `1 // $it.f_d`: a raising element whenever the row's divisor is zero. */
const raises = (): ExprNode => call('//', [integer(1), path('$it.f_d')]);

/** `$it.f_ok and 1 // $it.f_d == 1`: an element a decided `f_ok` can settle. */
const element = (): ExprNode => ({
  kind: 'and',
  args: [
    path('$it.f_ok'),
    {
      kind: 'compare',
      op: '==',
      args: [raises(), integer(1)],
    },
  ],
});

function comprehension(op: 'all' | 'any'): ExprNode {
  return {
    kind: 'call',
    op,
    args: [
      {
        kind: 'comprehension',
        binder: { name: 'r' },
        source: path('f_rows'),
        predicate: element(),
      },
    ],
  };
}

const FIELDS: CompiledSchema['fields'] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_d', primitive: 'integer', control: 'integer' },
    ],
  },
  { fieldId: 'f_zero', primitive: 'integer', control: 'integer' },
];

const RULE: CompiledRule = {
  ruleId: 'r_fold',
  kind: 'validate',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.fold',
  expr: comprehension('all'),
};

function schema(expr: ExprNode): CompiledSchema {
  return {
    schemaId: 'aggregate_order',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: [{ ...RULE, expr }],
  };
}

/** One row that settles the element without reading its divisor, and one that raises. */
const DECIDED_THEN_RAISING = {
  f_rows: [
    { f_row_key: 'a', f_ok: false },
    { f_row_key: 'b', f_ok: true, f_d: 0 },
  ],
};

const RAISING_THEN_DECIDED = {
  f_rows: [
    { f_row_key: 'a', f_ok: true, f_d: 0 },
    { f_row_key: 'b', f_ok: false },
  ],
};

/** One row that decides the element with a real reading, and one that raises. */
const PASSING_THEN_RAISING = {
  f_rows: [
    { f_row_key: 'a', f_ok: true, f_d: 1 },
    { f_row_key: 'b', f_ok: true, f_d: 0 },
  ],
};

const RAISING_THEN_PASSING = {
  f_rows: [
    { f_row_key: 'a', f_ok: true, f_d: 0 },
    { f_row_key: 'b', f_ok: true, f_d: 1 },
  ],
};

describe('all and any stop on the element that decides the fold', () => {
  it.each<{
    readonly name: string;
    readonly expr: ExprNode;
    readonly values: Readonly<Record<string, unknown>>;
    readonly status: 'PASS' | 'FAIL' | 'UNKNOWN';
    readonly engineError: boolean;
  }>([
    {
      name: 'all: a decided FAIL before a raising element stays FAIL',
      expr: comprehension('all'),
      values: DECIDED_THEN_RAISING,
      status: 'FAIL',
      engineError: false,
    },
    {
      name: 'all: a raising element before the FAIL decides nothing',
      expr: comprehension('all'),
      values: RAISING_THEN_DECIDED,
      status: 'UNKNOWN',
      engineError: true,
    },
    {
      name: 'any: a decided PASS before a raising element stays PASS',
      expr: comprehension('any'),
      values: PASSING_THEN_RAISING,
      status: 'PASS',
      engineError: false,
    },
    {
      name: 'any: a raising element before the PASS decides nothing',
      expr: comprehension('any'),
      values: RAISING_THEN_PASSING,
      status: 'UNKNOWN',
      engineError: true,
    },
  ])('$name', ({ expr, values, status, engineError }) => {
    const report = evaluate(schema(expr), { values }, {});
    expect(report.rules[0]?.status).toBe(status);
    expect(report.diagnostics.some((entry) => entry.code === 'ENGINE_ERROR')).toBe(engineError);
  });

  it('evaluates a list literal before the fold, so a raising member decides first', () => {
    // `EXPR-10.1.1`: the list literal evaluates its members left to right, so the aggregate
    // never receives a list whose member raised. The comprehension arm above is the one the
    // fold itself can stop, and the two are different constructs rather than two spellings.
    const expr: ExprNode = call('all', [
      {
        kind: 'list',
        items: [
          { kind: 'literal', domain: 'boolean', value: false },
          call('//', [integer(1), path('f_zero')]),
        ],
      },
    ]);
    const report = evaluate(schema(expr), { values: { f_zero: 0 } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.some((entry) => entry.code === 'ENGINE_ERROR')).toBe(true);
  });
});
