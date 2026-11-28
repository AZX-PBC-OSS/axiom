import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * The publish gap says what firing means for the rule that owes a case.
 *
 * A required rule fires `PASS`, so an author who writes `expected: FAIL` reads
 * `expected FAIL, observed PASS` from the runner. The gap has to state the firing outcome
 * beside the branch it asks for, or the two messages leave the author to work out the table
 * from the guide.
 */

interface Case {
  readonly name: string;
  readonly rule: Record<string, unknown>;
  readonly fields?: readonly Record<string, unknown>[];
  readonly expected: string;
}

const TEXT_FIELD = { fieldId: 'f_name', primitive: 'string', control: 'text' } as const;
const FLAG_FIELD = { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' } as const;
const VALUE_FIELD = { fieldId: 'f_value', primitive: 'integer', control: 'integer' } as const;
const OVERRIDE_FIELD = {
  fieldId: 'f_override',
  primitive: 'integer',
  control: 'integer',
} as const;

const MESSAGES = { 'm.rule': { en: 'The rule failed.' } } as const;

function document(
  rule: Record<string, unknown>,
  fields: readonly Record<string, unknown>[],
): Record<string, unknown> {
  return {
    schemaId: 'gap_wording',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: MESSAGES,
    rules: [rule],
    ...(rule['kind'] === 'gate' ? { primaryGateId: rule['ruleId'] } : {}),
    ...(rule['kind'] === 'screen' ? { primaryScreenId: rule['ruleId'] } : {}),
  };
}

function gapDetailOf(document: Record<string, unknown>): string {
  const result = compile(JSON.stringify(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const [gap] = result.declaredEvidence.gaps;
  if (gap === undefined) throw new Error('the compile reported no declared gap');
  return gap.detail;
}

const CASES: readonly Case[] = [
  {
    name: 'a validate rule fires FAIL',
    rule: {
      ruleId: 'r_rule',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_value',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.rule',
      expr: 'f_value > 0',
    },
    fields: [VALUE_FIELD],
    expected: 'requires one firing and one non-firing case to publish (a validate rule fires FAIL)',
  },
  {
    name: 'a visible rule fires PASS',
    rule: {
      ruleId: 'r_rule',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      messageKey: 'm.rule',
      expr: 'f_flag',
    },
    fields: [TEXT_FIELD, FLAG_FIELD],
    expected: 'requires one firing and one non-firing case to publish (a visible rule fires PASS)',
  },
  {
    name: 'a required rule fires PASS',
    rule: {
      ruleId: 'r_rule',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      messageKey: 'm.rule',
      expr: 'f_flag',
    },
    fields: [TEXT_FIELD, FLAG_FIELD],
    expected: 'requires one firing and one non-firing case to publish (a required rule fires PASS)',
  },
  {
    name: 'an enabled rule fires PASS',
    rule: {
      ruleId: 'r_rule',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      messageKey: 'm.rule',
      expr: 'f_flag',
    },
    fields: [TEXT_FIELD, FLAG_FIELD],
    expected: 'requires one firing and one non-firing case to publish (an enabled rule fires PASS)',
  },
  {
    name: 'a compute rule fires on the value it produces',
    rule: {
      ruleId: 'r_rule',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_value',
      evaluateOn: 'client',
      expr: '1',
    },
    fields: [VALUE_FIELD],
    expected: 'requires one firing case to publish (a compute rule fires on the value it produces)',
  },
  {
    name: 'a defaultCompute rule fires on the value it produces',
    rule: {
      ruleId: 'r_rule',
      kind: 'defaultCompute',
      scope: 'field',
      fieldId: 'f_value',
      overrideFieldId: 'f_override',
      evaluateOn: 'client',
      expr: '1',
    },
    fields: [VALUE_FIELD, OVERRIDE_FIELD],
    expected:
      'requires one firing case to publish (a defaultCompute rule fires on the value it produces)',
  },
  {
    name: 'a gate rule fires FAIL',
    rule: {
      ruleId: 'r_rule',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'm.rule',
      expr: 'true',
      gate: {
        hard: true,
        items: [{ itemId: 'g_item', expr: 'present(f_name)', messageKey: 'm.rule' }],
      },
    },
    fields: [TEXT_FIELD],
    expected: 'requires one firing and one non-firing case to publish (a gate rule fires FAIL)',
  },
  {
    name: 'a screen rule fires SCREEN_FAIL or SCREEN_REFER',
    rule: {
      ruleId: 'r_rule',
      kind: 'screen',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'm.rule',
      expr: 'true',
    },
    fields: [TEXT_FIELD],
    expected:
      'requires one firing and one non-firing case to publish (a screen rule fires SCREEN_FAIL or SCREEN_REFER)',
  },
];

describe('the publish gap states the firing outcome', () => {
  it.each(CASES)('$name', ({ rule, fields = [], expected }) => {
    expect(gapDetailOf(document(rule, fields)).endsWith(expected)).toBe(true);
  });

  it('names the firing outcome a required declaration compiles to', () => {
    // `required: true` compiles to the literal `true`, so only the firing branch is reachable.
    // The gap must say that case expects `PASS`, not leave the author to guess from the table.
    const detail = gapDetailOf({
      schemaId: 'gap_declaration',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ ...TEXT_FIELD, required: true }],
      messages: {},
      rules: [],
    });
    expect(detail).toContain('requires one firing case to publish (a required rule fires PASS)');
  });
});
