import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { contrastFailures } from './contrast-audit.js';
import { pageTab } from './journeys.js';

/**
 * **The Studio's own chrome, measured on the served page.**
 *
 * The reported failure was light ink on a hardcoded white surface: the shell read one palette, the
 * embedded form another, and neither agreed with the system. jsdom cannot see it, so these cases
 * open the real shell and read every visible text element against its effective background — the
 * gallery, an open fixture in the explicit dark scheme, and `auto` under a dark system.
 */

/** The gallery's settings disclosure states the scheme; the editor inherits it from the same page. */
async function chooseScheme(page: Page, scheme: 'light' | 'dark' | 'auto'): Promise<void> {
  await page.locator('.ax-settings__summary').click();
  await page.locator('.ax-settings__scheme').selectOption(scheme);
  await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', scheme);
  // Closed again so the audit reads the workspace, not the open panel over it.
  await page.locator('.ax-settings__summary').click();
}

/** Opens one fixture on the already-open gallery, waiting for the strict preview to attach. */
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
    // The forced-dark state the reported screenshot showed: the system is dark and the shell
    // follows it, with no attribute of its own choosing light.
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
    for (const tab of ['Questions', 'Checks', 'Preview', 'Publish']) {
      await pageTab(page, tab).click();
      expect(await contrastFailures(page), `${tab} contrast`).toEqual([]);
    }
  });

  test('re-resolves UI aliases for nested schemes and host token scopes', async ({ page }) => {
    await page.goto('/?ui');
    const specimen = page.locator('.ui-gallery__theme[data-ax-scheme="dark"]');
    await expect(specimen).toBeVisible();
    // The alias must follow the local --ax-* scope, not the light value resolved on :root.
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
    // The mirror of the reported defect: a light form on a dark system. The shell and the embedded
    // form must both paint the light palette, not one of each.
    expect(await contrastFailures(page)).toEqual([]);
  });
});
