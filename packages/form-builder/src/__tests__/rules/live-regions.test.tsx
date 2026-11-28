// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RuleBuilder, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type { RuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

afterEach(cleanup);

/**
 * One result, announced once.
 *
 * The check template mounts the validation editor inside the builder. Both used to carry a polite
 * live region, so a screen reader heard the same block twice per character typed.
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
});
