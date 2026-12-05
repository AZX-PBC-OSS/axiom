import { expect, test } from '@playwright/test';
import { control, openFixture, optionCounts, report, select, sign, submit } from './journeys.js';

/**
 * **scheduling** — the host-loaded schedule and the counted option load.
 *
 * The picker's domain is not in the artifact: the host serves it for the window the form holds,
 * and the server counts every request per source. The journey proves the domain is asked for
 * once, that a declared dependency moving starts exactly one new load and paints its answer, that
 * an unrelated field starts none, and that choosing a slot writes the host's value.
 */
test.describe('scheduling', () => {
  test('offers the host slots for the requested window, once', async ({ page }) => {
    const before = (await optionCounts(page))['s_availability'] ?? 0;
    await openFixture(page, 'scheduling');

    // One load for the field's first basis, and its slots are offered.
    await expect
      .poll(async () => (await optionCounts(page))['s_availability'] ?? 0)
      .toBe(before + 1);
    const picker = control(page, 'f_slot').locator('[data-slot-picker]');
    const slots = picker.getByRole('listbox');
    await expect(picker.locator('.ax-schedule-day-title')).toContainText('September 2');
    await expect(slots.getByRole('option')).toHaveCount(3);
    const loaded = (await optionCounts(page))['s_availability'] ?? 0;

    // An unrelated field changes no basis, so the source is not asked again.
    await select(page, 'f_service').selectOption('install');
    await page.waitForTimeout(250);
    expect((await optionCounts(page))['s_availability'] ?? 0).toBe(loaded);

    // A declared dependency moving starts exactly one new load. The date's text is the locale's
    // spelling, so the user's action is the calendar's day button, not a fill of the display.
    await page.locator('[data-binding="f_start_date"] button').click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /September 2nd, 2026/ })
      .click();
    await expect
      .poll(async () => (await optionCounts(page))['s_availability'] ?? 0)
      .toBe(loaded + 1);

    // Choosing a slot writes the host's value, and the choice survives a re-render.
    const second = slots.getByRole('option').nth(1);
    await second.click();
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(slots.getByRole('option').first()).toHaveAttribute('aria-selected', 'false');
    await select(page, 'f_service').selectOption('repair');
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(control(page, 'f_slot')).not.toContainText('no longer offers');
  });

  test('commits a typed date in the display and ISO spellings and explains a bad one', async ({
    page,
  }) => {
    await openFixture(page, 'scheduling');
    const input = control(page, 'f_start_date').locator('input');
    const rail = page.locator('.rail-record [data-rail-field="f_start_date"] dd');
    // Three spellings of one day commit the same value, and the control paints it back in the
    // locale's own reading: the month is spelled out, not abbreviated. The numeric spelling is
    // the locale's own order, so a month-first host reads 09/03 as 9 March.
    for (const typed of ['Sep 3, 2026', '09/03/2026', '2026-09-03']) {
      await input.fill(typed);
      await input.blur();
      await expect(input).toHaveValue('3 September 2026');
      await expect(rail).toContainText('3 September 2026');
    }

    // The same digits in the other order are the other day, not a second spelling of the first.
    await input.fill('03/09/2026');
    await input.blur();
    await expect(input).toHaveValue('9 March 2026');
    await input.fill('Sep 3, 2026');
    await input.blur();
    await expect(input).toHaveValue('3 September 2026');

    await input.fill('not a date');
    await input.blur();
    await expect(page.locator('[data-date-invalid]')).toBeVisible();
    await expect(page.locator('[data-date-invalid]')).toContainText('YYYY-MM-DD');
    await expect(rail).toContainText('3 September 2026');

    // The calendar opens on the value's month and offers at least one enabled day.
    await page.locator('[data-binding="f_start_date"] button').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: /September 3rd, 2026/ })).toBeEnabled();
  });

  test('submits the record to the server and states its report', async ({ page }) => {
    await openFixture(page, 'scheduling');
    const chosen = control(page, 'f_slot').locator('[data-slot-picker] [role="option"]').nth(1);
    await chosen.click();
    await expect(chosen).toHaveAttribute('aria-selected', 'true');
    // The server accepts only a signature it captured. The seed's blob is a placeholder, so the
    // signer must be asked before the record can be stored.
    await sign(page);
    await submit(page);
    const served = await report(page);
    expect(served['schemaId']).toBe('s_scheduling');
    expect(served['reportHash']).toMatch(/^[0-9a-f]{64}$/);
  });
});
