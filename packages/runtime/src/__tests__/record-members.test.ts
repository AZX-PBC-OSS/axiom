import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import { canonicalHash, evaluate } from '@azx-pbc/axiom-runtime';
import type {
  CallOperator,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * `keys(record)` and `values(record)` over the records whose members are declared.
 *
 * Both are total only because the members are known: a declared `record` field, an array row,
 * a `lookup`/`decide_keys` row and a row a comprehension binds all state their members in the
 * artifact. A record-typed context root does not, and both built-ins refuse it rather than
 * letting the record that happens to arrive define its own type.
 */

function path(value: string): ExprNode {
  return { kind: 'path', path: value };
}

function literalString(value: string): ExprNode {
  return { kind: 'literal', domain: 'string', value };
}

function literalInteger(value: number): ExprNode {
  return { kind: 'literal', domain: 'integer', value };
}

function integerList(values: readonly number[]): ExprNode {
  return { kind: 'list', items: values.map((value) => literalInteger(value)) };
}

function stringList(values: readonly string[]): ExprNode {
  return { kind: 'list', items: values.map((value) => literalString(value)) };
}

function call(op: CallOperator, args: readonly ExprNode[]): ExprNode {
  return { kind: 'call', op, args };
}

const RECORD_FIELDS: CompiledSchema['fields'] = [
  {
    fieldId: 'f_totals',
    primitive: 'record',
    fields: [
      { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_c', primitive: 'integer', control: 'integer' },
    ],
  },
];

function recordSchema(
  expr: ExprNode,
  fields: CompiledSchema['fields'] = RECORD_FIELDS,
): CompiledSchema {
  return {
    schemaId: 'record_members',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules: [
      {
        ruleId: 'r_members',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.members',
        expr,
      },
    ],
  };
}

function evaluateRecord(
  expr: ExprNode,
  values: EvaluationInput['values'],
  fields: CompiledSchema['fields'] = RECORD_FIELDS,
): ReturnType<typeof evaluate> {
  return evaluate(recordSchema(expr, fields), { values }, {});
}

describe('a declared record field is a closed record', () => {
  it('reads its declared member names in declaration order, not submission order', () => {
    // The record states its members in the reverse of the declaration order. `keys` is the
    // declaration's answer, not the order the host happened to serialise.
    const report = evaluateRecord(
      {
        kind: 'compare',
        op: '==',
        args: [call('keys', [path('f_totals')]), stringList(['f_a', 'f_b', 'f_c'])],
      },
      { f_totals: { f_c: 3, f_b: 2, f_a: 1 } },
    );
    expect(report.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });

  it('reads every stated member value in declaration order', () => {
    const report = evaluateRecord(
      {
        kind: 'compare',
        op: '==',
        args: [call('values', [path('f_totals')]), integerList([1, 2, 3])],
      },
      { f_totals: { f_c: 3, f_a: 1, f_b: 2 } },
    );
    expect(report.status).toBe('PASS');
  });

  it('keeps a declared but omitted member a key and gives it no value', () => {
    // Absence is not a value (`EXPR-5.1.12`): the declaration still names `f_c`, so `keys`
    // includes it, while `values` carries only the members this record stated.
    const report = evaluateRecord(
      {
        kind: 'and',
        args: [
          {
            kind: 'compare',
            op: '==',
            args: [call('keys', [path('f_totals')]), stringList(['f_a', 'f_b', 'f_c'])],
          },
          {
            kind: 'compare',
            op: '==',
            args: [call('values', [path('f_totals')]), integerList([1])],
          },
        ],
      },
      { f_totals: { f_a: 1 } },
    );
    expect(report.status).toBe('PASS');
  });

  it('sums the numeric columns a record states', () => {
    const report = evaluateRecord(
      {
        kind: 'compare',
        op: '==',
        args: [call('sum', [call('values', [path('f_totals')])]), literalInteger(6)],
      },
      { f_totals: { f_a: 1, f_b: 2, f_c: 3 } },
    );
    expect(report.status).toBe('PASS');
  });
});

describe('a row is a closed record', () => {
  it('reads an item rule row’s declared columns', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'record_members_item',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_lines',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_code' },
            fields: [
              { fieldId: 'f_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_line',
            kind: 'validate',
            scope: 'item',
            fieldId: 'f_lines',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.line',
            expr: 'keys($it) == ["f_code", "f_qty"] and $it.f_qty == 3',
          },
        ],
        messages: { 'm.line': { en: 'line' } },
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const report = evaluate(result.schema, {
      values: { f_lines: [{ f_code: 'a', f_qty: 3 }] },
    });
    expect(report.status).toBe('PASS');
  });

  it('refuses values over a row whose columns share no type, naming both', () => {
    // A row is closed like a declared record, so `values` states its element domain the same
    // way: every column must unify. `f_code` is text beside an integer, so there is no one
    // list type to answer, and the refusal names both columns. `keys` is still total over
    // the same row; only the element domain is the question.
    const result = compile(
      JSON.stringify({
        schemaId: 'record_members_item_mixed',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_lines',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_code' },
            fields: [
              { fieldId: 'f_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_line',
            kind: 'validate',
            scope: 'item',
            fieldId: 'f_lines',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.line',
            expr: 'sum(values($it)) == 3',
          },
        ],
        messages: { 'm.line': { en: 'line' } },
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('TYPE_MISMATCH');
    expect(diagnostic?.detail).toContain('f_code');
    expect(diagnostic?.detail).toContain('f_qty');
  });

  it('reads a lookup row’s output columns', () => {
    const table: LookupTableDocument = {
      tableId: 't_totals',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'kind', primitive: 'string', role: 'key' },
        { columnId: 'f_a', primitive: 'integer', role: 'output' },
        { columnId: 'f_b', primitive: 'integer', role: 'output' },
      ],
      rows: [{ rowId: 'row_a', key: ['a'], output: { f_a: 1, f_b: 2 } }],
    };
    const schema: CompiledSchema = {
      schemaId: 'record_members_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_kind', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'r_lookup',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.lookup',
          expr: {
            kind: 'and',
            args: [
              {
                kind: 'compare',
                op: '==',
                args: [
                  call('keys', [
                    call('lookup', [path('t_totals'), { kind: 'list', items: [path('f_kind')] }]),
                  ]),
                  stringList(['f_a', 'f_b']),
                ],
              },
              {
                kind: 'compare',
                op: '==',
                args: [
                  call('sum', [
                    call('values', [
                      call('lookup', [path('t_totals'), { kind: 'list', items: [path('f_kind')] }]),
                    ]),
                  ]),
                  literalInteger(3),
                ],
              },
            ],
          },
        },
      ],
      datasets: [{ tableId: 't_totals', tableVersion: 1, sha256: canonicalHash(table) }],
    };
    const report = evaluate(
      schema,
      { values: { f_kind: 'a' } },
      { lookup: new MemoryLookupStore([table]) },
    );
    expect(report.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });
});

