import { expect, test } from '@playwright/test';
import { input, openFixture } from './journeys.js';

/**
 * **One status, one summary, no page bar.**
 *
 * The blocked form states its verdict once (a compact chip), its reasons once (the summary
 * list), and nothing else. The chip takes the reader to the first issue and each summary link
 * takes them to the control it names. The page tab no longer restates the count in a banner.
 */
test.describe('the single error surface', () => {
  test('paints no summary before the reader has touched anything', async ({ page }) => {
    await openFixture(page, 'branching-form');
    await expect(page.locator('[data-status-chip]')).toHaveText('Ready');
    await expect(page.locator('[data-error-summary]')).toHaveCount(0);
    await expect(page.locator('[data-step-blocked]')).toHaveCount(0);
    await expect(page.locator('[data-readiness]')).toHaveCount(1);
  });

  test('states one blocked status, one summary and no per-page bar', async ({ page }) => {
    await openFixture(page, 'branching-form');
    await input(page, 'f_request_ref').fill('');
    await input(page, 'f_request_ref').blur();

    await expect(page.locator('[data-status-chip]')).toContainText('Blocked');
    await expect(page.locator('[data-error-summary]')).toHaveCount(1);
    // The old surfaces are gone: no banner paragraph, no brown per-page bar.
    await expect(page.locator('[data-readiness-light]')).toHaveCount(0);
    await expect(page.locator('[data-readiness-blocked]')).toHaveCount(0);
    await expect(page.locator('[data-step-blocked]')).toHaveCount(0);

    // The chip moves focus to the first issue, and the summary's link to the control.
    await page.locator('[data-status-chip]').click();
    const firstLink = page.locator('[data-error-summary] a').first();
    await expect(firstLink).toBeFocused();
    await firstLink.click();
    await expect(page.locator('[data-binding="f_request_ref"] input')).toBeFocused();
  });

  test('states the hand-written showcase subtitle, not the fallback', async ({ page }) => {
    await openFixture(page, 'branching-form');
    await expect(page.locator('.workspace__header .lede')).toHaveText(
      'A follow-up page that appears only when the request asks for a follow-up.',
    );
  });

  test('draws a choice mark at 20 px in a 44 px row', async ({ page }) => {
    await openFixture(page, 'signup');
    const boxes = page.locator('.ax-check input[type="checkbox"]');
    await expect(boxes.first()).toBeVisible();
    const measured = await boxes.first().evaluate((box) => {
      const rect = box.getBoundingClientRect();
      const row = box.closest('.ax-check')?.getBoundingClientRect();
      return { width: rect.width, height: rect.height, row: row?.height ?? 0 };
    });
    expect(measured.width).toBeLessThanOrEqual(20);
    expect(measured.height).toBeLessThanOrEqual(20);
    expect(measured.row).toBeGreaterThanOrEqual(44);
  });
});
