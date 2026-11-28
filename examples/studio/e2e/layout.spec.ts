import { expect, test } from '@playwright/test';

/**
 * The host's width and height budget, measured rather than inspected.
 *
 * The shell is one viewport: a 56px header, a 40px tab strip and exactly three columns in the
 * Questions tab — a 200px tray, the canvas and a 340px rail that exists only while a row is
 * selected. The canvas is the free track, so it is the container minus the tray and the rail with
 * no gap. Rows are 40px, which is why twenty questions fit at 1440×900; and the document itself
 * never scrolls while a form is open.
 */

const SHELL_FIXTURE = 'site_audit';

/** Opens the twenty-question layout specimen and waits for the canvas to paint. */
async function openShell(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/');
  await page.locator(`[data-fixture="${SHELL_FIXTURE}"]`).click();
  await expect(page.locator('[data-region="canvas"]')).toBeVisible();
  await expect(page.locator('[data-canvas-row]').first()).toBeVisible();
}

/** The measured facts one shell viewport must state. */
interface ShellFacts {
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly scrollWidth: number;
  readonly innerWidth: number;
  readonly header: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly tabs: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly tray: { readonly x: number; readonly width: number } | null;
  readonly canvas: {
    readonly x: number;
    readonly width: number;
    readonly top: number;
    readonly bottom: number;
  } | null;
  readonly rail: { readonly x: number; readonly width: number; readonly top: number } | null;
  readonly rowHeights: readonly number[];
  readonly visibleRows: number;
  readonly regions: readonly {
    readonly region: string | null;
    readonly scrollers: number;
    readonly nested: number;
  }[];
  readonly tabsFitted: readonly {
    readonly label: string | null;
    readonly scroll: number;
    readonly client: number;
  }[];
  readonly footerIds: boolean;
}