describe('an open record is refused', () => {
  it('names the expression that produced it at compile time', () => {
    const result = compileExpr('keys(context.subject)', {
      context: { roots: [{ path: 'subject', primitive: 'record' }] },
      fields: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('TYPE_MISMATCH');
    expect(diagnostic?.detail).toContain('`context.subject`');
    expect(diagnostic?.detail).toContain('open record');
  });

  it('answers a hand-built artifact with an ENGINE_ERROR naming the expression', () => {
    const schema: CompiledSchema = {
      schemaId: 'record_members_open',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      context: { roots: [{ path: 'subject', primitive: 'record' }] },
      rules: [
        {
          ruleId: 'r_open',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.open',
          expr: {
            kind: 'compare',
            op: '==',
            args: [call('keys', [path('context.subject')]), stringList([])],
          },
        },
      ],
    };
    const report = evaluate(schema, {
      values: { f_note: 'x' },
      context: { subject: { anything: 1 } },
    });
    const diagnostic = report.diagnostics.find((entry) => entry.code === 'ENGINE_ERROR');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.params?.['path']).toBe('context.subject');
  });
});

describe('values requires one agreed element type', () => {
  it('refuses a record whose members have no common type, naming both members', () => {
    const result = compileExpr('values(f_mixed)', {
      fields: [
        {
          fieldId: 'f_mixed',
          primitive: 'record',
          fields: [
            { fieldId: 'f_text', primitive: 'string', control: 'text' },
            { fieldId: 'f_number', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('TYPE_MISMATCH');
    expect(diagnostic?.detail).toContain('f_text');
    expect(diagnostic?.detail).toContain('f_number');
  });

  it('admits integer and decimal members as one decimal element type', () => {
    const result = compileExpr('sum(values(f_mixed))', {
      fields: [
        {
          fieldId: 'f_mixed',
          primitive: 'record',
          fields: [
            { fieldId: 'f_integer', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_decimal', primitive: 'decimal', control: 'decimal' },
          ],
        },
      ],
    });
    expect(result.ok).toBe(true);
  });
});
