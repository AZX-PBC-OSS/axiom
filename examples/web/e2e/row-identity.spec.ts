import { expect, test } from '@playwright/test';
import { goToStep, openFixture, readiness, submitControl } from './journeys.js';

/**
 * **A repeating record's identity is stated, never guessed.**
 *
 * `site-visit` declares a required `f_room_name` on every measure row, so a summary that
 * named only the array would leave three indistinguishable controls to repair. The host's
 * sentence names the row key the record itself holds. A duplicate natural key is a decided
 * refusal of one write — shown beside the control that made it — not an exception that unmounts
 * the form.
 */
test.describe('row identity', () => {
  test('names the row whose required member is missing', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await goToStep(page, 'Rooms and measures');

    const rows = page.locator('[data-records="f_measures"] [data-row]');
    await expect(rows).toHaveCount(3);
    const first = rows.first();
    const rowKey = await first.getAttribute('data-row');
    if (rowKey === null) throw new Error('the first measure row states no key');

    await first.locator('[data-binding="f_room_name"] input').fill('');

    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    // The row, not only the array: the sentence carries the key the record holds.
    await expect(page.locator('[data-error-summary]')).toContainText(
      `Room in ${rowKey} is required`,
    );
    await expect(submitControl(page)).toBeDisabled();
  });

  test('shows a duplicate natural key as data, not a crash', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await goToStep(page, 'Rooms and measures');

    const rows = page.locator('[data-records="f_measures"] [data-row]');
    await expect(rows).toHaveCount(3);
    const firstKey = await rows.first().getAttribute('data-row');
    if (firstKey === null) throw new Error('the first measure row states no key');

    // Give the second row the first row's identity. The engine refuses the write; the control
    // states the refusal rather than throwing it out of the event handler.
    await rows.nth(1).locator('[data-binding="f_measure_label"] input').fill(firstKey);

    const duplicate = rows.nth(1);
    await expect(duplicate.locator('[data-binding="f_measure_label"]')).toContainText(
      `another row already uses ${firstKey}. Pick a different one.`,
    );
    // The page is still the page: the other rows, the readiness state and the record remain.
    await expect(rows).toHaveCount(3);
    await expect(readiness(page)).toBeVisible();
    await expect(page.locator('[data-render-tree]')).toHaveCount(1);
  });
});
