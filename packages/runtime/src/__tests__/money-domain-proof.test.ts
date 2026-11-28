import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  BUILTIN_OPERATORS,
  evaluateExpr,
  moneyAdd,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  CallOperator,
  CompiledExpression,
  CompiledField,
  EvaluationInput,
  ExprEvaluation,
  ExprNode,
  ExpressionDeclarations,
  MoneyValue,
} from '@azx-pbc/axiom-runtime';
import { WALKING_SKELETON_BUILTINS } from '@azx-pbc/axiom-runtime/docs';
import type { BuiltinDoc } from '@azx-pbc/axiom-runtime/docs';
import { compileExpr } from '@azx-pbc/axiom-compiler';

/**
 * The money domain, proved through the public doors.
 *
 * `spec/semantics/expr-v1.md` makes money a record carrying its own currency and scale
 * (`EXPR-5.1.4`), so a spelling is part of the value: `+`, `-` and `sum` keep it and refuse a
 * mix instead of converting one side (`EXPR-12.1.3`, `EXPR-7.2.13`). Money has no zero in the
 * language — an empty money sum names no currency to sum into and is `UNKNOWN`
 * (`EXPR-10.2.2`) — and `to_string` renders the amount at its declared scale with no currency
 * symbol (`EXPR-7.2.8`).
 *
 * The compiled artifact is hand-built for the runtime cases, as in `aggregate-domains.test.ts`;
 * the compile cases go through `compileExpr`, the same door a schema's rule expression uses.
 * The sealed answer for each of these behaviours is in `spec/release/expr-v1-answers.json`
 * (`expr.money_plus`, `expr.sum_money*`, `expr.to_string.money`).
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_aud', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    { fieldId: 'f_aud1', primitive: 'money', currency: 'AUD', scale: 1, control: 'money' },
    { fieldId: 'f_aud0', primitive: 'money', currency: 'AUD', scale: 0, control: 'money' },
    { fieldId: 'f_jpy6', primitive: 'money', currency: 'JPY', scale: 6, control: 'money' },
    { fieldId: 'f_nzd', primitive: 'money', currency: 'NZD', scale: 2, control: 'money' },
    { fieldId: 'f_any', primitive: 'money', control: 'money' },
    { fieldId: 'f_decimal', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_amounts',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'money', currency: 'AUD', scale: 2 },
    },
    {
      fieldId: 'f_numbers',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'decimal' },
    },
  ],
};

/** `AUD/2` unless a case says otherwise. */
function money(minor: string, currency = 'AUD', scale = 2): MoneyValue {
  return { minor, currency, scale };
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });

function call(op: CallOperator, ...args: readonly ExprNode[]): ExprNode {
  return { kind: 'call', op, args };
}

function list(...items: readonly ExprNode[]): ExprNode {
  return { kind: 'list', items };
}

function evaluateNode(expr: ExprNode, input: EvaluationInput): ExprEvaluation {
  const expression: CompiledExpression = { exprVersion: 1, declarations: DECLARATIONS, expr };
  return evaluateExpr(expression, input, {});
}

/** The value of an expression that decided one, never a boolean outcome. */
function decidedValue(expr: ExprNode, input: EvaluationInput): unknown {
  const result = evaluateNode(expr, input);
  if (result.kind !== 'value') {
    throw new Error(`expected a decided value, got ${result.kind}`);
  }
  return result.value;
}

/** The outcome of an expression that lifted to `PASS`/`FAIL`/`UNKNOWN`/`DEFERRED`. */
function outcomeOf(expr: ExprNode, input: EvaluationInput): string {
  const result = evaluateNode(expr, input);
  if (result.kind !== 'outcome') {
    throw new Error(`expected an outcome, got ${result.kind}`);
  }
  return result.outcome;
}

/** The diagnostic codes of an expression the evaluator could not decide. */
function diagnosticCodesOf(expr: ExprNode, input: EvaluationInput): readonly string[] {
  const result = evaluateNode(expr, input);
  if (result.kind !== 'failed') {
    throw new Error(`expected the evaluation to fail, got ${result.kind}`);
  }
  return result.diagnostics.map((entry) => entry.code);
}

/** The refusal a read raises, asserted on its code, path and prose. */
function refusalOf(read: () => unknown): AxiomError {
  try {
    read();
  } catch (cause) {
    if (cause instanceof AxiomError) return cause;
    throw cause;
  }
  throw new Error('expected the read to be refused');
}

