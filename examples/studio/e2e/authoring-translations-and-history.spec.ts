import { expect, test } from '@playwright/test';
import {
  addBlock,
  addTemplateRule,
  historyButton,
  openFixture,
  pageTab,
  redo,
  ruleBuilder,
  sourceText,
  undo,
  writeSource,
} from './journeys.js';

/**
 * End-to-end translations workflow and cross-panel undo/redo history.
 *
 * Covers atomic Copy English (reverted in a single Undo), cognate entry on a missing row, live
 * preview updates in the target locale, reviewing and fixing typos in already-translated rows
 * without duplicating copied rows, removing a non-default locale, and Undo/Redo spanning rule
 * edits, machine-text debt, and YAML Source applies.
 */

test.describe('translations workflow and cross-panel history', () => {
  test('copies English atomically, translates cognates, reviews translated rows and removes a locale', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    await page.locator('[data-blank]').click();
    await expect(page.locator('[data-region="questions"]')).toBeVisible();

    await addBlock(page, /^Short text/, { Label: 'Total' });
    await addBlock(page, /^Short text/, { Label: 'City' });

    await pageTab(page, 'Translations').click();
    await page.getByLabel('Add a language', { exact: true }).fill('es');
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    const work = page.locator('[data-missing-translations]');
    await expect(page.locator('[data-language="es"]')).toHaveText('ES');
    await expect(work).toHaveAttribute('data-missing-count', '2');

    // Atomic Copy from default copies both missing rows in a single undo step.
    await page.locator('[data-copy-default]').click();
    await expect(work).toHaveAttribute('data-copied-count', '2');
    await expect(work).toHaveAttribute('data-missing-count', '0');

    // One Undo reverts both copied rows together back to missing.
    await undo(page);
    await expect(work).toHaveAttribute('data-copied-count', '0');
    await expect(work).toHaveAttribute('data-missing-count', '2');

    // Translate "Total" as the Spanish cognate "Total" directly on a missing row.
    const totalRow = page.locator(
      '[data-translation-row][data-translation-state="missing"][data-message-key="field.f_short_text"]',
    );
    const totalInput = totalRow.locator('input');
    await totalInput.fill('Total');
    await totalInput.press('Enter');
    await expect(work).toHaveAttribute('data-missing-count', '1');

    // Copy the remaining missing row and verify unwaived copied rows stay out of "Review translated sentences".
    await page.locator('[data-copy-default]').click();
    await expect(work).toHaveAttribute('data-copied-count', '1');
    await expect(work).toHaveAttribute('data-missing-count', '0');

    await page.locator('[data-toggle-translated]').click();
    const translatedList = page.locator('[data-translated-list]');
    await expect(translatedList.locator('[data-translation-row]')).toHaveCount(1);
    await expect(translatedList.locator('[data-message-key="field.f_short_text_2"]')).toHaveCount(
      0,
    );

    // Replace the copied row with a real translation.
    const copiedRow = page.locator(
      '[data-translation-row][data-translation-state="copied"][data-message-key="field.f_short_text_2"]',
    );
    const copiedInput = copiedRow.locator('input');
    await copiedInput.fill('Ciudadd');
    await copiedInput.press('Enter');
    await expect(work).toHaveAttribute('data-copied-count', '0');
    await expect(work).toHaveAttribute('data-missing-count', '0');

    // Preview shows the Spanish labels immediately.
    await pageTab(page, 'Preview').click();
    await page
      .getByRole('navigation', { name: 'Language', exact: true })
      .getByRole('button', { name: 'es', exact: true })
      .click();
    await expect(page.locator('[data-studio-preview="live"]')).toContainText('Ciudadd');

    // Switch back to English chrome so we can verify the translated-row typo fix flow cleanly.
    await page
      .getByRole('navigation', { name: 'Idioma', exact: true })
      .getByRole('button', { name: 'en', exact: true })
      .click();

    await pageTab(page, 'Translations').click();
    const reviewRow = page.locator(
      '[data-translated-list] [data-message-key="field.f_short_text_2"] input',
    );
    await expect(reviewRow).toBeVisible();
    await reviewRow.fill('Ciudad');
    await reviewRow.press('Enter');
    await expect(reviewRow).toHaveValue('Ciudad');

    // Preview reflects the corrected Spanish label.
    await pageTab(page, 'Preview').click();
    await page
      .getByRole('navigation', { name: 'Language', exact: true })
      .getByRole('button', { name: 'es', exact: true })
      .click();
    await expect(page.locator('[data-studio-preview="live"]')).toContainText('Ciudad');
    await page
      .getByRole('navigation', { name: 'Idioma', exact: true })
      .getByRole('button', { name: 'en', exact: true })
      .click();

    // Remove the non-default locale.
    await pageTab(page, 'Translations').click();
    await page.locator('[data-remove-language="es"]').click();
    await expect(page.locator('[data-language="es"]')).toHaveCount(0);
  });

  test('undoes and redoes across rule edits, machine-text translations and Source YAML applies', async ({
    page,
  }) => {
    await openFixture(page, 'Regional rate lookup');

    // Step 1: Add a question (creates 1 missing Spanish translation) and copy English.
    await addBlock(page, /^Short text/, { Label: 'Audit tag' });
    await pageTab(page, 'Translations').click();
    const work = page.locator('[data-missing-translations]');
    await expect(work).toHaveAttribute('data-missing-count', '1');
    await page.locator('[data-copy-default]').click();
    await expect(work).toHaveAttribute('data-copied-count', '1');

    // Step 2: Translate the copied row to clear machine-text debt.
    const copiedInput = page
      .locator('[data-translation-row][data-translation-state="copied"] input')
      .first();
    await copiedInput.fill('Etiqueta de auditoría');
    await copiedInput.press('Enter');
    await expect(work).toHaveAttribute('data-copied-count', '0');

    // Step 3: Add a rule.
    await addTemplateRule(page, 'require');
    const builder = ruleBuilder(page);
    await builder
      .getByRole('combobox', { name: 'Question', exact: true })
      .selectOption('f_short_text');
    await builder.getByRole('button', { name: 'Add check', exact: true }).click();
    await expect(page.locator('[data-rule-list]')).toContainText('Audit tag');

    // Step 4: Switch Source to YAML, edit the Spanish label, and Apply changes.
    await pageTab(page, 'Source').click();
    await page.locator('#source-format').selectOption('yaml');
    const yamlBefore = await sourceText(page);
    expect(yamlBefore).toContain('Etiqueta de auditoría');
    await writeSource(page, yamlBefore.replace('Etiqueta de auditoría', 'Código de auditoría'));
    await page.getByRole('button', { name: 'Apply changes', exact: true }).click();
    await expect(page.locator('[data-source-status="applied"]')).toBeVisible();

    // Undo step 4 (YAML apply) -> Spanish label returns to "Etiqueta de auditoría".
    await undo(page);
    expect(await sourceText(page)).toContain('Etiqueta de auditoría');

    // Undo step 3 (rule add) -> rule disappears.
    await undo(page);
    await pageTab(page, 'Checks').click();
    await expect(page.locator('[data-rule-list]')).not.toContainText('Audit tag');

    // Undo step 2 (human translation) -> machine-text debt returns (copied count = 1).
    await undo(page);
    await pageTab(page, 'Translations').click();
    await expect(work).toHaveAttribute('data-copied-count', '1');

    // Redo steps 2, 3, and 4 -> debt clears, rule returns, YAML edit returns.
    await redo(page);
    await expect(work).toHaveAttribute('data-copied-count', '0');

    await redo(page);
    await pageTab(page, 'Checks').click();
    await expect(page.locator('[data-rule-list]')).toContainText('Audit tag');

    await redo(page);
    expect(await sourceText(page)).toContain('Código de auditoría');
    await expect(historyButton(page, 'Redo')).toBeDisabled();
  });
});
