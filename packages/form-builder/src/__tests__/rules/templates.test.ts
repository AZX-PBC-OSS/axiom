import { describe, expect, it } from 'vitest';
import {
  ruleTemplateMessageRequirement,
  ruleTemplateNeedsMessage,
} from '@azx-pbc/axiom-form-builder';
import type {
  RuleMessageRequirement,
  RuleTemplateDraft,
  RuleTemplateId,
} from '@azx-pbc/axiom-form-builder';
import type { ValidationDraft } from '@azx-pbc/axiom-form-builder';
import type { ConditionDraft } from '../../rules/types.js';
import { ruleBuilderBuild } from '../../rules/templates.js';
import { CONTEXT } from './fixtures.js';

function predicate(draft: ValidationDraft): ConditionDraft {
  return { kind: 'predicate', predicate: draft };
}

function build(draft: RuleTemplateDraft) {
  return ruleBuilderBuild(draft, CONTEXT);
}

describe('rule templates', () => {
  it.each([
    ['check', 'required'],
    ['no-duplicate', 'required'],
    ['block-submission', 'required'],
    ['choose-from-table', 'required'],
    ['require', 'optional'],
    ['show-hide', 'optional'],
    ['calculate-total', 'none'],
    ['calculate-count', 'none'],
    ['calculate-any', 'none'],
    ['calculate-all', 'none'],
    ['calculate-formula', 'none'],
  ] as const)('classifies %s as %s', (template, requirement) => {
    // A host with its own message control asks this to decide whether an empty message blocks the
    // commit and whether a written one must reach the emitted rule.
    const expected: RuleMessageRequirement = requirement;
    expect(ruleTemplateMessageRequirement(template)).toBe(expected);
  });

  it('states which templates cannot build without a message', () => {
    // A host that edits the message in its own control asks this to know whether the draft it
    // builds must carry the key, rather than duplicating the list and drifting from the builder.
    const needsMessage: readonly RuleTemplateId[] = [
      'check',
      'no-duplicate',
      'block-submission',
      'choose-from-table',
    ];
    for (const template of needsMessage) expect(ruleTemplateNeedsMessage(template)).toBe(true);
    for (const template of ['require', 'show-hide', 'calculate-total'] as const) {
      expect(ruleTemplateNeedsMessage(template)).toBe(false);
    }
  });

  it('Require a field always', () => {
    const result = build({ template: 'require', fieldId: 'f_amount' });
    expect(result.ready).toBe(true);
    expect(result.rule?.kind).toBe('required');
    expect(result.rule?.expr).toBe('true');
  });

  it('Require a field when a condition holds', () => {
    const result = build({
      template: 'require',
      fieldId: 'f_amount',
      condition: predicate({
        fieldId: 'f_amount',
        operator: 'greater_than',
        operand: { kind: 'value', text: '1.5' },
      }),
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('f_amount > decimal "1.5"');
  });

  it('Show a field when a condition holds', () => {
    const result = build({
      template: 'show-hide',
      mode: 'show',
      target: { kind: 'field', fieldId: 'f_amount' },
      condition: predicate({
        fieldId: 'f_name',
        operator: 'equals',
        operand: { kind: 'value', text: 'A' },
      }),
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.kind).toBe('visible');
    expect(result.rule?.scope).toBe('field');
    expect(result.rule?.expr).toBe('f_name == "A"');
  });

  it('Hide a section when a condition holds', () => {
    const result = build({
      template: 'show-hide',
      mode: 'hide',
      target: { kind: 'section', sectionId: 's_money' },
      condition: predicate({
        fieldId: 'f_name',
        operator: 'equals',
        operand: { kind: 'value', text: 'A' },
      }),
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.scope).toBe('record');
    expect(result.rule?.fieldIds).toEqual(['f_amount', 'f_count']);
    expect(result.rule?.expr).toBe('not (f_name == "A")');
  });

  it('Calculate a total of a column across a table', () => {
    const result = build({
      template: 'calculate-total',
      fieldId: 'f_total',
      tableFieldId: 'f_items',
      columnFieldId: 'f_line_total',
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('sum(r in f_items: r.f_line_total)');
  });

  it('Count how many rows match a condition', () => {
    const result = build({
      template: 'calculate-count',
      fieldId: 'f_count',
      tableFieldId: 'f_items',
      condition: predicate({
        fieldId: 'f_qty',
        operator: 'greater_than',
        operand: { kind: 'value', text: '0' },
      }),
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('count_where(r in f_items: r.f_qty > 0)');
  });

  it('Any row matches a condition', () => {
    const result = build({
      template: 'calculate-any',
      fieldId: 'f_flag',
      tableFieldId: 'f_items',
      condition: predicate({
        fieldId: 'f_ok',
        operator: 'equals',
        operand: { kind: 'value', text: 'true' },
      }),
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('any(r in f_items: r.f_ok == true)');
  });

  it('Every row matches a condition', () => {
    const result = build({
      template: 'calculate-all',
      fieldId: 'f_flag',
      tableFieldId: 'f_items',
      condition: predicate({
        fieldId: 'f_ok',
        operator: 'equals',
        operand: { kind: 'value', text: 'true' },
      }),
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('all(r in f_items: r.f_ok == true)');
  });

  it('Calculate from a formula', () => {
    const result = build({
      template: 'calculate-formula',
      fieldId: 'f_count',
      source: 'f_count + 1',
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('f_count + 1');
  });

  it('Check a value with a message', () => {
    const result = build({
      template: 'check',
      validation: {
        fieldId: 'f_name',
        operator: 'equals',
        operand: { kind: 'value', text: 'A' },
      },
      messageKey: 'rule.name',
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.kind).toBe('validate');
    expect(result.rule?.messageKey).toBe('rule.name');
    expect(result.rule?.expr).toBe('f_name == "A"');
  });

  it('No duplicate column in a table', () => {
    const result = build({
      template: 'no-duplicate',
      tableFieldId: 'f_items',
      columnFieldId: 'f_code',
      messageKey: 'rule.dup',
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('is_unique(f_items, f_code)');
  });

  it('Allow submission only when a condition holds', () => {
    const result = build({
      template: 'block-submission',
      condition: predicate({
        fieldId: 'f_amount',
        operator: 'greater_than',
        operand: { kind: 'value', text: '1.5' },
      }),
      hard: true,
      messageKey: 'rule.gate',
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.kind).toBe('gate');
    expect(result.rule?.expr).toBe('true');
    expect(result.rule?.gate?.items[0]?.expr).toBe('f_amount > decimal "1.5"');
  });

  it('Choose a value from a decision table', () => {
    const result = build({
      template: 'choose-from-table',
      fieldId: 'f_count',
      tableId: 't_rates',
      keyFieldIds: ['f_count'],
      messageKey: 'rule.choose',
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe('decide_keys(t_rates, [f_count], context.record_date) != null');
  });

  it('Choose one output column from a decision table', () => {
    const result = build({
      template: 'choose-from-table',
      fieldId: 'f_count',
      tableId: 't_rates',
      keyFieldIds: ['f_count'],
      outputColumnId: 'f_rate',
      messageKey: 'rule.choose',
    });
    expect(result.ready).toBe(true);
    expect(result.rule?.expr).toBe(
      'decide_keys(t_rates, [f_count], context.record_date).f_rate != null',
    );
  });

  it('reports a missing message key without losing the expression', () => {
    const result = build({
      template: 'check',
      validation: {
        fieldId: 'f_name',
        operator: 'equals',
        operand: { kind: 'value', text: 'A' },
      },
    });
    expect(result.ready).toBe(false);
    expect(result.source).toBe('f_name == "A"');
    expect(result.problems.map((problem) => problem.code)).toContain('missing-message-key');
  });

  it('omits the message key from an optional template that carries none', () => {
    const result = build({ template: 'require', fieldId: 'f_amount' });
    expect(result.ready).toBe(true);
    expect(result.rule?.messageKey).toBeUndefined();
  });

  it('keeps a message key an optional template carries', () => {
    const result = build({ template: 'require', fieldId: 'f_amount', messageKey: 'rule.required' });
    expect(result.ready).toBe(true);
    expect(result.rule?.messageKey).toBe('rule.required');
  });
});
