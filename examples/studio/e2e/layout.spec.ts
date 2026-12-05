import { expect, test } from '@playwright/test';
import { openFixture, pageTab, speakLocale } from './journeys.js';

/**
 * What the rendered page has to measure and show, rather than what its stylesheet says.
 *
 * The shell is one viewport: a 56px header, a 40px tab strip and exactly three columns in the
 * Questions tab — a 200px tray, the canvas and a 340px rail that exists only while a row is
 * selected. The canvas is the free track, so it is the container minus the tray and the rail with
 * no gap. Rows are 40px, which is why twenty questions fit at 1440×900; and the document itself
 * never scrolls while a form is open.
 *
 * The same lane measures what a unit test cannot, because jsdom lays nothing out and computes no
 * cascade: the kit's gallery at the widths a phone gives it, the keyboard bypass at the top of
 * every screen, the focus ring a keyboard author actually sees, and the shape a failing checklist
 * row keeps when colour is gone.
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

/** The 18 field shapes the tray offers, in the order and words the compact add menu paints. */
const SPANISH_SHAPES = [
  'Texto corto',
  'Texto largo',
  'Número',
  'Número entero',
  'Porcentaje',
  'Dinero',
  'Sí / No',
  'Fecha',
  'Fecha y hora',
  'Franja horaria',
  'Valoración',
  'Opción única',
  'Opción múltiple',
  'Foto',
  'Fotos',
  'Código de barras',
  'Grabación de audio',
  'Lista de texto',
] as const;

/**
 * Every question shape, in the page's language, at the width that has no tray.
 *
 * The 200px column is not mounted below 900px, so the canvas's add menu is the only surface that
 * adds a question there. It reads the tray's own vocabulary, and this case holds it to that whole
 * list as the Spanish author reads it: a shape the tray offers is offered here, and the words are
 * the page's rather than the document's.
 */
test('the compact shell offers every question shape in the page’s language', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFixture(page, 'Regional rate lookup');
  await speakLocale(page, 'es');
  await pageTab(page, 'Preguntas').click();

  await expect(page.locator('[data-region="tray"]')).toHaveCount(0);
  await expect(page.locator('[data-compact-structure]')).toBeVisible();

  await page.getByRole('button', { name: 'Añadir pregunta', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const offered = await menu.getByRole('menuitem').allInnerTexts();
  expect(offered.map((label) => label.trim())).toEqual([...SPANISH_SHAPES]);
});

/**
 * The gallery at the widths a phone gives it.
 *
 * The kit's own design review page is where a control's compact behaviour is claimed, so the
 * claim is measured here rather than in a unit lane whose layout engine lays nothing out. The tab
 * strip is allowed to scroll inside itself; nothing else may push the page sideways.
 */
for (const width of [320, 390] as const) {
  test(`the gallery reflows at ${String(width)} without a horizontal scrollbar`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?ui');
    await expect(page.locator('.ui-gallery')).toBeVisible();

    const measured = await page.evaluate(() => {
      const root = document.documentElement;
      const containers = [
        ...document.querySelectorAll<HTMLElement>(
          '.ui-gallery__inner, .ui-gallery__panel, .ui-gallery__narrow',
        ),
      ];
      return {
        viewport: root.clientWidth,
        document: root.scrollWidth,
        containers: containers.map((element) => ({
          scroll: element.scrollWidth,
          client: element.clientWidth,
        })),
      };
    });

    expect(measured.viewport).toBe(width);
    expect(measured.document).toBeLessThanOrEqual(measured.viewport + 1);
    expect(measured.containers.length).toBeGreaterThan(0);
    for (const box of measured.containers) expect(box.scroll).toBeLessThanOrEqual(box.client + 1);
    await page.screenshot({ path: testInfo.outputPath(`gallery-${String(width)}.png`) });
  });
}

test('the gallery scrolls to content below the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?ui');
  await expect(page.locator('.ui-gallery')).toBeVisible();

  const height = await page.evaluate(() => ({
    client: document.documentElement.clientHeight,
    scroll: document.documentElement.scrollHeight,
  }));
  expect(height.scroll).toBeGreaterThan(height.client);

  await page.mouse.move(100, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

test('the gallery paints every corner from the kit scale and no shadow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?ui');
  await expect(page.locator('.ui-gallery')).toBeVisible();

  const painted = await page.evaluate(() => {
    const gallery = document.querySelector('.ui-gallery');
    if (gallery === null) return null;
    const style = getComputedStyle(gallery);
    const scale = ['--ui-radius', '--ui-radius-md', '--ui-radius-sm'].map((name) =>
      style.getPropertyValue(name).trim(),
    );
    const radii = new Set<string>(['0px', ...scale]);
    const corners: string[] = [];
    const shadows: string[] = [];
    for (const element of [gallery, ...gallery.querySelectorAll('*')]) {
      const computed = getComputedStyle(element);
      const name = `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`;
      for (const corner of [
        computed.borderTopLeftRadius,
        computed.borderTopRightRadius,
        computed.borderBottomLeftRadius,
        computed.borderBottomRightRadius,
      ]) {
        if (!radii.has(corner)) corners.push(`${name} ${corner}`);
      }
      if (computed.boxShadow !== 'none') shadows.push(`${name} ${computed.boxShadow}`);
    }
    return { scale, corners, shadows };
  });

  expect(painted).not.toBeNull();
  if (painted === null) throw new Error('the gallery rendered nothing to measure');
  expect(painted.scale.every((value) => value.endsWith('px'))).toBe(true);
  expect(painted.corners).toEqual([]);
  expect(painted.shadows).toEqual([]);
});

