import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { contrastFailures } from './contrast-audit.js';
import { pageTab } from './journeys.js';

/** WCAG AA contrast checks across light, dark, auto, and nested scheme scopes. */

async function chooseScheme(page: Page, scheme: 'light' | 'dark' | 'auto'): Promise<void> {
  await page.locator('.ax-settings__summary').click();
  await page.locator('.ax-settings__scheme').selectOption(scheme);
  await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', scheme);
  await page.locator('.ax-settings__summary').click();
}

async function openFixtureHere(page: Page): Promise<void> {
  await page.locator('[data-fixture="time_window_booking"]').click();
  await expect(page.locator('[data-studio-preview="strict"]')).toBeAttached();
}

test.describe('the studio meets WCAG AA', () => {
  test('on the first open, following the system', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', 'auto');
    expect(await contrastFailures(page)).toEqual([]);
  });

  test('on the gallery under auto when the system asks for dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe('rgb(15, 15, 17)');
    expect(await contrastFailures(page)).toEqual([]);
  });

  test('with an open fixture in the explicit dark scheme', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    await chooseScheme(page, 'dark');
    await page.locator('.ax-settings__summary').click();
    expect(await contrastFailures(page), 'gallery settings contrast').toEqual([]);
    await page.locator('.ax-settings__summary').click();
    await openFixtureHere(page);
    for (const tab of ['Questions', 'Checks', 'Preview', 'Source', 'Publish']) {
      await pageTab(page, tab).click();
      expect(await contrastFailures(page), `${tab} contrast`).toEqual([]);
    }
  });

  test('re-resolves UI aliases for nested schemes and host token scopes', async ({ page }) => {
    await page.goto('/?ui');
    const specimen = page.locator('.ui-gallery__theme[data-ax-scheme="dark"]');
    await expect(specimen).toBeVisible();
    await expect(specimen).toHaveCSS('background-color', 'rgb(15, 15, 17)');
    await expect(specimen).toHaveCSS('color', 'rgb(244, 244, 245)');

    const panel = page.locator('.ui-gallery__panel').first();
    await panel.evaluate((element) => {
      element.style.setProperty('--ax-surface', '#101014');
      element.style.setProperty('--ax-fg', '#f2f2f4');
    });
    await expect(panel).toHaveCSS('background-color', 'rgb(16, 16, 20)');
    await expect(panel.locator('.ui-gallery__panel-title')).toHaveCSS(
      'color',
      'rgb(242, 242, 244)',
    );
  });

  test('with an open fixture forced back to light while the system is dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
    await chooseScheme(page, 'light');
    await openFixtureHere(page);
    // The source editor's syntax tokens are the one painted surface the other tabs do not read.
    await pageTab(page, 'Source').click();
    expect(await contrastFailures(page)).toEqual([]);
  });
});
