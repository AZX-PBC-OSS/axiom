import { expect, test } from '@playwright/test';
import { input, openFixture, readiness, report, submit, submitControl } from './journeys.js';

/**
 * **The submit journey at 390×844.**
 *
 * The desktop viewport is the default; a phone is the viewport an adopter's respondent actually
 * holds. The same record is entered and submitted there, the verdict light and submit control
 * are reachable, and the canonical report is printed without making the page scroll sideways.
 */
test.describe('a phone-sized submit journey', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('enters, submits and prints the report at 390×844', async ({ page }) => {
    await openFixture(page, 'signup');

    await expect(readiness(page)).toHaveAttribute('data-readiness', 'SUBMIT');
    await input(page, 'f_full_name').fill('Ada Lovelace');
    await input(page, 'f_email').fill('ada@example.com');
    await input(page, 'f_site').fill('https://example.com/ada');

    // A long form is still a scroll on a phone; the submit action must be reachable and the
    // page must not be wider than the viewport it is read in.
    await submitControl(page).scrollIntoViewIfNeeded();
    await expect(submitControl(page)).toBeInViewport();
    await submit(page);
    const served = await report(page);
    expect(served['schemaId']).toBe('s_signup');
    expect(served['status']).toBe('PASS');

    // The record text wraps inside the viewport instead of widening the document. It lives in
    // the receipt's canonical-report disclosure, which opens with the receipt.
    const canonical = page.locator('[data-receipt] details').first();
    if ((await canonical.getAttribute('open')) === null) {
      await canonical.locator('summary').click();
    }
    await page.getByTestId('report').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('report')).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
  });
});
