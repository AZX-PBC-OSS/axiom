import { describe, expect, it } from 'vitest';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import { compileExpr, parseExpr } from '@azx-pbc/axiom-compiler';

/**
 * Every repair a built-in refusal can emit is source the parser accepts.
 *
 * A repair is only useful if the author can paste it back. `count_distinct(f_rows)` names
 * `count_distinct(r in xs: r.code)`, the projection form `EXPR-3.1.2` admits; when the parser
 * left the name out of the comprehension-bearing aggregates, that refusal invited text the
 * next compile refused. This gate reads the backticked expression out of each refusal and
 * parses it, so a later rewrite cannot reintroduce an unparseable repair.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_cost', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    {
      fieldId: 'f_nums',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'integer' },
    },
    {
      fieldId: 'f_codes',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
    },
    {
      fieldId: 'f_totals',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'money', currency: 'AUD', scale: 2 },
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
      ],
    },
    {
      fieldId: 'f_address',
      primitive: 'record',
      fields: [{ fieldId: 'f_street', primitive: 'string', control: 'text' }],
    },
  ],
};

/** The refusals whose text names a source form an author is invited to write. */
const TRIGGERS: readonly string[] = [
  'count_distinct(f_rows)',
  'is_unique([f_rows], f_code)',
  'is_unique([f_rows], [f_code, f_amount])',
  'min(f_rows)',
  'max(f_rows)',
  'round(f_cost)',
  'round(f_amount, 2, "half_up")',
  'money_from_minor(f_count, "AUD", 2)',
  'starts_with(f_note)',
  'rule_ok(f_note)',
  'no_blocking(f_note)',
  'f_cost > 0',
  'f_rows.f_amount',
  'sum(f_rows.f_amount)',
];

/** Every backticked span that reads as one whole expression, in the order the text states it. */
function repairExpressions(detail: string): readonly string[] {
  const spans: string[] = [];
  for (const match of detail.matchAll(/`([^`]+)`/g)) {
    const span = match[1];
    if (span === undefined) continue;
    // A repair is a whole call (`round(x, 2)`) or a money literal. A bare name, a member path
    // or an operator token is not source on its own, and is not extracted.
    if (!/^[a-z_][A-Za-z0-9_]*\(/.test(span) && !span.startsWith('money ')) continue;
    spans.push(span);
  }
  return spans;
}

describe('every emitted repair string parses', () => {
  it.each(TRIGGERS)('%s names at least one parseable repair', (source) => {
    const result = compileExpr(source, declarations);
    expect(result.ok, `${source} unexpectedly compiled`).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics[0];
    if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
    const repairs = repairExpressions(diagnostic.detail);
    expect(repairs, `${source}: ${diagnostic.detail}`).not.toEqual([]);
    for (const repair of repairs) {
      const parsed = parseExpr(repair);
      expect(
        parsed.ok,
        `${source} offers \`${repair}\`, which does not parse: ${
          parsed.ok ? '' : (parsed.diagnostics[0]?.detail ?? 'no detail')
        }`,
      ).toBe(true);
    }
  });
});

describe('the distinct-count repair is the projection form it prints', () => {
  it('names a comprehension the parser accepts', () => {
    const result = compileExpr('count_distinct(f_rows)', declarations);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const detail = result.diagnostics[0]?.detail ?? '';
    expect(detail).toContain('count_distinct(r in xs: r.code)');
    expect(parseExpr('count_distinct(r in xs: r.code)').ok).toBe(true);
  });

  it('keeps the list form, which names no projection', () => {
    const compiled = compileExpr('count_distinct(f_codes)', declarations);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(evaluateExpr(compiled.expression, { values: { f_codes: ['a', 'b'] } })).toMatchObject({
      kind: 'value',
      value: 2,
    });
  });
});
