import { describe, expect, it } from 'vitest';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { parseExpression } from '../expr/parser.js';
import { checkExpression } from '../expr/typecheck.js';
import { typeName } from '../expr/typecheck/types.js';

/**
 * Diagnostics that either lie, name nothing, or miss the spelling an author used.
 *
 * Each case states the cause the reader can act on: the type a parse actually returns, the
 * places a short rounding call left out, a spreadsheet habit recognised as one, the offset of
 * the member that is wrong, and the Expr name an upper-case spreadsheet spelling means.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_cost', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    {
      fieldId: 'f_nums',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'integer' },
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
};

function refusal(source: string) {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const diagnostic = result.diagnostics[0];
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return diagnostic;
}

function type(source: string): string {
  const { node, offsets } = parseExpression(source);
  return typeName(checkExpression(declarations, node, offsets));
}

describe('a parse returns the empty value its signature declares', () => {
  it('states integer | null and decimal | null, EXPR-6.1.12', () => {
    expect(type('parse_integer(f_note)')).toBe('integer | null');
    expect(type('parse_decimal(f_note)')).toBe('decimal | null');
  });

  it('keeps the null arm through a branch and drops it through a default', () => {
    // `??` replaces `null` (`EXPR-9.1.3`), so the author's default is what the rule holds.
    expect(type('parse_integer(f_note) ?? 0')).toBe('integer');
    // A branch that is `null` leaves the parse's null arm in place.
    expect(type('if(f_flag, parse_integer(f_note), null)')).toBe('integer | null');
  });

  it('still refuses two branches of different domains, EXPR-6.1.6', () => {
    // `integer | null` and `string` have no common type: returning either from one `if`
    // would be a value whose domain the artifact never states. The refusal now shows the
    // nullable type rather than hiding it.
    const diagnostic = refusal('if(f_flag, parse_integer(f_note), "none")');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toBe(
      '`if` branches must share one type, got integer | null and string',
    );
  });
});

describe('a refusal names the member or the repair it is about', () => {
  it('points a missing member at the member token, not offset zero', () => {
    const source = 'min(r in f_rows: r.nope)';
    const diagnostic = refusal(source);
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.offset).toBe(source.indexOf('r.nope'));
    expect(diagnostic.offset).toBeGreaterThan(0);
    expect(diagnostic.detail).toContain('nope');
  });

  it('points a missing uniqueness key at the key token', () => {
    const source = 'is_unique(f_rows, f_nope)';
    const diagnostic = refusal(source);
    expect(diagnostic.offset).toBe(source.indexOf('f_nope'));
    expect(diagnostic.suggestions).toContain('f_code');
  });

  it('names the places a short round call left out', () => {
    // Rounding is a function name, not a string argument: a short call is missing its places,
    // and the repair states the two-argument form.
    const diagnostic = refusal('round(f_amount)');
    expect(diagnostic.detail).toContain('takes 2 arguments, found 1');
    expect(diagnostic.detail).toContain('write `round(x, 2)`');
  });

  it('writes the scale range as a range, not as the decimal 0.34', () => {
    const diagnostic = refusal('round(f_amount, 35)');
    expect(diagnostic.detail).toContain('an integer from 0 to 34');
    expect(diagnostic.detail).not.toContain('0.34');
  });

  it('recognises a leading spreadsheet = as a formula marker', () => {
    const diagnostic = refusal('= f_amount');
    expect(diagnostic.code).toBe('EXPR_PARSE_ERROR');
    expect(diagnostic.detail).toContain('spreadsheet formula marker');
    expect(diagnostic.detail).toContain('delete it');
    expect(diagnostic.detail).not.toContain('equality is written');
  });

  it('names both money comparisons rather than leaving a money/number order unexplained', () => {
    const diagnostic = refusal('f_cost > 0');
    expect(diagnostic.detail).toContain('money<AUD, 2> and integer');
    expect(diagnostic.detail).toContain('money_minor(x) > 0');
    expect(diagnostic.detail).toContain('money "0.00" "AUD"');
  });

  it('does not call the ascii_match operator a path', () => {
    const diagnostic = refusal('ascii_match(f_note, "(?=x)")');
    expect(diagnostic.code).toBe('PATTERN_UNSUPPORTED');
    expect(diagnostic.detail).not.toContain('at ascii_match');
    expect(diagnostic.detail).toContain('rewrite the pattern');
  });
});

describe('a spreadsheet spelling suggests its Expr name', () => {
  it.each([
    ['SUM(f_nums)', 'sum'],
    ['ROUND(f_amount, 2, "half_up")', 'round'],
    ['IF(f_flag, 1, 2)', 'if'],
  ])('%s suggests %s', (source, suggestion) => {
    expect(refusal(source).suggestions).toContain(suggestion);
  });

  it.each([
    ['TRUE', 'true'],
    ['FALSE', 'false'],
    ['NULL', 'null'],
  ])('%s as a bare name suggests %s', (source, suggestion) => {
    expect(refusal(source).suggestions).toContain(suggestion);
  });

  it('invents nothing for a spreadsheet function Expr has no equivalent for', () => {
    expect(refusal('AVERAGE(f_nums)').suggestions).toEqual([]);
  });
});
