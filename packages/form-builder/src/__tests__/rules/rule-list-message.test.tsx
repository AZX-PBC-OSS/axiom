// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RuleList } from '@azx-pbc/axiom-form-builder';
import type { ReadableRule } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

/**
 * A rule's sentence is what it checks; its message is what a respondent reads. A list that shows
 * only the message key hands an author `rule.r_quantity` and calls it a message.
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

describe('the rule list', () => {
  it('renders the host-resolved message beside the sentence', () => {
    render(
      <RuleList
        rules={[RULE]}
        context={CONTEXT}
        messages={{ 'rule.r_quantity': 'Enter at least two items.' }}
      />,
    );
    expect(screen.getByText('Enter at least two items.')).toBeDefined();
    expect(document.querySelector('[data-rule-message]')?.textContent).toBe(
      'Enter at least two items.',
    );
  });

  it('renders nothing for a message the host did not resolve', () => {
    render(<RuleList rules={[RULE]} context={CONTEXT} messages={{}} />);
    expect(document.querySelector('[data-rule-message]')).toBeNull();
  });

  it('names the remove button with the visible word it shows', () => {
    // WCAG 2.5.3: the accessible name must contain the visible label. The default also names the
    // check the button removes, so a list of buttons is not a list of identical names.
    render(<RuleList rules={[RULE]} context={CONTEXT} onRemove={() => undefined} />);
    const remove = screen.getByRole('button', { name: /remove check quantity/i });
    expect(remove.textContent).toBe('Remove');
    expect(remove.getAttribute('aria-label')).toContain(remove.textContent ?? '');
  });

  it.each([
    ['block', 'Block'],
    ['warn', 'Warning'],
    ['info', 'Info'],
  ] as const)('renders the %s severity badge beside the rule status', (severity, expected) => {
    render(<RuleList rules={[{ ...RULE, severity }]} context={CONTEXT} />);
    const badge = document.querySelector(`[data-rule-severity="${severity}"]`);
    expect(badge?.textContent).toBe(expected);
    expect(document.querySelector('[data-rule-status="not-answered"]')?.textContent).toBe(
      'Not answered',
    );
  });

  it('uses custom severity labels when supplied and omits the badge when severity is absent', () => {
    const { rerender } = render(
      <RuleList
        rules={[{ ...RULE, severity: 'warn' }]}
        context={CONTEXT}
        labels={{ severity: { block: 'Bloque', warn: 'Aviso', info: 'Nota' } }}
      />,
    );
    expect(document.querySelector('[data-rule-severity="warn"]')?.textContent).toBe('Aviso');

    rerender(<RuleList rules={[RULE]} context={CONTEXT} />);
    expect(document.querySelector('[data-rule-severity]')).toBeNull();
  });
});
