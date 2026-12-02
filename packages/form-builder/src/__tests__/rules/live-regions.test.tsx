// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RuleBuilder, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type { RuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

afterEach(cleanup);

/**
 * One result, announced once.
 *
 * The check template mounts the validation editor inside the builder. Both used to carry a polite
 * live region, so a screen reader heard the same block twice per character typed. The builder's
 * verdict lives in the footer, beside the commit button it explains, and a host without a commit
 * handler still gets it.
 */
describe('the live region a rule surface mounts', () => {
  it('is the only one in the check template', () => {
    const draft: RuleTemplateDraft = {
      ...defaultRuleTemplateDraft('check', CONTEXT),
      messageKey: 'rule.r_name',
    };
    render(<RuleBuilder value={draft} context={CONTEXT} onChange={() => undefined} />);
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it('lives in the builder footer beside the commit button', () => {
    const draft: RuleTemplateDraft = {
      ...defaultRuleTemplateDraft('check', CONTEXT),
      messageKey: 'rule.r_name',
    };
    render(
      <RuleBuilder
        value={draft}
        context={CONTEXT}
        onChange={() => undefined}
        onCommit={() => undefined}
      />,
    );
    const region = screen.getByRole('status');
    const footer = document.querySelector('.axb-rule-builder__footer');
    expect(footer).not.toBeNull();
    expect(footer?.contains(region)).toBe(true);
    expect(footer?.textContent).toContain('Add check');
    expect(region.getAttribute('aria-live')).toBe('polite');
  });

  it('renders the footer and its verdict even without a commit handler', () => {
    const draft = defaultRuleTemplateDraft('calculate-formula', CONTEXT);
    render(<RuleBuilder value={draft} context={CONTEXT} onChange={() => undefined} />);
    const footer = document.querySelector('.axb-rule-builder__footer');
    expect(footer).not.toBeNull();
    expect(footer?.querySelector('[role="status"]')?.textContent).toBe('Not ready yet.');
    // The per-keystroke problem and diagnostic lists are never assertive live regions.
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});
