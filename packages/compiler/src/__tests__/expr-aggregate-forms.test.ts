import { describe, expect, it } from 'vitest';
import type { DatasetDeclaration, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compile, compileExpr, printExpr } from '@azx-pbc/axiom-compiler';
import type { CompileExprResult, ExprDiagnosticCode } from '@azx-pbc/axiom-compiler';
import { parseExpression } from '../expr/parser.js';
import { checkExpression } from '../expr/typecheck.js';
import { typeName } from '../expr/typecheck/types.js';

/**
 * The aggregate comprehension forms the language admits.
 *
 * `sum` and its siblings have always taken a comprehension; `is_unique` now takes one too.
 * `sum(x in xs: amount)` sums money without leaving the domain (`EXPR-7.2.13`), and
 * `is_unique(x in xs: key)` compares a key that is an expression rather than one member path —
 * the only spelling of "the same evidence twice within one domain" the language had was a
 * quadratic nested scan.
 *
 * The type rule is the one each already had: the iterated value of `sum` decides the result,
 * so money stays money with its `money<C, S>` parameters, and a list whose declarations pin
 * two spellings is refused at compile time (`EXPR-12.1.3`). The unique key is a primitive
 * value, because equality compares values of one domain.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_aud', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    { fieldId: 'f_nzd', primitive: 'money', currency: 'NZD', scale: 2, control: 'money' },
    {
      fieldId: 'f_facilities',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_facility_limit',
          primitive: 'money',
          currency: 'AUD',
          scale: 2,
          control: 'money',
        },
        {
          fieldId: 'f_limit_nzd',
          primitive: 'money',
          currency: 'NZD',
          scale: 2,
          control: 'money',
        },
      ],
    },
    {
      fieldId: 'f_citations',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_citation_key' },
      fields: [
        { fieldId: 'f_citation_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_evidence', primitive: 'string', control: 'text' },
        { fieldId: 'f_domain', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_nested',
          primitive: 'record',
          fields: [{ fieldId: 'f_x', primitive: 'string', control: 'text' }],
        },
      ],
    },
  ],
};

function compiled(source: string): CompileExprResult & { ok: true } {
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

function refusal(source: string): { code: ExprDiagnosticCode; detail: string } {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

/** The first reason one compile was refused. */
function failureOf(result: CompileExprResult): { code: ExprDiagnosticCode; detail: string } {
  if (result.ok) throw new Error('expected the expression to be refused');
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

function printed(source: string): string {
  const result = printExpr(compiled(source).expression.expr);
  if (!result.ok) throw new Error(`the printer refused: ${result.reason}: ${result.detail}`);
  return result.source;
}

describe('sum over a money comprehension', () => {
  it('reads the amounts the comprehension projects', () => {
    const expression = compiled('sum(r in f_facilities: r.f_facility_limit)').expression.expr;
    expect(expression).toEqual({
      kind: 'call',
      op: 'sum',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'r' },
          source: { kind: 'path', path: 'f_facilities' },
          valueExpr: { kind: 'path', path: 'r.f_facility_limit' },
        },
      ],
    });
  });

  it('keeps the list form it already had', () => {
    const expression = compiled('sum([f_aud, f_aud])').expression.expr;
    expect(expression).toEqual({
      kind: 'call',
      op: 'sum',
      args: [
        {
          kind: 'list',
          items: [
            { kind: 'path', path: 'f_aud' },
            { kind: 'path', path: 'f_aud' },
          ],
        },
      ],
    });
  });

  it('prints both forms back to the tree it read', () => {
    // The printer's self-check re-parses what it wrote, so an aggregate form the grammar does
    // not read back would be a refusal rather than lossy source.
    expect(printed('sum(r in f_facilities: r.f_facility_limit)')).toBe(
      'sum(r in f_facilities: r.f_facility_limit)',
    );
    expect(printed('sum([f_aud, f_aud])')).toBe('sum([f_aud, f_aud])');
  });

  it('admits a filter on the projection', () => {
    expect(printed('sum(r in f_facilities: r.f_facility_limit if r.f_code == "a")')).toBe(
      'sum(r in f_facilities: r.f_facility_limit if r.f_code == "a")',
    );
  });

  it('refuses a projection that is not money or numeric', () => {
    expect(refusal('sum(r in f_facilities: r.f_code)')).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`sum` requires a list of numbers, got list<string>',
    });
  });

  it('refuses a list whose declarations pin two currencies', () => {
    // One money expression is one spelling (`EXPR-12.1.3`): a list literal whose members
    // disagree has no element type, so the sum cannot be stated.
    expect(refusal('sum([f_aud, f_nzd])')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        'a list literal holds one element type, but this element is money<NZD, 2> beside money<AUD, 2>',
    });
  });

  it('leaves a dynamic domain to the runtime', () => {
    // A spelling the declarations do not pin — `money_from_minor` with a non-literal currency —
    // is not a static refusal: only the value the evaluator is handed can decide.
    expect(
      compiled('sum(r in f_facilities: money_from_minor(decimal "1", f_name, 2, "half_up"))')
        .expression.expr.kind,
    ).toBe('call');
  });
});

