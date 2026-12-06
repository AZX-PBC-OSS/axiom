import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addBlock, addTemplateRule, binding, pageTab, ruleBuilder } from './journeys.js';

/**
 * Full rule authoring lifecycle from a blank form through severity, inline editing, and formulas.
 *
 * Covers the blank-form draft reconciliation path, warn versus block evaluation semantics in live
 * preview, editing a check's condition, severity, and message (including parser refusal recovery),
 * and building a formula calculation with the reference picker and optional override field.
 */

async function openBlank(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
  await page.locator('[data-blank]').click();
  await expect(page.locator('[data-region="questions"]')).toBeVisible();
}

test.describe('rule authoring lifecycle', () => {
  test('adds a require rule immediately after adding the first question to a blank form', async ({
    page,
  }) => {
    await openBlank(page);
    await addBlock(page, /^Short text/, { Label: 'Inspector name' });

    // Switch straight to Checks without changing template: the reconciled draft must already target
    // the newly added question so Add check is enabled immediately.
    await pageTab(page, 'Checks').click();
    const builder = ruleBuilder(page);
    const addButton = builder.getByRole('button', { name: 'Add check', exact: true });
    await expect(addButton).toBeEnabled();
    await addButton.click();

    await expect(page.locator('[data-rule-list]')).toContainText('Inspector name');
    await pageTab(page, 'Preview').click();
    await page.getByRole('button', { name: 'Test submit', exact: true }).click();
    await expect(page.locator('[data-preview-issues]')).toBeVisible();
  });

  test('distinguishes warn from block checks, supports inline editing with refusal recovery, and removes checks', async ({
    page,
  }) => {
    await openBlank(page);
    await addBlock(page, /^Whole number/, { Label: 'Item count' });

    // Author a warn-severity check: Item count >= 10.
    await addTemplateRule(page, 'check', 'Consider ordering at least 10 items.');
    const builder = ruleBuilder(page);
    await builder
      .getByRole('combobox', { name: 'Question', exact: true })
      .selectOption('f_whole_number');
    await builder
      .getByRole('combobox', { name: 'Is', exact: true })
      .selectOption('greater_or_equal');
    await builder.getByRole('textbox', { name: 'Value', exact: true }).fill('10');
    await builder.getByRole('combobox', { name: 'Severity', exact: true }).selectOption('warn');
    await builder.getByRole('button', { name: 'Add check', exact: true }).click();

    const ruleList = page.locator('[data-rule-list]');
    await expect(ruleList.locator('[data-rule-severity="warn"]')).toHaveText('Warning');

    // In Preview, value 5 triggers the warning inline but still allows Test submit to pass.
    await pageTab(page, 'Preview').click();
    const countInput = binding(page, 'f_whole_number').locator('input');
    await countInput.fill('5');
    await expect(binding(page, 'f_whole_number').locator('[data-severity="warn"]')).toContainText(
      'Consider ordering at least 10 items.',
    );
    await page.getByRole('button', { name: 'Test submit', exact: true }).click();
    await expect(page.locator('[data-preview-submit-note]')).toContainText(
      'The form can be submitted as it stands.',
    );

    // Edit the check: try an invalid expression first (expect refusal), then fix expression,
    // promote severity to block, and update the message.
    await pageTab(page, 'Checks').click();
    await ruleList
      .getByRole('button', { name: /^Edit /u })
      .first()
      .click();
    const editor = page.locator('[data-edit-rule]');
    await expect(editor).toBeVisible();

    await editor.locator('#edit-rule-condition').fill('f_whole_number >=');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toContainText('This condition is not written correctly.');

    await editor.locator('#edit-rule-condition').fill('f_whole_number >= 20');
    await editor.locator('#edit-rule-severity').selectOption('block');
    await editor.locator('#edit-rule-message').fill('At least 20 items are required.');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toHaveCount(0);

    await expect(ruleList.locator('[data-rule-severity="block"]')).toHaveText('Block');
    await expect(ruleList).toContainText('At least 20 items are required.');

    // In Preview, value 5 now blocks submission with the updated message.
    await pageTab(page, 'Preview').click();
    await page.getByRole('button', { name: 'Test submit', exact: true }).click();
    await expect(page.locator('[data-preview-issues]')).toContainText(
      'At least 20 items are required.',
    );

    // Remove the check and verify it disappears from the list and stops blocking preview.
    await pageTab(page, 'Checks').click();
    await ruleList
      .getByRole('button', { name: /^Remove /u })
      .first()
      .click();
    await expect(ruleList.locator('[data-rule]')).toHaveCount(0);

    await pageTab(page, 'Preview').click();
    await expect(page.locator('[data-preview-ready="true"]')).toBeVisible();
  });

  test('authors a formula calculation with ReferencePicker and override field and previews live calculation', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    await page.locator('[data-template="quote_lines"]').click();
    await expect(page.locator('[data-region="questions"]')).toBeVisible();

    // Add a numeric fee question and a yes/no override toggle so the formula can target and
    // optionally override a calculation on the quote_lines template.
    await addBlock(page, /^Whole number/, { Label: 'Handling fee' });
    await addBlock(page, /^Whole number/, { Label: 'Final quote' });
    await addBlock(page, /^Yes \/ No/, { Label: 'Manual override' });

    await addTemplateRule(page, 'calculate-formula');
    const builder = ruleBuilder(page);
    await builder
      .getByRole('combobox', { name: 'Question', exact: true })
      .selectOption('f_whole_number_2');

    // Insert a question reference through ReferencePicker and finish the formula.
    const picker = builder.getByRole('combobox', { name: 'Insert a question', exact: true });
    await picker.fill('Handling fee');
    await builder
      .getByRole('listbox')
      .getByRole('option', { name: /Handling fee/u })
      .click();

    const formula = builder.getByLabel('Formula', { exact: true });
    const inserted = await formula.inputValue();
    expect(inserted).toMatch(/^\$F\d+$|^f_whole_number$/u);
    await formula.fill(`${inserted} + 25`);

    await builder
      .getByRole('combobox', { name: 'Override question (optional)', exact: true })
      .selectOption('f_yes_no');

    await builder.getByRole('button', { name: 'Add check', exact: true }).click();
    await expect(page.locator('[data-rule-list]')).toContainText('Final quote');

    // Preview computes Final quote = Handling fee + 25 live.
    await pageTab(page, 'Preview').click();
    await binding(page, 'f_whole_number').locator('input').fill('10');
    await expect(binding(page, 'f_whole_number_2').locator('input')).toHaveValue('35');
  });
});
