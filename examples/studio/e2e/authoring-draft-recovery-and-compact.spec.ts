import { expect, test } from '@playwright/test';
import { pageTab, sourceText, writeSource } from './journeys.js';

/**
 * Draft recovery journeys and compact / 200%-zoom authoring.
 *
 * Covers multi-tab conflict adoption, restored-draft discard, dirty leave confirmation (Stay vs
 * Leave), corrupt localStorage quarantine recovery, and full authoring (add question, help text,
 * set and clear a numeric bound, Undo/Redo via buttons and keyboard shortcuts, and Settings) at
 * phone width (390x844) and 200% zoom (640x400) with zero horizontal overflow.
 */

test.describe('draft recovery and leave safety', () => {
  test('adopts another tab’s draft on conflict and discards a restored draft cleanly', async ({
    context,
  }) => {
    // Open both tabs at the gallery before either selects a fixture: creating the second page
    // hides the first, which triggers its `visibilitychange` flush and writes the last-opened
    // pointer into shared storage if a draft is already open.
    const first = await context.newPage();
    await first.goto('/');
    await expect(first.locator('[data-fixture="time_window_booking"]')).toBeVisible();

    const second = await context.newPage();
    await second.goto('/');
    await expect(second.locator('[data-fixture="time_window_booking"]')).toBeVisible();

    await first.locator('[data-fixture="time_window_booking"]').click();
    await pageTab(first, 'Source').click();

    await second.locator('[data-fixture="time_window_booking"]').click();
    await pageTab(second, 'Source').click();

    const firstEdited = (await sourceText(first)).replace(
      'What is this window for?',
      'Purpose from tab one',
    );
    const secondEdited = (await sourceText(second)).replace(
      'What is this window for?',
      'Purpose from tab two',
    );

    await writeSource(first, firstEdited);
    await first.getByRole('button', { name: 'Apply changes', exact: true }).click();
    await expect(first.locator('[data-source-status="applied"]')).toBeVisible();
    const savedFromFirst = await sourceText(first);

    await writeSource(second, secondEdited);
    await second.getByRole('button', { name: 'Apply changes', exact: true }).click();
    await expect(second.locator('[data-source-status="applied"]')).toBeVisible();

    // Second tab detects the conflict; choosing "Load the other draft" adopts tab one's draft.
    const adoptButton = second.locator('[data-adopt-foreign]');
    await expect(adoptButton).toBeVisible();
    await adoptButton.click();
    await expect(adoptButton).toHaveCount(0);
    expect(await sourceText(second)).toBe(savedFromFirst);

    // Reload shows the restored draft banner; Discard returns to the templates gallery.
    await second.reload();
    await expect(second.locator('[data-restored-draft]')).toBeVisible();
    await second.locator('[data-discard-draft]').click();
    await expect(second.locator('[data-gallery]')).toBeVisible();
  });

  test('guards dirty navigation back to templates with Stay and Leave choices', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-blank]').click();
    await expect(page.locator('[data-region="questions"]')).toBeVisible();
    await page.locator('[data-tray-item="short_text"]').click();

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Back to templates', exact: true }).click();

    const keepEditing = page.getByRole('button', { name: 'Keep editing', exact: true });
    const leaveEditor = page.locator('[data-leave-editor]');
    await expect(keepEditing).toBeVisible();
    await expect(leaveEditor).toBeVisible();
    await keepEditing.click();
    await expect(leaveEditor).toHaveCount(0);
    await expect(page.locator('[data-region="questions"]')).toBeVisible();

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Back to templates', exact: true }).click();
    await expect(leaveEditor).toBeVisible();
    await leaveEditor.click();
    await expect(page.locator('[data-gallery]')).toBeVisible();
  });

  test('quarantines corrupt localStorage bytes and presents the recovery banner', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();

    // Seed only the real per-surface draft key so recovery exercises the genuine storage path.
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('axiom.studio.draft.v2.blank', '{not valid json');
    });

    await page.reload();
    const banner = page.locator('[data-draft-recovery]');
    await expect(banner).toBeVisible();
    await expect(page.locator('[data-discard-recovery]')).toBeVisible();

    // Discarding removes the quarantined entry so the recovery banner does not return on reload.
    await page.locator('[data-discard-recovery]').click();
    await expect(banner).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    await expect(banner).toHaveCount(0);
  });
});

