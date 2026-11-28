import { describe, expect, it } from 'vitest';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import type { CompileExprResult } from '@azx-pbc/axiom-compiler';

/**
 * The gate fold has one home, and both expression doors say so.
 *
 * A `rule_ok`, `no_blocking`, `rule_ok_in`, `no_blocking_in` or `required_in` call answers
 * from the state of the gate that folds it. A document admits one only inside a `gate` rule
 * (`EXPR-15.1.7`, `EXPR-15.1.8`); `compileExpr` has no rule set and no gate, so the same
 * name is refused there instead of compiling into a call its evaluator cannot answer.
 */

const declarations: ExpressionDeclarations = { fields: [] };

/** The four rule and step folds the defect names, plus the third step fold beside them. */
const GATE_FOLDS = [
  'rule_ok("r_check")',
  'no_blocking("validate")',
  'rule_ok_in("s_details")',
  'no_blocking_in("s_details")',
  'required_in("s_details")',
] as const;

const MESSAGE = 'm.ok';

/** A document whose gate exercises every fold, and whose rules and layout it names. */
const DOCUMENT = {
  schemaId: 'gate_folds',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  locales: ['en'],
  defaultLocale: 'en',
  messages: { [MESSAGE]: { en: 'OK' } },
  rules: [
    {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: MESSAGE,
      expr: 'f_name != ""',
    },
    {
      ruleId: 'g_main',
      kind: 'gate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: MESSAGE,
      expr: 'true',
      gate: {
        hard: true,
        items: [
          { itemId: 'i_rule', expr: 'rule_ok("r_check")', messageKey: MESSAGE },
          { itemId: 'i_kind', expr: 'no_blocking("validate")', messageKey: MESSAGE },
          { itemId: 'i_step_ok', expr: 'rule_ok_in("s_details")', messageKey: MESSAGE },
          { itemId: 'i_step_block', expr: 'no_blocking_in("s_details")', messageKey: MESSAGE },
          { itemId: 'i_step_required', expr: 'required_in("s_details")', messageKey: MESSAGE },
        ],
      },
    },
  ],
  primaryGateId: 'g_main',
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 's_details',
          titleKey: MESSAGE,
          children: [{ kind: 'field', fieldId: 'f_name' }],
        },
      ],
    },
  ],
};

function failure(source: string): CompileExprResult & { ok: false } {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  return result;
}

describe('the standalone expression door', () => {
  it.each(GATE_FOLDS)('refuses %s because it reads the gate fold', (source) => {
    const result = failure(source);
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('RULE_REFERENCE');
    const op = source.slice(0, source.indexOf('('));
    expect(diagnostic?.detail).toContain(`\`${op}\``);
    expect(diagnostic?.detail).toContain('gate fold');
    expect(diagnostic?.detail).toContain('available only in a `gate` rule');
  });

  it('still admits the controls it can answer without a gate', () => {
    expect(compileExpr('present(context.record_date)', declarations).ok).toBe(true);
    expect(compileExpr('1 + 1 == 2', declarations).ok).toBe(true);
  });
});

describe('the document door', () => {
  it('compiles a gate that uses every fold', () => {
    const result = compile(JSON.stringify(DOCUMENT));
    if (!result.ok) {
      throw new Error(
        result.diagnostics
          .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
          .join('\n'),
      );
    }
    expect(result.ok).toBe(true);
  });
});
