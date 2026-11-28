import { expect, test } from '@playwright/test';
import { openFixture } from './journeys.js';

/**
 * **The workspace is one grid, measured.**
 *
 * The tab bar is a horizontal workspace pivot above the content; the form is the primary column
 * and the context rail the secondary one on a wide screen. The width control changes the form's
 * measure without starving it. These cases read the numbers the browser laid out.
 */
test.describe('the workspace grid', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('measure: form is the primary column, rail is secondary, tabs are a row', async ({
    page,
  }) => {
    await page.goto('/?fixture=scheduling&width=measure');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const layout = await page.evaluate(() => {
      const box = (selector: string): { x: number; y: number; w: number; h: number } => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        if (rect === undefined) throw new Error(`no ${selector}`);
        return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
      };
      const main = box('.workspace__main');
      const form = box('[data-render-tree]');
      const rail = box('.workspace__rail');
      const tabs = document.querySelector('.tabs');
      if (tabs === null) throw new Error('no tab list');
      return {
        main,
        form,
        rail,
        content: box('.workspace'),
        tabsDirection: getComputedStyle(tabs).flexDirection,
        viewport: window.innerWidth,
        leftGutter: form.x - main.x,
        rightGutter: main.x + main.w - (form.x + form.w),
      };
    });
    expect(layout.tabsDirection).toBe('row');
    expect(layout.form.w).toBeGreaterThanOrEqual(600);
    expect(layout.rail.w).toBeGreaterThanOrEqual(320);
    expect(layout.rail.w).toBeLessThanOrEqual(380);
    // The content is paired with the rail, so it need not fill the whole viewport; the form
    // inside its column must still sit between equal gutters.
    expect(Math.abs(layout.leftGutter - layout.rightGutter)).toBeLessThanOrEqual(1);
    expect(layout.content.w / layout.viewport).toBeGreaterThanOrEqual(0.8);
  });

  test('fill uses the content column; narrow is a 390 device column with a fixed bar', async ({
    page,
  }) => {
    await page.goto('/?fixture=scheduling&width=fill');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const fill = await page
      .locator('[data-render-tree]')
      .evaluate((element) => element.getBoundingClientRect().width);
    expect(fill).toBeGreaterThanOrEqual(900);

    await page.goto('/?fixture=scheduling&width=narrow');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const narrow = await page.evaluate(() => ({
      width: document.querySelector('[data-render-tree]')?.getBoundingClientRect().width ?? 0,
      action: getComputedStyle(document.querySelector('[data-action-bar]') ?? document.body)
        .position,
      railBelow:
        (document.querySelector('.workspace__rail')?.getBoundingClientRect().top ?? 0) >
        (document.querySelector('.workspace__main')?.getBoundingClientRect().bottom ?? 0),
    }));
    expect(narrow.width).toBe(390);
    expect(narrow.action).toBe('fixed');
    expect(narrow.railBelow).toBe(true);
  });

  test('the rail drops below the form below 1100 px', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/?fixture=scheduling&width=measure');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const below = await page.evaluate(() => {
      const main = document.querySelector('.workspace__main')?.getBoundingClientRect();
      const rail = document.querySelector('.workspace__rail')?.getBoundingClientRect();
      return main !== undefined && rail !== undefined && rail.top >= main.bottom - 1;
    });
    expect(below).toBe(true);
  });

  test('the rail names a media file and a signature, never a raw object or reference', async ({
    page,
  }) => {
    await page.goto('/?fixture=scheduling&width=measure');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const text = await page.locator('.workspace__rail').innerText();
    expect(text).not.toContain('[object Object]');
    expect(text).toContain('1 file · image/jpeg · 2 KB');
    expect(text).toContain('Signed ·');
    expect(text).not.toMatch(/^field\./m);
  });

  test('390 px is a single column with no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?fixture=scheduling&width=narrow');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    expect(await page.locator('.tabs').evaluate((el) => getComputedStyle(el).flexDirection)).toBe(
      'row',
    );
  });
});

test.describe('the app bar', () => {
  test('is on the gallery and the form, and its breadcrumb returns to the gallery', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.app-bar')).toBeVisible();
    await expect(page.locator('.app-bar__crumbs')).toHaveText('Forms');

    await openFixture(page, 'scheduling');
    await expect(page.locator('.app-bar__crumbs')).toContainText('Forms');
    await expect(page.locator('.app-bar__crumbs [aria-current="page"]')).toHaveText(
      'Service visit',
    );
    await page.locator('[data-back-to-fixtures]').click();
    await expect(page.locator('.landing')).toBeVisible();
  });

  test('stays at the top after scrolling, and the skip link focuses the main region', async ({
    page,
  }) => {
    await openFixture(page, 'scheduling');
    await page.evaluate(() => {
      window.scrollTo(0, 600);
    });
    await expect(page.locator('.app-bar')).toBeInViewport();
    expect(await page.locator('.app-bar').evaluate((el) => el.getBoundingClientRect().top)).toBe(0);

    // The skip link is the first focusable element in document order. A route change focuses
    // the main region (the SPA's own announcement), so this case focuses the link directly.
    expect(
      await page.evaluate(() => {
        const first = document.querySelector<HTMLElement>(
          'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])',
        );
        return first?.classList.contains('skip-link') ?? false;
      }),
    ).toBe(true);
    const skip = page.locator('.skip-link');
    await skip.focus();
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement?.id === 'main-content')).toBe(true);
  });
});
