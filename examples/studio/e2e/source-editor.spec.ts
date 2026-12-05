import { expect, test } from '@playwright/test';
import { openFixture, pageTab } from './journeys.js';

/**
 * The source editor in a real browser.
 *
 * The unit lane proves what the panel does with a keyboard and a document; these cases prove the
 * painted focus ring, keyboard exit, folding, line navigation and format rendering in a browser.
 */

/** Replaces the editor's whole text with a document the compiler refuses on a known line. */
async function typeBrokenSource(page: import('@playwright/test').Page): Promise<void> {
  await pageTab(page, 'Source').click();
  await page.locator('#source-text').fill(`{
  "schemaId": "broken,
  "schemaVersion": 1
}`);
  await page.getByRole('button', { name: 'Apply changes' }).click();
}

test.describe('the source editor', () => {
  test('paints the focus ring and lets a keyboard author leave with Tab', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    await pageTab(page, 'Source').click();
    await page.locator('#source-text').click();
    await expect(page.locator('.cm-editor')).toHaveCSS('outline-style', 'solid');

    await page.keyboard.press('Tab');
    await expect(page.locator('#source-text')).not.toBeFocused();
  });

  test('puts the caret on the line a refusal names', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    await typeBrokenSource(page);

    await page.getByRole('button', { name: /^Go to line \d+$/u }).click();
    await expect(page.locator('#source-text')).toBeFocused();
    await expect(page.locator('#source-text .cm-activeLine')).toHaveText('  "schemaId": "broken,');
  });

  test('folds and unfolds a document block', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    await pageTab(page, 'Source').click();
    const editor = page.locator('[data-page="source"] .cm-editor');
    await editor.getByTitle('Fold line', { exact: true }).first().click();

    const placeholder = editor.locator('.cm-foldPlaceholder');
    await expect(placeholder).toBeVisible();
    await expect(editor.locator('.cm-line').filter({ hasText: '"defaultLocale"' })).toHaveCount(0);

    await placeholder.click();
    await expect(editor.locator('.cm-line').filter({ hasText: '"defaultLocale"' })).toBeVisible();
  });

  test('shows the draft in the spelling the format control reads', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    await pageTab(page, 'Source').click();
    const firstLine = page.locator('#source-text .cm-line').first();
    await expect(firstLine).toHaveText('{');

    await page.getByLabel('Read the text as').selectOption('yaml');
    await expect(firstLine).toHaveText('defaultLocale: en');
  });
});