/** The rgb spelling of a token stated as a hex literal, for comparison with a computed colour. */
function rgbOf(token: string): string {
  const hex = /^#([0-9a-f]{6})$/iu.exec(token.trim());
  if (hex === null) return token.trim();
  const value = Number.parseInt(hex[1] ?? '', 16);
  return `rgb(${String((value >> 16) & 255)}, ${String((value >> 8) & 255)}, ${String(value & 255)})`;
}

/** Measures the ring and the modality a keyboard author's focus paints on one control. */
async function focusRingOf(
  page: import('@playwright/test').Page,
  selector: string,
): Promise<{
  focused: boolean;
  visible: boolean;
  style: string;
  width: string;
  colour: string;
  expected: string;
}> {
  const control = page.locator(selector).first();
  // Focus by keyboard: a programmatic focus is not what `:focus-visible` answers to, so Tab away
  // and Shift+Tab back leaves the control focused the way an author reaches it.
  await control.evaluate((element: HTMLElement) => {
    element.focus();
  });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const facts = await page.evaluate((target: string) => {
    const element = document.querySelector(target);
    if (element === null) return null;
    const style = getComputedStyle(element);
    return {
      focused: document.activeElement === element,
      visible: element.matches(':focus-visible'),
      style: style.outlineStyle,
      width: style.outlineWidth,
      colour: style.outlineColor,
      expected: getComputedStyle(document.documentElement)
        .getPropertyValue('--ax-focus-ring')
        .trim(),
    };
  }, selector);
  if (facts === null) throw new Error(`nothing to focus for ${selector}`);
  return facts;
}

test('keyboard focus paints the token ring on the rail, the canvas and the source editor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openShell(page);
  await page.locator('[data-question-row="f_site_name"] .studio-row__label').click();
  await expect(page.locator('[data-region="rail"]')).toBeVisible();

  for (const selector of [
    '[data-region="rail"] .ui-input',
    '[data-question-row="f_site_name"] .studio-row__label',
  ]) {
    const ring = await focusRingOf(page, selector);
    expect(ring.focused, `${selector} holds focus`).toBe(true);
    expect(ring.visible, `${selector} answers the keyboard`).toBe(true);
    expect(ring.style, `${selector} states a ring`).toBe('solid');
    expect(ring.width, `${selector} ring width`).toBe('2px');
    expect(ring.colour, `${selector} ring colour`).toBe(rgbOf(ring.expected));
  }

  // The source editor paints its ring on the frame CodeMirror owns, from the same tokens.
  await pageTab(page, 'Source').click();
  const editor = page.locator('.ax-source .cm-editor').first();
  await expect(editor).toBeVisible();
  await page.locator('.cm-content').first().click();
  const ring = await editor.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      focused: element.classList.contains('cm-focused') ? 'true' : 'false',
      width: style.outlineWidth,
      colour: style.outlineColor,
      expected: getComputedStyle(document.documentElement)
        .getPropertyValue('--ax-focus-ring')
        .trim(),
    };
  });
  expect(ring.focused).toBe('true');
  expect(ring.width).toBe('2px');
  expect(ring.colour).toBe(rgbOf(ring.expected));
});

test('a failing checklist row is marked by shape and words, not only by colour', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.locator('[data-fixture="site_audit"]').click();
  await pageTab(page, 'Publish').click();
  await expect(page.locator('.ax-readiness')).toBeVisible();

  const rows = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.ax-checklist__row')].map((row) => {
      const style = getComputedStyle(row);
      return {
        state: row.getAttribute('data-state'),
        text: (row.textContent ?? '').trim(),
        borderWidth: style.borderLeftWidth,
        borderStyle: style.borderLeftStyle,
        borderColour: style.borderLeftColor,
      };
    }),
  );

  const failing = rows.filter((row) => row.state === 'fail');
  const passing = rows.filter((row) => row.state === 'pass');
  expect(failing.length).toBeGreaterThan(0);
  expect(passing.length).toBeGreaterThan(0);

  for (const row of failing) {
    // The words are the first cue; the 3px left rule is the positional one a washed-out
    // projector still shows, and both are painted.
    expect(row.text).toContain('Fail');
    expect(row.borderStyle).toBe('solid');
    expect(row.borderWidth).toBe('3px');
    expect(row.borderColour).not.toBe('rgba(0, 0, 0, 0)');
  }
  for (const row of passing) {
    // The passing row keeps the same shape with a transparent rule, so the column does not move.
    expect(row.borderStyle).toBe('solid');
    expect(row.borderWidth).toBe('3px');
  }
});

