import { expect, test } from '@playwright/test';
import { goToStep, openFixture } from './journeys.js';

/**
 * **Adding a measure row.**
 *
 * A row the reader adds is their own record, not an engine key: the group is named by the array
 * field and its ordinal, the required members are named without a `row_1` prefix, and an
 * undecided total reads as a dash rather than an empty cell or a false mismatch.
 */
test.describe('site-visit rows', () => {
  test('names an added row for the reader, not for the engine', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await goToStep(page, 'Rooms and measures');
    await page.getByRole('button', { name: 'Add row' }).click();

    const added = page.locator('[data-records="f_measures"] [data-row]').last();
    await expect(added).toContainText(/Measures 4/);
    await expect(added).not.toContainText('row_1');
    await expect(added).not.toContainText('[object Object]');

    // An undecided total is a dash, not a blank cell and not a comparison failure.
    await expect(page.locator('[data-readonly="f_total_area_sqm"]')).toHaveText('—');
    // Each member the record left unanswered is named by its own authored sentence, and none of
    // them states the engine's row key or a comparison the record cannot make yet.
    const summary = await page.locator('[data-error-summary]').innerText();
    expect(summary).not.toContain('row_1');
    for (const member of ['room', 'type', 'quantity', 'unit', 'condition']) {
      expect(summary).toContain(`needs a ${member}`);
    }
    expect(summary).not.toContain('does not match');
  });
});
