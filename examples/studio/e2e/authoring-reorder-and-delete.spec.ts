import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addBlock, pageTab, sourceText, undo } from './journeys.js';

/**
 * Reordering and removing questions and containers on the canvas, through menus and drag-and-drop.
 *
 * Every move must keep the canvas order, the live preview order, and the compiled JSON layout in
 * lockstep, and removing a container must require confirmation and restore cleanly on Undo.
 */

async function openBlank(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
  await page.locator('[data-blank]').click();
  await expect(page.locator('[data-region="questions"]')).toBeVisible();
}

async function canvasQuestionIds(page: Page): Promise<readonly string[]> {
  return page
    .locator('[data-question-row]')
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-question-row') ?? '').filter((id) => id !== ''),
    );
}

async function previewBindingIds(page: Page): Promise<readonly string[]> {
  return page
    .locator('[data-studio-preview] [data-preview-binding]')
    .evaluateAll((nodes) =>
      nodes
        .map((node) => node.getAttribute('data-preview-binding') ?? '')
        .filter((id) => id !== ''),
    );
}

async function dragRowOnto(
  page: Page,
  sourceSelector: string,
  targetSelector: string,
): Promise<void> {
  const source = page.locator(sourceSelector);
  const target = page.locator(targetSelector);
  await expect(source).toBeVisible();
  await expect(target).toBeVisible();
  await source.dragTo(target);
}

test.describe('reordering and deleting canvas structure', () => {
  test('reorders questions by overflow menu and drag-and-drop, keeping Canvas, Preview and Source in sync', async ({
    page,
  }) => {
    await openBlank(page);
    await addBlock(page, /^Short text/, { Label: 'Alpha question' });
    await addBlock(page, /^Short text/, { Label: 'Beta question' });
    await addBlock(page, /^Short text/, { Label: 'Gamma question' });

    const initial = await canvasQuestionIds(page);
    expect(initial).toHaveLength(3);
    const [firstId, secondId, thirdId] = initial;
    if (firstId === undefined || secondId === undefined || thirdId === undefined) {
      throw new Error('expected three added questions');
    }

    // Move first question down via the row overflow menu.
    await page.getByRole('button', { name: 'Actions for Alpha question', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move down', exact: true }).click();
    await expect.poll(() => canvasQuestionIds(page)).toEqual([secondId, firstId, thirdId]);

    // Move it back up via the row overflow menu.
    await page.getByRole('button', { name: 'Actions for Alpha question', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move up', exact: true }).click();
    await expect.poll(() => canvasQuestionIds(page)).toEqual([firstId, secondId, thirdId]);

    // Drag row 0 onto row 1: downward adjacent drag moves row 0 directly below row 1 ([1, 0, 2]).
    await dragRowOnto(
      page,
      `[data-question-row="${firstId}"]`,
      `[data-question-row="${secondId}"]`,
    );
    await expect.poll(() => canvasQuestionIds(page)).toEqual([secondId, firstId, thirdId]);

    // Drag current row 0 onto the last row: moves it to the bottom ([0, 2, 1] -> [first, third, second]).
    await dragRowOnto(
      page,
      `[data-question-row="${secondId}"]`,
      `[data-question-row="${thirdId}"]`,
    );
    await expect.poll(() => canvasQuestionIds(page)).toEqual([firstId, thirdId, secondId]);

    // Drag the last row upward onto row 0: moves it to slot 0 ([second, first, third]).
    await dragRowOnto(
      page,
      `[data-question-row="${secondId}"]`,
      `[data-question-row="${firstId}"]`,
    );
    const expectedOrder = [secondId, firstId, thirdId];
    await expect.poll(() => canvasQuestionIds(page)).toEqual(expectedOrder);

    // Preview and Source reflect the exact same order.
    await pageTab(page, 'Preview').click();
    await expect.poll(() => previewBindingIds(page)).toEqual(expectedOrder);

    const parsed = JSON.parse(await sourceText(page)) as {
      layout: readonly { readonly fieldId?: string }[];
    };
    expect(parsed.layout.map((node) => node.fieldId)).toEqual(expectedOrder);
  });

  test('moves a question into a section, reorders sibling sections, deletes a question and confirms container removal with Undo', async ({
    page,
  }) => {
    await openBlank(page);
    await addBlock(page, /^Short text/, { Label: 'Section note' });
    await addBlock(page, /^Section$/, { Title: 'First section' });
    // Clear selection by clicking the first question before adding a sibling top-level section.
    await page
      .locator('[data-question-row] .studio-row__label', { hasText: 'Section note' })
      .click();
    await addBlock(page, /^Section$/, { Title: 'Second section' });
    await addBlock(page, /^Short text/, { Label: 'Spare note' });

    const sectionOrder = async (): Promise<readonly string[]> =>
      page.locator('[data-container-row="section"] .studio-row__label').allInnerTexts();

    await expect.poll(sectionOrder).toEqual(['First section', 'Second section']);

    // Reorder sibling sections via container overflow menu and drag-and-drop.
    await page.getByRole('button', { name: 'Actions for First section', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move down', exact: true }).click();
    await expect.poll(sectionOrder).toEqual(['Second section', 'First section']);

    await dragRowOnto(
      page,
      '[data-container-row="section"] >> nth=0',
      '[data-container-row="section"] >> nth=1',
    );
    await expect.poll(sectionOrder).toEqual(['First section', 'Second section']);

    // Move "Spare note" into "First section" through the row overflow menu.
    await page.getByRole('button', { name: 'Actions for Spare note', exact: true }).click();
    await page.getByRole('menuitem', { name: 'First section', exact: true }).click();

    // Delete the unreferenced "Section note" directly from its overflow menu.
    await page.getByRole('button', { name: 'Actions for Section note', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
    await expect(
      page.locator('[data-question-row]').filter({ hasText: 'Section note' }),
    ).toHaveCount(0);

    // Select "First section" and remove it via the Rail confirmation dialog.
    await page
      .locator('[data-container-row="section"] .studio-row__label', { hasText: 'First section' })
      .click();
    const rail = page.locator('[data-region="rail"]');
    await expect(rail).toBeVisible();
    await rail.getByRole('button', { name: 'Remove First section', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();

    await expect(
      page.locator('[data-container-row="section"]').filter({ hasText: 'First section' }),
    ).toHaveCount(0);
    await expect(page.locator('[data-question-row]').filter({ hasText: 'Spare note' })).toHaveCount(
      0,
    );

    // Undo restores both the removed section and its child question.
    await undo(page);
    await expect(
      page.locator('[data-container-row="section"]').filter({ hasText: 'First section' }),
    ).toHaveCount(1);
    await expect(page.locator('[data-question-row]').filter({ hasText: 'Spare note' })).toHaveCount(
      1,
    );
  });
});
