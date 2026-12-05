import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { goToStep, input, openFixture, openSettings, readiness, submit } from './journeys.js';

/**
 * **The appearance contract and the audit's interaction fixes.**
 *
 * The theme panel is proved by measurement: the scheme changes the computed background and
 * survives a reload, and density changes the token and the rendered control height. The rest of
 * the file covers the two accessibility blockers an independent audit raised: focus and
 * announcement after a submit, and per-page readiness in a wizard.
 */

async function background(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

async function openAppearance(page: Page): Promise<void> {
  await openSettings(page);
}

test.describe('the theme panel', () => {
  test('changes the scheme and the computed background, and persists across reload', async ({
    page,
  }) => {
    await page.goto('/');
    await openAppearance(page);
    const before = await background(page);

    await page.locator('[data-theme-scheme]').selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', 'dark');
    const after = await background(page);
    expect(after).not.toBe(before);
    expect(after).toBe('rgb(15, 15, 17)');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', 'dark');
    expect(await background(page)).toBe(after);
  });

  test('states the one accent and the token-driven shape, with no selector to drift from them', async ({
    page,
  }) => {
    await page.goto('/');
    await openAppearance(page);

    await expect(page.locator('[data-token="accent"]')).toHaveText('#2b5cff');
    await expect(page.locator('[data-token="radius"]')).toHaveText('4px');
    const applied = await page.evaluate(() => ({
      accent: getComputedStyle(document.documentElement).getPropertyValue('--ax-accent').trim(),
      radius: getComputedStyle(document.documentElement).getPropertyValue('--ax-radius-sm').trim(),
    }));
    expect(applied.accent).toBe('#2b5cff');
    expect(applied.radius).toBe('4px');
    // One accent is the system: there is no second accent control to move it.
    await expect(page.locator('[data-theme-accent]')).toHaveCount(0);
    await expect(page.locator('[data-theme-radius]')).toHaveCount(0);

    // A host restates the shape token the way it restates any other override, and the demo's
    // readout follows the value the page actually paints.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--ax-radius-sm', '12px');
    });
    await expect(page.locator('[data-token="radius"]')).toHaveText('12px');
  });

  test('density tightens spacing and never shrinks the target', async ({ page }) => {
    await page.goto('/');
    await openAppearance(page);
    const primary = page.locator('[data-fixture-open]').first();
    const comfortable = await primary.boundingBox();
    if (comfortable === null) throw new Error('the primary action has no box');
    expect(comfortable.height).toBeGreaterThanOrEqual(32);

    await page.locator('[data-theme-density]').selectOption('compact');
    await expect(page.locator('[data-token="space-5"]')).toHaveText('16px');
    const compact = await primary.boundingBox();
    if (compact === null) throw new Error('the primary action has no box after the change');
    // The density buys space between blocks; it never shrinks the action itself.
    expect(compact.height).toBe(comfortable.height);
  });
});

test.describe('the token a component state paints with', () => {
  test('outlines the active candidate with --ax-focus-ring, not the accent', async ({ page }) => {
    // The catalog fixture is the page that paints a searched listbox; the arrow key is what puts a
    // candidate under the active marker.
    await page.goto('/?fixture=catalog');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const field = page.locator('[data-binding="f_measure"]');
    await field.getByRole('combobox').click();
    await page.keyboard.press('ArrowDown');

    const active = field.locator('[role="option"][data-active]');
    await expect(active).toBeVisible();
    // The two roles share a value in the shipped sheet, so the test restates the ring alone and
    // reads it back: a rule painted from `--ax-accent` would not move.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--ax-focus-ring', '#b42318');
    });
    const ring = await active.evaluate((element) => {
      const style = getComputedStyle(element);
      return { color: style.outlineColor, outlineStyle: style.outlineStyle };
    });
    expect(ring.outlineStyle).toBe('solid');
    expect(ring.color).toBe('rgb(180, 35, 24)');
  });
});

