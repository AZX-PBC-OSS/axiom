import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * The refusals for the spellings an author brings from Excel, BASIC, Python, SQL and JavaScript.
 *
 * A refusal that names no repair is a dead end for exactly the author who needs it: the reader
 * knows the meaning they wanted and not the member this language spells it with. Each case pins
 * the code, the slot path and the repair sentence the message states, so a rewrite cannot trade
 * one dead end for another. The three tables are the operator spellings, the member spellings,
 * and the literal spellings.
 */

interface Field {
  fieldId: string;
  primitive: string;
  control?: string;
  currency?: string;
  scale?: number;
  items?: { primitive: string };
  rowKey?: { mode: 'assigned' };
}

const FIELDS: readonly Field[] = [
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_x', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_s', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_nums',
    primitive: 'array',
    control: 'tags',
    rowKey: { mode: 'assigned' },
    items: { primitive: 'integer' },
  },
  { fieldId: 'f_m', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
];

const PATH = '$.rules[0].expr';

function document(expr: string): string {
  return JSON.stringify({
    schemaId: 'familiar_spellings',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: { 'm.ok': { en: 'OK' } },
    rules: [
      {
        ruleId: 'r_check',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_s',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.ok',
        expr,
      },
    ],
  });
}

function refusal(expr: string): SchemaDiagnostic {
  const result: CompileResult = compile(document(expr));
  if (result.ok) throw new Error(`expected \`${expr}\` to be refused`);
  const at = result.diagnostics.find((entry) => entry.path === PATH);
  if (at === undefined) {
    throw new Error(
      `no diagnostic at ${PATH} for \`${expr}\`: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path} ${entry.detail}`)
        .join(' | ')}`,
    );
  }
  return at;
}

/** One row: the source, its code, and the repair sentence the message must state. */
interface Row {
  readonly source: string;
  readonly code: string;
  readonly repair: string;
}

describe('operator spellings from other languages', () => {
  it.each<Row>([
    {
      source: 'f_a ** decimal "0.5"',
      code: 'TYPE_MISMATCH',
      repair: 'write `pow(a, b)`',
    },
    {
      source: 'f_s & "x"',
      code: 'EXPR_PARSE_ERROR',
      repair: 'write `concat(f_s, "x")`',
    },
    {
      source: 'not f_a == 2',
      code: 'TYPE_MISMATCH',
      repair: 'wrap the comparison: `not (f_a == 2)`',
    },
    {
      source: 'f_a ?? 0 or f_b == 1',
      code: 'TYPE_MISMATCH',
      repair: 'parenthesise the fallback: `(f_a ?? 0) or f_b == 1`',
    },
    {
      source: 'f_s LIKE "a%"',
      code: 'EXPR_PARSE_ERROR',
      repair: 'write `matches(f_s, "a%")`',
    },
    {
      source: 'f_a := 2',
      code: 'EXPR_PARSE_ERROR',
      repair: '==',
    },
    {
      source: 'f_a \\ 2',
      code: 'EXPR_PARSE_ERROR',
      repair: 'a // b',
    },
  ])('$source names its repair', ({ source, code, repair }) => {
    const diagnostic = refusal(source);
    expect(diagnostic.code).toBe(code);
    expect(diagnostic.path).toBe(PATH);
    expect(diagnostic.detail).toContain(repair);
  });
});

describe('member spellings from other languages', () => {
  it.each<Row>([
    {
      source: 'f_s.padStart("x")',
      code: 'UNKNOWN_IDENTIFIER',
      repair: '`padStart` is not a method',
    },
    {
      source: 'is_empty(f_s)',
      code: 'UNKNOWN_IDENTIFIER',
      repair: 'write `empty(f_s)` for "no content", or `absent(f_s)` for "was never captured"',
    },
  ])('$source names its repair', ({ source, code, repair }) => {
    const diagnostic = refusal(source);
    expect(diagnostic.code).toBe(code);
    expect(diagnostic.path).toBe(PATH);
    expect(diagnostic.detail).toContain(repair);
  });

  it('treats a method on a non-text receiver as the call it means', () => {
    const diagnostic = refusal('f_a.trim()');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toBe(refusal('trim(f_a)').detail);
  });

  it('does not capture a different name that merely ends in NOT', () => {
    const diagnostic = refusal('NOTHING(f_a)');
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.detail).not.toContain('not f_a');
  });
});

describe('literal spellings from other languages', () => {
  it.each<Row>([
    {
      source: 'money(3500, "AUD")',
      code: 'EXPR_PARSE_ERROR',
      repair: 'a money literal is `money "35.00" "AUD"`',
    },
    {
      source: 'f_m == money "3500" "AUD"',
      code: 'TYPE_MISMATCH',
      repair:
        'the literal carries scale 0; write `money "35.00" "AUD"` for scale 2, or compare `money_minor(f_m) == 3500`',
    },
    {
      source: 'decimal 1.5',
      code: 'EXPR_PARSE_ERROR',
      repair: 'write `decimal "1.5"`',
    },
    {
      source: 'date("2026-01-01")',
      code: 'EXPR_PARSE_ERROR',
      repair: 'write `date "2026-01-01"`',
    },
  ])('$source names its repair', ({ source, code, repair }) => {
    const diagnostic = refusal(source);
    expect(diagnostic.code).toBe(code);
    expect(diagnostic.path).toBe(PATH);
    expect(diagnostic.detail).toContain(repair);
  });

  it('offers the structured money literal in the spelling the parser reads back', () => {
    const diagnostic = refusal('money(3500, "AUD")');
    expect(diagnostic.detail).toContain('money {"minor": "3500", "currency": "AUD", "scale": 2}');
  });
});
