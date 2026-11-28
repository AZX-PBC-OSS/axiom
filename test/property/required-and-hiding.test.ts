import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { evaluate, submissionVerdict } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { propertyOptions } from '../support/property.js';

/**
 * Monotonicity of `required`, and the hiding rule's documented answer.
 *
 * A requirement can only add a reason to refuse a record. Adding a `required` declaration, or
 * turning a conditional requirement's condition true, must never turn a `BLOCKED` verdict into a
 * `SUBMIT`; and hiding a failing field may remove the blocker a respondent can repair without
 * erasing the decided failure from the report (`RULES-2.1.10`).
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const stringLiteral = (value: string): ExprNode => ({
  kind: 'literal',
  domain: 'string',
  value,
});
const bool = (value: boolean): ExprNode => ({ kind: 'literal', domain: 'boolean', value });

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_a', primitive: 'string', control: 'text' },
  { fieldId: 'f_b', primitive: 'string', control: 'text' },
  { fieldId: 'f_c', primitive: 'string', control: 'text' },
];

const CHECK_A: CompiledRule = {
  ruleId: 'r_check_a',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_a',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.a',
  expr: { kind: 'compare', op: '!=', args: [path('f_a'), stringLiteral('bad')] },
};

function requiredB(condition: ExprNode): CompiledRule {
  return {
    ruleId: 'r_required_b',
    kind: 'required',
    scope: 'field',
    fieldId: 'f_b',
    evaluateOn: 'client',
    expr: condition,
  };
}

function requiredC(condition: ExprNode): CompiledRule {
  return {
    ruleId: 'r_required_c',
    kind: 'required',
    scope: 'field',
    fieldId: 'f_c',
    evaluateOn: 'client',
    expr: condition,
  };
}

function schemaWith(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'property_required',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules,
    messages: {
      'validate.a': {
        en: { source: 'not bad', nodes: [{ kind: 'content', value: 'not bad' }], locale: 'en' },
      },
    },
  };
}

const VALUES = fc
  .record({
    f_flag: fc.boolean(),
    f_a: fc.oneof(
      fc.constant(undefined),
      fc.constant('bad'),
      fc.constant('ok'),
      fc.string({ maxLength: 4 }),
    ),
    f_b: fc.oneof(fc.constant(undefined), fc.constant('set'), fc.string({ maxLength: 4 })),
    f_c: fc.oneof(fc.constant(undefined), fc.constant('set'), fc.string({ maxLength: 4 })),
  })
  .map((values) =>
    Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)),
  );

/** The requirement the augmented artifact states: unconditional, conditional, or absent. */
const CONDITION = fc.constantFrom<'true' | 'flag' | 'none'>('true', 'flag', 'none');

function conditionOf(kind: 'true' | 'flag' | 'none'): ExprNode {
  switch (kind) {
    case 'true':
      return bool(true);
    case 'flag':
      return path('f_flag');
    case 'none':
      return bool(false);
  }
}

describe('a required declaration only adds a reason to refuse', () => {
  it('never turns BLOCKED into SUBMIT when a requirement is added or fires', () => {
    fc.assert(
      fc.property(VALUES, CONDITION, fc.boolean(), (values, condition, extra) => {
        const base = schemaWith([CHECK_A, requiredB(bool(false))]);
        const augmentedRules: CompiledRule[] = [
          CHECK_A,
          requiredB(conditionOf(condition)),
          ...(extra ? [requiredC(bool(true))] : []),
        ];
        const augmented = schemaWith(augmentedRules);
        const before = submissionVerdict(base, { values }, {});
        const after = submissionVerdict(augmented, { values }, {});
        if (before.outcome === 'REFUSED') return;
        if (before.outcome === 'BLOCKED') {
          expect(after.outcome).not.toBe('SUBMIT');
        }
        if (before.outcome === 'BLOCKED' && after.outcome === 'BLOCKED') {
          const afterKeys = new Set(after.form.blockers.map(blockerKey));
          for (const blocker of before.form.blockers) {
            expect(afterKeys.has(blockerKey(blocker))).toBe(true);
          }
        }
      }),
      propertyOptions(),
    );
  });

  it('turns a clean record into a blocked one when an unconditional requirement fires', () => {
    // The positive control: the monotonicity property above is not vacuous, because this pair
    // really does move SUBMIT to BLOCKED for a record whose required field is absent.
    const base = schemaWith([CHECK_A, requiredB(bool(false))]);
    const augmented = schemaWith([CHECK_A, requiredB(bool(true))]);
    const values = { f_a: 'ok', f_flag: true };
    expect(submissionVerdict(base, { values }, {}).outcome).toBe('SUBMIT');
    expect(submissionVerdict(augmented, { values }, {}).outcome).toBe('BLOCKED');
  });

  it('leaves a conditional requirement optional while its condition is false', () => {
    const base = schemaWith([CHECK_A, requiredB(bool(false))]);
    const conditional = schemaWith([CHECK_A, requiredB(path('f_flag'))]);
    // Absence is an omitted key: a record that spells `f_b: undefined` is not JSON and the
    // boundary refuses the whole submission before any requirement is judged.
    const absentB = { f_a: 'ok', f_flag: false };
    expect(submissionVerdict(base, { values: absentB }, {}).outcome).toBe('SUBMIT');
    expect(submissionVerdict(conditional, { values: absentB }, {}).outcome).toBe('SUBMIT');
    expect(
      submissionVerdict(conditional, { values: { ...absentB, f_flag: true } }, {}).outcome,
    ).toBe('BLOCKED');
  });
});