describe('is_unique over a comprehension', () => {
  it('compares the key the projection computes', () => {
    const expression = compiled('is_unique(r in f_citations: r.f_evidence + "@" + r.f_domain)')
      .expression.expr;
    expect(expression).toMatchObject({
      kind: 'call',
      op: 'is_unique',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'r' },
          source: { kind: 'path', path: 'f_citations' },
          valueExpr: {
            kind: 'call',
            op: '+',
            args: [
              { kind: 'path', path: 'r.f_evidence' },
              { kind: 'literal', domain: 'string', value: '@' },
              { kind: 'path', path: 'r.f_domain' },
            ],
          },
        },
      ],
    });
  });

  it('keeps the elemental and key-path forms it already had', () => {
    expect(compiled('is_unique([f_name])').expression.expr).toEqual({
      kind: 'call',
      op: 'is_unique',
      args: [{ kind: 'list', items: [{ kind: 'path', path: 'f_name' }] }],
    });
    expect(compiled('is_unique(f_citations, f_evidence)').expression.expr).toEqual({
      kind: 'call',
      op: 'is_unique',
      args: [
        { kind: 'path', path: 'f_citations' },
        { kind: 'path', path: 'f_evidence' },
      ],
    });
  });

  it('prints the computed-key form back to the tree it read', () => {
    expect(printed('is_unique(r in f_citations: r.f_evidence + "@" + r.f_domain)')).toBe(
      'is_unique(r in f_citations: r.f_evidence + "@" + r.f_domain)',
    );
  });

  it('refuses a key with no domain to compare in', () => {
    expect(refusal('is_unique(r in f_citations: r.f_nested)')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        '`is_unique` compares each computed key, and a record key has no domain to compare in; project a primitive value',
    });
  });

  it('refuses a second argument beside a comprehension', () => {
    // The projection is the key; a path beside it would be a second answer to the same
    // question, so the form is refused rather than one of the two being silently ignored.
    expect(refusal('is_unique(r in f_citations: r.f_evidence, r.f_domain)')).toEqual({
      code: 'TYPE_MISMATCH',
      detail:
        '`is_unique` takes one comprehension, whose value projection is the key; remove the second argument',
    });
  });
});