interface CompileRefusal {
  readonly code: string;
  readonly detail: string;
}

/** The compile refusal one source raises, on the compiler's own detail. */
function refusalOfSource(source: string): CompileRefusal {
  const result = compileExpr(source, DECLARATIONS);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

/** The compiled node of a source the compiler accepts. */
function accepted(source: string): ExprNode {
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    throw new Error(
      `expected \`${source}\` to compile, got ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression.expr;
}

function builtinDoc(name: string): BuiltinDoc {
  const entry = WALKING_SKELETON_BUILTINS.find((candidate) => candidate.name === name);
  if (entry === undefined) throw new Error(`no documented built-in \`${name}\``);
  return entry;
}

describe('money arithmetic keeps the currency and scale of its operands', () => {
  it.each([
    {
      label: 'AUD at scale 0',
      fieldId: 'f_aud0',
      amount: money('700', 'AUD', 0),
      total: money('1400', 'AUD', 0),
    },
    {
      label: 'AUD at scale 2',
      fieldId: 'f_aud',
      amount: money('1250'),
      total: money('2500'),
    },
    {
      label: 'JPY at scale 6',
      fieldId: 'f_jpy6',
      amount: money('5', 'JPY', 6),
      total: money('10', 'JPY', 6),
    },
  ])('adds two amounts of one spelling: $label', ({ fieldId, amount, total }) => {
    const sum = decidedValue(call('+', path(fieldId), path(fieldId)), {
      values: { [fieldId]: amount },
    });
    expect(sum).toEqual(total);
  });

  it('subtracts to the zero of the same spelling, never a bare zero', () => {
    expect(
      decidedValue(call('-', path('f_aud'), path('f_aud')), { values: { f_aud: money('1250') } }),
    ).toEqual(money('0'));
    expect(
      decidedValue(call('-', path('f_jpy6'), path('f_jpy6')), {
        values: { f_jpy6: money('5', 'JPY', 6) },
      }),
    ).toEqual(money('0', 'JPY', 6));
  });

  it('sums a money list into the spelling its elements share', () => {
    expect(
      decidedValue(call('sum', list(path('f_aud'), path('f_aud'))), {
        values: { f_aud: money('1250') },
      }),
    ).toEqual(money('2500'));
    expect(
      decidedValue(call('sum', path('f_amounts')), {
        values: { f_amounts: [money('1000'), money('500')] },
      }),
    ).toEqual(money('1500'));
  });

  it('reads `"1.5"` and `"1.50"` as two spellings, not one value', () => {
    // `EXPR-12.1.7`: the fraction-digit count is the literal's scale, so `"1.5"` is `AUD/1`
    // and `"1.50"` is `AUD/2`. The two are one amount in an accounting sense and two values in
    // the language, which refuses to compare them rather than silently rescaling one.
    expect(refusalOfSource('money "1.5" "AUD" == money "1.50" "AUD"')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`==` compares one domain, got money<AUD, 1> and money<AUD, 2>',
    });
    // The canonical text states the scale, so it differs for the same reason.
    expect(
      decidedValue(call('to_string', path('f_aud1')), {
        values: { f_aud1: money('15', 'AUD', 1) },
      }),
    ).toBe('1.5');
    expect(
      decidedValue(call('to_string', path('f_aud')), { values: { f_aud: money('150') } }),
    ).toBe('1.50');
  });
});

describe('a money literal states its scale by its fraction-digit count', () => {
  it('accepts the trailing zeros that state a scale above the last non-zero digit', () => {
    // `"1.500000"` is `AUD/6`; the zeros are the declaration, not a non-canonical spelling.
    // Canonical decimal text (`EXPR-11.1.3`) would write this amount `1.5` at scale 1, so the
    // literal form cannot be bound by that rule (`EXPR-12.1.7`).
    const result = compileExpr('money "1.500000" "AUD"', DECLARATIONS);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((diagnostic) => diagnostic.detail).join(' | '));
    }
    expect(result.expression.expr).toMatchObject({
      kind: 'literal',
      domain: 'money',
      value: { minor: '1500000', currency: 'AUD', scale: 6 },
    });
  });

  it('still refuses a leading zero, which is not the literal forms decimal text', () => {
    expect(refusalOfSource('money "05.00" "AUD"')).toEqual({
      code: 'EXPR_PARSE_ERROR',
      detail:
        'money amount must be decimal text with at most six fraction digits, such as `"5000.00"`',
    });
  });
});

