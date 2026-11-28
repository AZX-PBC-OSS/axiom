import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import type { CompileResult, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * The accepted spellings are parse-time sugar, so their refusals are the refusals of the node
 * they produce: the same code, the same sentence, the same document path.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_other', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_text', primitive: 'string', control: 'text' },
    { fieldId: 'f_money', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
  ],
};

interface Refusal {
  readonly code: string;
  readonly detail: string;
}

function refusal(source: string): Refusal {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

describe('constant refusals', () => {
  it.each(['f_count % 0', 'f_count // 0'])('%s is INVALID_CONSTANT_EXPRESSION', (source) => {
    expect(refusal(source).code).toBe('INVALID_CONSTANT_EXPRESSION');
  });
});

describe('type refusals name the operator and its operand', () => {
  it.each([
    ['f_money % 2', '`%` requires integer operands, got money<AUD, 2>'],
    ['f_text // 2', '`//` requires integer operands, got string'],
  ])('%s states the operand the operator cannot take', (source, detail) => {
    // `%` and `//` are canonical operators, so there is no call form to compare against: the
    // refusal is theirs, and it names the operator rather than a removed built-in.
    const diagnostic = refusal(source);
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain(detail);
  });

  it('names the pair that failed inside a chain', () => {
    expect(refusal('1 < f_text < 5')).toEqual(refusal('1 < f_text'));
  });

  it('keeps the connective arity sentence for a captured call', () => {
    expect(refusal('AND(f_count)').detail).toContain('2 arguments');
  });

  it('names a method call’s real arity exactly as the function form does', () => {
    const alias = refusal('f_text.startsWith()');
    const call = refusal('starts_with(f_text)');
    expect(alias.code).toBe(call.code);
    expect(alias.detail).toBe(call.detail);
    expect(alias.detail).toContain('`starts_with` takes 2 arguments');
  });
});

const PATH = '$.rules[0].expr';

function document(expr: string): string {
  return JSON.stringify({
    schemaId: 'spelling_sugar',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_text', primitive: 'string', control: 'text' },
      { fieldId: 'f_money', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    ],
    messages: { 'm.ok': { en: 'OK' } },
    rules: [
      {
        ruleId: 'r_check',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_money',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.ok',
        expr,
      },
    ],
  });
}

function atPath(expr: string): SchemaDiagnostic {
  const result: CompileResult = compile(document(expr));
  if (result.ok) throw new Error(`expected \`${expr}\` to be refused`);
  const diagnostic = result.diagnostics.find((entry) => entry.path === PATH);
  if (diagnostic === undefined) {
    throw new Error(
      `no diagnostic at ${PATH}: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path} ${entry.detail}`)
        .join(' | ')}`,
    );
  }
  return diagnostic;
}

describe('a document keeps the expression slot', () => {
  it('reports a type error inside a chain at $.rules[i].expr', () => {
    const diagnostic = atPath('f_money % f_text');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.path).toBe(PATH);
    // The document slot carries the operator's own refusal, word for word.
    expect(diagnostic.detail).toBe(refusal('f_money % f_text').detail);
  });

  it('reports a % zero divisor at compile, at the same slot', () => {
    const diagnostic = atPath('f_count % 0');
    expect(diagnostic.code).toBe('INVALID_CONSTANT_EXPRESSION');
    expect(diagnostic.path).toBe(PATH);
  });
});