function blockerKey(blocker: {
  readonly kind: string;
  readonly ruleId?: string;
  readonly fieldId?: string;
  readonly rowKey?: string | number;
}): string {
  return [
    blocker.kind,
    blocker.ruleId ?? '',
    blocker.fieldId ?? '',
    String(blocker.rowKey ?? ''),
  ].join('|');
}

function hidingSchema(withVisible: boolean, onHide: 'preserve' | 'exclude'): CompiledSchema {
  const rules: CompiledRule[] = [
    {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      expr: { kind: 'compare', op: '!=', args: [path('f_note'), stringLiteral('bad')] },
    },
    ...(withVisible
      ? [
          {
            ruleId: 'r_visible',
            kind: 'visible' as const,
            scope: 'field' as const,
            fieldId: 'f_note',
            evaluateOn: 'client' as const,
            expr: path('f_flag'),
          },
        ]
      : []),
  ];
  return {
    schemaId: 'property_hiding',
    schemaVersion: 1,
    exprVersion: 1,
    onHide,
    fields: [
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
    rules,
    messages: {
      'validate.note': {
        en: { source: 'not bad', nodes: [{ kind: 'content', value: 'not bad' }], locale: 'en' },
      },
    },
  };
}

const HIDING_VALUES = fc.record({
  f_flag: fc.boolean(),
  f_note: fc.constantFrom('bad', 'ok', ''),
});

describe('hiding is presentation and never erases a decided failure', () => {
  it('removes the blocker but leaves the report FAIL (RULES-2.1.10)', () => {
    fc.assert(
      fc.property(
        HIDING_VALUES,
        fc.constantFrom('preserve' as const, 'exclude' as const),
        (values, onHide) => {
          const shown = hidingSchema(false, onHide);
          const hidden = hidingSchema(true, onHide);

          // A `visible` rule is presentation: adding one cannot move the report's decision.
          const shownReport = evaluate(shown, { values }, {});
          const hiddenReport = evaluate(hidden, { values }, {});
          expect(hiddenReport.status).toBe(shownReport.status);

          if (!values.f_flag && values.f_note === 'bad') {
            // The failing check is still a fact of the record, and the field it names is hidden.
            expect(hiddenReport.status).toBe('FAIL');
            expect(hiddenReport.rules.find((result) => result.ruleId === 'r_check')?.status).toBe(
              'FAIL',
            );
            const decision = submissionVerdict(hidden, { values }, {});
            expect(decision.outcome).toBe('SUBMIT');
            if (decision.outcome === 'SUBMIT') {
              // The decision that says SUBMIT still carries the report that says FAIL: hiding
              // removed the repairable blocker, never the decided failure.
              expect(decision.report.status).toBe('FAIL');
            }
            // The visible positive control: without the hiding rule the same record is blocked.
            expect(submissionVerdict(shown, { values }, {}).outcome).toBe('BLOCKED');
          }
        },
      ),
      propertyOptions(),
    );
  });
});
