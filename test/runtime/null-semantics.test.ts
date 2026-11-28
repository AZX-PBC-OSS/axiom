import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluateExpr, UNKNOWN } from '@azx-pbc/axiom-runtime';
import type { RuntimeValue } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprEvaluation,
  ExprNode,
  ExpressionDeclarations,
  FieldRef,
  Outcome,
} from '@azx-pbc/axiom-runtime';

const fields: readonly CompiledField[] = [
  { fieldId: 'f_reading', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_other', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_today', primitive: 'date', control: 'date' },
  { fieldId: 'f_total', primitive: 'money', control: 'money' },
  { fieldId: 'f_address', primitive: 'record', fields: [] },
];

const declarations: ExpressionDeclarations = {
  fields,
  context: { roots: [{ path: 'count', primitive: 'integer' }] },
  datasets: [
    {
      tableId: 't_rates',
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'c_code', primitive: 'string', role: 'key' },
        { columnId: 'c_rate', primitive: 'decimal', role: 'output' },
      ],
    },
    {
      tableId: 't_band',
      kind: 'decision_table',
      binding: 'behavior',
      hitPolicy: 'UNIQUE',
      columns: [{ columnId: 'c_band', primitive: 'string', role: 'output' }],
    },
    {
      tableId: 't_prices',
      kind: 'lookup',
      binding: 'data',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'c_code', primitive: 'string', role: 'key' },
        { columnId: 'c_price', primitive: 'decimal', role: 'output' },
      ],
    },
  ],
};

