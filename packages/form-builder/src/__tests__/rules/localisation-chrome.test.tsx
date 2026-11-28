// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  RuleBuilder,
  RuleList,
  ValidationEditor,
  defaultRuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';
import type { ReadableRule, RuleTemplateDraft, ValidationDraft } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

/**
 * The chrome a host must be able to translate.
 *
 * The source disclosure and the pattern placeholder are user-visible words, so they travel through
 * the same label objects as every other control. A component that prints English here shows a
 * half-translated editor to every non-English author.
 */
afterEach(cleanup);

const RULE: ReadableRule = {
  ruleId: 'r_quantity',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_count',
  expr: 'f_count >= 2',
  messageKey: 'rule.r_quantity',
};

function formulaDraft(): RuleTemplateDraft {
  const draft = defaultRuleTemplateDraft('calculate-formula', CONTEXT);
  if (draft.template !== 'calculate-formula') throw new Error('expected a formula draft');
  return { ...draft, source: 'f_count + 1' };
}

describe('localisable editor chrome', () => {
  it('takes the builder source disclosure from the label catalogue', () => {
    render(
      <RuleBuilder
        value={formulaDraft()}
        context={CONTEXT}
        labels={{ advanced: 'Quelle' }}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText('Quelle')).toBeDefined();
    expect(screen.queryByText('Advanced')).toBeNull();
  });

  it('takes the validation source disclosure and pattern placeholder from the catalogue', () => {
    const draft: ValidationDraft = {
      fieldId: 'f_name',
      operator: 'matches_pattern',
      pattern: '',
    };
    render(
      <ValidationEditor
        value={draft}
        context={CONTEXT}
        labels={{ advanced: 'Quelle', patternPlaceholder: 'Muster' }}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText('Quelle')).toBeDefined();
    expect(screen.queryByText('Advanced')).toBeNull();
    expect(screen.getByLabelText('Pattern').getAttribute('placeholder')).toBe('Muster');
  });

  it('takes the rule list source disclosure from the label catalogue', () => {
    render(<RuleList rules={[RULE]} context={CONTEXT} labels={{ advanced: 'Quelle' }} />);
    expect(screen.getByText('Quelle')).toBeDefined();
    expect(screen.queryByText('Advanced')).toBeNull();
  });
});
