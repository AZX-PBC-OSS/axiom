import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import type { CompiledField, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * The typing arms of the date-component, text-to-domain and list operators.
 *
 * Each operator states its operand domain, its result domain and its arity here, so a call
 * that compiles is one the evaluator can answer and a call whose domain is wrong is refused
 * where the author wrote it. The date components are the case the clause calls out: `year`
 * is total on a `date` and refuses an `instant`, because deriving an instant's civil date is
 * the timezone rule the language does not own (`EXPR-13.1.12`).
 */

const field = (
  fieldId: string,
  primitive: CompiledField['primitive'],
  extra: Partial<CompiledField> = {},
): CompiledField => ({ fieldId, primitive, ...extra });

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    field('f_flag', 'boolean'),
    field('f_flags', 'array', { items: { primitive: 'boolean' } }),
    field('f_text', 'string'),
    field('f_date', 'date'),
    field('f_at', 'instant'),
    field('f_ints', 'array', { items: { primitive: 'integer' } }),
    field('f_amounts', 'array', { items: { primitive: 'decimal' } }),
    field('f_names', 'array', { items: { primitive: 'string' } }),
    field('f_times', 'array', { items: { primitive: 'time' } }),
    field('f_rows', 'array', { fields: [field('r_code', 'string')] }),
    field('f_open', 'array'),
  ],
};

function accepts(source: string): void {
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    const [diagnostic] = result.diagnostics;
    throw new Error(
      `\`${source}\` was refused: ${diagnostic?.code ?? 'unknown'} ${diagnostic?.detail ?? ''}`,
    );
  }
}

function refusal(source: string): { code: string; detail: string } {
  const result = compileExpr(source, DECLARATIONS);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

describe('date components', () => {
  it.each([
    'year(f_date) == 2026',
    'month(f_date) == 1',
    'day(f_date) == 31',
    'weekday(f_date) == 4',
  ])('types %s as an integer comparison', (source) => {
    expect(() => accepts(source)).not.toThrow();
  });

  it('refuses an instant where a date is required', () => {
    expect(refusal('year(f_at) == 2026').detail).toContain('requires a date, got instant');
  });

  it('refuses a non-date operand and a wrong arity', () => {
    expect(refusal('year(f_flag) == 2026').code).toBe('TYPE_MISMATCH');
    expect(refusal('year()').detail).toContain('takes 1 argument, found 0');
    expect(refusal('weekday(f_date, 1)').detail).toContain('takes 1 argument, found 2');
  });
});

describe('text to date and instant', () => {
  it.each([
    'parse_date(f_text) == date "2026-01-01"',
    'parse_date(f_text) ?? date "2026-01-01"',
    'parse_instant(f_text) == instant "2026-01-01T00:00:00.000Z"',
  ])('types the nullable result in %s', (source) => {
    expect(() => accepts(source)).not.toThrow();
  });

  it('refuses a non-text operand', () => {
    expect(refusal('parse_date(f_date) == null').detail).toContain('requires a string, got date');
    expect(refusal('parse_instant(f_flag) == null').code).toBe('TYPE_MISMATCH');
  });
});

describe('list operators keep the element type', () => {
  it.each([
    // `first` states the element domain `sort` carried through: a `list<decimal>` result, not
    // an open list, is what makes the decimal comparison compile.
    'first(sort(f_amounts)) == decimal "1"',
    'sort(f_amounts) == [decimal "1", decimal "2"]',
    'slice(f_names, 1, 2) == ["b", "c"]',
    'distinct(f_ints) == [1, 2]',
    'reverse(f_names) == ["a"]',
    '1 in sort(f_ints)',
  ])('accepts %s', (source) => {
    expect(() => accepts(source)).not.toThrow();
  });

  it.each([
    ['sort(f_rows) == [f_rows]', 'requires orderable elements'],
    ['distinct(f_rows) == [f_rows]', 'has no domain to compare in'],
    ['sort(f_open) == []', 'requires a list with a declared element type'],
    ['distinct(f_open) == []', 'declares no element type'],
  ])('refuses %s', (source, detail) => {
    expect(refusal(source).detail).toContain(detail);
  });

  it('refuses a negative window and a wrong arity', () => {
    expect(refusal('slice(f_names, -1, 2) == []').detail).toContain(
      'requires a non-negative start',
    );
    expect(refusal('slice(f_names, 0, -1) == []').detail).toContain(
      'requires a non-negative count',
    );
    expect(refusal('slice(f_names, 0) == []').detail).toContain('takes 3 arguments, found 2');
    expect(refusal('sort() == []').detail).toContain('takes 1 argument, found 0');
    expect(refusal('reverse(f_names, 1) == []').detail).toContain('takes 1 argument, found 2');
  });
});

describe('aggregate repairs name every orderable domain', () => {
  it.each(['min(f_flags)', 'max(f_flags)'])('names times in the repair for %s', (source) => {
    expect(refusal(source).detail).toContain('instants, times, money');
  });

  it('accepts min and max over a time list', () => {
    expect(() => accepts('min(f_times) < max(f_times)')).not.toThrow();
  });
});
