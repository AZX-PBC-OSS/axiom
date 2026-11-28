import { describe, expect, it } from 'vitest';
import { evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compile, compileExpr, printExpr } from '@azx-pbc/axiom-compiler';

/**
 * `'…'` and `"…"` are one literal (`EXPR-2.1.3`): the delimiter is a spelling, never part of
 * the value. The single-quoted form exists because a rule embedded in a JSON document would
 * otherwise escape every inner quote (`"\"other\" in f_kinds"`).
 *
 * The printer emits one deterministic form — double quotes — because the canonical report
 * compares bytes, and two equal expressions must print the same.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_kind', primitive: 'string', control: 'text' },
    { fieldId: 'f_kinds', primitive: 'array', items: { primitive: 'string' } },
  ],
  datasets: [
    {
      tableId: 't_kinds',
      kind: 'lookup',
      binding: 'data',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'kind', primitive: 'string', role: 'key' },
        { columnId: 'label', primitive: 'string', role: 'output' },
      ],
    },
  ],
};

function compiled(source: string) {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(`${source}: ${result.diagnostics.map((d) => d.detail).join(' | ')}`);
  }
  return result.expression.expr;
}

function printed(source: string): string {
  const result = printExpr(compiled(source));
  if (!result.ok) throw new Error(`${source}: ${result.reason}: ${result.detail}`);
  return result.source;
}

function value(source: string, values: Record<string, unknown> = {}): unknown {
  const result = evaluateExpr(
    { exprVersion: 1, declarations, expr: compiled(source) },
    { values },
    {},
  );
  if (result.kind === 'failed') throw new Error(`${source}: ${result.diagnostic.code}`);
  return result.value;
}

describe('the two delimiters are one value', () => {
  it('compiles to the same AST in a comparison', () => {
    expect(compiled(`f_kind == 'other'`)).toEqual(compiled('f_kind == "other"'));
    expect(value(`f_kind == 'other'`, { f_kind: 'other' })).toBe(
      value('f_kind == "other"', { f_kind: 'other' }),
    );
  });

  it('compiles to the same AST in `in`', () => {
    expect(compiled(`'other' in f_kinds`)).toEqual(compiled('"other" in f_kinds'));
    expect(value(`'other' in f_kinds`, { f_kinds: ['other'] })).toBe(true);
  });

  it('compiles to the same AST in an ascii pattern', () => {
    expect(compiled(`ascii_match(f_kind, '^a.*$')`)).toEqual(
      compiled('ascii_match(f_kind, "^a.*$")'),
    );
    expect(value(`ascii_match(f_kind, '^a.*$')`, { f_kind: 'abc' })).toBe(true);
  });

  it('names the same table key', () => {
    // A lookup key vector and a step id are artifact data reached through a literal; both
    // spellings produce the same bytes the store and the layout index see.
    expect(compiled(`lookup(t_kinds, ['other'], date "2026-01-01")`)).toEqual(
      compiled('lookup(t_kinds, ["other"], date "2026-01-01")'),
    );
  });

  it('inside JSON, a single-quoted literal needs no escaping at all', () => {
    const document = JSON.stringify({
      schemaId: 'quote_spelling',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_kinds',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          control: 'tags',
          items: { primitive: 'string' },
        },
      ],
      messages: { m_check: { en: 'Check.' } },
      rules: [
        {
          ruleId: 'r_kind',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_check',
          expr: "'other' in f_kinds",
        },
      ],
    });
    expect(document).toContain(`"'other' in f_kinds"`);
    const result = compile(document);
    if (!result.ok) throw new Error(result.diagnostics.map((d) => d.detail).join(' | '));
    const report = evaluate(result.schema, { values: { f_kinds: ['other'] } }, {});
    expect(report.rules[0]?.status).toBe('PASS');
  });
});

describe('escapes', () => {
  it('accepts the clause escape set in both delimiters', () => {
    expect(compiled(String.raw`'it\'s'`)).toEqual(compiled(String.raw`"it's"`));
    expect(compiled('"a\\"b"')).toEqual(compiled(String.raw`'a"b'`));
    expect(compiled(String.raw`'\u{1F600}'`)).toEqual(compiled('"\\u{1F600}"'));
  });

  it("permits \\' inside a double-quoted literal, as EXPR-2.1.3 states", () => {
    // The clause lists `\'` unconditionally, so the escape is accepted in both forms; only an
    // escape outside that set is refused.
    expect(compiled(String.raw`"it\'s"`)).toEqual(compiled('"it\'s"'));
    expect(value(String.raw`"it\'s"`)).toBe("it's");
  });
});

describe('the printer canonicalises', () => {
  it('prints a single-quoted literal with double quotes and round-trips', () => {
    expect(printed(`'other' in f_kinds`)).toBe('"other" in f_kinds');
    expect(compiled('"other" in f_kinds')).toEqual(compiled(printed(`'other' in f_kinds`)));
    // A value holding a single quote needs no escape in the canonical form.
    expect(printed(String.raw`'it\'s'`)).toBe('"it\'s"');
  });
});

describe('diagnostics name the delimiter', () => {
  it("names a missing single quote as `'`", () => {
    const result = compileExpr("'abc", declarations);
    expect(result.ok ? '' : result.diagnostics[0]?.detail).toContain("closing `'`");
  });

  it('names a missing double quote as `"`', () => {
    const result = compileExpr('"abc', declarations);
    expect(result.ok ? '' : result.diagnostics[0]?.detail).toContain('closing `"`');
  });
});
