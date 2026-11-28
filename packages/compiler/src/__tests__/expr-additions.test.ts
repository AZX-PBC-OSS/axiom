import { describe, expect, it } from 'vitest';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compileExpr } from '@azx-pbc/axiom-compiler';

/**
 * The compile-time half of the 0.0.2 operator slice: each refusal names the operand or the
 * operator and the range, and each admitted form compiles.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_first', primitive: 'string', control: 'text' },
    { fieldId: 'f_last', primitive: 'string', control: 'text' },
    { fieldId: 'f_today', primitive: 'date', control: 'date' },
    { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
    { fieldId: 'f_total', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    {
      fieldId: 'f_items',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_total', primitive: 'decimal', control: 'decimal' },
      ],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_code' },
      fields: [{ fieldId: 'f_row_code', primitive: 'string', control: 'text' }],
    },
  ],
};

function accepted(source: string, options: { readonly allowRegex?: boolean } = {}): void {
  const result = compileExpr(source, declarations, options);
  if (!result.ok) {
    throw new Error(
      `expected \`${source}\` to compile, got ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
}

function refused(source: string, options: { readonly allowRegex?: boolean } = {}): string {
  const result = compileExpr(source, declarations, options);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  return result.diagnostics.map((diagnostic) => diagnostic.detail).join(' | ');
}

describe('numeric operators', () => {
  it('admits abs over every numeric domain and refuses the rest', () => {
    accepted('abs(f_amount) == decimal "1"');
    accepted('abs(f_count) == 1');
    accepted('abs(f_total) == f_total');
    expect(refused('abs(f_name) == "a"')).toMatch(/`abs` requires an integer, decimal or money/);
  });

  it('states ceil and floor over a decimal only', () => {
    accepted('ceil(f_amount) == 1');
    accepted('floor(f_amount) == 1');
    expect(refused('ceil(f_count) == 1')).toMatch(/`ceil` requires a decimal, got integer/);
    expect(refused('floor(f_name) == 1')).toMatch(/`floor` requires a decimal, got string/);
  });

  it('refuses money for avg, median and mode, naming the operand', () => {
    expect(refused('avg([f_total]) == decimal "1"')).toMatch(/average of money/);
    expect(refused('median([f_total]) == decimal "1"')).toMatch(/median of money/);
    expect(refused('mode([f_total]) == f_total')).toMatch(/money has no single canonical order/);
  });

  it('refuses a non-numeric element for the numeric folds', () => {
    expect(refused('avg([f_name]) == decimal "1"')).toMatch(
      /requires numeric elements, got string/,
    );
    expect(refused('median([f_name]) == decimal "1"')).toMatch(/requires numeric elements/);
  });

  it('restricts first and last to a list of primitives', () => {
    accepted('first([f_name]) == "a"');
    accepted('last([f_name]) == "a"');
    expect(refused('first(f_items) == null')).toMatch(/list of primitive values/);
    expect(refused('last(f_items) == null')).toMatch(/list of primitive values/);
  });
});

describe('string operators', () => {
  it('refuses an empty literal needle and separator', () => {
    expect(refused('replace(f_name, "", "x") == "a"')).toMatch(/non-empty find operand/);
    expect(refused('split(f_name, "") == []')).toMatch(/non-empty separator operand/);
  });

  it('refuses a negative literal start or length', () => {
    expect(refused('substring(f_name, -1, 2) == "a"')).toMatch(/non-negative start/);
    expect(refused('substring(f_name, 0, -2) == "a"')).toMatch(/non-negative length/);
  });

  it('admits a list literal of fields for join', () => {
    accepted('join([f_first, f_last], " ") == "Ada Lovelace"');
    accepted('concat(f_first, " ", f_last) == "Ada Lovelace"');
    expect(refused('join([f_count], " ") == "a"')).toMatch(/list of text/);
  });

  it('admits two to 32 concat operands and refuses the counts outside', () => {
    accepted('concat(f_first, f_last) == "ab"');
    const thirtyTwo = Array.from({ length: 32 }, () => 'f_first').join(', ');
    accepted(`concat(${thirtyTwo}) == "a"`);
    expect(refused('concat(f_first) == "a"')).toMatch(/takes 2 to 32 arguments, found 1/);
    const thirtyThree = Array.from({ length: 33 }, () => 'f_first').join(', ');
    expect(refused(`concat(${thirtyThree}) == "a"`)).toMatch(/takes 2 to 32 arguments, found 33/);
  });

  it('names the position of a non-text concat operand', () => {
    expect(refused('concat(f_first, " ", f_count) == "a"')).toMatch(
      /`concat` argument 3 requires a text operand, got integer/,
    );
  });
});

describe('date operators', () => {
  it('admits add_years and start_of_day with their stated domains', () => {
    accepted('add_years(f_today, 1) == date "2030-01-01"');
    accepted('start_of_day(f_at) == instant "2026-03-01T00:00:00.000Z"');
    expect(refused('add_years(f_name, 1) == date "2030-01-01"')).toMatch(
      /`add_years` requires a date/,
    );
    expect(refused('start_of_day(f_today) == instant "2026-03-01T00:00:00.000Z"')).toMatch(
      /`start_of_day` requires an instant/,
    );
  });

  it('reads an instant civil date and compares it to a context date', () => {
    // The documented spelling for a component of an instant (`EXPR-13.1.12`) and the window
    // the language could not write before `civil_date` (`EXPR-13.1.10`).
    accepted('year(civil_date(f_at)) == 2026');
    accepted('days_between(context.record_date, civil_date(f_at)) <= 30');
    expect(refused('civil_date(f_today) == date "2026-03-01"')).toMatch(
      /`civil_date` requires an instant/,
    );
  });
});

describe('list comprehensions', () => {
  it('types map from its projection and filter from its operand', () => {
    // A `map` projection feeds `join` (text), and a `filter` result feeds `len` (a list).
    expect(() => accepted('join(map(r in f_rows: r.f_row_code), ", ") == "A, B"')).not.toThrow();
    expect(() => accepted('len(filter(r in f_rows: r.f_row_code == "A")) == 1')).not.toThrow();
    expect(() =>
      accepted('len(map(r in f_rows: r.f_row_code if r.f_row_code != "C")) == 2'),
    ).not.toThrow();
  });

  it('refuses a plain list where a comprehension belongs', () => {
    expect(refused('map([f_name]) == []')).toMatch(/`map` takes a comprehension/);
    expect(refused('filter([f_name]) == []')).toMatch(/`filter` takes a comprehension/);
  });

  it('refuses a value projection on filter', () => {
    // The parser owns the form: a predicate aggregate takes no `if` projection, so the
    // refusal is the parse-time sentence rather than the checker's.
    expect(refused('filter(r in f_rows: r.f_row_code if r.f_row_code != "C") == []')).toMatch(
      /already answers yes or no for each row, so its comprehension takes no `if` clause/,
    );
  });
});

describe('matches', () => {
  it('admits Unicode patterns, the i flag and an unanchored search', () => {
    expect(() => accepted('matches(f_name, "^\\\\p{Script=Han}{2,}$")')).not.toThrow();
    expect(() => accepted('matches(f_name, "^abc$", "i")')).not.toThrow();
    expect(() => accepted('matches(f_name, "b")')).not.toThrow();
  });

  it('refuses an invalid literal pattern at compile time', () => {
    expect(refused('matches(f_name, "(")')).toMatch(/pattern is not a valid regular expression/);
  });

  it('refuses an unsupported or duplicated flag', () => {
    expect(refused('matches(f_name, "a", "g")')).toMatch(/is not a supported flag/);
    expect(refused('matches(f_name, "a", "ii")')).toMatch(/written twice/);
    expect(refused('matches(f_name, "a", f_name)')).toMatch(/flags must be a literal string/);
  });

  it('refuses a catastrophic pattern naming the construct and the repair', () => {
    const nested = refused('matches(f_name, "(a+)+")');
    expect(nested).toMatch(/repeated group contains a variable quantifier/);
    expect(nested).toMatch(/backtracks exponentially/);
    const overlap = refused('matches(f_name, "(a|ab)+")');
    expect(overlap).toMatch(/alternation branches that can match the same prefix/);
  });

  it('refuses every call when the build disables pattern matching', () => {
    expect(refused('matches(f_name, "a")', { allowRegex: false })).toMatch(
      /this build disables pattern matching/,
    );
  });
});
