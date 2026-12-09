import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult, CompileWarning } from '@azx-pbc/axiom-compiler';

/**
 * The value pass: intervals, constant folding and bounded substitution.
 *
 * Every case below names a defect the type checker alone cannot see. A warning is advice on a
 * document that still compiles; an impossible constant expression is a refusal. The helper
 * functions keep the document shapes small so a failure names the condition, not the fixture.
 */

const MESSAGES = { m: { en: 'A message.' } } as const;

function document(
  fields: readonly unknown[],
  rules: readonly unknown[] = [],
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({
    schemaId: 'value_analysis',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: MESSAGES,
    rules,
    ...extra,
  });
}

function compiled(
  fields: readonly unknown[],
  rules: readonly unknown[] = [],
  extra: Readonly<Record<string, unknown>> = {},
): CompileResult {
  return compile(document(fields, rules, extra));
}

function warningsOf(result: CompileResult): readonly CompileWarning[] {
  return result.warnings;
}

const COUNT = { fieldId: 'f_count', primitive: 'integer', control: 'integer' } as const;
const OTHER = { fieldId: 'f_other', primitive: 'integer', control: 'integer' } as const;
const TEXT = { fieldId: 'f_text', primitive: 'string', control: 'text' } as const;

function validate(expr: string): unknown {
  return {
    ruleId: 'r_validate',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_text',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm',
    expr,
  };
}

describe('the interval domain names what a comparison can never decide', () => {
  it('warns that len is never negative', () => {
    const result = compiled([TEXT], [validate('len(f_text) < 0')]);
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find((entry) => entry.code === 'CONSTANT_COMPARISON');
    expect(warning?.path).toBe('$.rules[0].expr');
    expect(warning?.detail).toContain('always false');
  });

  it('warns that a conjunction of disjoint bounds can never hold', () => {
    const result = compiled([COUNT, TEXT], [validate('f_count > 5 and f_count < 3')]);
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find((entry) => entry.code === 'UNSATISFIABLE_CONDITION');
    expect(warning?.path).toBe('$.rules[0].expr');
    expect(warning?.detail).toContain('lower bound is above the upper bound');
  });

  it('counts len in Unicode code points, not UTF-16 units', () => {
    const result = compiled([TEXT], [validate('len("😀") == 2')]);
    expect(result.ok).toBe(true);
    expect(
      warningsOf(result).some(
        (entry) => entry.code === 'CONSTANT_COMPARISON' && entry.detail.includes('always false'),
      ),
    ).toBe(true);
  });

  it('warns on a literal range contradiction', () => {
    const result = compiled([TEXT], [validate('1 < 0')]);
    expect(result.ok).toBe(true);
    expect(
      warningsOf(result).some(
        (entry) => entry.code === 'CONSTANT_COMPARISON' && entry.detail.includes('always false'),
      ),
    ).toBe(true);
  });

  it('refuses a between range whose low bound is above its high bound', () => {
    const result = compiled([COUNT, TEXT], [validate('between(f_count, 5, 3)')]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find(
      (entry) => entry.code === 'INVALID_CONSTANT_EXPRESSION',
    );
    expect(diagnostic?.path).toBe('$.rules[0].expr');
    expect(diagnostic?.detail).toContain('low bound above its high bound');
  });

  it('keeps top as cannot say when neither operand has a reachable bound', () => {
    const result = compiled([COUNT, OTHER, TEXT], [validate('f_count < f_other')]);
    expect(result.ok).toBe(true);
    expect(warningsOf(result)).toEqual([]);
  });

  it('answers top when a divisor interval contains zero, never a claim', () => {
    const divisor = {
      fieldId: 'f_divisor',
      primitive: 'integer',
      control: 'integer',
      minimum: -1,
      maximum: 1,
      minimumMessageKey: 'm',
      maximumMessageKey: 'm',
    } as const;
    const result = compiled([COUNT, divisor, TEXT], [validate('100 / f_divisor > 0')]);
    expect(result.ok).toBe(true);
    expect(warningsOf(result)).toEqual([]);
  });

  it('propagates a divisor range that excludes zero', () => {
    const divisor = {
      fieldId: 'f_divisor',
      primitive: 'integer',
      control: 'integer',
      minimum: 1,
      maximum: 2,
      minimumMessageKey: 'm',
      maximumMessageKey: 'm',
    } as const;
    const result = compiled([COUNT, divisor, TEXT], [validate('100 / f_divisor > 40')]);
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find((entry) => entry.code === 'CONSTANT_COMPARISON');
    expect(warning?.detail).toContain('always true');
  });

  it('uses a declared field bound as the operand range', () => {
    const bounded = {
      ...COUNT,
      minimum: 10,
      minimumMessageKey: 'm',
    };
    const result = compiled([bounded, TEXT], [validate('f_count > 5')]);
    expect(result.ok).toBe(true);
    expect(
      warningsOf(result).some(
        (entry) => entry.code === 'CONSTANT_COMPARISON' && entry.detail.includes('always true'),
      ),
    ).toBe(true);
  });
});

describe('a declaration condition is reported at the declaration', () => {
  it('warns that a visibleWhen can never be true', () => {
    const field = { ...TEXT, visibleWhen: '1 < 0' };
    const result = compiled([field]);
    expect(result.ok).toBe(true);
    const warnings = warningsOf(result).filter((entry) => entry.path === '$.fields[0].visibleWhen');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.detail).toContain('never visible');
  });

  it('warns that a requiredWhen can never be false', () => {
    const bounded = { ...COUNT, minimum: 10, minimumMessageKey: 'm' };
    const field = { ...TEXT, requiredWhen: 'f_count > 5' };
    const result = compiled([bounded, field]);
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find((entry) => entry.path === '$.fields[1].requiredWhen');
    expect(warning?.code).toBe('CONSTANT_COMPARISON');
    expect(warning?.detail).toContain('is always true');
    expect(warning?.detail).toContain('required: true');
  });

  it('bounds an over-long visibleWhen expression in its warning detail', () => {
    const longCondition = `1 < 0 and "${'a'.repeat(80)}_cond_tail" == ""`;
    const field = { ...TEXT, visibleWhen: longCondition };
    const result = compiled([field]);
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find((entry) => entry.path === '$.fields[0].visibleWhen');
    expect(warning).toBeDefined();
    expect(warning?.detail).toContain('...');
    expect(warning?.detail).toContain('never visible');
    expect(warning?.detail).not.toContain('_cond_tail');
  });
});

