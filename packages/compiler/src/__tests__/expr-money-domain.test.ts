import { describe, expect, it } from 'vitest';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import type { CompileExprResult, ExprDiagnosticCode } from '@azx-pbc/axiom-compiler';
import { parseExpression } from '../expr/parser.js';
import { checkExpression } from '../expr/typecheck.js';
import { typeName } from '../expr/typecheck/types.js';

/**
 * Money is `money<C, S>`: each slot is a literal currency or scale, or `unknown` when the
 * declaration pins nothing.
 *
 * The type parameter is what makes a mixed spelling a compile refusal instead of a runtime
 * surprise on the operators that consume money. `+` and `-` accept one shared spelling, the
 * way `<=` accepts one shared domain; `unknown` unifies with anything and yields `unknown`,
 * and the runtime then checks the value it is handed.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_aud', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    { fieldId: 'f_nzd', primitive: 'money', currency: 'NZD', scale: 2, control: 'money' },
    { fieldId: 'f_aud_cents', primitive: 'money', currency: 'AUD', scale: 0, control: 'money' },
    // An unpinned declaration: a table column with no currency states no spelling.
    { fieldId: 'f_any', primitive: 'money', control: 'money' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_limit', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
        { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
};

function refusal(source: string): { code: ExprDiagnosticCode; detail: string } {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

function accepted(source: string): Extract<CompileExprResult, { ok: true }> {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `expected \`${source}\` to compile, got ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result;
}

function typeOf(source: string): string {
  const { node, offsets } = parseExpression(source);
  return typeName(checkExpression(declarations, node, offsets));
}

describe('the removed money built-ins', () => {
  it('refuses money_add and names it as no built-in', () => {
    expect(refusal('money_add(f_aud, f_aud)')).toEqual({
      code: 'UNKNOWN_IDENTIFIER',
      detail: '`money_add` is not a built-in of Expr v1',
    });
  });

  it('refuses money_sub and money_sum', () => {
    expect(refusal('money_sub(f_aud, f_aud)').code).toBe('UNKNOWN_IDENTIFIER');
    expect(refusal('money_sum([f_aud])').code).toBe('UNKNOWN_IDENTIFIER');
  });
});

describe('money arithmetic is one shared spelling', () => {
  it('admits two amounts of one spelling and keeps it', () => {
    expect(accepted('f_aud + f_aud').expression.expr.kind).toBe('call');
    expect(typeOf('f_aud + f_aud')).toBe('money<AUD, 2>');
    expect(typeOf('f_aud - f_aud')).toBe('money<AUD, 2>');
  });

  it('refuses two currencies, naming both spellings', () => {
    expect(refusal('f_aud + f_nzd')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`+` compares one money spelling, got AUD/2 and NZD/2',
    });
  });

  it('refuses two scales of one currency, naming both spellings', () => {
    expect(refusal('f_aud - f_aud_cents')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`-` compares one money spelling, got AUD/2 and AUD/0',
    });
  });

  it('compiles an unknown spelling and leaves the decision to the runtime', () => {
    expect(accepted('f_any + f_aud').expression.expr.kind).toBe('call');
    expect(typeOf('f_any + f_aud')).toBe('money<unknown, unknown>');
    expect(typeOf('f_aud + f_any')).toBe('money<unknown, unknown>');
  });

  it('refuses mixing money with a number', () => {
    expect(refusal('f_aud + f_count').code).toBe('TYPE_MISMATCH');
    expect(refusal('f_count + f_aud').code).toBe('TYPE_MISMATCH');
  });

  it('scales money by a unit-less number and still refuses a negation', () => {
    // `*` with one measured operand scales it and keeps its unit; two money operands would name
    // a squared currency, and a negation is not a money form an author can write.
    expect(typeOf('f_aud * 2')).toBe('money<AUD, 2>');
    expect(typeOf('2 * f_aud')).toBe('money<AUD, 2>');
    expect(refusal('f_aud * f_aud').detail).toContain('cannot name the unit of money × money');
    expect(refusal('-f_aud').code).toBe('MONEY_ARITHMETIC');
  });

  it('compares an unknown spelling against a pinned one', () => {
    expect(accepted('f_any <= f_aud').expression.expr.kind).toBe('compare');
    expect(accepted('f_any == f_aud').expression.expr.kind).toBe('compare');
  });
});

describe('sum decides by the element type', () => {
  it('is money for a money list, carrying the spelling', () => {
    expect(typeOf('sum(r in f_rows: r.f_limit)')).toBe('money<AUD, 2>');
    expect(typeOf('sum([f_aud, f_aud])')).toBe('money<AUD, 2>');
  });

  it('is decimal for a numeric list', () => {
    expect(typeOf('sum(r in f_rows: r.f_count)')).toBe('decimal');
    expect(typeOf('sum([1, decimal "2.5"])')).toBe('decimal');
    expect(typeOf('sum([])')).toBe('decimal');
  });

  it('keeps the money spelling through sum, so its total is no number', () => {
    // `sum` totals a money list within one currency and scale; an empty money list names no
    // currency to total, so the fold is undecided there. The total is money, never a decimal,
    // and comparing it with a count is the domain mismatch that states so.
    expect(accepted('sum([f_aud, f_aud])').expression.expr.kind).toBe('call');
    expect(refusal('sum([f_aud, f_aud]) == f_count')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`==` compares one domain, got money<AUD, 2> and integer',
    });
  });

  it('refuses a money list whose members disagree', () => {
    expect(refusal('sum([f_aud, f_nzd])')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        'a list literal holds one element type, but this element is money<NZD, 2> beside money<AUD, 2>',
    });
  });
});

describe('a money literal without the constructor', () => {
  const literal = (source: string) => {
    const { node, offsets } = parseExpression(source);
    return checkExpression(declarations, node, offsets);
  };
  const compile = (source: string) => compileExpr(source, declarations);

  it('compiles to the value money_from_minor produces for the same amount', () => {
    const typed = literal('money "5000.00" "AUD"');
    expect(typed).toMatchObject({ kind: 'primitive', primitive: 'money' });
    const compiled = compile('money "5000.00" "AUD"');
    expect(compiled.ok ? compiled.expression.expr : undefined).toEqual({
      kind: 'literal',
      domain: 'money',
      value: { minor: '500000', currency: 'AUD', scale: 2 },
    });
    // The scale is the amount's fraction digits: `"5000"` is AUD/0, not AUD/2.
    const whole = compile('money "5000" "AUD"');
    expect(whole.ok ? whole.expression.expr : undefined).toMatchObject({
      value: { minor: '5000', currency: 'AUD', scale: 0 },
    });
  });

  it('refuses a scale or currency the compared field does not share', () => {
    expect(refusal('f_aud == money "5000.00" "NZD"')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`==` compares one domain, got money<AUD, 2> and money<NZD, 2>',
    });
    expect(refusal('f_aud_cents == money "5000.00" "AUD"')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`==` compares one domain, got money<AUD, 0> and money<AUD, 2>',
    });
  });

  it('refuses an amount or currency that is not well formed', () => {
    for (const source of [
      'money "05.00" "AUD"',
      'money "5,000.00" "AUD"',
      'money "5000.0000000" "AUD"',
      'money "5000.00" "aud"',
      'money "5000.00"',
    ]) {
      expect(compile(source).ok, source).toBe(false);
    }
  });
});