/** Reads the shell's geometry out of the live document. */
async function measure(page: import('@playwright/test').Page): Promise<ShellFacts> {
  return page.evaluate((): ShellFacts => {
    const rect = (selector: string): DOMRect | null =>
      document.querySelector(selector)?.getBoundingClientRect() ?? null;
    const header = rect('[data-studio-header]');
    const tabs = rect('.studio-tabs > .ui-tabs-list');
    const tray = rect('[data-region="tray"]');
    const canvas = rect('[data-region="canvas"]');
    const rail = rect('[data-region="rail"]');
    const rows = [...document.querySelectorAll('[data-canvas-row]')].map((row) =>
      row.getBoundingClientRect(),
    );
    const visible =
      canvas === null
        ? 0
        : rows.filter((row) => row.top >= canvas.top - 0.5 && row.bottom <= canvas.bottom + 0.5)
            .length;
    const regions = [
      ...document.querySelectorAll(
        '[data-region="tray"], [data-region="canvas"], [data-region="rail"]',
      ),
    ].map((region) => {
      const scrollers = [...region.querySelectorAll('[data-scroll-container]')];
      return {
        region: region.getAttribute('data-region'),
        scrollers: scrollers.length,
        nested: scrollers.filter(
          (scroller) => scroller.querySelector('[data-scroll-container]') !== null,
        ).length,
      };
    });
    return {
      clientHeight: document.documentElement.clientHeight,
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      header:
        header === null
          ? { x: 0, y: 0, width: 0, height: 0 }
          : { x: header.x, y: header.y, width: header.width, height: header.height },
      tabs:
        tabs === null
          ? { x: 0, y: 0, width: 0, height: 0 }
          : { x: tabs.x, y: tabs.y, width: tabs.width, height: tabs.height },
      tray: tray === null ? null : { x: tray.x, width: tray.width },
      canvas:
        canvas === null
          ? null
          : { x: canvas.x, width: canvas.width, top: canvas.top, bottom: canvas.bottom },
      rail: rail === null ? null : { x: rail.x, width: rail.width, top: rail.top },
      rowHeights: [...new Set(rows.map((row) => Math.round(row.height * 100) / 100))],
      visibleRows: visible,
      regions,
      tabsFitted: [...document.querySelectorAll('.studio-tabs .ui-tab')].map((tab) => ({
        label: tab.textContent,
        scroll: tab.scrollWidth,
        client: tab.clientWidth,
      })),
      footerIds: (document.body.textContent ?? '').includes('$F'),
    };
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 2008, height: 1200 },
] as const) {
  test(`three columns, forty-pixel rows and no page scroll at ${String(viewport.width)}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await openShell(page);

    const closed = await measure(page);
    expect(closed.header.height).toBe(56);
    expect(closed.header.y).toBe(0);
    expect(closed.tabs.height).toBe(40);
    expect(closed.tabs.y).toBe(56);
    expect(closed.scrollHeight).toBe(closed.clientHeight);
    expect(closed.tray?.width).toBe(200);
    expect(closed.tray?.x).toBe(0);
    expect(closed.canvas?.width).toBe(viewport.width - 200);
    expect(closed.canvas?.x).toBe(200);
    expect(closed.rail).toBeNull();
    expect(closed.rowHeights).toEqual([40]);
    expect(closed.regions.map((region) => region.region)).toEqual(['tray', 'canvas']);
    expect(closed.regions.every((region) => region.scrollers === 1 && region.nested === 0)).toBe(
      true,
    );
    expect(closed.tabsFitted.every((tab) => tab.scroll <= tab.client + 1)).toBe(true);
    expect(closed.footerIds).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`shell-${String(viewport.width)}.png`) });

    if (viewport.width === 1440) expect(closed.visibleRows).toBeGreaterThanOrEqual(20);

    // Selecting a row opens the 340px rail; the canvas gives up exactly that width.
    await page.locator('[data-question-row="f_site_name"] .studio-row__label').click();
    await expect(page.locator('[data-region="rail"]')).toBeVisible();
    const open = await measure(page);
    expect(open.canvas?.width).toBe(viewport.width - 200 - 340);
    expect(open.rail?.width).toBe(340);
    expect(open.rail?.x).toBe(viewport.width - 340);
    expect((open.tray?.x ?? 0) + (open.tray?.width ?? 0)).toBe(open.canvas?.x);
    expect((open.canvas?.x ?? 0) + (open.canvas?.width ?? 0)).toBe(open.rail?.x);
    expect(open.scrollHeight).toBe(open.clientHeight);
    expect(open.regions.map((region) => region.region)).toEqual(['tray', 'canvas', 'rail']);
    expect(open.regions.every((region) => region.scrollers === 1 && region.nested === 0)).toBe(
      true,
    );
    expect(open.rowHeights).toEqual([40]);
    await page.screenshot({
      path: testInfo.outputPath(`shell-${String(viewport.width)}-rail.png`),
    });
  });
}

test('the shell stacks below 900 without a horizontal scrollbar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openShell(page);

  const stacked = await measure(page);
  expect(stacked.header.height).toBe(56);
  expect(stacked.tabs.height).toBe(40);
  expect(stacked.tray?.width ?? 0).toBe(0);
  expect(stacked.canvas?.width).toBe(390);
  expect(stacked.scrollWidth).toBeLessThanOrEqual(stacked.innerWidth + 1);
  expect(stacked.scrollHeight).toBe(stacked.clientHeight);

  await page.locator('[data-question-row="f_site_name"] .studio-row__label').click();
  await expect(page.locator('[data-region="rail"]')).toBeVisible();
  const open = await measure(page);
  expect(open.rail?.width).toBe(390);
  expect((open.rail?.top ?? 0) >= (open.canvas?.bottom ?? 0) - 1).toBe(true);
  expect(open.scrollWidth).toBeLessThanOrEqual(open.innerWidth + 1);
  expect(open.scrollHeight).toBe(open.clientHeight);
});
