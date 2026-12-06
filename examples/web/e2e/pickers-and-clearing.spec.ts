import { expect, test } from '@playwright/test';
import { committedValues, control, openFixture } from './journeys.js';

/**
 * Date, time, date-time, and schedule pickers across desktop keyboard and mobile touch viewports,
 * including clear-to-null round trips, compiled instant calendar bounds, and error recovery.
 */

test.describe('pickers and clearing', () => {
  test('enters and clears Date, Time, and DateTime via keyboard on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // Time entry via keyboard (ArrowUp, digit typing, and clearing back to null).
    await page.goto('/?fixture=controls&doc=time-window');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const closeHours = control(page, 'f_close').getByRole('spinbutton', { name: 'Hours' });
    const closeMinutes = control(page, 'f_close').getByRole('spinbutton', { name: 'Minutes' });
    await closeHours.focus();
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await committedValues(page))['f_close']).toBe('18:30');
    await closeMinutes.focus();
    await page.keyboard.type('45');
    await expect.poll(async () => (await committedValues(page))['f_close']).toBe('18:45');

    // Clear the optional closing time back to null without snapping back and keep focus in the group.
    await control(page, 'f_close').getByRole('button', { name: 'Clear time' }).click();
    await expect.poll(async () => (await committedValues(page))['f_close']).toBeNull();
    await expect(control(page, 'f_close').getByRole('button', { name: 'Clear time' })).toHaveCount(
      0,
    );
    await expect(closeHours).toBeFocused();

    // Date & DateTime entry via keyboard, Enter commit, calendar bounds, and clearing to null.
    await page.goto('/?fixture=controls&doc=slider-range');
    await expect(page.locator('[data-render-tree]')).toBeVisible();

    const dateInput = control(page, 'f_visit_on').locator('input');
    await dateInput.fill('2026-07-04');
    await dateInput.press('Enter');
    await expect(dateInput).toHaveValue('4 July 2026');
    await expect.poll(async () => (await committedValues(page))['f_visit_on']).toBe('2026-07-04');

    // Clear Date via empty input + Enter and verify no snap-back after blur.
    await dateInput.fill('');
    await dateInput.press('Enter');
    await dateInput.blur();
    await expect(dateInput).toHaveValue('');
    await expect.poll(async () => (await committedValues(page))['f_visit_on']).toBeNull();

    // DateTime enforces compiled ISO instant bounds (2026-01-01..2026-12-31 UTC) in local time.
    const arriveInput = control(page, 'f_arrive_at').locator('input');
    await arriveInput.fill('2026-01-05');
    await arriveInput.press('Enter');
    await expect(arriveInput).toHaveValue('5 January 2026');

    await control(page, 'f_arrive_at').getByRole('button', { name: 'Choose a date' }).click();
    const calendar = page.getByRole('dialog', { name: 'Choose a date' });
    await expect(calendar).toBeVisible();
    await calendar.getByRole('button', { name: 'Previous month' }).click();
    // December 2025 days are before 2026-01-01T00:00:00.000Z and must be disabled.
    const dec15 = calendar.getByRole('button', { name: /December 15th, 2025/ });
    await expect(dec15).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(calendar).toHaveCount(0);

    // In Australia/Sydney (UTC+11 in Dec/Jan), maximum 2026-12-31T23:59:59.999Z reaches
    // 1 January 2027 10:59 AEDT, so Jan 1 2027 must stay enabled while Jan 2 2027 is disabled.
    await arriveInput.fill('2026-12-20');
    await arriveInput.press('Enter');
    await control(page, 'f_arrive_at').getByRole('button', { name: 'Choose a date' }).click();
    const decCalendar = page.getByRole('dialog', { name: 'Choose a date' });
    await expect(decCalendar).toBeVisible();
    await decCalendar.getByRole('button', { name: 'Next month' }).click();
    await expect(decCalendar.getByRole('button', { name: /January 1st, 2027/ })).toBeEnabled();
    await expect(decCalendar.getByRole('button', { name: /January 2nd, 2027/ })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(decCalendar).toHaveCount(0);

    // Clear DateTime back to null; clock segments disable again with no snap-back.
    await arriveInput.fill('');
    await arriveInput.blur();
    await expect(arriveInput).toHaveValue('');
    await expect.poll(async () => (await committedValues(page))['f_arrive_at']).toBeNull();
    await expect(
      control(page, 'f_arrive_at').getByRole('spinbutton', { name: 'Hours' }),
    ).toHaveAttribute('aria-disabled', 'true');
  });

  test('operates Time and Date pickers by pointer and touch at 390x844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto('/?fixture=controls&doc=time-window');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const open = control(page, 'f_open');
    await open.getByRole('button', { name: 'Increase Hours' }).click();
    await open.getByRole('button', { name: 'Increase Minutes' }).click();
    await expect.poll(async () => (await committedValues(page))['f_open']).toBe('10:01');
    await open.getByRole('button', { name: 'Decrease Minutes' }).click();
    await expect.poll(async () => (await committedValues(page))['f_open']).toBe('10:00');

    // No horizontal overflow at phone width.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);

    await page.goto('/?fixture=controls&doc=slider-range');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await control(page, 'f_visit_on').getByRole('button', { name: 'Choose a date' }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose a date' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /June 20th, 2026/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(control(page, 'f_visit_on').locator('input')).toHaveValue('20 June 2026');
    await expect.poll(async () => (await committedValues(page))['f_visit_on']).toBe('2026-06-20');
  });

  test('recovers SchedulePicker from a 500 error, navigates by keyboard, and clears selection', async ({
    page,
  }) => {
    let failOnce = true;
    await page.route('**/api/options/s_availability**', async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'temporary outage' }),
        });
        return;
      }
      await route.continue();
    });

    await openFixture(page, 'scheduling');
    const picker = control(page, 'f_slot').locator('[data-slot-picker]');
    const failedAlert = picker.locator('[data-schedule-failed]');
    await expect(failedAlert).toBeVisible();

    // Retry recovers cleanly and paints the slot listbox.
    await failedAlert.getByRole('button', { name: 'Try again' }).click();
    const listbox = picker.getByRole('listbox');
    await expect(listbox).toBeVisible();

    // Selecting another day keeps keyboard focus on the calendar button rather than dropping to body.
    const day1 = picker.getByRole('button', { name: /^1, .*September 1st, 2026/ });
    await day1.focus();
    await day1.click();
    await expect(day1).toBeFocused();
    await expect(picker.locator('.ax-schedule-day-title')).toContainText('September 1');

    // Keyboard navigation chooses the second slot.
    await listbox.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(listbox.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');

    // Clear selection resets to null and hides the Clear button.
    const clearButton = picker.getByRole('button', { name: 'Clear selection' });
    await expect(clearButton).toBeVisible();
    await clearButton.click();
    await expect(clearButton).toHaveCount(0);
    await expect(listbox.locator('[role="option"][aria-selected="true"]')).toHaveCount(0);
  });
});
