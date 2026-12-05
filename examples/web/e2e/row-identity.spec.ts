import { expect, test } from '@playwright/test';
import { goToStep, openFixture, readiness, submitControl } from './journeys.js';

/**
 * **A repeating record's identity is stated, never guessed.**
 *
 * `site-visit` declares a required `f_room_name` on every measure row, so a summary that named
 * only the array would leave three indistinguishable controls to repair. The artifact's own
 * sentence is stated, on the control and in the announcement alike, and the announcement links at
 * the control of the one row whose answer is missing. A duplicate natural key is a decided
 * refusal of one write, shown beside the control that made it, not an exception that unmounts the
 * form.
 */
test.describe('row identity', () => {
  test('targets the row whose required member is missing', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await goToStep(page, 'Rooms and measures');

    const rows = page.locator('[data-records="f_measures"] [data-row]');
    await expect(rows).toHaveCount(3);
    const first = rows.first();
    const rowKey = await first.getAttribute('data-row');
    if (rowKey === null) throw new Error('the first measure row states no key');
    // The row states the identity the record holds, so a reader can tell it from its siblings.
    await expect(first).toContainText(rowKey);
    const room = first.locator('[data-binding="f_room_name"]');
    await room.locator('input').fill('');

    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    // One sentence for one requirement: the artifact's, on the control and in the announcement.
    await expect(room).toContainText('Every measure needs a room.');
    const summary = page.locator('[data-error-summary]');
    await expect(summary).toContainText('Every measure needs a room.');
    // The row, not only the array: following the announcement lands on that row's own answer, so
    // the reader repairs the row the record names rather than the first of three lookalikes.
    await summary.getByRole('link', { name: 'Every measure needs a room.' }).click();
    await expect(room.locator('input')).toBeFocused();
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