describe('a pure computed field is substituted at its read site', () => {
  it('reports a composition type error at the reader and names the definition', () => {
    const price = {
      fieldId: 'f_price',
      primitive: 'money',
      currency: 'AUD',
      scale: 2,
      control: 'money',
    } as const;
    const total = { ...price, fieldId: 'f_total' } as const;
    const result = compiled(
      [price, total, TEXT],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'money "1.00" "AUD"',
        },
        validate('f_total + money "1.00" "NZD" > money "0.00" "NZD"'),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find((entry) => entry.path === '$.rules[1].expr');
    expect(diagnostic?.code).toBe('TYPE_MISMATCH');
    expect(diagnostic?.detail).toContain('$.rules[0].expr');
    expect(diagnostic?.detail).toContain('r_total');
  });

  it('reports an interval error at the reader and names the definition', () => {
    const total = { ...COUNT, fieldId: 'f_total' } as const;
    const result = compiled(
      [COUNT, total, TEXT],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: '10',
        },
        validate('f_total < 5'),
      ],
    );
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find(
      (entry) => entry.path === '$.rules[1].expr' && entry.code === 'CONSTANT_COMPARISON',
    );
    expect(warning?.detail).toContain('$.rules[0].expr');
  });

  it('does not substitute a writer that reads a host fact, and says why', () => {
    const total = { ...COUNT, fieldId: 'f_total' } as const;
    const result = compiled(
      [total, TEXT],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'days_between(context.record_date, date "2026-01-01")',
        },
        validate('f_total < 5 and 1 < 0'),
      ],
    );
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find(
      (entry) => entry.path === '$.rules[1].expr' && entry.code === 'CONSTANT_COMPARISON',
    );
    expect(warning?.detail).toContain('not inlined');
    expect(warning?.detail).toContain('host fact');
  });

  it('does not emit a false UNDECIDED_AGGREGATE when a computed list literal is non-empty', () => {
    const moneyField = (fieldId: string) => ({
      fieldId,
      primitive: 'money',
      currency: 'AUD',
      scale: 2,
      control: 'money',
    });
    const amounts = {
      fieldId: 'f_amounts',
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'money', currency: 'AUD', scale: 2 },
      rowKey: { mode: 'assigned' },
    } as const;
    const result = compiled(
      [moneyField('f_a'), moneyField('f_b'), amounts, moneyField('f_total')],
      [
        {
          ruleId: 'r_amounts',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_amounts',
          evaluateOn: 'client',
          expr: '[f_a, f_b]',
        },
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'sum(f_amounts)',
        },
      ],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings.filter((entry) => entry.code === 'UNDECIDED_AGGREGATE')).toEqual([]);
    const totalRule = (result.schema.rules ?? []).find((entry) => entry.ruleId === 'r_total');
    expect(totalRule?.expr).toEqual({
      kind: 'call',
      op: 'sum',
      args: [{ kind: 'path', path: 'f_amounts' }],
    });
  });

  it('still emits UNDECIDED_AGGREGATE when a computed alias points to a possibly-empty list', () => {
    const moneyArray = (fieldId: string) => ({
      fieldId,
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'money', currency: 'AUD', scale: 2 },
      rowKey: { mode: 'assigned' },
    });
    const total = {
      fieldId: 'f_total',
      primitive: 'money',
      currency: 'AUD',
      scale: 2,
      control: 'money',
    } as const;
    const result = compiled(
      [moneyArray('f_raw'), moneyArray('f_amounts'), total],
      [
        {
          ruleId: 'r_amounts',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_amounts',
          evaluateOn: 'client',
          expr: 'f_raw',
        },
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'sum(f_amounts)',
        },
      ],
    );
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find(
      (entry) => entry.path === '$.rules[1].expr' && entry.code === 'UNDECIDED_AGGREGATE',
    );
    expect(warning).toBeDefined();
    expect(warning?.offset).toBe('sum('.length);
    expect(warning?.detail).toContain('f_raw');
    expect(warning?.detail).toContain('r_amounts');
  });

  it('emits UNDECIDED_AGGREGATE once on the defining rule rather than duplicating on downstream readers', () => {
    const moneyArray = (fieldId: string) => ({
      fieldId,
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'money', currency: 'AUD', scale: 2 },
      rowKey: { mode: 'assigned' },
    });
    const moneyField = (fieldId: string) => ({
      fieldId,
      primitive: 'money',
      currency: 'AUD',
      scale: 2,
      control: 'money',
    });
    const result = compiled(
      [moneyArray('f_raw'), moneyField('f_total'), moneyField('f_alias'), moneyField('f_limit')],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'sum(f_raw)',
        },
        {
          ruleId: 'r_alias',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_alias',
          evaluateOn: 'client',
          expr: 'f_total',
        },
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_alias',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_alias > f_limit',
        },
      ],
    );
    expect(result.ok).toBe(true);
    const aggregateWarnings = warningsOf(result).filter(
      (entry) => entry.code === 'UNDECIDED_AGGREGATE',
    );
    expect(aggregateWarnings).toHaveLength(1);
    expect(aggregateWarnings[0]?.path).toBe('$.rules[0].expr');
  });

  it('emits CONSTANT_COMPARISON, UNSATISFIABLE_CONDITION, REDUNDANT_CONDITION, and empty matches once on the defining rule rather than duplicating on downstream readers', () => {
    const boundedN = {
      fieldId: 'f_n',
      primitive: 'integer',
      control: 'integer',
      maximum: 50,
      maximumMessageKey: 'm',
    } as const;
    const flag = (fieldId: string) => ({
      fieldId,
      primitive: 'boolean',
      control: 'checkbox',
    });

    const cases: readonly {
      readonly label: string;
      readonly expr: string;
      readonly code: CompileWarning['code'];
    }[] = [
      { label: 'CONSTANT_COMPARISON', expr: 'f_n > 100', code: 'CONSTANT_COMPARISON' },
      {
        label: 'UNSATISFIABLE_CONDITION',
        expr: 'f_n > 5 and f_n < 3',
        code: 'UNSATISFIABLE_CONDITION',
      },
      { label: 'REDUNDANT_CONDITION', expr: 'f_n > 5 or f_n > 5', code: 'REDUNDANT_CONDITION' },
      { label: 'empty matches', expr: 'matches(f_text, "")', code: 'CONSTANT_COMPARISON' },
    ];

    for (const { expr, code } of cases) {
      const result = compiled(
        [boundedN, TEXT, flag('f_flag1'), flag('f_flag2'), flag('f_other')],
        [
          {
            ruleId: 'r_f1',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_flag1',
            evaluateOn: 'client',
            expr,
          },
          {
            ruleId: 'r_f2',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_flag2',
            evaluateOn: 'client',
            expr: 'f_flag1',
          },
          {
            ruleId: 'r_v',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_other',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm',
            expr: 'f_flag2 or f_other',
          },
        ],
      );
      expect(result.ok).toBe(true);
      const matching = warningsOf(result).filter((entry) => entry.code === code);
      expect(matching).toHaveLength(1);
      expect(matching[0]?.path).toBe('$.rules[0].expr');
    }

    // A consumer slot that introduces its own redundancy across an inlined definition still warns.
    const consumerRedundant = compiled(
      [COUNT, flag('f_flag1'), flag('f_other')],
      [
        {
          ruleId: 'r_f1',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_flag1',
          evaluateOn: 'client',
          expr: 'f_count > 5',
        },
        {
          ruleId: 'r_v',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_other',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_flag1 or f_count > 5',
        },
      ],
    );
    expect(consumerRedundant.ok).toBe(true);
    const redundantWarnings = warningsOf(consumerRedundant).filter(
      (entry) => entry.code === 'REDUNDANT_CONDITION',
    );
    expect(redundantWarnings).toHaveLength(1);
    expect(redundantWarnings[0]?.path).toBe('$.rules[1].expr');
  });

  it('emits UNSATISFIABLE_CONDITION once across multi-hop inlined conjunctions without duplicating on consumers', () => {
    const intField = (fieldId: string) => ({
      fieldId,
      primitive: 'integer',
      control: 'integer',
    });
    const flag = (fieldId: string) => ({
      fieldId,
      primitive: 'boolean',
      control: 'checkbox',
    });

    const result = compiled(
      [intField('f_x'), intField('f_y'), intField('f_z'), flag('f_c1'), flag('f_c2')],
      [
        {
          ruleId: 'r_c1',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c1',
          evaluateOn: 'client',
          expr: 'f_x > 10 and f_x < 5',
        },
        {
          ruleId: 'r_c2',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c2',
          evaluateOn: 'client',
          expr: 'f_c1 and f_y > 0',
        },
        {
          ruleId: 'r_val',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_z',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_c2 and f_z > 0',
        },
      ],
    );
    expect(result.ok).toBe(true);
    const unsat = warningsOf(result).filter((entry) => entry.code === 'UNSATISFIABLE_CONDITION');
    expect(unsat).toHaveLength(1);
    expect(unsat[0]?.path).toBe('$.rules[0].expr');
    expect(warningsOf(result).filter((entry) => entry.path !== '$.rules[0].expr')).toEqual([]);
  });

  it('emits CONSTANT_COMPARISON only on the defining rule for multi-hop inlined disjunction interval tautologies', () => {
    const nonNegativeX = {
      fieldId: 'f_x',
      primitive: 'integer',
      control: 'integer',
      minimum: 0,
      minimumMessageKey: 'm',
    } as const;
    const intField = (fieldId: string) => ({
      fieldId,
      primitive: 'integer',
      control: 'integer',
    });
    const flag = (fieldId: string) => ({
      fieldId,
      primitive: 'boolean',
      control: 'checkbox',
    });

    const result = compiled(
      [nonNegativeX, intField('f_y'), intField('f_z'), flag('f_c1'), flag('f_c2')],
      [
        {
          ruleId: 'r_c1',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c1',
          evaluateOn: 'client',
          expr: 'f_x >= 0 or f_x < 50',
        },
        {
          ruleId: 'r_c2',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c2',
          evaluateOn: 'client',
          expr: 'f_c1 or f_y > 0',
        },
        {
          ruleId: 'r_val',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_z',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_c2 or f_z > 0',
        },
      ],
    );
    expect(result.ok).toBe(true);
    const constantWarnings = warningsOf(result).filter(
      (entry) => entry.code === 'CONSTANT_COMPARISON',
    );
    expect(constantWarnings.length).toBeGreaterThanOrEqual(1);
    expect(constantWarnings.every((entry) => entry.path === '$.rules[0].expr')).toBe(true);
    expect(warningsOf(result).filter((entry) => entry.path !== '$.rules[0].expr')).toEqual([]);
  });

  it('still emits UNSATISFIABLE_CONDITION when a consumer combines two distinct computed fields into a contradiction', () => {
    const intField = (fieldId: string) => ({
      fieldId,
      primitive: 'integer',
      control: 'integer',
    });
    const flag = (fieldId: string) => ({
      fieldId,
      primitive: 'boolean',
      control: 'checkbox',
    });

    const orderResult = compiled(
      [intField('f_x'), flag('f_c1'), flag('f_c2')],
      [
        {
          ruleId: 'r_c1',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c1',
          evaluateOn: 'client',
          expr: 'f_x > 10',
        },
        {
          ruleId: 'r_c2',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c2',
          evaluateOn: 'client',
          expr: 'f_x < 5',
        },
        {
          ruleId: 'r_val',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_x',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_c1 and f_c2',
        },
      ],
    );
    expect(orderResult.ok).toBe(true);
    const orderUnsat = warningsOf(orderResult).filter(
      (entry) => entry.code === 'UNSATISFIABLE_CONDITION',
    );
    expect(orderUnsat).toHaveLength(1);
    expect(orderUnsat[0]?.path).toBe('$.rules[2].expr');

    // Consumer-introduced `!=` followed by `==` across distinct computed fields also warns.
    const eqResult = compiled(
      [intField('f_x'), flag('f_c1'), flag('f_c2')],
      [
        {
          ruleId: 'r_c1',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c1',
          evaluateOn: 'client',
          expr: 'f_x != 5',
        },
        {
          ruleId: 'r_c2',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c2',
          evaluateOn: 'client',
          expr: 'f_x == 5',
        },
        {
          ruleId: 'r_val',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_x',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_c1 and f_c2',
        },
      ],
    );
    expect(eqResult.ok).toBe(true);
    const eqUnsat = warningsOf(eqResult).filter(
      (entry) => entry.code === 'UNSATISFIABLE_CONDITION',
    );
    expect(eqUnsat).toHaveLength(1);
    expect(eqUnsat[0]?.path).toBe('$.rules[2].expr');

    // Literal `false` inside an inlined computed field warns only on the defining rule regardless
    // of operand order in the consumer conjunction.
    const literalFalseResult = compiled(
      [intField('f_x'), intField('f_y'), flag('f_c1')],
      [
        {
          ruleId: 'r_c1',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_c1',
          evaluateOn: 'client',
          expr: 'false and f_x > 0',
        },
        {
          ruleId: 'r_val',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_y',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_y > 0 and f_c1',
        },
      ],
    );
    expect(literalFalseResult.ok).toBe(true);
    const literalUnsat = warningsOf(literalFalseResult).filter(
      (entry) => entry.code === 'UNSATISFIABLE_CONDITION',
    );
    expect(literalUnsat).toHaveLength(1);
    expect(literalUnsat[0]?.path).toBe('$.rules[0].expr');
  });

  it('suppresses duplicate UNSATISFIABLE_CONDITION on consumers regardless of operand order when an inlined computed field is self-contradictory', () => {
    const intField = (fieldId: string) => ({
      fieldId,
      primitive: 'integer',
      control: 'integer',
    });
    const flag = (fieldId: string) => ({
      fieldId,
      primitive: 'boolean',
      control: 'checkbox',
    });

    const cases: readonly {
      readonly computedId: string;
      readonly computedExpr: string;
      readonly consumerExprs: readonly [string, string];
    }[] = [
      {
        computedId: 'f_bad_eq',
        computedExpr: 'f_x == 1 and f_x == 2',
        consumerExprs: ['f_bad_eq and f_x == 1', 'f_x == 1 and f_bad_eq'],
      },
      {
        computedId: 'f_bad_rng',
        computedExpr: 'f_x > 10 and f_x < 5',
        consumerExprs: ['f_bad_rng and f_x > 10', 'f_x > 10 and f_bad_rng'],
      },
    ];

    for (const { computedId, computedExpr, consumerExprs } of cases) {
      for (const consumerExpr of consumerExprs) {
        const result = compiled(
          [intField('f_x'), flag(computedId)],
          [
            {
              ruleId: 'r_bad',
              kind: 'compute',
              scope: 'field',
              fieldId: computedId,
              evaluateOn: 'client',
              expr: computedExpr,
            },
            {
              ruleId: 'r_consumer',
              kind: 'validate',
              scope: 'field',
              fieldId: 'f_x',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'm',
              expr: consumerExpr,
            },
          ],
        );
        expect(result.ok).toBe(true);
        const unsat = warningsOf(result).filter(
          (entry) => entry.code === 'UNSATISFIABLE_CONDITION',
        );
        expect(unsat).toHaveLength(1);
        expect(unsat[0]?.path).toBe('$.rules[0].expr');
        expect(warningsOf(result).filter((entry) => entry.path === '$.rules[1].expr')).toEqual([]);
      }
    }
  });

  it('lowers .length on computed definitions before inlining so interval bounds fire CONSTANT_COMPARISON', () => {
    const rows = {
      fieldId: 'f_rows',
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      minItems: 3,
      maxItems: 5,
    } as const;
    const result = compiled(
      [rows, COUNT, TEXT],
      [
        {
          ruleId: 'r_count',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_count',
          evaluateOn: 'client',
          expr: 'f_rows.length',
        },
        validate('f_count > 10'),
      ],
    );
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find(
      (entry) => entry.path === '$.rules[1].expr' && entry.code === 'CONSTANT_COMPARISON',
    );
    expect(warning).toBeDefined();
    expect(warning?.detail).toContain('always false');
    expect(warning?.detail).toContain('$.rules[0].expr');
    expect(warning?.detail).toContain('r_count');
  });

  it('lowers string in on computed definitions before inlining so constant folding fires', () => {
    const flag = { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' } as const;
    const result = compiled(
      [flag, TEXT],
      [
        {
          ruleId: 'r_flag',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_flag',
          evaluateOn: 'client',
          expr: '"a" in "abc"',
        },
        validate('f_flag == false'),
      ],
    );
    expect(result.ok).toBe(true);
    const warning = warningsOf(result).find(
      (entry) => entry.path === '$.rules[1].expr' && entry.code === 'CONSTANT_COMPARISON',
    );
    expect(warning).toBeDefined();
    expect(warning?.detail).toContain('always false');
    expect(warning?.detail).toContain('r_flag');
  });

  it('does not substitute a field with more than one writer', () => {
    const total = { ...COUNT, fieldId: 'f_total' } as const;
    const result = compiled(
      [total, TEXT],
      [
        {
          ruleId: 'r_total_one',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: '1',
        },
        {
          ruleId: 'r_total_two',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: '2',
        },
        validate('f_total < 5 and 1 < 0'),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.some((entry) => entry.code === 'DUPLICATE_WRITER')).toBe(true);
    expect(result.diagnostics.some((entry) => entry.code === 'TYPE_MISMATCH')).toBe(false);
  });
});

describe('the pass is deterministic and bounded', () => {
  it('returns the same diagnostics and warnings for the same document', () => {
    const fields = [{ ...TEXT, visibleWhen: 'f_text == f_text and 1 < 0' }];
    const first = compiled(fields);
    const second = compiled(fields);
    expect(first).toEqual(second);
  });

  it('stops a computed cycle rather than recursing', () => {
    const a = { ...COUNT, fieldId: 'f_a' } as const;
    const b = { ...COUNT, fieldId: 'f_b' } as const;
    const result = compiled(
      [a, b, TEXT],
      [
        {
          ruleId: 'r_a',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_a',
          evaluateOn: 'client',
          expr: 'f_b',
        },
        {
          ruleId: 'r_b',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_b',
          evaluateOn: 'client',
          expr: 'f_a',
        },
        validate('f_a < 5'),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.some((entry) => entry.code === 'CYCLE_DETECTED')).toBe(true);
  });
});
