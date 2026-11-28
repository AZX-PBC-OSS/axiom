import { expect, test } from '@playwright/test';
import {
  addBlock,
  addTemplateRule,
  binding,
  card,
  inspect,
  openFixture,
  pageTab,
  restrictPage,
  ruleBuilder,
} from './journeys.js';

/**
 * The six change requests an operations manager was given, driven against the host.
 *
 * Each case is one task, start to finish: the person who was blocked can complete it. Locators
 * name the editor's own composition — the tray tile, the canvas row, the rail pane and the rule
 * builder inside the Checks page — and each control is waited on at the state it paints.
 */

test.describe('the admin tasks', () => {
  test('a photo requirement with a minimum of one', async ({ page }) => {
    await openFixture(page, 'Offline assessment');
    await addBlock(page, /^Photos/, 'Add photos', { Label: 'Site photographs' });
    await expect(card(page, 'Site photographs')).toBeVisible();

    await inspect(page, 'Site photographs');
    const fewest = page.getByLabel('Minimum entries', { exact: true });
    await fewest.fill('1');
    await fewest.press('Tab');

    await pageTab(page, 'Source').click();
    await expect(page.locator('#source-text')).toHaveValue(/"minItems":\s*1/u);
    await pageTab(page, 'Questions').click();
    await expect(card(page, 'Site photographs')).toBeVisible();
  });

  test('a label and its Spanish translation', async ({ page }) => {
    await openFixture(page, 'Regional rate lookup');
    await addBlock(page, /^Short text/, 'Add short text', { Label: 'Rate note' });
    await expect(page.locator('[data-outstanding]')).toHaveAttribute('data-outstanding-count', '1');

    await inspect(page, 'Rate note', 'Translations');
    const spanish = page.getByLabel('Label in es', { exact: true }).first();
    await spanish.fill('Nota de tarifa');
    await spanish.press('Tab');
    await expect(page.locator('[data-outstanding]')).toHaveAttribute('data-outstanding-count', '0');

    await pageTab(page, 'Preview').click();
    await page.getByRole('button', { name: 'es', exact: true }).click();
    await expect(binding(page, 'f_short_text').locator('input')).toHaveValue('');
    await expect(page.locator('[data-studio-preview="strict"]')).toContainText('Nota de tarifa');
  });

  test('a reason that appears only when the work is incomplete', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    await addBlock(page, /^Long text/, 'Add long text', { Label: 'Incomplete reason' });
    await addBlock(page, /^Yes \/ No/, 'Add yes / no', { Label: 'Work complete' });

    await addTemplateRule(page, 'show-hide', 'Explain what is incomplete.');
    const builder = ruleBuilder(page);
    await builder
      .getByRole('combobox', { name: 'Question', exact: true })
      .first()
      .selectOption('f_long_text');
    await builder.getByRole('combobox', { name: 'Show', exact: true }).selectOption('show');
    await builder
      .locator('.axb-condition')
      .getByRole('combobox', { name: 'Question', exact: true })
      .selectOption('f_yes_no');
    await builder
      .locator('.axb-condition')
      .getByRole('combobox', { name: 'Is', exact: true })
      .selectOption('equals');
    await builder.getByRole('combobox', { name: 'Value', exact: true }).selectOption('false');
    await builder.getByRole('button', { name: /^Add check$/u }).click();

    await expect(page.locator('[data-rule-list]')).toContainText('Incomplete reason');
    await pageTab(page, 'Preview').click();
    const complete = page.getByRole('checkbox', { name: 'Work complete', exact: true });
    await complete.check();
    await expect(binding(page, 'f_long_text')).toHaveCount(0);
    await complete.uncheck();
    await expect(binding(page, 'f_long_text')).toBeVisible();
  });

  test('a line-item table with two columns and a total', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-template="quote_lines"]').click();
    await addTemplateRule(page, 'calculate-total', 'The total is the sum of the line totals.');

    const builder = ruleBuilder(page);
    await builder
      .getByRole('combobox', { name: 'Question to total', exact: true })
      .selectOption('f_total');
    await builder.getByRole('combobox', { name: 'Table', exact: true }).selectOption('f_lines');
    await expect(builder.getByRole('combobox', { name: 'Column', exact: true })).toHaveValue(
      'f_line_code',
    );
    await builder
      .getByRole('combobox', { name: 'Column', exact: true })
      .selectOption('f_line_total');
    await builder.getByRole('button', { name: /^Add check$/u }).click();

    await expect(page.locator('[data-rule-list]')).toContainText('Line total');
  });

  test('unique line codes, with a message in both languages', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-template="quote_lines"]').click();

    await pageTab(page, 'Translations').click();
    await page.getByLabel('Add a language', { exact: true }).fill('es');
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    await addTemplateRule(page, 'no-duplicate', 'Each line code must be unique.');
    const builder = ruleBuilder(page);
    await builder.getByRole('combobox', { name: 'Table', exact: true }).selectOption('f_lines');
    await builder
      .getByRole('combobox', { name: 'Column', exact: true })
      .selectOption('f_line_code');
    await builder.getByRole('button', { name: /^Add check$/u }).click();

    await expect(page.locator('[data-rule-list]')).toContainText('No duplicate');
    await pageTab(page, 'Translations').click();
    await expect(page.locator('[data-missing-translations]')).toContainText('ES');
  });

  test('a page only a supervisor capability shows', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    await addBlock(page, /^Page/, 'Add page', { Title: 'Supervisor review' });
    await addBlock(page, /^Short text/, 'Add short text', { Label: 'Supervisor comment' });

    // The tray places a new question inside the selected page, so the containment is already
    // expressed by the page the author just named — no source paste is needed.
    await expect(
      page
        .locator('[data-container-row="step"]')
        .locator('..')
        .locator('[data-question-row="f_short_text"]'),
    ).toBeVisible();

    await restrictPage(page, 'supervisor', 'Supervisor review');

    await expect(page.locator('[data-inspector-note]')).toHaveCount(0);
    await expect(page.locator('[data-rule-list]')).toContainText('has_cap');
    await pageTab(page, 'Source').click();
    await expect(page.locator('#source-text')).toHaveValue(/has_cap\('supervisor'\)/u);
  });
});
