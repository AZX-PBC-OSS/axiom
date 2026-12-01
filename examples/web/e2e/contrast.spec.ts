import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { contrastFailures } from './contrast-audit.js';
import { openFixture, openSettings } from './journeys.js';

/**
 * **Colour, measured on the served page.**
 *
 * The reported failure was light ink on a white surface in dark mode — a defect no jsdom lane can
 * see, because jsdom has no cascade and no compositing. These cases open the real form and read
 * what a reader would read: every visible text element against its own effective background, in
 * the light scheme, the explicit dark scheme, `auto` under a dark system, and with a host
 * restating the surface and ink tokens.
 */

/** Chooses a scheme from the appearance panel's own control. */
async function chooseScheme(page: Page, scheme: 'light' | 'dark' | 'auto'): Promise<void> {
  await openSettings(page);
  await page.locator('[data-theme-scheme]').selectOption(scheme);
  await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', scheme);
}

test.describe('the rendered form meets WCAG AA', () => {
  test('in the light scheme', async ({ page }) => {
    await page.goto('/');
    expect(await contrastFailures(page)).toEqual([]);
    await openFixture(page, 'signup');
    expect(await contrastFailures(page)).toEqual([]);
  });

  test('in the explicit dark scheme', async ({ page }) => {
    await openFixture(page, 'signup');
    await chooseScheme(page, 'dark');
    // The open disclosure is part of the surface under test, not merely a means to set the attr.
    expect(await contrastFailures(page)).toEqual([]);
    await page.locator('.app-bar__settings summary').first().click();
    for (const tab of [
      'Form',
      'Schema',
      'Rules',
      'Validation',
      'Access',
      'Builder',
      'Capabilities',
      'Records',
      'Report',
    ]) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      expect(await contrastFailures(page), `${tab} contrast`).toEqual([]);
    }
  });

  test('under auto when the system asks for dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openFixture(page, 'signup');
    await chooseScheme(page, 'auto');
    // The scheme attribute alone proves nothing here: the point is that the palette resolved to
    // the dark one under the system's answer, which the composed background shows.
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe('rgb(15, 15, 17)');
    expect(await contrastFailures(page)).toEqual([]);
  });

  test('in a dark capture dialog', async ({ page }) => {
    await openFixture(page, 'request-info');
    await chooseScheme(page, 'dark');
    await page.locator('.app-bar__settings summary').first().click();
    await page
      .locator('[data-binding="f_signature"]')
      .getByRole('button', { name: /^Sign /u })
      .click();
    const dialog = page.locator('dialog[data-capture-dialog="signature"]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS('background-color', 'rgb(22, 22, 24)');
    const scrim = await dialog.evaluate(
      (element) => getComputedStyle(element, '::backdrop').backgroundColor,
    );
    expect(scrim).toBe('rgba(0, 0, 0, 0.6)');
    expect(await contrastFailures(page)).toEqual([]);
  });

  test('when a host restates the surface and ink tokens', async ({ page }) => {
    await openFixture(page, 'signup');
    // What a host does through `applyTheme`/`ThemeScope`: restate a token pair on the document
    // root. The pair below keeps AA; a form that ignored the override would paint its own ink on
    // the host's surface and fail here.
    await page.evaluate(() => {
      const root = document.documentElement;
      root.setAttribute('data-ax-scheme', 'dark');
      root.style.setProperty('--ax-bg', '#101014');
      root.style.setProperty('--ax-surface', '#16161c');
      root.style.setProperty('--ax-fg', '#f2f2f4');
      root.style.setProperty('--ax-fg-muted', '#b0b0b8');
      root.style.setProperty('--ax-fg-subtle', '#b0b0b8');
    });
    expect(await contrastFailures(page)).toEqual([]);
  });
});