/**
 * The keyboard bypass.
 *
 * The studio opens on a masthead, a document bar and a seven-tab strip before any content, so
 * the first Tab must reach the way past them. The link is above the viewport until it takes
 * focus, it states its name in the page's own language, and activating it moves focus to the
 * content region the page has painted. The phone-width case is the same contract where the chrome
 * is stacked rather than beside the content.
 */
for (const mode of [
  {
    name: 'the gallery',
    label: 'Skip to content',
    landing: 'main',
    open: async (page: import('@playwright/test').Page) => page.goto('/'),
  },
  {
    name: 'the editor',
    label: 'Skip to content',
    landing: 'div',
    open: async (page: import('@playwright/test').Page) => {
      await page.goto('/');
      await page.locator('[data-fixture="site_audit"]').click();
      await expect(page.locator('[data-region="canvas"]')).toBeVisible();
      // The draft is stored, so a reload opens the editor directly: a real first load of the
      // editor, with the keyboard starting where a browser starts it.
      await page.reload();
      await expect(page.locator('[data-region="canvas"]')).toBeVisible();
      await page.waitForLoadState('networkidle');
    },
  },
  {
    name: 'the editor at a phone width in Spanish',
    label: 'Saltar al contenido',
    landing: 'div',
    open: async (page: import('@playwright/test').Page) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      await page.locator('[data-fixture="lookup_rates"]').click();
      await expect(page.locator('[data-region="canvas"]')).toBeVisible();
      await speakLocale(page, 'es');
      // The restored draft names the language it was left in, so this is a real first load of the
      // Spanish editor.
      await page.reload();
      await expect(page.locator('[data-studio-header]')).toBeVisible();
      await page.waitForLoadState('networkidle');
    },
  },
] as const) {
  test(`the skip link is hidden until Tab and lands on the content in ${mode.name}`, async ({
    page,
  }) => {
    await mode.open(page);

    const link = page.locator('.studio-skip-link');
    await expect(link).toHaveText(mode.label);
    await expect(link).toBeAttached();
    const resting = await link.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, width: rect.width };
    });
    // Above the viewport rather than removed: it is still read in order, and it is not painted.
    expect(resting.bottom).toBeLessThanOrEqual(0);
    expect(resting.width).toBeGreaterThan(0);

    // Opening a fixture leaves focus on a control the editor has replaced; start from the top.
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    });
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const focused = await link.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: rect.top,
        height: rect.height,
        width: rect.width,
        outline: `${style.outlineStyle} ${style.outlineWidth}`,
        expected: getComputedStyle(document.documentElement)
          .getPropertyValue('--ax-focus-ring')
          .trim(),
        colour: style.outlineColor,
      };
    });
    expect(focused.top).toBeGreaterThanOrEqual(0);
    expect(focused.height).toBeGreaterThanOrEqual(24);
    expect(focused.width).toBeGreaterThanOrEqual(80);
    expect(focused.outline).toBe('solid 2px');
    expect(focused.colour).toBe(rgbOf(focused.expected));

    await page.keyboard.press('Enter');
    const landed = await page.evaluate(() => {
      const active = document.activeElement;
      return active === null ? null : { id: active.id, tag: active.tagName.toLowerCase() };
    });
    expect(landed).toEqual({ id: 'main-content', tag: mode.landing });
    // The region is the content, not the chrome the link exists to skip.
    const region = await page.evaluate(() => {
      const element = document.getElementById('main-content');
      return element === null
        ? null
        : {
            interactive: element.querySelector('button, a[href], input, select, textarea') !== null,
            chrome: element.querySelector('.ax-masthead, [data-studio-header], .ui-tabs-list'),
          };
    });
    expect(region?.interactive).toBe(true);
    expect(region?.chrome).toBeNull();

    // The bypass is complete only when the next stop is inside the content, not back in the
    // masthead the link exists to skip.
    await page.keyboard.press('Tab');
    const next = await page.evaluate(() => {
      const content = document.getElementById('main-content');
      const active = document.activeElement;
      return {
        inside:
          content !== null && active !== null && active !== content && content.contains(active),
        visible: active instanceof HTMLElement && active.getClientRects().length > 0,
      };
    });
    expect(next).toEqual({ inside: true, visible: true });
  });
}