describe('a value whose spelling disagrees is refused, never coerced', () => {
  it('refuses a scale that differs at run time, naming both scales', () => {
    // The compiler refuses two declared spellings; this is the other door, an `unknown`
    // spelling whose value states its own scale (`EXPR-12.1.3`). The message names both so a
    // host reading the cause knows which amount to fix.
    const refusal = refusalOf(() => moneyAdd(money('100', 'AUD', 0), money('100', 'AUD', 2)));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.message).toContain('AUD/0');
    expect(refusal.message).toContain('AUD/2');

    expect(
      diagnosticCodesOf(call('+', path('f_any'), path('f_aud')), {
        values: { f_any: money('100', 'AUD', 0), f_aud: money('100') },
      }),
    ).toEqual(['ENGINE_ERROR']);
  });

  it('refuses a currency that differs at run time, naming both codes', () => {
    const refusal = refusalOf(() => moneyAdd(money('100', 'NZD'), money('100', 'AUD')));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.message).toContain('NZD/2');
    expect(refusal.message).toContain('AUD/2');
  });

  it('does not rescale a value that disagrees with its declaration', () => {
    // `MODEL-2.1.15`: the declaration, not the value, is the parse authority. A scale-0 amount
    // read through a scale-2 field is refused at the field's own path rather than divided by
    // 100; the currency case is pinned in `money-domain.test.ts`.
    const fee: CompiledField = {
      fieldId: 'f_fee',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
    };
    const refusal = refusalOf(() =>
      toWireValue(money('1050', 'AUD', 0), 'f_fee', wireDeclarationOf(fee)),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('f_fee');
    expect(refusal.message).toContain('0');
    expect(refusal.message).toContain('2');
  });
});

describe('an empty money sum names no currency, so it is not a zero amount', () => {
  const sumAmounts = call('sum', path('f_amounts'));

  const cases: readonly {
    readonly label: string;
    readonly input: EvaluationInput;
    readonly outcome: 'UNKNOWN' | 'DEFERRED';
  }[] = [
    {
      label: 'a present empty money list',
      input: { values: { f_amounts: [] } },
      outcome: 'UNKNOWN',
    },
    { label: 'an absent money list', input: { values: {} }, outcome: 'UNKNOWN' },
    {
      label: 'a redacted money list',
      input: { values: { f_amounts: [money('1000')] }, redacted: [{ fieldId: 'f_amounts' }] },
      outcome: 'DEFERRED',
    },
  ];

  it.each(cases)('$label answers $outcome', ({ input, outcome }) => {
    expect(outcomeOf(sumAmounts, input)).toBe(outcome);
  });

  it('keeps decimal zero for a numeric list, which money does not inherit', () => {
    // `EXPR-10.2.2`: `sum([])` is `0` for a numeric element type and `UNKNOWN` for money,
    // because money names no currency to sum into. The zero of AUD/2 is a value an author can
    // write, but `sum` does not invent it for a list that named no amount.
    expect(decidedValue(call('sum', path('f_numbers')), { values: { f_numbers: [] } })).toBe('0');
    expect(
      decidedValue(call('to_string', { kind: 'literal', domain: 'money', value: money('0') }), {
        values: {},
      }),
    ).toBe('0.00');
  });
});

describe('to_string renders a money amount as its canonical text', () => {
  it.each([
    { label: 'scale 2', fieldId: 'f_aud', amount: money('1230'), text: '12.30' },
    { label: 'the scale zeros are kept', fieldId: 'f_aud', amount: money('1200'), text: '12.00' },
    { label: 'scale 0', fieldId: 'f_aud0', amount: money('1500', 'AUD', 0), text: '1500' },
    {
      label: 'scale 6 and negative',
      fieldId: 'f_jpy6',
      amount: money('-5', 'JPY', 6),
      text: '-0.000005',
    },
    { label: 'zero', fieldId: 'f_aud', amount: money('0'), text: '0.00' },
  ])('renders $label as $text, with no currency symbol', ({ fieldId, amount, text }) => {
    const rendered = decidedValue(call('to_string', path(fieldId)), {
      values: { [fieldId]: amount },
    });
    expect(rendered).toBe(text);
    // `EXPR-7.2.8`: no currency symbol or grouping; the code is read with `money_currency`.
    expect(rendered).not.toContain(amount.currency);
  });

  it('matches the documented example the reference ships', () => {
    const entry = builtinDoc('to_string');
    const example = entry.examples.find((candidate) =>
      candidate.expr.startsWith('to_string(money'),
    );
    expect(example?.expected).toBe('"10.50"');
    expect(
      decidedValue(call('to_string', { kind: 'literal', domain: 'money', value: money('1050') }), {
        values: {},
      }),
    ).toBe('10.50');
  });
});

