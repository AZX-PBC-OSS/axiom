import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * The rail at 200 percent, measured rather than inspected.
 *
 * A browser at 200 percent gives the page half the CSS pixels, which is the same viewport a
 * 1280-pixel window has at 640. The identity line used to be one `nowrap` line ending in an
 * ellipsis, and then a two-line clamp, so the row an author had just selected was the one fact
 * the rail hid; the write row kept three columns in a rail too narrow to hold them. This measures
 * the title's own scroll against its client box and the write row's resolved tracks in both the
 * wide and the 640px rail, so a stylesheet that clips again or an unconditional fallback fails
 * here rather than in a screenshot nobody reads.
 */

const LONG_NAME =
  'The name of the site as it appears on the register and on every notice sent to its occupant, including the full legal description the register holds for the parcel, its access easements and the emergency plan for the site, together with the names of every registered easement holder and the exact wording the site’s occupier asked to have printed beneath it on the notice';

/** Opens the site audit and selects the question whose name can be made long. */
async function openSiteName(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('[data-fixture="site_audit"]').click();
  await page.locator('[data-question-row="f_site_name"] .studio-row__label').click();
  await expect(page.locator('[data-region="rail"]')).toBeVisible();
}

/** Opens the risk question's first choice and gives it an alternative to write. */
async function openWriteRow(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('[data-fixture="site_audit"]').click();
  await page.locator('[data-question-row="f_risk_level"] .studio-row__label').click();
  await expect(page.locator('[data-region="rail"]')).toBeVisible();

  // A choice's availability opens the alternatives editor, where a write has its kind, its
  // answer and a remove control.
  const availability = page.locator('[data-availability="low"]');
  await availability.locator(':scope > summary').click();
  // The comparison is a developer surface; open it before writing the condition that makes an
  // alternative available.
  await availability.getByText('Write when this choice can be picked').click();
  await availability.getByLabel('Picked only when').fill('f_staff_on_site > 0');
  await availability.getByLabel('Picked only when').press('Enter');
  await availability.getByRole('button', { name: 'Add an alternative' }).click();
}

/** The number of columns one write row resolves to. */
async function writeTracks(page: Page): Promise<number> {
  const tracks = await page.evaluate(() => {
    const row = document.querySelector('.studio-suggestion__row');
    if (!(row instanceof HTMLElement)) return null;
    const columns = window.getComputedStyle(row).gridTemplateColumns;
    return columns.split(/\s+/u).filter((track) => track !== '').length;
  });
  if (tracks === null) throw new Error('the rail has no write row');
  return tracks;
}

test('the rail identity line takes every line at 200 percent', async ({ page }) => {
  // 200 percent of 1280 by 800 is a 640 by 400 CSS viewport. The media queries and the rail's
  // container both see that width, which is what an enlarged page really gives them.
  await page.setViewportSize({ width: 640, height: 400 });
  await openSiteName(page);

  // The question field belongs to the rail. The Checks panel stays mounted behind another tab
  // and its own "Question" control would answer a page-wide label lookup.
  const question = page.locator('[data-region="rail"]').getByLabel('Question', { exact: true });
  await question.fill(LONG_NAME);
  await question.press('Enter');
  await expect(page.locator('.studio-rail__title')).toHaveText(LONG_NAME);

  const title = await page.evaluate(() => {
    const element = document.querySelector('.studio-rail__title');
    if (!(element instanceof HTMLElement)) return null;
    return {
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      lineHeight: Number.parseFloat(window.getComputedStyle(element).lineHeight),
    };
  });
  expect(title).not.toBeNull();
  if (title === null) throw new Error('the rail has no identity line');
  // The name is the author's own and needs more than three lines, so a two-line clamp or a fixed
  // block size would leave content taller than the box. Wrapping keeps both measurements equal.
  expect(title.scrollHeight).toBeGreaterThan(title.lineHeight * 3);
  expect(title.scrollHeight).toBeLessThanOrEqual(title.clientHeight);
  expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
});

test('a write row keeps its three columns in a wide rail', async ({ page }) => {
  // Between 641 and 900 CSS pixels the rail is a full-width sheet, so its container query sees a
  // wide measure and the row keeps kind, answer and remove side by side.
  await page.setViewportSize({ width: 820, height: 800 });
  await openWriteRow(page);
  expect(await writeTracks(page)).toBe(3);
});

test('a write row falls back to one column in a narrow rail', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 });
  await openWriteRow(page);
  expect(await writeTracks(page)).toBe(1);
});

