import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { downloadSource, openFixture, pageTab, sourceText, writeSource } from './journeys.js';

/**
 * The source editor in a real browser.
 *
 * The unit lane proves what the panel does with a document; these cases prove the painted
 * spelling, the conversion between the two spellings, the buffer the author reads, and the
 * clipboard and file the actions hand over. Every assertion is on state the application paints.
 */

/** Leaves the panel on the tab that holds the source editor. */
async function openSource(page: Page): Promise<void> {
  await openFixture(page, 'Time-window booking');
  await pageTab(page, 'Source').click();
}

/** Replaces the editor's whole text with a document the compiler refuses on a known line. */
async function typeBrokenSource(page: Page): Promise<void> {
  await pageTab(page, 'Source').click();
  await page.locator('#source-text').fill(`{
  "schemaId": "broken,
  "schemaVersion": 1
}`);
  await page.getByRole('button', { name: 'Apply changes' }).click();
}

test.describe('the source editor', () => {
  test('paints the focus ring and lets a keyboard author leave with Tab', async ({ page }) => {
    await openSource(page);
    await page.locator('#source-text').click();
    await expect(page.locator('.cm-editor')).toHaveCSS('outline-style', 'solid');

    await page.keyboard.press('Tab');
    await expect(page.locator('#source-text')).not.toBeFocused();
  });

  test('shows the draft as pretty-printed JSON with one member per line', async ({ page }) => {
    await openSource(page);
    const firstLine = page.locator('#source-text .cm-line').first();
    await expect(firstLine).toHaveText('{');
    await expect(page.locator('#source-text .cm-line').nth(1)).toHaveText(
      '  "defaultLocale": "en",',
    );

    // The file hands over the same spelling: two-space indentation, a closing newline, and one
    // member per line rather than the canonical single-line bytes identity is taken over.
    const saved = await downloadSource(page);
    expect(saved.fileName).toBe('time_window_booking.json');
    expect(saved.text.startsWith('{\n  "defaultLocale": "en",\n')).toBe(true);
    expect(saved.text.endsWith('\n}\n')).toBe(true);
    expect(saved.text).not.toContain('{"defaultLocale"');
  });

  test('applies edited YAML and keeps the text in YAML', async ({ page }) => {
    await openSource(page);
    await page.getByLabel('Read the text as').selectOption('yaml');
    const firstLine = page.locator('#source-text .cm-line').first();
    await expect(firstLine).toHaveText('defaultLocale: en');

    const yaml = await sourceText(page);
    expect(yaml).toContain('People attending');
    await writeSource(page, yaml.replace('People attending', 'Guests attending'));
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await expect(page.locator('[data-source-status="applied"]')).toBeVisible();

    // Applying re-spells the draft in the format being read instead of snapping back to JSON.
    await expect(firstLine).toHaveText('defaultLocale: en');
    await expect(page.locator('#source-text .cm-line').filter({ hasText: '{' })).toHaveCount(0);

    // The edit reached the draft: the question the author renamed is the one the canvas lists.
    await pageTab(page, 'Questions').click();
    await expect(page.locator('[data-question-row="f_attendees"]')).toContainText(
      'Guests attending',
    );
  });

  test('formats the text being read back to its canonical presentation', async ({ page }) => {
    await openSource(page);
    const pretty = await downloadSource(page);
    const value: unknown = JSON.parse(pretty.text);
    await page.locator('#source-text').fill(JSON.stringify(value));
    // The compact spelling is one line of text, which is what makes the edited status visible.
    await expect(page.locator('#source-text .cm-line').first()).toContainText('{"defaultLocale"');
    await expect(page.locator('[data-source-status="edited"]')).toBeVisible();

    await page.getByRole('button', { name: 'Format', exact: true }).click();
    await expect(page.locator('#source-text .cm-line').first()).toHaveText('{');
    await expect(page.locator('#source-text .cm-line').nth(1)).toHaveText(
      '  "defaultLocale": "en",',
    );
    // Formatting the applied draft leaves nothing unapplied, and the panel says so.
    await expect(page.locator('[data-source-status="idle"]')).toBeVisible();
    expect((await downloadSource(page)).text).toBe(pretty.text);
  });

  test('copies and downloads exactly the text on screen', async ({ page }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await openSource(page);
    await page.getByLabel('Read the text as').selectOption('yaml');
    const saved = await downloadSource(page);
    expect(saved.fileName).toBe('time_window_booking.yaml');

    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.locator('[data-source-status="copied"]')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(saved.text);

    // The actions hand over the buffer, not the last applied draft: an edit the author has not
    // applied is still what they are looking at.
    const edited = saved.text.replace('People attending', 'Guests attending');
    await page.locator('#source-text').fill(edited);
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.locator('[data-source-status="copied"]')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(edited);
    expect(await sourceText(page)).toBe(edited);
  });

  test('puts the caret on the line a refusal names', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    await typeBrokenSource(page);

    await page.getByRole('button', { name: /^Go to line \d+$/u }).click();
    await expect(page.locator('#source-text')).toBeFocused();
    await expect(page.locator('#source-text .cm-activeLine')).toHaveText('  "schemaId": "broken,');
  });

  test('folds and unfolds a document block', async ({ page }) => {
    await openSource(page);
    const editor = page.locator('[data-page="source"] .cm-editor');
    await editor.getByTitle('Fold line', { exact: true }).first().click();

    const placeholder = editor.locator('.cm-foldPlaceholder');
    await expect(placeholder).toBeVisible();
    await expect(editor.locator('.cm-line').filter({ hasText: '"defaultLocale"' })).toHaveCount(0);

    await placeholder.click();
    await expect(editor.locator('.cm-line').filter({ hasText: '"defaultLocale"' })).toBeVisible();
  });
});
