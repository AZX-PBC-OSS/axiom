import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  control,
  goToLastStep,
  goToStep,
  input,
  openFixture,
  openSettings,
  report,
  rowKeys,
  sign,
  submit,
} from './journeys.js';

/**
 * Locale-aware comma-decimal numeric entry, percentage suffix and empty-value safety,
 * quantity inline layout and stepping, rank keyboard ordering, and repeating row reordering.
 */

async function committedValues(page: Page): Promise<Record<string, unknown>> {
  return page.locator('[data-committed-field]').evaluateAll((nodes) => {
    const out: Record<string, unknown> = {};
    for (const node of nodes) {
      const id = node.getAttribute('data-committed-field');
      if (id === null) continue;
      const value: unknown = JSON.parse(node.textContent ?? 'null');
      if (value !== null) out[id] = value;
    }
    return out;
  });
}

test.describe('controls and locales', () => {
  test('accepts comma-decimal money in es and de locales and renders clean percentage controls', async ({
    page,
  }) => {
    // Spanish comma-decimal money entry on the served signup workspace.
    await openFixture(page, 'signup');
    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'es', exact: true })
      .click();
    const budget = input(page, 'f_budget');
    await budget.fill('245,75');
    await budget.blur();
    await expect(control(page, 'f_budget').locator('[data-value-display]')).toContainText('245,75');

    // German comma-decimal money & decimal/integer percentage on preference-profile.
    await page.goto('/?fixture=controls&doc=preference-profile&locale=de');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await page.locator('[data-wizard-next]').click();
    await expect(page.locator('[data-step="step_choices"]')).toBeVisible();

    // Empty integer and decimal percentage fields must never render literal "undefined%".
    const completion = control(page, 'f_completion');
    const weight = control(page, 'f_weight');
    await expect(completion).not.toContainText('undefined');
    await expect(weight).not.toContainText('undefined');
    await expect(completion.locator('.ax-control-suffix')).toHaveText('%');
    await expect(weight.locator('.ax-control-suffix')).toHaveText('%');

    // Step integer percentage up and type a German comma-decimal percentage & fee.
    await completion.locator('.ax-stepper__button').nth(1).click();
    await expect.poll(async () => (await committedValues(page))['f_completion']).toBe(1);
    await expect(completion.locator('[data-value-display]')).toHaveText('1%');

    const weightInput = weight.locator('input');
    await weightInput.fill('0,75');
    await weightInput.blur();
    await expect.poll(async () => (await committedValues(page))['f_weight']).toBe('0.75');
    await expect(weight.locator('[data-value-display]')).toHaveText('0,75%');

    const feeInput = control(page, 'f_fee').locator('input');
    await feeInput.fill('125,50');
    await feeInput.blur();
    await expect
      .poll(async () => (await committedValues(page))['f_fee'])
      .toEqual({ minor: '12550', currency: 'AUD', scale: 2 });
  });

  test('renders quantity inline at 390x844, steps from empty, and switches units cleanly', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    // Integer quantity stepper starting empty.
    await page.goto('/?fixture=controls&doc=record-lookups');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const hours = control(page, 'f_hours');
    const increase = hours.getByRole('button', { name: 'Increase Hours' });
    await increase.click();
    await expect
      .poll(async () => (await committedValues(page))['f_hours'])
      .toEqual({ value: '1', unit: 'hour' });

    // Inline layout: stepper buttons, input, and unit select sit on one horizontal band with no overflow.
    const boxes = await hours.locator('.ax-quantity > *').evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, right: rect.right };
      }),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(3);
    const firstTop = boxes[0]?.top ?? 0;
    for (const box of boxes) {
      expect(Math.abs(box.top - firstTop)).toBeLessThanOrEqual(4);
      expect(box.right).toBeLessThanOrEqual(390);
    }

    // Decimal quantity unit switch preserves the amount and updates the unit.
    await page.goto('/?fixture=controls&doc=quantity-measures');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const amountField = control(page, 'f_amount').first();
    const unitSelect = amountField.locator('select');
    await unitSelect.selectOption('lm');
    await expect(unitSelect).toHaveValue('lm');
    await expect
      .poll(async () => {
        const measures = (await committedValues(page))['f_measures'] as
          | readonly { readonly f_amount?: { readonly value?: string; readonly unit?: string } }[]
          | undefined;
        return measures?.[0]?.f_amount;
      })
      .toEqual({ value: '12.5', unit: 'lm' });
  });

  test('adds, reorders with focus retention, removes, and submits a ranking on request-info', async ({
    page,
  }) => {
    await openFixture(page, 'request-info');
    const rank = control(page, 'f_ranking');
    const items = rank.locator('.ax-rank-item .ax-rank-label');
    await expect(items).toHaveText(['manchego', 'cheddar']);

    // Add the remaining favourite ("brie") to the ranking.
    await rank.locator('select').selectOption({ label: 'brie' });
    await expect(items).toHaveText(['manchego', 'cheddar', 'brie']);

    // Move "brie" up twice via keyboard activation and verify focus follows the moved row.
    const moveBrieUp = rank.getByRole('button', { name: 'Move brie up' });
    await moveBrieUp.focus();
    await page.keyboard.press('Enter');
    await expect(items).toHaveText(['manchego', 'brie', 'cheddar']);
    await expect(rank.getByRole('button', { name: 'Move brie up' })).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(items).toHaveText(['brie', 'manchego', 'cheddar']);
    // At index 0 Move Up is disabled, so focus moves to Move brie down.
    await expect(rank.getByRole('button', { name: 'Move brie down' })).toBeFocused();

    // Remove "cheddar", sign, and submit the reordered ranking.
    await rank.getByRole('button', { name: 'Remove cheddar' }).click();
    await expect(items).toHaveText(['brie', 'manchego']);
    await sign(page);

    const sent = page.waitForRequest((request) => request.url().includes('/submissions'));
    await submit(page);
    const posted = JSON.parse((await sent).postData() ?? '{}') as {
      readonly values?: { readonly f_ranking?: readonly string[] };
    };
    expect(posted.values?.f_ranking).toEqual(['brie', 'manchego']);
    const sealed = await report(page);
    expect(sealed['schemaId']).toBe('s_request_info');
  });

  test('reorders repeating record rows on home-inspection and preserves order on submission', async ({
    page,
  }) => {
    await openFixture(page, 'home-inspection');
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');

    const beforeKeys = await rowKeys(page, 'f_measures');
    expect(beforeKeys.length).toBe(2);
    const secondRow = page.locator('[data-records="f_measures"] [data-row]').nth(1);
    const moveUp = secondRow.getByRole('button', { name: /^Move .* up$/u });
    await moveUp.click();

    await expect
      .poll(async () => rowKeys(page, 'f_measures'))
      .toEqual([beforeKeys[1], beforeKeys[0]]);
    await expect(page.locator('[data-rows-status]')).toContainText('position 1 of 2');

    // Repair baseline so server audit passes, sign, and submit; verify reordered rows in submission.
    await input(page, 'f_baseline').fill('50');
    await input(page, 'f_baseline').blur();
    await goToLastStep(page);
    await sign(page);

    const sent = page.waitForRequest((request) => request.url().includes('/submissions'));
    await submit(page);
    const posted = JSON.parse((await sent).postData() ?? '{}') as {
      readonly values?: { readonly f_measures?: readonly { readonly f_measure_label?: string }[] };
    };
    expect(posted.values?.f_measures?.map((row) => row.f_measure_label)).toEqual([
      beforeKeys[1],
      beforeKeys[0],
    ]);
    const sealed = await report(page);
    expect(sealed['status']).toBe('PASS');
  });
});
