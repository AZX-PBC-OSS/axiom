import { expect, test } from '@playwright/test';
import { addBlock, captureRecord, openFixture, pageTab } from './journeys.js';

/**
 * **Publish, refuse, bump, republish** — the revision story an operator reads before a release.
 *
 * The fixture is publishable as it ships: its rule carries the vector the gate re-executes. A new
 * declaration is a behaviour change, so the diff accepts the edit but refuses the edition
 * (`version_not_advanced`), and the panel's bump publishes the same draft under the next edition.
 */
test.describe('the published revision', () => {
  test('publishes, refuses an unadvanced edition, bumps, and publishes again', async ({ page }) => {
    // The lookup fixture's two rules each need both branches. Two captured records — one that
    // fires both rules and one that satisfies both — are the executed evidence the gate wants;
    // the record is the vector each rule is re-run against.
    await openFixture(page, 'Regional rate lookup');
    const publish = page.locator('[data-publish]');
    await pageTab(page, 'Preview').click();
    await page.getByLabel('Quantity', { exact: true }).fill('1');
    await page.getByLabel('Region', { exact: true }).selectOption('remote');
    await captureRecord(page);
    await pageTab(page, 'Preview').click();
    await page.getByLabel('Quantity', { exact: true }).fill('2');
    await page.getByLabel('Region', { exact: true }).selectOption('metro');
    await captureRecord(page);
    await expect(publish).toHaveAttribute('data-publish', 'ready');
    await pageTab(page, 'Publish').click();
    await page.locator('[data-publish-action]').click();
    await expect(page.locator('[data-published-edition="1"]')).toBeVisible();

    await pageTab(page, 'Questions').click();
    await addBlock(page, /^Short text/, 'Add short text', { Label: 'Reviewer note' });
    // The fixture declares English and Spanish, so the new question needs both before a strict
    // build can compare it with the published revision.
    const rail = page.locator('[data-region="rail"]');
    await rail.getByRole('tab', { name: 'Translations' }).click();
    const spanish = rail.getByLabel('Label in es', { exact: true });
    await spanish.fill('Nota del revisor');
    await spanish.press('Tab');

    await pageTab(page, 'Publish').click();
    // The revision cannot be compared with the published edition as it stands; the panel states
    // that and offers the one repair, which advances the edition and publishes the same draft.
    await expect(page.locator('[data-check="revision"]')).toHaveAttribute('data-state', 'fail');
    await expect(page.locator('[data-bump-publish="2"]')).toBeVisible();

    await page.locator('[data-bump-publish="2"]').click();
    await expect(page.locator('[data-published-edition="2"]')).toBeVisible();
    await expect(publish).toHaveAttribute('data-publish', 'ready');
  });
});
