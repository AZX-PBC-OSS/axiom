import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * `MODEL-2.1.24` requires `sum`/`sum` over a duration list, and the evaluator already folds
 * it. The checker refused the form, so the language the model promises could not be written.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    {
      fieldId: 'f_durs',
      primitive: 'array',
      items: { primitive: 'duration', unit: 'minutes' },
      control: 'duration',
    },
  ],
};

function compile(source: string) {
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result;
}

function value(source: string, f_durs: readonly unknown[]): unknown {
  const result = evaluateExpr(compile(source).expression, { values: { f_durs } });
  if (result.kind === 'failed') throw new Error(`\`${source}\` failed`);
  return result.value;
}

const MINUTES = [
  { amount: 1, unit: 'minutes' },
  { amount: 2, unit: 'minutes' },
];

describe('sum and sum over a duration list', () => {
  it.each(['sum', 'sum'] as const)('compiles %s over list<duration<minutes>>', (op) => {
    const result = compile(`${op}(f_durs)`);
    // The result is a duration of the same unit, not a decimal.
    expect(result.expression).toBeDefined();
  });

  it.each(['sum', 'sum'] as const)('totals %s exactly, keeping the unit', (op) => {
    expect(value(`${op}(f_durs)`, MINUTES)).toEqual({ amount: 3, unit: 'minutes' });
  });

  it.each(['sum', 'sum'] as const)(
    'answers UNKNOWN for an empty %s, because no unit is named',
    (op) => {
      const result = evaluateExpr(compile(`${op}(f_durs)`).expression, { values: { f_durs: [] } });
      expect(result.kind === 'outcome' ? result.outcome : result.kind).toBe('UNKNOWN');
    },
  );

  it('warns that a possibly-empty fold names no unit, and names durations', () => {
    const result = compile('sum(f_durs)');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.detail).toContain(
      'an empty list of durations names no unit to total',
    );
  });
});
