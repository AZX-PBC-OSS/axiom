import { describe, expect, it } from 'vitest';
import { ruleSentence } from '@azx-pbc/axiom-form-builder';
import type { ReadableRule } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

interface SentenceCase {
  readonly name: string;
  readonly rule: ReadableRule;
  readonly expected: string;
}

const CASES: readonly SentenceCase[] = [
  {
    name: 'required always',
    rule: { ruleId: 'r', kind: 'required', scope: 'field', fieldId: 'f_amount', expr: 'true' },
    expected: 'Require Amount',
  },
  {
    name: 'required when',
    rule: {
      ruleId: 'r',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_amount',
      expr: 'f_amount > 1.5',
    },
    expected: 'Require Amount when Amount is greater than 1.5',
  },
  {
    name: 'visible when',
    rule: {
      ruleId: 'r',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_amount',
      expr: 'f_name == "A"',
    },
    expected: 'Show Amount when Name equals "A"',
  },
  {
    name: 'hidden when',
    rule: {
      ruleId: 'r',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_amount',
      expr: 'not (f_name == "A")',
    },
    expected: 'Hide Amount when Name equals "A"',
  },
  {
    name: 'visible always',
    rule: { ruleId: 'r', kind: 'visible', scope: 'field', fieldId: 'f_amount', expr: 'true' },
    expected: 'Always show Amount',
  },
  {
    name: 'compute a total',
    rule: {
      ruleId: 'r',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      expr: 'sum(r in f_items: r.f_line_total)',
    },
    expected: 'Set Total to the total of Line total in Items',
  },
  {
    name: 'compute a count',
    rule: {
      ruleId: 'r',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_count',
      expr: 'count_where(r in f_items: r.f_qty > 0)',
    },
    expected: 'Set Quantity to the number of rows in Items where Qty is greater than 0',
  },
  {
    name: 'compute any',
    rule: {
      ruleId: 'r',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_flag',
      expr: 'any(r in f_items: r.f_ok == true)',
    },
    expected: 'Set Approved to yes when any row in Items has Ok equals true',
  },
  {
    name: 'compute all',
    rule: {
      ruleId: 'r',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_flag',
      expr: 'all(r in f_items: r.f_ok == true)',
    },
    expected: 'Set Approved to yes when every row in Items has Ok equals true',
  },
  {
    name: 'validate a comparison',
    rule: {
      ruleId: 'r',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      expr: 'f_amount > 1.5',
      messageKey: 'rule.amount',
    },
    expected: 'Check Amount is greater than 1.5',
  },
  {
    name: 'validate uniqueness',
    rule: {
      ruleId: 'r',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_items',
      expr: 'is_unique(f_items, f_code)',
      messageKey: 'rule.dup',
    },
    expected: 'No duplicate Code in Items',
  },
  {
    name: 'validate a text match',
    rule: {
      ruleId: 'r',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      expr: 'starts_with(f_name, "A")',
      messageKey: 'rule.name',
    },
    expected: 'Check Name starts with "A"',
  },
  {
    name: 'validate presence',
    rule: {
      ruleId: 'r',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      expr: 'present(f_name)',
      messageKey: 'rule.name',
    },
    expected: 'Check Name is not empty',
  },
  {
    name: 'gate with one item',
    rule: {
      ruleId: 'r',
      kind: 'gate',
      scope: 'record',
      expr: 'true',
      messageKey: 'rule.gate',
      gate: {
        hard: true,
        items: [{ itemId: 'i_1', expr: 'f_amount > 1.5', messageKey: 'rule.gate' }],
      },
    },
    expected: 'Block submission unless Amount is greater than 1.5',
  },
  {
    name: 'gate with no items',
    rule: {
      ruleId: 'r',
      kind: 'gate',
      scope: 'record',
      expr: 'true',
      messageKey: 'rule.gate',
      gate: { hard: true, items: [] },
    },
    expected: 'Block submission',
  },
  {
    name: 'gate active only inside a window',
    rule: {
      ruleId: 'r',
      kind: 'gate',
      scope: 'record',
      expr: 'true',
      messageKey: 'rule.gate',
      gate: {
        hard: false,
        items: [{ itemId: 'i_1', expr: 'f_amount > 1.5', messageKey: 'rule.gate' }],
        activeWhen: 'present(f_due)',
      },
    },
    expected: 'Block submission unless Amount is greater than 1.5 when Due is not empty',
  },
  {
    name: 'screen',
    rule: {
      ruleId: 'r',
      kind: 'screen',
      scope: 'record',
      fieldId: 'f_name',
      expr: 'f_amount > 1.5',
      messageKey: 'rule.screen',
    },
    expected: 'Show a warning on Name when Amount is greater than 1.5',
  },
  {
    name: 'an expression with an arithmetic operand is still read literally',
    rule: {
      ruleId: 'r',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      expr: 'f_count + 1 > 2',
      messageKey: 'rule.amount',
    },
    expected: 'Check f_count + 1 is greater than 2',
  },
  {
    name: 'a shape the reader does not know',
    rule: {
      ruleId: 'r',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      expr: 'f_flag',
      messageKey: 'rule.flag',
    },
    expected: 'A condition this editor cannot show',
  },
  {
    name: 'an expression that does not parse',
    rule: {
      ruleId: 'r',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      expr: 'f_flag and',
      messageKey: 'rule.flag',
    },
    expected: 'A condition this editor cannot show',
  },
];

describe('rule sentence derivation', () => {
  it.each(CASES)('$name', ({ rule, expected }) => {
    expect(ruleSentence(rule, CONTEXT)).toBe(expected);
  });
});
