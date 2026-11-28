import { describe, expect, it } from 'vitest';
import { UNKNOWN, evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledExpression,
  CompiledRule,
  CompiledSchema,
  DatasetColumn,
  ExprNode,
  ExpressionDeclarations,
  LookupPort,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The DSL forms that close the remaining gaps, decided end to end: a composite uniqueness key,
 * `count_distinct`, member access on a lookup result, the stable `$row` binder, and the
 * decided first-row guard.
 */

const FIELDS = [
  {
    fieldId: 'f_nums',
    primitive: 'array',
    rowKey: { mode: 'assigned' },
    items: { primitive: 'integer' },
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_code' },
    fields: [
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
] as const;

const DECLARATIONS: ExpressionDeclarations = { fields: [...FIELDS] };

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const int = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const str = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });

function expression(expr: ExprNode): CompiledExpression {
  return { exprVersion: 1, declarations: DECLARATIONS, expr };
}

function value(expr: ExprNode, values: Record<string, unknown>): unknown {
  const result = evaluateExpr(expression(expr), { values });
  return result.kind === 'value' || result.kind === 'outcome' ? result.value : result.diagnostics;
}

/** A schema whose only rule is an item rule over `fieldId`. */
function itemSchema(fieldId: string, expr: ExprNode): CompiledSchema {
  const rule: CompiledRule = {
    ruleId: 'r_item',
    kind: 'validate',
    scope: 'item',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.check',
    expr,
  };
  return {
    schemaId: 'dsl_gaps_item',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [...FIELDS],
    messages: {},
    rules: [rule],
  };
}

function statuses(fieldId: string, expr: ExprNode, values: Record<string, unknown>): string[] {
  const report = evaluate(itemSchema(fieldId, expr), { values }, {});
  return report.rules.map((result) => result.status);
}

describe('the decided first-row guard', () => {
  it('answers empty($prev) true at the first row and false afterwards', () => {
    expect(
      statuses(
        'f_rows',
        { kind: 'call', op: 'empty', args: [path('$prev')] },
        {
          f_rows: [
            { f_code: 'a', f_qty: 2 },
            { f_code: 'b', f_qty: 3 },
          ],
        },
      ),
    ).toEqual(['PASS', 'FAIL']);
  });

  it('answers $prev == null true at the first row, and never for a present value', () => {
    expect(
      statuses(
        'f_rows',
        {
          kind: 'compare',
          op: '==',
          args: [path('$prev'), { kind: 'literal', domain: 'null', value: null }],
        },
        {
          f_rows: [
            { f_code: 'a', f_qty: 2 },
            { f_code: 'b', f_qty: 3 },
          ],
        },
      ),
    ).toEqual(['PASS', 'FAIL']);
  });

  it('keeps member access on the missing neighbour undecided', () => {
    expect(
      statuses(
        'f_rows',
        { kind: 'compare', op: '>=', args: [path('$prev.f_qty'), int(0)] },
        {
          f_rows: [
            { f_code: 'a', f_qty: 2 },
            { f_code: 'b', f_qty: 3 },
          ],
        },
      ),
    ).toEqual(['UNKNOWN', 'PASS']);
  });

  it('never loses a later element whose predecessor is an explicit null', () => {
    // A scalar array is iterated by a comprehension, whose `$prev` is the previous element.
    // `[null, 5]` has an explicit null predecessor at element 1, and it is empty, not lost.
    const emptied = itemSchema('f_rows', { kind: 'call', op: 'empty', args: [path('$prev')] });
    const comprehension = (body: ExprNode): ExprNode => ({
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'v' },
          source: path('f_nums'),
          predicate: body,
        },
      ],
    });
    const record: CompiledSchema = {
      ...emptied,
      fields: [...FIELDS],
      rules: [
        {
          ruleId: 'r_all',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: comprehension({ kind: 'call', op: 'empty', args: [path('$prev')] }),
        },
      ],
    };
    const nullPredecessor = evaluate(record, { values: { f_nums: [null, 5] } }, {});
    expect(nullPredecessor.rules[0]?.status).toBe('PASS');
    const presentPredecessor = evaluate(record, { values: { f_nums: [5, 6] } }, {});
    expect(presentPredecessor.rules[0]?.status).toBe('FAIL');
  });
});

describe('$row inside an item rule', () => {
  it('is the rule’s own row inside a nested comprehension', () => {
    // `$it` inside the comprehension is the integer; `$row` stays the row being decided.
    const expr: ExprNode = {
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'v' },
          source: path('f_nums'),
          predicate: { kind: 'compare', op: '>=', args: [path('$row.f_qty'), path('v')] },
        },
      ],
    };
    expect(
      statuses('f_rows', expr, {
        f_rows: [
          { f_code: 'a', f_qty: 3 },
          { f_code: 'b', f_qty: 1 },
        ],
        f_nums: [1, 2],
      }),
    ).toEqual(['PASS', 'FAIL']);
  });
});