for (const viewport of [
  { name: 'phone width (390x844)', width: 390, height: 844 },
  { name: '200 percent zoom (640x400)', width: 640, height: 400 },
] as const) {
  test(`authors, clears bounds, uses Undo/Redo and opens Settings at ${viewport.name} without horizontal overflow`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await page.locator('[data-blank]').click();
    await expect(page.locator('[data-region="canvas"]')).toBeVisible();

    // Verify header and action buttons stay strictly inside the visible header and viewport box,
    // without relying on `.studio-app { overflow: hidden }` clipping document scrollWidth.
    const assertHeaderFits = async (): Promise<void> => {
      const metrics = await page.evaluate(() => {
        const header = document.querySelector<HTMLElement>('[data-studio-header]');
        const actions = document.querySelector<HTMLElement>('.studio-header__actions');
        if (header === null || actions === null) {
          return { ok: false, reason: 'missing header' };
        }
        const headerRect = header.getBoundingClientRect();
        const actionsRect = actions.getBoundingClientRect();
        const visibleButtons = [...actions.querySelectorAll<HTMLElement>('button')].filter(
          (button) => getComputedStyle(button).display !== 'none',
        );
        const outOfBounds = visibleButtons.filter((button) => {
          const rect = button.getBoundingClientRect();
          return (
            rect.left < headerRect.left - 1 ||
            rect.right > headerRect.right + 1 ||
            rect.right > window.innerWidth + 1
          );
        });
        return {
          ok:
            header.scrollWidth <= header.clientWidth + 1 &&
            actions.scrollWidth <= actions.clientWidth + 1 &&
            headerRect.right <= window.innerWidth + 1 &&
            actionsRect.right <= headerRect.right + 1 &&
            outOfBounds.length === 0,
          headerScrollWidth: header.scrollWidth,
          headerClientWidth: header.clientWidth,
          actionsScrollWidth: actions.scrollWidth,
          actionsClientWidth: actions.clientWidth,
          outOfBoundsCount: outOfBounds.length,
        };
      });
      expect(metrics).toMatchObject({ ok: true });
    };

    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeVisible();
    const publishButton = page.locator('[data-publish-action]');
    await expect(publishButton).toBeVisible();
    await expect(publishButton).toBeDisabled();
    await expect(publishButton).toHaveAttribute('aria-describedby', 'studio-publish-reason');
    await expect(page.locator('#studio-readiness-status')).toBeHidden();
    await assertHeaderFits();

    // Add a Whole number question via the compact Add question menu.
    await page.getByRole('button', { name: 'Add question', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Whole number', exact: true }).click();

    const rail = page.locator('[data-region="rail"]');
    await expect(rail).toBeVisible();

    // Set Help text on the newly added field and verify it persists in the rail input.
    const helpInput = rail.getByLabel('Help text', { exact: true });
    await helpInput.fill('Count every unit on site.');
    await helpInput.press('Enter');
    await expect(helpInput).toHaveValue('Count every unit on site.');

    // Set and then clear the numeric Minimum value bound back to empty.
    const minInput = rail.getByLabel('Minimum value', { exact: true });
    await minInput.fill('5');
    await minInput.press('Enter');
    await expect(minInput).toHaveValue('5');

    await minInput.fill('');
    await minInput.press('Enter');
    await expect(minInput).toHaveValue('');

    // Blur input so document-level keyboard Undo/Redo shortcut restores and re-clears the bound.
    await page.locator('.studio-header__name').click();
    const shortcutModifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${shortcutModifier}+z`);
    await expect(minInput).toHaveValue('5');

    await page.keyboard.press(`${shortcutModifier}+Shift+z`);
    await expect(minInput).toHaveValue('');

    // Verify header still fits with rail open, then reach Settings -> Back to templates.
    await assertHeaderFits();

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Back to templates', exact: true }).click();
    const leaveEditor = page.locator('[data-leave-editor]');
    await expect(leaveEditor).toBeVisible();
    await leaveEditor.click();
    await expect(page.locator('[data-gallery]')).toBeVisible();
  });
}