describe('a dataset output column is the primitive its declaration states', () => {
  const table = (columns: DatasetDeclaration['columns']): DatasetDeclaration => ({
    tableId: 't_range',
    kind: 'decision_table',
    binding: 'behavior',
    hitPolicy: 'COLLECT',
    ...(columns === undefined ? {} : { columns }),
  });
  const DECIMAL_COLUMN: DatasetDeclaration = table([
    { columnId: 'asset_id', primitive: 'string', role: 'key' },
    { columnId: 'max_reading', primitive: 'decimal', role: 'output' },
  ]);
  const STRING_COLUMN: DatasetDeclaration = table([
    { columnId: 'asset_id', primitive: 'string', role: 'key' },
    { columnId: 'max_reading', primitive: 'string', role: 'output' },
  ]);
  const NO_COLUMNS: DatasetDeclaration = table(undefined);
  const source = 'decimal "1000" <= max(r in decide_keys(t_range, ["PUMP-1"]): r.max_reading)';

  function withDataset(dataset: DatasetDeclaration): CompileExprResult {
    return compileExpr(source, { ...declarations, datasets: [dataset] });
  }

  it('types a decimal column as a decimal, so the safety comparison is admitted', () => {
    // The runtime lost this declaration at the store boundary; the type checker has the
    // table's columns, so the comparison is the numeric one the author wrote.
    expect(withDataset(DECIMAL_COLUMN)).toMatchObject({ ok: true });
  });

  it('refuses the comparison when the column is declared a string', () => {
    // A string column is an orderable aggregate, but the author compared it with a decimal;
    // the mismatch is the compiler's, not a runtime surprise.
    const failure = failureOf(withDataset(STRING_COLUMN));
    expect(failure.code).toBe('TYPE_MISMATCH');
    expect(failure.detail).toContain('`<=` compares one domain, got decimal and string');
    expect(failure.detail).toContain('parse_integer');
  });

  it('refuses a member of a table that states no columns', () => {
    // A declaration with no columns states no key and no output member, so the key vector is
    // refused before the output read is even typed.
    expect(failureOf(withDataset(NO_COLUMNS))).toEqual({
      code: 'TYPE_MISMATCH',
      detail: '`t_range` takes 0 key values, found 1',
    });
  });

  it('refuses a table the declarations do not name', () => {
    expect(failureOf(compileExpr(source, declarations)).code).toBe('TABLE_NOT_DECLARED');
  });
});

describe('an emitted artifact', () => {
  it('carries the comprehension forms a document authored', () => {
    const source = JSON.stringify({
      schemaId: 'aggregate_forms',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_limit', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
            { fieldId: 'f_evidence', primitive: 'string', control: 'text' },
            { fieldId: 'f_domain', primitive: 'string', control: 'text' },
          ],
        },
      ],
      messages: { m_ok: { en: 'ok' } },
      rules: [
        {
          ruleId: 'r_sum',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ok',
          expr: 'sum(r in f_rows: r.f_limit) == sum(r in f_rows: r.f_limit)',
        },
        {
          ruleId: 'r_unique',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ok',
          expr: 'is_unique(r in f_rows: r.f_evidence + "@" + r.f_domain)',
        },
      ],
    });
    const result = compile(source);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((entry) => entry.detail).join(' | '));
    }
    // The artifact is the compiled tree, not a re-parse: both calls carry their comprehension
    // through the emission gate and into the runtime's contract.
    for (const rule of result.schema.rules ?? []) {
      const calls = rule.expr.kind === 'compare' ? rule.expr.args : [rule.expr];
      for (const call of calls) {
        expect(call.kind).toBe('call');
        if (call.kind !== 'call') continue;
        expect(call.args[0]?.kind).toBe('comprehension');
      }
    }
  });
});

/**
 * The type table is the contract: `sum` is `list<decimal | integer> -> decimal` and `sum`
 * answers by the element type, decimal for a numeric list and money for a money list. The
 * runtime fold follows the same rule; this is the compile-time half of that pin.
 */
describe('the sum result type is decimal by signature', () => {
  const sums: ExpressionDeclarations = {
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_reading', primitive: 'decimal', control: 'decimal' },
          { fieldId: 'f_limit', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
        ],
      },
    ],
  };

  function typeOf(source: string): string {
    const { node, offsets } = parseExpression(source);
    return typeName(checkExpression(sums, node, offsets));
  }

  it('types sum and sum over an integer column as decimal', () => {
    expect(typeOf('sum(r in f_rows: r.f_count)')).toBe('decimal');
    expect(typeOf('sum(r in f_rows: r.f_count)')).toBe('decimal');
  });

  it('types sum and sum over a decimal column as decimal', () => {
    expect(typeOf('sum(r in f_rows: r.f_reading)')).toBe('decimal');
    expect(typeOf('sum(r in f_rows: r.f_reading)')).toBe('decimal');
  });

  it('keeps the element type for min, max and sum over money', () => {
    expect(typeOf('min(r in f_rows: r.f_count)')).toBe('integer');
    expect(typeOf('max(r in f_rows: r.f_reading)')).toBe('decimal');
    expect(typeOf('sum(r in f_rows: r.f_limit)')).toBe('money<AUD, 2>');
  });
});
