import { expect, test } from '@playwright/test';

/**
 * **One page grid, measured.**
 *
 * The app bar's inner content, the title block, the summary, the tab strip, the form, the rail
 * and the action bar share the same left edge and the same 12-column track. These cases read the
 * rectangle the browser laid out rather than a screenshot.
 */

const VIEWPORTS = [
  { width: 2008, height: 1200 },
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const;

test.describe('the page grid', () => {
  for (const viewport of VIEWPORTS) {
    test(`one edge and one rhythm at ${String(viewport.width)}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/?fixture=signup&width=measure');
      await expect(page.locator('[data-render-tree]')).toBeVisible();
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });

      const measured = await page.evaluate(() => {
        const rect = (selector: string): DOMRect => {
          const element = document.querySelector(selector);
          if (element === null) throw new Error(`no ${selector}`);
          return element.getBoundingClientRect();
        };
        const style = (selector: string): CSSStyleDeclaration => {
          const element = document.querySelector(selector);
          if (element === null) throw new Error(`no ${selector}`);
          return getComputedStyle(element);
        };
        const form = rect('[data-render-tree]');
        const content = rect('.workspace');
        const tabs = rect('.tabs');
        const header = rect('.workspace__header');
        const lede = rect('.workspace__header .lede');
        const bar = rect('.app-bar__identity');
        const major = [
          ...document.querySelectorAll<HTMLElement>('.ax-section, .ax-readout, .ax-sop'),
        ].filter((element) => Number.parseFloat(getComputedStyle(element).borderTopWidth) > 0);
        const sectionGaps: number[] = [];
        for (const section of major) {
          const previous = section.previousElementSibling;
          if (previous === null) continue;
          const previousRect = previous.getBoundingClientRect();
          const currentRect = section.getBoundingClientRect();
          if (previousRect.height > 0)
            sectionGaps.push(Math.round(currentRect.top - previousRect.bottom));
        }
        const section = document.querySelector<HTMLElement>('.ax-section');
        const heading = section?.querySelector<HTMLElement>('h2, h3, h4');
        const grid = section?.querySelector<HTMLElement>('.ax-grid');
        const headingToField =
          heading === undefined || heading === null || grid === undefined || grid === null
            ? null
            : Math.round(grid.getBoundingClientRect().top - heading.getBoundingClientRect().bottom);
        const binding = document.querySelector<HTMLElement>('[data-binding="f_full_name"]');
        const label = binding?.querySelector<HTMLElement>('label');
        const input = binding?.querySelector<HTMLElement>('input');
        const labelToInput =
          label === undefined || label === null || input === undefined || input === null
            ? null
            : Math.round(input.getBoundingClientRect().top - label.getBoundingClientRect().bottom);
        const inputStyle = input === undefined || input === null ? null : getComputedStyle(input);
        const chromeSelectors = [
          '.app-bar',
          '.workspace__header',
          '.tabs',
          '.workspace__main',
          '.workspace__rail',
          '.action-bar',
          '.app-footer',
        ];
        const rounded = chromeSelectors
          .flatMap((selector) => [...document.querySelectorAll(selector)])
          .map((element) => ({
            element: element.className,
            radius: getComputedStyle(element).borderRadius,
            shadow: getComputedStyle(element).boxShadow,
          }))
          .filter((entry) => entry.radius !== '0px' || entry.shadow !== 'none');
        const railElement = document.querySelector<HTMLElement>('.workspace__rail');
        const rail = railElement?.getBoundingClientRect();
        const railContent = railElement?.firstElementChild?.getBoundingClientRect();
        return {
          edges: {
            bar: bar.left,
            header: header.left,
            summary: lede.left,
            tabs: tabs.left,
            form: form.left,
          },
          contentWidth: content.width,
          formWidth: form.width,
          formDataWidth: document.querySelector('[data-render-tree]')?.getAttribute('data-width'),
          tabsHeight: tabs.height,
          headerPadding: {
            top: Number.parseFloat(style('.workspace__header').paddingTop),
            bottom: Number.parseFloat(style('.workspace__header').paddingBottom),
          },
          sectionGaps,
          headingToField,
          rowGap: grid === undefined || grid === null ? null : style('.ax-section .ax-grid').rowGap,
          labelToInput,
          input:
            inputStyle === null
              ? null
              : {
                  height: Math.round(input?.getBoundingClientRect().height ?? 0),
                  radius: inputStyle.borderRadius,
                  border: inputStyle.borderTopWidth,
                },
          rounded,
          rail:
            rail === undefined
              ? null
              : {
                  left: Math.round(rail.left),
                  top: Math.round(rail.top),
                  width: Math.round(rail.width),
                  bottom: Math.round(rail.bottom),
                },
          railContentLeft: railContent === undefined ? null : Math.round(railContent.left),
          formRight: Math.round(form.right),
          formBottom: Math.round(form.bottom),
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      console.log(`grid ${String(viewport.width)} ${JSON.stringify(measured)}`);

      const edge = measured.edges.bar;
      for (const [name, left] of Object.entries(measured.edges)) {
        expect(Math.abs(left - edge), `${name} left edge`).toBeLessThanOrEqual(1);
      }
      // The tab strip is an action row, not decoration: it is the hit target, and 44px is the
      // system floor (`--ax-touch-height`). The 1px hairline below the labels is part of the
      // strip's box, so the measured height is the target plus that border.
      expect(measured.tabsHeight).toBeGreaterThanOrEqual(44);
      expect(measured.tabsHeight).toBeLessThanOrEqual(45.5);
      expect(measured.headerPadding.top).toBe(32);
      expect(measured.headerPadding.bottom).toBe(24);
      expect(measured.sectionGaps.length).toBeGreaterThan(0);
      for (const gap of measured.sectionGaps)
        expect(Math.abs(gap - 40), 'section gap').toBeLessThanOrEqual(1);
      expect(measured.headingToField).toBe(12);
      expect(measured.rowGap).toBe('20px');
      expect(measured.labelToInput).toBe(6);
      expect(measured.input?.height).toBe(44);
      expect(measured.input?.radius).toBe('0px');
      expect(measured.input?.border).toBe('1px');
      expect(measured.rounded).toEqual([]);
      expect(measured.overflow).toBeLessThanOrEqual(1);

      if (viewport.width >= 1200) {
        expect(Math.abs(measured.formWidth - measured.contentWidth * (8 / 12))).toBeLessThanOrEqual(
          2,
        );
        expect(measured.rail).not.toBeNull();
        expect(measured.railContentLeft).toBeGreaterThanOrEqual(measured.formRight + 31);
        expect(measured.rail?.width).toBeGreaterThanOrEqual(320);
        expect(measured.rail?.width).toBeLessThanOrEqual(440);
      } else {
        expect(measured.rail?.top).toBeGreaterThanOrEqual(measured.formBottom - 1);
        expect(Math.abs(measured.formWidth - measured.contentWidth)).toBeLessThanOrEqual(2);
      }
    });
  }

  test('1040 keeps the rail under the form, and narrow is a 390 column at the grid edge', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/?fixture=signup&width=measure');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const below = await page.evaluate(() => {
      const form = document.querySelector('[data-render-tree]')?.getBoundingClientRect();
      const rail = document.querySelector('.workspace__rail')?.getBoundingClientRect();
      return form !== undefined && rail !== undefined ? rail.top >= form.bottom - 1 : false;
    });
    expect(below).toBe(true);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?fixture=signup&width=narrow');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const narrow = await page.evaluate(() => {
      const form = document.querySelector('[data-render-tree]')?.getBoundingClientRect();
      const header = document.querySelector('.workspace__header')?.getBoundingClientRect();
      return { width: form?.width ?? 0, left: form?.left ?? 0, header: header?.left ?? 0 };
    });
    expect(narrow.width).toBe(390);
    expect(Math.abs(narrow.left - narrow.header)).toBeLessThanOrEqual(1);
  });

  test('the action bar never overlaps a focusable control at 1440, 640 and 390', async ({
    page,
  }) => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 640, height: 450 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/?fixture=signup&width=measure');
      await expect(page.locator('[data-render-tree]')).toBeVisible();
      const controls = page.locator(
        '[data-render-tree] input, [data-render-tree] select, [data-render-tree] textarea, [data-render-tree] button, [data-render-tree] a[href], [data-render-tree] [tabindex]:not([tabindex="-1"])',
      );
      const count = await controls.count();
      for (let index = 0; index < count; index += 1) {
        const control = controls.nth(index);
        if (!(await control.isVisible())) continue;
        await control.scrollIntoViewIfNeeded();
        const hit = await control.evaluate((element) => {
          const bar = document.querySelector('[data-action-bar]')?.getBoundingClientRect();
          const rect = element.getBoundingClientRect();
          if (bar === undefined) return 'missing';
          const intersects =
            rect.left < bar.right &&
            rect.right > bar.left &&
            rect.top < bar.bottom &&
            rect.bottom > bar.top;
          return intersects ? 'overlap' : 'clear';
        });
        expect(hit, `control ${String(index)} at ${String(viewport.width)}`).toBe('clear');
      }
    }
  });
});