test.describe('the workspace at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the gallery and the form do not scroll horizontally', async ({ page }) => {
    await page.goto('/');
    await expectNoHorizontalOverflow(page, 'landing at 390px');
    await openFixture(page, 'signup');
    await expectNoHorizontalOverflow(page, 'signup form at 390px');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-readiness]')).toBeVisible();
  });
});

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const measured = await page.evaluate(() => {
    const viewport = window.innerWidth;
    const overflowing: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.right > viewport + 0.5 || rect.left < -0.5) {
        overflowing.push(
          `${element.tagName.toLowerCase()}:${(element.textContent ?? '').slice(0, 30)}`,
        );
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      overflowing: overflowing.slice(0, 10),
    };
  });
  expect(measured.scrollWidth, `${label}: document width`).toBeLessThanOrEqual(
    measured.clientWidth + 1,
  );
  expect(measured.overflowing, `${label}: elements past the viewport`).toEqual([]);
}

test.describe('the record controls', () => {
  test('reset returns the form to the bundled seed', async ({ page }) => {
    await openFixture(page, 'signup');
    await input(page, 'f_full_name').fill('Changed name');
    await expect(input(page, 'f_full_name')).toHaveValue('Changed name');
    await openSettings(page);
    await page.getByRole('button', { name: 'Reset record' }).click();
    await expect(input(page, 'f_full_name')).toHaveValue('Ada Lovelace');
  });
});

test.describe('a submit outcome moves focus', () => {
  test('success focuses the receipt heading and announces the outcome', async ({ page }) => {
    await openFixture(page, 'signup');
    await submit(page);
    await expect(page.locator('[data-submit-status]')).toContainText(
      'Your answers have been recorded.',
    );
    await expect(
      page.getByRole('heading', { name: 'Your form was sent', exact: true }),
    ).toBeFocused();
  });

  test('a server refusal announces as an alert without stealing focus', async ({ page }) => {
    await openFixture(page, 'signup', 'drifted');
    await input(page, 'f_budget').fill('1.00');
    await page.getByRole('button', { name: 'Submit', exact: true }).click();

    const refusal = page.locator('#submission-error');
    await expect(refusal).toBeVisible();
    await expect(refusal).toHaveAttribute('role', 'alert');
    await expect(refusal).toContainText('The server refused the submission, so nothing was sent.');
    await expect(refusal).not.toBeFocused();
  });
});

test.describe('per-page readiness in a wizard', () => {
  test('refuses the forward move and states the reason beside it', async ({ page }) => {
    await openFixture(page, 'home-inspection');
    await input(page, 'f_property_ref').fill('');
    await input(page, 'f_property_ref').blur();

    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    // The footer is the wizard's navigation. Next stays enabled, refuses on the press, states
    // the reason on the page, and sends focus to the summary that lists the reason.
    const next = page.locator('[data-wizard-next]');
    await expect(next).toBeEnabled();
    await expect(page.locator('#step-next-reason')).toHaveCount(0);
    await next.click();
    await expect(page.locator('#step-next-reason')).toBeVisible();
    await expect(page.locator('#step-next-reason')).toContainText('1 issue');
    await expect(page.locator('[data-error-summary]')).toBeFocused();

    await input(page, 'f_property_ref').fill('PROP-42');
    await next.click();
    await expect(page.getByRole('heading', { name: 'Safety checks' })).toBeVisible();
  });

  test('a row-scoped failure on a later page does not block an earlier page', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await goToStep(page, 'Rooms and measures');

    // A member of a repeating record on page two is required and cleared: the page is blocked,
    // but the first page's readiness is its own.
    const row = page.locator('[data-records="f_measures"] [data-row]').first();
    await row.locator('[data-binding="f_room_name"] input').fill('');
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    // The second page is also the last, so its forward action is Submit and states the reason.
    await expect(page.locator('[data-wizard-submit]')).toBeDisabled();
    await expect(page.locator('#step-submit-reason')).toContainText('issue');

    await goToStep(page, 'Assessment');
    await expect(page.locator('#step-submit-reason')).toHaveCount(0);
    await expect(
      page.locator('[data-stepper-step]').filter({ hasText: 'Rooms and measures' }),
    ).toBeEnabled();
  });
});