/** The compiled AST of one authored expression, checked against these declarations. */
function compiledNode(source: string): ExprNode {
  const compiled = compileExpr(source, declarations);
  if (!compiled.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${compiled.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return compiled.expression.expr;
}

function run(source: string, input: EvaluationInput = { values: {} }): ExprEvaluation {
  return evaluateExpr({ exprVersion: 1, expr: compiledNode(source), declarations }, input, {});
}

/** The value an expression produced, failing loudly when it refused instead. */
function value(source: string, input: EvaluationInput = { values: {} }): RuntimeValue {
  const result = run(source, input);
  if (result.kind === 'failed') {
    throw new Error(`\`${source}\` failed: ${result.diagnostic.code}`);
  }
  return result.value;
}

/** The guard outcome an expression produced; a non-boolean result has none. */
function outcome(source: string, input: EvaluationInput = { values: {} }): Outcome {
  const result = run(source, input);
  if (result.kind !== 'outcome') {
    throw new Error(`\`${source}\` produced ${result.kind}, not an outcome`);
  }
  return result.outcome;
}

function schemaWith(expr: ExprNode): CompiledSchema {
  const rule: CompiledRule = {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_reading',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.reading',
    expr,
  };
  return {
    schemaId: 's_null_propagation',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    context: { roots: [{ path: 'count', primitive: 'integer' }] },
    rules: [rule],
  };
}

describe('strict null propagation', () => {
  it('lifts a null arithmetic operand to UNKNOWN instead of substituting zero', () => {
    for (const source of [
      'f_reading + 1',
      '1 - f_reading',
      'f_amount * 2',
      'f_reading * 2',
      '-f_reading',
      'f_note + "!"',
    ]) {
      expect(
        value(source, { values: { f_reading: null, f_amount: null, f_note: null } }),
        source,
      ).toBe(UNKNOWN);
    }
  });

  it('lifts a null ordering operand to UNKNOWN in either position', () => {
    for (const source of [
      'f_reading > 5',
      '5 > f_reading',
      'f_reading >= f_reading',
      'f_note < "m"',
    ]) {
      expect(outcome(source, { values: { f_reading: null, f_note: null } }), source).toBe(
        'UNKNOWN',
      );
    }
  });

  it('keeps null comparing equal only to null', () => {
    expect(outcome('f_note == null', { values: { f_note: null } })).toBe('PASS');
    expect(outcome('f_reading == 5', { values: { f_reading: null } })).toBe('FAIL');
    expect(outcome('f_note == null', { values: {} })).toBe('UNKNOWN');
  });

  it('never coalesces an UNKNOWN, and still replaces null and absent', () => {
    expect(value('(f_reading + 1) ?? 0', { values: { f_reading: null } })).toBe(UNKNOWN);
    expect(value('f_reading ?? 0', { values: { f_reading: null } })).toBe(0);
    expect(value('f_reading ?? 0', { values: {} })).toBe(0);
  });

  it('lifts null through every value transformer', () => {
    const nulls: EvaluationInput = {
      values: { f_note: null, f_reading: null, f_total: null, f_amount: null },
    };
    for (const source of [
      'trim(f_note)',
      'len(f_note)',
      'lower(f_note)',
      'to_string(f_reading)',
      'to_decimal(f_reading)',
      'parse_integer(f_note)',
      'parse_decimal(f_note)',
      'is_email(f_note)',
      'is_phone(f_note)',
      'is_url(f_note)',
      'f_total + f_total',
      'money_currency(f_total)',
      'money_scale(f_total)',
      'sum([f_amount, null])',
      'min([f_reading, null])',
      'min([f_reading, 1])',
    ]) {
      expect(value(source, nulls), source).toBe(UNKNOWN);
    }
  });

  it('lifts a null condition or operand to an undetermined outcome', () => {
    const nulls: EvaluationInput = { values: { f_flag: null } };
    // A bare path still reads its empty value at the value seam; every construct that
    // consumes it as an outcome lifts it.
    expect(value('f_flag', nulls)).toBe(null);
    expect(outcome('not f_flag', nulls)).toBe('UNKNOWN');
    expect(outcome('if(f_flag, true, false)', nulls)).toBe('UNKNOWN');
    expect(outcome('all([f_flag])', nulls)).toBe('UNKNOWN');
    expect(outcome('any([f_flag])', nulls)).toBe('UNKNOWN');
    expect(outcome('all([false, f_flag])', nulls)).toBe('FAIL');
    expect(outcome('any([f_flag, true])', nulls)).toBe('PASS');
  });

  it('keeps an explicitly empty aggregate at its empty-list answer', () => {
    expect(value('sum([])')).toBe('0');
    expect(value('len([])')).toBe(0);
  });

  it('lifts null through the dataset and capability built-ins', () => {
    const nulls: EvaluationInput = {
      values: { f_note: null, f_reading: null, f_address: null, f_today: null },
    };
    for (const source of [
      'has_cap(f_note)',
      'lookup(t_rates, [f_note])',
      'lookup(t_prices, [f_note], f_today)',
      'digest([f_note], f_reading)',
    ]) {
      expect(value(source, nulls), source).toBe(UNKNOWN);
    }
  });
});

describe('the negated safety check under a missing reading', () => {
  const source = 'not (f_reading + 1 > 5)';

  const cases: (readonly [string, EvaluationInput, Outcome])[] = [
    ['an explicit null', { values: { f_reading: null } }, 'UNKNOWN'],
    ['an absent value', { values: {} }, 'UNKNOWN'],
    [
      'a redacted value',
      { values: { f_reading: 6 }, redacted: [{ fieldId: 'f_reading' }] },
      'DEFERRED',
    ],
  ];

  it.each(cases)('cannot pass on %s', (_label, input, expected) => {
    const report = evaluate(schemaWith(compiledNode(source)), input, {});
    expect(report.rules[0]?.status).toBe(expected);
    expect(report.diagnostics).toEqual([]);
  });

  it('still passes and fails on a reading the device holds', () => {
    const schema = schemaWith(compiledNode(source));
    expect(evaluate(schema, { values: { f_reading: 2 } }, {}).rules[0]?.status).toBe('PASS');
    expect(evaluate(schema, { values: { f_reading: 6 } }, {}).rules[0]?.status).toBe('FAIL');
  });

  it('cannot pass on a null ordering operand without any arithmetic', () => {
    const report = evaluate(
      schemaWith(compiledNode('not (f_reading > 5)')),
      { values: { f_reading: null } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([]);
  });

  it('cannot pass on a required context root the device does not hold', () => {
    const schema = schemaWith(compiledNode('not (context.count + 1 > 5)'));
    const missing = evaluate(schema, { values: {} }, {});
    expect(missing.rules[0]?.status).toBe('UNKNOWN');
    expect(missing.diagnostics).toEqual([]);
    expect(evaluate(schema, { values: {}, context: { count: 2 } }, {}).rules[0]?.status).toBe(
      'PASS',
    );
  });
});

type OperandState = 'true' | 'false' | 'null' | 'absent' | 'redacted';

const OPERAND_STATES: readonly OperandState[] = ['true', 'false', 'null', 'absent', 'redacted'];

/** One operand state as the input a reader resolves it from. */
function operandInput(left: OperandState, right: OperandState): EvaluationInput {
  const values: Record<string, unknown> = {};
  const redacted: FieldRef[] = [];
  const place = (fieldId: string, state: OperandState): void => {
    if (state === 'absent') return;
    if (state === 'redacted') {
      values[fieldId] = true;
      redacted.push({ fieldId });
      return;
    }
    values[fieldId] = state === 'true' ? true : state === 'false' ? false : null;
  };
  place('f_flag', left);
  place('f_other', right);
  return { values, ...(redacted.length === 0 ? {} : { redacted }) };
}

describe("De Morgan's laws hold across null and the two sentinels", () => {
  it('not (a and b) equals (not a) or (not b) for every operand state', () => {
    for (const left of OPERAND_STATES) {
      for (const right of OPERAND_STATES) {
        const input = operandInput(left, right);
        expect(outcome('not (f_flag and f_other)', input), `not (${left} and ${right})`).toBe(
          outcome('(not f_flag) or (not f_other)', input),
        );
      }
    }
  });

  it('not (a or b) equals (not a) and (not b) for every operand state', () => {
    for (const left of OPERAND_STATES) {
      for (const right of OPERAND_STATES) {
        const input = operandInput(left, right);
        expect(outcome('not (f_flag or f_other)', input), `not (${left} or ${right})`).toBe(
          outcome('(not f_flag) and (not f_other)', input),
        );
      }
    }
  });

  it('keeps UNKNOWN and DEFERRED distinct in the folded answer', () => {
    expect(outcome('f_flag and f_other', operandInput('redacted', 'absent'))).toBe('UNKNOWN');
    expect(outcome('f_flag or f_other', operandInput('redacted', 'absent'))).toBe('UNKNOWN');
    expect(outcome('f_flag', operandInput('redacted', 'absent'))).toBe('DEFERRED');
  });
});
