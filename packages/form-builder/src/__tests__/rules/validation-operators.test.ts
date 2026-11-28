import { describe, expect, it } from 'vitest';
import { compileSource } from '../../rules/expression.js';
import type { ValidationDraft } from '@azx-pbc/axiom-form-builder';
import { validationExpression } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

interface ValidationCase {
  readonly name: string;
  readonly draft: ValidationDraft;
  readonly expected: string;
}

const CASES: readonly ValidationCase[] = [
  {
    name: 'is empty',
    draft: { fieldId: 'f_name', operator: 'is_empty' },
    expected: 'empty(f_name)',
  },
  {
    name: 'is not empty',
    draft: { fieldId: 'f_name', operator: 'is_not_empty' },
    expected: 'not empty(f_name)',
  },
  {
    name: 'equals',
    draft: { fieldId: 'f_name', operator: 'equals', operand: { kind: 'value', text: 'A' } },
    expected: 'f_name == "A"',
  },
  {
    name: 'does not equal',
    draft: { fieldId: 'f_name', operator: 'not_equals', operand: { kind: 'value', text: 'A' } },
    expected: 'f_name != "A"',
  },
  {
    name: 'greater than',
    draft: {
      fieldId: 'f_amount',
      operator: 'greater_than',
      operand: { kind: 'value', text: '1.5' },
    },
    expected: 'f_amount > decimal "1.5"',
  },
  {
    name: 'less than',
    draft: {
      fieldId: 'f_amount',
      operator: 'less_than',
      operand: { kind: 'value', text: '1.5' },
    },
    expected: 'f_amount < decimal "1.5"',
  },
  {
    name: 'greater than or equal',
    draft: {
      fieldId: 'f_amount',
      operator: 'greater_or_equal',
      operand: { kind: 'value', text: '1.5' },
    },
    expected: 'f_amount >= decimal "1.5"',
  },
  {
    name: 'less than or equal',
    draft: {
      fieldId: 'f_amount',
      operator: 'less_or_equal',
      operand: { kind: 'value', text: '1.5' },
    },
    expected: 'f_amount <= decimal "1.5"',
  },
  {
    name: 'contains',
    draft: { fieldId: 'f_name', operator: 'contains', operand: { kind: 'value', text: 'A' } },
    expected: 'contains(f_name, "A")',
  },
  {
    name: 'contains another field',
    draft: {
      fieldId: 'f_name',
      operator: 'contains',
      operand: { kind: 'field', fieldId: 'f_notes' },
    },
    expected: 'contains(f_name, f_notes)',
  },
  {
    name: 'starts with',
    draft: { fieldId: 'f_name', operator: 'starts_with', operand: { kind: 'value', text: 'A' } },
    expected: 'starts_with(f_name, "A")',
  },
  {
    name: 'ends with',
    draft: { fieldId: 'f_name', operator: 'ends_with', operand: { kind: 'value', text: 'A' } },
    expected: 'ends_with(f_name, "A")',
  },
  {
    name: 'is one of a literal list',
    draft: {
      fieldId: 'f_name',
      operator: 'one_of',
      operand: { kind: 'list', items: ['A', 'B'] },
    },
    expected: 'f_name in ["A", "B"]',
  },
  {
    name: 'is not one of a literal list',
    draft: {
      fieldId: 'f_name',
      operator: 'not_one_of',
      operand: { kind: 'list', items: ['A', 'B'] },
    },
    expected: 'not (f_name in ["A", "B"])',
  },
  {
    name: 'between two values',
    draft: {
      fieldId: 'f_amount',
      operator: 'between',
      lower: { kind: 'value', text: '1' },
      upper: { kind: 'value', text: '10' },
    },
    expected: 'between(f_amount, decimal "1", decimal "10")',
  },
  {
    name: 'between a field and a value',
    draft: {
      fieldId: 'f_amount',
      operator: 'between',
      lower: { kind: 'field', fieldId: 'f_min_area' },
      upper: { kind: 'value', text: '10' },
    },
    expected: 'between(f_amount, f_min_area, decimal "10")',
  },
  {
    name: 'matches pattern',
    draft: { fieldId: 'f_name', operator: 'matches_pattern', pattern: 'A[0-9]{3}' },
    expected: 'ascii_match(f_name, "A[0-9]{3}")',
  },
  {
    name: 'equals another field',
    draft: {
      fieldId: 'f_name',
      operator: 'equals',
      operand: { kind: 'field', fieldId: 'f_notes' },
    },
    expected: 'f_name == f_notes',
  },
  {
    name: 'greater than another field',
    draft: {
      fieldId: 'f_amount',
      operator: 'greater_than',
      operand: { kind: 'field', fieldId: 'f_min_area' },
    },
    expected: 'f_amount > f_min_area',
  },
];

function compileOrThrow(draft: ValidationDraft): string {
  const build = validationExpression(draft, CONTEXT);
  if (!build.ok) {
    throw new Error(`expected a source, got ${JSON.stringify(build.problem)}`);
  }
  const check = compileSource(build.source, CONTEXT);
  if (!check.ok) {
    throw new Error(
      `expected ${build.source} to compile, got ${check.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return build.source;
}

describe('validation operators', () => {
  it.each(CASES)('$name generates a compiling expression', ({ draft, expected }) => {
    const source = compileOrThrow(draft);
    expect(source).toBe(expected);
  });

  it('"is one of" compiles from a literal list and from a field', () => {
    const list = compileOrThrow({
      fieldId: 'f_name',
      operator: 'one_of',
      operand: { kind: 'list', items: ['A', 'B'] },
    });
    expect(list).toBe('f_name in ["A", "B"]');
    const field = compileOrThrow({
      fieldId: 'f_name',
      operator: 'one_of',
      operand: { kind: 'field', fieldId: 'f_tags' },
    });
    expect(field).toBe('f_name in f_tags');
  });

  it('in_set names a set table and takes the tested field, not a literal list', () => {
    const fromTable = compileOrThrow({
      fieldId: 'f_name',
      operator: 'one_of',
      operand: { kind: 'table', tableId: 't_set' },
    });
    expect(fromTable).toBe('in_set(t_set, f_name)');

    // `in_set` is a dataset built-in: its first operand is a declared table name, so a literal
    // list there is a type error, not a second spelling of list membership. The compiler refuses
    // it, and the editor emits `in` for a list instead.
    const refused = compileSource('in_set(t_set, ["A", "B"])', CONTEXT);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.diagnostics.map((diagnostic) => diagnostic.code)).toContain('TYPE_MISMATCH');
    }
  });

  it('refuses a list operand that is not a matching array field', () => {
    const build = validationExpression(
      {
        fieldId: 'f_name',
        operator: 'one_of',
        operand: { kind: 'field', fieldId: 'f_amount' },
      },
      CONTEXT,
    );
    expect(build.ok).toBe(true);
    if (build.ok) {
      const check = compileSource(build.source, CONTEXT);
      expect(check.ok).toBe(false);
    }
  });

  it('refuses an empty literal list before printing', () => {
    const build = validationExpression(
      { fieldId: 'f_name', operator: 'one_of', operand: { kind: 'list', items: [] } },
      CONTEXT,
    );
    expect(build).toEqual({ ok: false, problem: { code: 'empty-list' } });
  });

  it('refuses a literal outside the field domain', () => {
    const build = validationExpression(
      {
        fieldId: 'f_amount',
        operator: 'equals',
        operand: { kind: 'value', text: 'not a number' },
      },
      CONTEXT,
    );
    expect(build.ok).toBe(false);
    if (!build.ok) expect(build.problem.code).toBe('invalid-literal');
  });
});
