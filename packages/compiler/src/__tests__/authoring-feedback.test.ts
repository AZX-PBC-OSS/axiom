import { describe, expect, it } from 'vitest';
import { checkSchema, compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * The authoring loop's feedback: the verdict a preview shows, the repair a refused literal
 * carries, and the one refusal a failed parameter deserves.
 *
 * These are compiler-level probes because the defects are in the compiler's own answer, not
 * in how the command line renders it.
 */

const FIELDS = [
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_other', primitive: 'integer', control: 'integer' },
] as const;

/** One authored document whose single rule carries the expression under test. */
function source(expr: string): string {
  return JSON.stringify({
    schemaId: 'authoring_feedback',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: { 'm.check': { en: 'The amount check failed.' } },
    rules: [
      {
        ruleId: 'r_check',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.check',
        expr,
        testCases: [
          { caseId: 'c_pass', values: { f_amount: '1', f_other: 1 }, expected: 'PASS' },
          { caseId: 'c_fail', values: { f_amount: '-1', f_other: 1 }, expected: 'FAIL' },
        ],
      },
    ],
  });
}

/** The diagnostics of a document the compiler refuses, or an empty list when it accepts it. */
function diagnosticsOf(documentSource: string): readonly SchemaDiagnostic[] {
  const compiled = compile(documentSource);
  return compiled.ok ? [] : compiled.diagnostics;
}

function codesOf(diagnostics: readonly SchemaDiagnostic[]): readonly string[] {
  return diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`);
}

describe('the preview verdict', () => {
  it.each([
    { name: 'a typo path', expr: 'f_amont > decimal "0"', code: 'UNKNOWN_IDENTIFIER' },
    {
      name: 'an unbalanced parenthesis',
      expr: '(f_amount > decimal "0"',
      code: 'EXPR_PARSE_ERROR',
    },
  ])('refuses $name exactly as compile does', ({ expr, code }) => {
    // The metaschema admits any string in an expression slot, so only the language stage can
    // refuse these. A preview that stopped at the metaschema would show them as valid.
    const documentSource = source(expr);
    const compiled = compile(documentSource);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;

    const checked = checkSchema(documentSource);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.diagnostics).toEqual(compiled.diagnostics);
    expect(codesOf(checked.diagnostics)).toContain(`${code} $.rules[0].expr`);
  });

  it('accepts the document compile accepts, with the same identity', () => {
    const documentSource = source('f_amount >= decimal "0"');
    const compiled = compile(documentSource);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(checkSchema(documentSource)).toEqual({
      ok: true,
      schemaId: compiled.schema.schemaId,
      schemaVersion: compiled.schema.schemaVersion,
    });
  });
});

describe('a non-canonical typed decimal', () => {
  it('names the canonical spelling to write and carries it as structure', () => {
    const diagnostics = diagnosticsOf(source('f_amount > decimal "500.00"'));
    const refused = diagnostics.find((diagnostic) => diagnostic.path === '$.rules[0].expr');
    expect(refused).toBeDefined();
    expect(refused?.code).toBe('EXPR_PARSE_ERROR');
    expect(refused?.expected).toBe('500');
    expect(refused?.detail).toContain('write `500`');
  });

  it('keeps the canonicalisation of the bare spelling unchanged', () => {
    // `1.50` is the same literal as `1.5`, and the lexer has always normalised it; the typed
    // spelling gains the repair hint rather than a second acceptance rule.
    expect(compile(source('f_amount > 1.50')).ok).toBe(true);
  });

  it('offers no repair where trimming would not produce canonical text', () => {
    const diagnostics = diagnosticsOf(source('f_amount > decimal "0500"'));
    const refused = diagnostics.find((diagnostic) => diagnostic.path === '$.rules[0].expr');
    expect(refused?.expected).toBeUndefined();
    expect(refused?.detail).not.toContain('write `');
  });
});

describe('a parameter whose expression was refused', () => {
  /** One document whose rule message interpolates `limit`, with the params block under test. */
  function withParams(params: unknown): string {
    return JSON.stringify({
      schemaId: 'authoring_feedback_params',
      schemaVersion: 1,
      exprVersion: 1,
      fields: FIELDS,
      messages: { 'm.check': { en: 'Limit is {limit}.' } },
      rules: [
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          params,
          expr: 'f_amount >= decimal "0"',
          testCases: [
            { caseId: 'c_pass', values: { f_amount: '1', f_other: 1 }, expected: 'PASS' },
            { caseId: 'c_fail', values: { f_amount: '-1', f_other: 1 }, expected: 'FAIL' },
          ],
        },
      ],
    });
  }

  it('reports the parse refusal without also calling the parameter unbound', () => {
    const diagnostics = diagnosticsOf(withParams({ limit: 'f_amount +' }));
    expect(codesOf(diagnostics)).toEqual(['EXPR_PARSE_ERROR $.rules[0].params.limit']);
  });

  it('still refuses an interpolation no params block binds', () => {
    // The suppression is about a parameter that exists and failed to parse, not about
    // silencing the binding check.
    const source = JSON.stringify({
      schemaId: 'authoring_feedback_unbound',
      schemaVersion: 1,
      exprVersion: 1,
      fields: FIELDS,
      messages: { 'm.check': { en: 'Limit is {limit}.' } },
      rules: [
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'f_amount >= decimal "0"',
          testCases: [
            { caseId: 'c_pass', values: { f_amount: '1', f_other: 1 }, expected: 'PASS' },
            { caseId: 'c_fail', values: { f_amount: '-1', f_other: 1 }, expected: 'FAIL' },
          ],
        },
      ],
    });
    expect(codesOf(diagnosticsOf(source))).toEqual(['MESSAGE_BINDING $.rules[0].messageKey']);
  });

  it('accepts a parameter that parses', () => {
    expect(compile(withParams({ limit: 'f_amount' })).ok).toBe(true);
  });
});
