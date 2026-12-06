// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConditionEditor,
  DEFAULT_CONDITION_EDITOR_LABELS,
  DEFAULT_REFERENCE_PICKER_LABELS,
  DEFAULT_RULE_BUILDER_LABELS,
  DEFAULT_RULE_LIST_LABELS,
  DEFAULT_RULE_MESSAGE_LABELS,
  DEFAULT_VALIDATION_EDITOR_LABELS,
  ReferencePicker,
  RuleBuilder,
  RuleList,
  RuleMessageEditor,
  ValidationEditor,
  defaultRuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';
import type { ConditionDraft, MessageCatalogue } from '@azx-pbc/axiom-form-builder';
import { CONTEXT, FIELDS } from './fixtures.js';

/**
 * The default label catalogues a host starts from.
 *
 * Each component falls back to the catalogue this package exports, and a host spreads one and
 * overrides the keys it translates. These cases keep the two ends together: the chrome a surface
 * renders is the catalogue it publishes, so a host's defaults and the words on screen cannot
 * drift apart.
 */
afterEach(cleanup);

const PREDICATE: ConditionDraft = {
  kind: 'predicate',
  predicate: { fieldId: 'f_count', operator: 'equals', operand: { kind: 'value', text: '2' } },
};

const CATALOGUE: MessageCatalogue = {
  locales: ['en'],
  defaultLocale: 'en',
  messages: { 'rule.r_count': { en: 'At least two.' } },
};

describe('the exported default label catalogues', () => {
  it('RuleBuilder renders its exported default catalogue', () => {
    render(
      <RuleBuilder
        value={defaultRuleTemplateDraft('check', CONTEXT)}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText(DEFAULT_RULE_BUILDER_LABELS.template)).toBeDefined();
  });

  it('RuleList renders its exported default catalogue', () => {
    render(<RuleList rules={[]} context={CONTEXT} />);
    expect(screen.getByText(DEFAULT_RULE_LIST_LABELS.empty)).toBeDefined();
  });

  it('ConditionEditor renders its exported default catalogue', () => {
    render(<ConditionEditor value={PREDICATE} context={CONTEXT} onChange={() => undefined} />);
    expect(
      screen.getByRole('group', { name: DEFAULT_CONDITION_EDITOR_LABELS.condition }),
    ).toBeDefined();
  });

  it('ValidationEditor renders its exported default catalogue', () => {
    render(
      <ValidationEditor
        value={{ fieldId: 'f_count', operator: 'equals', operand: { kind: 'value', text: '2' } }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByLabelText(DEFAULT_VALIDATION_EDITOR_LABELS.field)).toBeDefined();
  });

  it('RuleMessageEditor renders its exported default catalogue', () => {
    render(
      <RuleMessageEditor
        messageKey="rule.r_count"
        catalogue={CATALOGUE}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole('heading', { name: DEFAULT_RULE_MESSAGE_LABELS.title })).toBeDefined();
  });

  it('ReferencePicker renders its exported default catalogue', () => {
    render(<ReferencePicker fields={FIELDS} onPick={() => undefined} />);
    expect(
      screen.getByRole('combobox', { name: DEFAULT_REFERENCE_PICKER_LABELS.label }),
    ).toBeDefined();
  });
});
