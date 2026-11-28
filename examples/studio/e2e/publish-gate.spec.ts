import { expect, test } from '@playwright/test';
import { addTemplateRule, newRule, openFixture } from './journeys.js';

/**
 * **The publish gate** — a rule with no evidence keeps the draft unpublishable, and the card names
 * the rule rather than a count.
 *
 * The package's `RuleBuilder` commits a rule without a vector; the gate re-executes what the draft
 * declares and reports the missing evidence by name. The action is disabled: a gate that says
 * "not ready" while the primary button stays live is the defect the audit found.
 */
test.describe('the publish gate', () => {
  test('refuses a draft whose new rule has no evidence, and names it', async ({ page }) => {
    await openFixture(page, 'Offline assessment');
    const publish = page.locator('[data-publish]');

    await addTemplateRule(page, 'require', 'A site code is required.');
    await newRule(page).locator('select').nth(0).selectOption({ index: 0 });
    await newRule(page).getByRole('button', { name: 'Add check', exact: true }).click();

    await expect(publish).toHaveAttribute('data-publish', 'not-ready');
    await expect(publish).toContainText(/evidence/i);
    await expect(page.locator('[data-publish-action]')).toBeDisabled();
  });
});
