import { expect, test } from '@playwright/test';
import type { ElementHandle, Locator, Page } from '@playwright/test';
import {
  enterFixture,
  goToStep,
  openFixture,
  readiness,
  rowKeys,
  saveDraft,
  submitControl,
} from './journeys.js';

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

/** The element a locator resolves is the same DOM node the handle was taken from. */
async function expectSameNode(locator: Locator, handle: ElementHandle | null): Promise<void> {
  expect(await locator.evaluate((node, previous) => node === previous, handle)).toBe(true);
}

/** The committed keys one row holds after each keystroke of a word typed a character at a time. */
function typedKeys(word: string): readonly string[] {
  return word.split('').map((_, index) => word.slice(0, index + 1));
}

/**
 * Typing a natural key in the real browser is an edit inside the row, not a replacement of it.
 *
 * Every keystroke commits a new row key, and the row's siblings and the controls inside it bind
 * under that key. Driving a real Chromium keyboard (rather than one complete `fill`) is what
 * proves the assembled stack — engine, session, React bindings, DOM adapter and the served
 * application — keeps the row and the caret mounted across each intermediate key, and that what
 * the host stores is the whole word rather than the prefix before focus fell off.
 */
test.describe('typing a natural key in place', () => {
  async function openMeasures(page: Page): Promise<void> {
    await openFixture(page, 'home-inspection');
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');
  }

  test('keeps the row and its caret across every keystroke of a replaced key', async ({ page }) => {
    await openMeasures(page);

    const measures = page.locator('[data-records="f_measures"] [data-row]');
    await expect(measures.first()).toHaveAttribute('data-row', 'kitchen');
    const row = measures.first();
    const rowHandle = await row.elementHandle();
    const entry = row.locator('[data-binding="f_measure_label"] input');
    const entryHandle = await entry.elementHandle();

    await entry.click();
    await entry.selectText();
    for (const key of typedKeys('lounge')) {
      await page.keyboard.press(key.slice(-1));
      // One row states the key the browser just committed, and it is the same element.
      const renamed = page.locator(`[data-records="f_measures"] [data-row="${key}"]`);
      await expect(renamed).toHaveCount(1);
      await expectSameNode(renamed, rowHandle);
      const focused = renamed.locator('[data-binding="f_measure_label"] input');
      await expect(focused).toBeFocused();
      await expectSameNode(focused, entryHandle);
    }

    expect(await rowKeys(page, 'f_measures')).toEqual(['lounge', 'garage']);

    // What the host stores is the whole committed key: a reload has no session left to hide a
    // truncated one behind.
    await saveDraft(page);
    await page.reload();
    await enterFixture(page, 'home-inspection');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');
    expect(await rowKeys(page, 'f_measures')).toEqual(['lounge', 'garage']);
  });

  test('keeps a row the reader appended and types its own key', async ({ page }) => {
    await openMeasures(page);

    const measures = page.locator('[data-records="f_measures"] [data-row]');
    await expect(measures).toHaveCount(2);
    await page
      .locator('[data-records="f_measures"]')
      .getByRole('button', { name: 'Add row' })
      .click();
    await expect(measures).toHaveCount(3);

    // The added row carries the placeholder key the adapter minted, and focus moved into it.
    const added = page.locator('[data-records="f_measures"] [data-row="row_1"]');
    await expect(added).toHaveCount(1);
    const rowHandle = await added.elementHandle();
    const entry = added.locator('[data-binding="f_measure_label"] input');
    const entryHandle = await entry.elementHandle();
    await expect(entry).toBeFocused();
    await entry.selectText();

    for (const key of typedKeys('loft')) {
      await page.keyboard.press(key.slice(-1));
      const renamed = page.locator(`[data-records="f_measures"] [data-row="${key}"]`);
      await expect(renamed).toHaveCount(1);
      await expectSameNode(renamed, rowHandle);
      const focused = renamed.locator('[data-binding="f_measure_label"] input');
      await expect(focused).toBeFocused();
      await expectSameNode(focused, entryHandle);
    }

    expect(await rowKeys(page, 'f_measures')).toEqual(['kitchen', 'garage', 'loft']);

    // The appended row's complete key is host state too, not only a painted attribute.
    await saveDraft(page);
    await page.reload();
    await enterFixture(page, 'home-inspection');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');
    expect(await rowKeys(page, 'f_measures')).toEqual(['kitchen', 'garage', 'loft']);
  });
});
