import { expect, test } from '@playwright/test';
import { addBlock, card, historyButton, inspect, openFixture } from './journeys.js';

/**
 * **Undo and redo** — a multi-step edit is restored exactly, in both directions.
 *
 * The steps are the two kinds of authoring the host offers: a declaration created from the palette
 * (one dispatch), and a label edited in the inspector (one dispatch). The claim is about the states
 * at the ends of the cursor, not how many moves reach them: undo takes the draft back to the
 * untouched fixture and redo puts the same two edits back.
 */
test.describe('the editing history', () => {
  test('undoes and redoes a multi-step edit back to the exact state it left', async ({ page }) => {
    await openFixture(page, 'Time-window booking');
    const undo = historyButton(page, 'Undo');
    const redo = historyButton(page, 'Redo');
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();

    await addBlock(page, /^Short text/, 'Add short text', { Label: 'Approval note' });
    await inspect(page, 'Approval note');
    const label = page.locator('[data-region="rail"]').getByRole('textbox', { name: /^Question/u });
    await label.fill('Approval reference');
    await label.press('Enter');
    await expect(card(page, 'Approval reference')).toBeVisible();

    // The add and the rail rename are two dispatches, so the label edit is the third state.
    const added = page.locator('[data-question-row="f_short_text"]');
    await undo.click();
    await expect(card(page, 'Approval note')).toBeVisible();
    await undo.click();
    await expect(added).toBeVisible();
    await undo.click();
    await expect(added).toHaveCount(0);
    await expect(undo).toBeDisabled();
    await expect(redo).toBeEnabled();

    await redo.click();
    await redo.click();
    await redo.click();
    await expect(card(page, 'Approval reference')).toBeVisible();
    await expect(redo).toBeDisabled();
    await expect(undo).toBeEnabled();
  });
});