test('a row action menu stays inside the canvas scrollport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.locator('[data-fixture="site_audit"]').click();

  const trigger = page.locator('[data-question-row] button[aria-label^="Actions for"]').last();
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();

  const geometry = await page.evaluate(() => {
    const menuElement = document.querySelector('.ui-menu-content');
    const scrollport = document.querySelector('.studio-canvas__scroll');
    if (!(menuElement instanceof HTMLElement) || !(scrollport instanceof HTMLElement)) {
      return null;
    }
    const menuRect = menuElement.getBoundingClientRect();
    const scrollRect = scrollport.getBoundingClientRect();
    return {
      menu: {
        left: menuRect.left,
        top: menuRect.top,
        right: menuRect.right,
        bottom: menuRect.bottom,
      },
      scrollport: {
        left: scrollRect.left,
        top: scrollRect.top,
        right: scrollRect.right,
        bottom: scrollRect.bottom,
      },
    };
  });
  expect(geometry).not.toBeNull();
  if (geometry === null) throw new Error('the menu or canvas scrollport is missing');
  expect(geometry.menu.top).toBeGreaterThanOrEqual(geometry.scrollport.top);
  expect(geometry.menu.bottom).toBeLessThanOrEqual(geometry.scrollport.bottom);
  expect(geometry.menu.left).toBeGreaterThanOrEqual(geometry.scrollport.left);
  expect(geometry.menu.right).toBeLessThanOrEqual(geometry.scrollport.right);
  expect(geometry.menu.top).toBeGreaterThanOrEqual(0);
  expect(geometry.menu.bottom).toBeLessThanOrEqual(800);
});

test('a tray tooltip remains visible beyond its scrollport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.locator('[data-fixture="site_audit"]').click();
  await page.waitForLoadState('networkidle');

  const trigger = page.locator('[data-tray-item="list_text"]');
  await trigger.scrollIntoViewIfNeeded();
  // Finish the pointer interaction before proving focus opens the tooltip. Radix deliberately
  // suppresses focus opening while its trigger's pointer-down latch is set.
  await page.mouse.move(0, 0);
  await trigger.focus();
  await expect(trigger).toBeFocused();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();

  const geometry = await page.evaluate(() => {
    const tooltipElement = document.querySelector('.ui-tooltip-content');
    const scrollport = document.querySelector('.studio-tray__scroll');
    if (!(tooltipElement instanceof HTMLElement) || !(scrollport instanceof HTMLElement)) {
      return null;
    }
    const tooltipRect = tooltipElement.getBoundingClientRect();
    return {
      tooltip: {
        left: tooltipRect.left,
        top: tooltipRect.top,
        right: tooltipRect.right,
        bottom: tooltipRect.bottom,
      },
      scrollportRight: scrollport.getBoundingClientRect().right,
      visibleAtOuterEdge: tooltipElement.contains(
        document.elementFromPoint(tooltipRect.right - 4, tooltipRect.top + 4),
      ),
    };
  });
  expect(geometry).not.toBeNull();
  if (geometry === null) throw new Error('the tooltip or tray scrollport is missing');
  // The tooltip is allowed to overflow the tray. What matters is that the overflow is painted,
  // not clipped, and remains inside the viewport where the author can read it.
  expect(geometry.tooltip.right).toBeGreaterThan(geometry.scrollportRight);
  expect(geometry.visibleAtOuterEdge).toBe(true);
  expect(geometry.tooltip.left).toBeGreaterThanOrEqual(0);
  expect(geometry.tooltip.right).toBeLessThanOrEqual(1280);
  expect(geometry.tooltip.top).toBeGreaterThanOrEqual(0);
  expect(geometry.tooltip.bottom).toBeLessThanOrEqual(800);
});

test('a container dialog covers the viewport rather than the rail that opened it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.locator('[data-fixture="site_audit"]').click();
  await page.locator('[data-container-row="section"] .studio-row__label').first().click();

  const rail = page.locator('[data-region="rail"]');
  await rail.getByRole('button', { name: /^Remove /u }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  const geometry = await page.evaluate(() => {
    const overlay = document.querySelector('.ui-dialog-overlay');
    const content = document.querySelector('.ui-dialog-content');
    if (!(overlay instanceof HTMLElement) || !(content instanceof HTMLElement)) return null;
    const overlayRect = overlay.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    return {
      overlay: {
        left: overlayRect.left,
        top: overlayRect.top,
        right: overlayRect.right,
        bottom: overlayRect.bottom,
      },
      content: {
        left: contentRect.left,
        right: contentRect.right,
        center: contentRect.left + contentRect.width / 2,
      },
    };
  });
  expect(geometry).not.toBeNull();
  if (geometry === null) throw new Error('the dialog has no geometry');
  expect(geometry.overlay).toEqual({ left: 0, top: 0, right: 1280, bottom: 800 });
  expect(geometry.content.center).toBeCloseTo(640, 0);
  expect(geometry.content.left).toBeGreaterThanOrEqual(0);
  expect(geometry.content.right).toBeLessThanOrEqual(1280);
});