describe('the removed money and comparison built-ins are unknown identifiers', () => {
  it.each([
    { label: 'least', source: 'least(f_aud, f_aud)' },
    { label: 'greatest', source: 'greatest(f_aud, f_aud)' },
    { label: 'decide', source: 'decide(f_amounts)' },
    { label: 'money_add', source: 'money_add(f_aud, f_aud)' },
    { label: 'money_sub', source: 'money_sub(f_aud, f_aud)' },
    { label: 'money_sum', source: 'money_sum([f_aud])' },
  ])('$label is not a built-in of Expr v1', ({ label, source }) => {
    // The spec's closed set (`EXPR-7.1.1`) names none of these; the compiler's refusal is the
    // closed-set answer. It states the name it rejected, not the replacement.
    expect(refusalOfSource(source)).toEqual({
      code: 'UNKNOWN_IDENTIFIER',
      detail: `\`${label}\` is not a built-in of Expr v1`,
    });
  });

  it('keeps the forms an author moves to in the closed operator set', () => {
    const closed = new Set<string>(BUILTIN_OPERATORS);
    for (const name of ['min', 'max', 'sum', 'decide_keys', 'lookup']) {
      expect(closed.has(name), name).toBe(true);
    }
    for (const name of ['least', 'greatest', 'decide', 'money_add', 'money_sub', 'money_sum']) {
      expect(closed.has(name), name).toBe(false);
    }
    // The concrete replacements for the money names compile.
    expect(accepted('f_aud + f_aud').kind).toBe('call');
    expect(accepted('f_aud - f_aud').kind).toBe('call');
    expect(accepted('sum([f_aud])').kind).toBe('call');
    expect(accepted('min([f_aud, f_aud])').kind).toBe('call');
    expect(accepted('max([f_aud, f_aud])').kind).toBe('call');
  });
});

describe('money and decimal are two primitives, and the refusal names both', () => {
  it.each([
    { label: '==', source: 'f_decimal == f_aud' },
    { label: '!=', source: 'f_decimal != f_aud' },
    { label: '<', source: 'f_decimal < f_aud' },
    { label: '+', source: 'f_decimal + f_aud' },
    { label: '-', source: 'f_aud - f_decimal' },
  ])('$label refuses a money operand beside a decimal field', ({ source }) => {
    // `EXPR-6.1.1`: a type error names the expected and actual types. `integer` widens to
    // `decimal`, but nothing widens to `money`, so the author is told both sides.
    const refusal = refusalOfSource(source);
    expect(refusal.code).toBe('TYPE_MISMATCH');
    expect(refusal.detail).toContain('decimal');
    expect(refusal.detail).toContain('money<AUD, 2>');
  });

  it('keeps money out of `to_decimal`, naming what it does accept', () => {
    const refusal = refusalOfSource('to_decimal(f_aud)');
    expect(refusal.code).toBe('TYPE_MISMATCH');
    expect(refusal.detail).toContain('decimal or integer');
    expect(refusal.detail).toContain('money<AUD, 2>');
  });

  it('accepts money in `to_string` and refuses the list it cannot render', () => {
    expect(accepted('to_string(f_aud)').kind).toBe('call');
    expect(refusalOfSource('to_string(f_amounts)').code).toBe('TYPE_MISMATCH');
  });
});

describe('the generated reference states what the money built-ins accept', () => {
  it('documents `to_string` over money and the canonical text it renders', () => {
    const entry = builtinDoc('to_string');
    expect(entry.signature).toContain('money');
    expect(entry.summary).not.toContain('Money, a record and a list are refused');
    expect(entry.examples.map((example) => example.expr)).toContain(
      'to_string(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
    );
  });

  it('documents `money_from_minor` accepting an integer as well as a decimal', () => {
    // `EXPR-7.1.2` types the first argument as `decimal | integer`; the compiler has always
    // accepted both, and the published signature now says so.
    expect(builtinDoc('money_from_minor').signature).toContain('decimal | integer');
    expect(accepted('money_from_minor(f_count, "AUD", 2, "half_up")').kind).toBe('call');
  });
});
