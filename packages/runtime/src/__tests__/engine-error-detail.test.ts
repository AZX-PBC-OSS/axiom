import { describe, expect, it } from 'vitest';
import { evaluate, explain } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema, Diagnostic, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * A runtime report states *why* evaluation raised, not only that it did.
 *
 * A report is sealed evidence a support engineer reads years later. `code: "ENGINE_ERROR"` with
 * only a path, or with nothing at all, says an operation failed but not which one or why: the
 * `AxiomError` that stopped it carried a value-free cause, and discarding it left the reader to
 * replay the rule by hand. The detail is the cause sentence a wire refusal already carries
 * (`{code, path, detail}`), with no submitted value in it; `operation` names what the engine was
 * doing so a report that has only a cause can still be traced to the slot that raised it.
 */

const quantityField = {
  fieldId: 'f_q',
  primitive: 'quantity',
  units: ['kg'],
  control: 'quantity',
} as const;

const path = (value: string): ExprNode => ({ kind: 'path', path: value });

const present = (value: string): ExprNode => ({
  kind: 'call',
  op: 'present',
  args: [path(value)],
});

function rule(expr: ExprNode): CompiledRule {
  return {
    ruleId: 'r_one',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_q',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm',
    expr,
  };
}

function schemaOf(expr: ExprNode): CompiledSchema {
  return {
    schemaId: 'engine_error_detail',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [quantityField],
    messages: { m: { en: 'A message.' } },
    rules: [rule(expr)],
  };
}

/** The one diagnostic a report recorded, or a named failure when it recorded none. */
function diagnosticOf(engineErrors: readonly Diagnostic[]): Diagnostic {
  const [diagnostic] = engineErrors;
  if (diagnostic === undefined) throw new Error('the evaluation recorded no engine diagnostic');
  return diagnostic;
}

describe('the report carries the engine refusal it raised', () => {
  it('states the value-free cause of a refused quantity read', () => {
    const schema = schemaOf(present('f_q'));
    const report = evaluate(schema, { values: { f_q: { value: '1.5', unit: 'kg' } } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    const diagnostic = diagnosticOf(
      report.diagnostics.filter((entry) => entry.code === 'ENGINE_ERROR'),
    );
    expect(diagnostic.ruleId).toBe('r_one');
    expect(diagnostic.params?.['path']).toBe('f_q.value');
    expect(String(diagnostic.params?.['detail'])).toContain(
      'quantity value has 1 fractional digits; the declaration admits at most 0',
    );
    expect(diagnostic.params?.['operation']).toBe('validate');
    // The submitted amount is not repeated into the sealed evidence.
    expect(JSON.stringify(diagnostic)).not.toContain('1.5');
  });

  it('states the cause of a condition that produced no outcome', () => {
    // `compile()` now refuses this document; a hand-built artifact can still carry one, and the
    // engine that evaluates it must say what it could not do rather than only that it could not.
    const schema = schemaOf({ kind: 'literal', domain: 'integer', value: 3 });
    const report = evaluate(schema, { values: {} }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    const diagnostic = diagnosticOf(
      report.diagnostics.filter((entry) => entry.code === 'ENGINE_ERROR'),
    );
    expect(String(diagnostic.params?.['detail'])).toBe(
      'a rule expression must produce a boolean outcome',
    );
    expect(diagnostic.params?.['operation']).toBe('validate');
    expect(diagnostic.params?.['path']).toBeUndefined();
  });

  it('keeps the cause on the rule-specific explain trail', () => {
    const schema = schemaOf(present('f_q'));
    const explanation = explain(schema, { values: { f_q: { value: '1.5', unit: 'kg' } } }, {});
    const [diagnostic] = explanation.rules[0]?.diagnostics ?? [];
    expect(String(diagnostic?.params?.['detail'])).toContain(
      'quantity value has 1 fractional digits',
    );
  });
});
