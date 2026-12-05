import { expect, test } from '@playwright/test';
import { control, openFixture, optionCounts, report, select, sign, submit } from './journeys.js';

/**
 * **scheduling** — the host-loaded schedule and the counted option load.
 *
 * The picker's domain is not in the artifact: the host serves it for the window the form holds,
 * in the service's own clock, and the server counts every request per source. The journey proves
 * the domain is asked for once, that a declared dependency moving starts exactly one new load and
 * paints its answer, that an unrelated field starts none, that the cards state the windows a
 * reader books, and that choosing one writes the host's value.
 */
test.describe('scheduling', () => {
  test('offers the service day’s windows in service time, paged and without overlap', async ({
    page,
  }) => {
    const before = (await optionCounts(page))['s_availability'] ?? 0;
    await openFixture(page, 'scheduling');

    // One load for the field's first basis, and its slots are offered.
    await expect
      .poll(async () => (await optionCounts(page))['s_availability'] ?? 0)
      .toBe(before + 1);
    const picker = control(page, 'f_slot').locator('[data-slot-picker]');
    const slots = picker.getByRole('listbox');
    const moreTimes = picker.getByRole('button', { name: 'Show more times' });
    await expect(picker.locator('.ax-schedule-day-title')).toContainText('September 2');

    // A card states the window on the service's clock and its length. The wire states UTC
    // instants, so a card that painted those digits would read 9:00 AM for this window.
    const heldCard = slots.getByRole('option').first();
    await expect(heldCard).toContainText('2 September 2026, 8:00 AM–10:00 AM');
    await expect(heldCard).toContainText('2 hours');
    await expect(heldCard).toHaveAttribute('aria-selected', 'true');

    // The held booking on September 2 does not displace September 1 from the requested window:
    // the first page offers September 1's morning and afternoon windows.
    await picker.getByRole('button', { name: /^1, .*September 1st, 2026/ }).click();
    await expect(picker.locator('.ax-schedule-day-title')).toContainText('September 1');
    await expect(slots.getByRole('option')).toHaveCount(4);
    await expect(slots.getByRole('option').first()).toContainText(
      '1 September 2026, 8:00 AM–10:00 AM',
    );

    // The window the service has booked is offered, states why, and cannot be chosen: the press
    // leaves the booked card unselected.
    const booked = slots.getByRole('option').nth(2);
    await expect(booked).toContainText('12:00 PM–2:00 PM');
    await expect(booked).toContainText('is not available for this answer');
    await expect(booked).toHaveAttribute('aria-disabled', 'true');
    // The card is announced as disabled, so an automated pointer action may refuse to reach it.
    // Dispatching the activation itself proves the control refuses it before writing.
    await booked.dispatchEvent('click');
    await expect(booked).toHaveAttribute('aria-selected', 'false');

    // An unrelated field changes no basis, so the select commits and the offered windows stay as
    // they were. The count below is what proves no request started: the next load is counted one
    // past this one, not two, and the end of this test counts the whole run.
    const loaded = (await optionCounts(page))['s_availability'] ?? 0;
    await select(page, 'f_service').selectOption('install');
    await expect(select(page, 'f_service')).toHaveValue('install');
    await expect(slots.getByRole('option').first()).toContainText('8:00 AM–10:00 AM');

    // A declared dependency moving starts exactly one new load and paints the answer.
    const startDate = control(page, 'f_start_date').locator('input');
    await startDate.fill('2026-09-02');
    await startDate.blur();
    await expect(startDate).toHaveValue('2 September 2026');
    await expect
      .poll(async () => (await optionCounts(page))['s_availability'] ?? 0)
      .toBe(loaded + 1);
    await expect(picker.locator('.ax-schedule-day-title')).toContainText('September 2');
    const firstCard = slots.getByRole('option').first();
    await expect(firstCard).toContainText('2 September 2026, 8:00 AM–10:00 AM');
    await expect(firstCard).toHaveAttribute('aria-selected', 'true');

    // The page the picker kept back is one press away, and the windows it adds join the rest.
    await expect(moreTimes).toBeVisible();
    await moreTimes.click();
    await expect(slots.getByRole('option')).toHaveCount(7);
    await expect(moreTimes).toHaveCount(0);

    // A service day this long is what the picker used to overlap: every card is a content-sized
    // block in one chronological column, so no two boxes share a vertical band. The first card
    // opens at 8:00 and the last at 9:00 PM, which is the fifteen-hour day the labels state.
    const cards = await slots.getByRole('option').evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom };
      }),
    );
    expect(cards).toHaveLength(7);
    for (let index = 1; index < cards.length; index += 1) {
      const previous = cards[index - 1];
      const current = cards[index];
      if (previous === undefined || current === undefined) {
        throw new Error('a card has no measured box');
      }
      expect(current.top, `card ${String(index)} overlaps the one above it`).toBeGreaterThanOrEqual(
        previous.bottom,
      );
    }
    await expect(slots.getByRole('option').last()).toContainText('9:00 PM–11:00 PM');

    // Choosing a slot writes the host's value, and the choice survives a re-render.
    const second = slots.getByRole('option').nth(1);
    await second.click();
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(firstCard).toHaveAttribute('aria-selected', 'false');
    await select(page, 'f_service').selectOption('repair');
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(control(page, 'f_slot')).not.toContainText('no longer has that choice');

    // The window that runs across UTC midnight is offered on the next service day, and its card
    // states the evening it is to the reader rather than the UTC instants it is on the wire.
    await picker.getByRole('button', { name: /^3, .*September 3rd, 2026/ }).click();
    await expect(slots.getByRole('option')).toHaveCount(1);
    await expect(slots.getByRole('option').first()).toContainText(
      '3 September 2026, 10:00 PM–12:00 AM',
    );

    // Everything above asked the source exactly three times: the field's first basis, the basis
    // the date moved, and the page the reader asked for. A request the unrelated edit had
    // started would make it four, so this count is also that edit's proof.
    expect((await optionCounts(page))['s_availability'] ?? 0).toBe(before + 3);

    // The instants behind the cards. The window the last card calls 9:00 PM ends exactly at UTC
    // midnight, and the next service day's evening runs across it, so neither card's clock is
    // the wire's and neither could be read from its UTC digits.
    const servedWindowPage = async (cursor?: string) => {
      const query = new URLSearchParams({
        field: 'f_slot',
        fixture: 'scheduling',
        start: '2026-09-02',
        end: '2026-09-05',
      });
      if (cursor !== undefined) query.set('cursor', cursor);
      const response = await page.request.get(`/api/options/s_availability?${query.toString()}`);
      expect(response.ok()).toBe(true);
      const body = (await response.json()) as {
        readonly items: readonly {
          readonly value: {
            readonly localDate: string;
            readonly start: string;
            readonly end: string;
          };
        }[];
        readonly nextCursor: string | null;
      };
      return {
        items: body.items.map((item) => item.value),
        nextCursor: body.nextCursor,
      };
    };
    const firstPage = await servedWindowPage();
    expect(firstPage.nextCursor).not.toBeNull();
    const secondPage = await servedWindowPage(firstPage.nextCursor ?? undefined);
    expect(secondPage.nextCursor).toBeNull();
    const windows = [...firstPage.items, ...secondPage.items];
    expect(windows[6]).toMatchObject({
      start: '2026-09-02T22:00:00.000Z',
      end: '2026-09-03T00:00:00.000Z',
    });
    expect(windows[7]).toMatchObject({
      localDate: '2026-09-03',
      start: '2026-09-03T23:00:00.000Z',
      end: '2026-09-04T01:00:00.000Z',
    });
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
    const picker = control(page, 'f_slot').locator('[data-slot-picker]');
    await picker.getByRole('button', { name: /^1, .*September 1st, 2026/ }).click();
    const chosen = picker.locator('[role="option"]').nth(1);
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