describe('count_distinct', () => {
  it('counts distinct values under the equality rule', () => {
    expect(
      value(
        {
          kind: 'call',
          op: 'count_distinct',
          args: [{ kind: 'list', items: [int(1), int(1), int(2)] }],
        },
        {},
      ),
    ).toBe(2);
  });

  it('counts a null element as one value', () => {
    expect(
      value(
        {
          kind: 'call',
          op: 'count_distinct',
          args: [
            {
              kind: 'list',
              items: [int(1), { kind: 'literal', domain: 'null', value: null }, int(1)],
            },
          ],
        },
        {},
      ),
    ).toBe(2);
  });

  it('counts the distinct keys a comprehension projects', () => {
    expect(
      value(
        {
          kind: 'call',
          op: 'count_distinct',
          args: [
            {
              kind: 'comprehension',
              binder: { name: 'r' },
              source: path('f_rows'),
              valueExpr: path('r.f_code'),
            },
          ],
        },
        {
          f_rows: [
            { f_code: 'a', f_qty: 1 },
            { f_code: 'a', f_qty: 2 },
            { f_code: 'b', f_qty: 3 },
          ],
        },
      ),
    ).toBe(2);
  });

  it('answers the same count as the list form for the same values', () => {
    const listForm: ExprNode = {
      kind: 'call',
      op: 'count_distinct',
      args: [path('f_nums')],
    };
    const projection: ExprNode = {
      kind: 'call',
      op: 'count_distinct',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'v' },
          source: path('f_nums'),
          valueExpr: path('v'),
        },
      ],
    };
    for (const fNums of [
      [1, 1, 2],
      [1, 2],
      [1, 1, 1],
    ]) {
      expect(value(projection, { f_nums: fNums }), JSON.stringify(fNums)).toBe(
        value(listForm, { f_nums: fNums }),
      );
    }
  });

  it('propagates a source it does not hold', () => {
    expect(
      value(
        {
          kind: 'call',
          op: 'count_distinct',
          args: [
            {
              kind: 'comprehension',
              binder: { name: 'r' },
              source: path('f_rows'),
              valueExpr: path('r.f_code'),
            },
          ],
        },
        {},
      ),
    ).toBe(UNKNOWN);
  });
});

describe('a composite uniqueness key', () => {
  const unique: ExprNode = {
    kind: 'call',
    op: 'is_unique',
    args: [path('f_rows'), { kind: 'list', items: [path('f_code'), path('f_qty')] }],
  };

  it('treats rows that agree on one member but not the other as distinct', () => {
    expect(
      value(unique, {
        f_rows: [
          { f_code: 'a', f_qty: 1 },
          { f_code: 'a', f_qty: 2 },
        ],
      }),
    ).toBe(true);
  });

  it('reports a duplicate tuple', () => {
    expect(
      value(unique, {
        f_rows: [
          { f_code: 'a', f_qty: 1 },
          { f_code: 'a', f_qty: 1 },
        ],
      }),
    ).toBe(false);
  });
});

describe('member access on a lookup result', () => {
  const COLUMNS: readonly DatasetColumn[] = [
    { columnId: 'asset_id', primitive: 'string', role: 'key' },
    { columnId: 'max_rate', primitive: 'decimal', role: 'output' },
  ];
  const OUTPUT: WireValue = { max_rate: '1.5', asset_id: 'a' };
  function port(): LookupPort {
    const hit = {
      outcome: 'HIT' as const,
      hitPolicy: 'UNIQUE' as const,
      rows: [{ rowId: 'r1', key: ['a'], outcome: 'PASS' as const, output: OUTPUT as never }],
      table: { tableId: 't_rate', tableVersion: 1, tableSha256: 'sha' },
      key: ['a'],
    };
    return {
      contains: () => ({ outcome: 'ABSENT' as const, table: hit.table, key: [] }),
      resolve: () => hit,
      decide: () => hit,
      decideKeys: () => hit,
      columns: () => COLUMNS,
    };
  }

  it('reads the declared output column, with its declared domain', () => {
    const declarations: ExpressionDeclarations = {
      datasets: [
        {
          tableId: 't_rate',
          kind: 'lookup',
          binding: 'behavior',
          hitPolicy: 'UNIQUE',
          columns: COLUMNS,
        },
      ],
    };
    const expr: ExprNode = {
      kind: 'compare',
      op: '==',
      args: [
        {
          kind: 'call',
          op: 'member',
          args: [
            {
              kind: 'call',
              op: 'lookup',
              args: [path('t_rate'), { kind: 'list', items: [str('a')] }],
            },
            str('max_rate'),
          ],
        },
        { kind: 'literal', domain: 'decimal', value: '1.5' },
      ],
    };
    const result = evaluateExpr(
      { exprVersion: 1, declarations, expr },
      { values: {} },
      { lookup: port() },
    );
    expect(result.kind).toBe('outcome');
    if (result.kind !== 'outcome') return;
    expect(result.outcome).toBe('PASS');
  });
});
