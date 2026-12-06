import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { input, openFixture, openSettings, readiness, submitControl } from './journeys.js';

/**
 * **Measured layout, not a screenshot.**
 *
 * A screenshot proves what one font and one runner painted; these cases read the numbers a
 * browser actually laid out. The cheapest honest gate is `scrollWidth > clientWidth` on the
 * document and on each prose block, at a phone width and at a desktop width, for every fixture
 * the application serves. Around it sit the facts a measurement cannot infer: the document root
 * takes `dir`, a logical border moves to the other side, a value keeps its own direction inside
 * an RTL line, a long help text stays a described-by target, every action is a 44-pixel target,
 * and the submit control survives a viewport shortened by a keyboard.
 */

const FIXTURES = ['signup', 'scheduling', 'home-inspection', 'site-visit', 'request-info'];
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
/** A phone with a software keyboard open: roughly half the height is gone. */
const PHONE_WITH_KEYBOARD = { width: 390, height: 420 };
/** The 320 CSS-pixel width WCAG 1.4.10 asks a page to reflow at. */
const REFLOW = { width: 320, height: 800 };

interface Measurement {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly innerWidth: number;
  readonly overflowing: readonly string[];
}

async function documentMeasurement(page: Page): Promise<Measurement> {
  return page.evaluate(() => {
    const viewport = window.innerWidth;
    const overflowing: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      // A gutter of one pixel absorbs sub-pixel rounding without hiding a real overflow.
      if (rect.right > viewport + 0.5 || rect.left < -0.5) {
        overflowing.push(
          `${element.tagName.toLowerCase()}${element.id === '' ? '' : `#${element.id}`} ` +
            `[${String(Math.round(rect.left))}, ${String(Math.round(rect.right))}] ` +
            `${(element.textContent ?? '').trim().slice(0, 40)}`,
        );
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: viewport,
      overflowing: overflowing.slice(0, 10),
    };
  });
}

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const measured = await documentMeasurement(page);
  expect(
    measured.scrollWidth,
    `${label}: document scrollWidth ${String(measured.scrollWidth)} exceeds ${String(measured.clientWidth)}`,
  ).toBeLessThanOrEqual(measured.clientWidth + 1);
  expect(measured.overflowing, `${label}: elements past the viewport`).toEqual([]);
}

/** Every interactive control is reachable and at least 44 by 44 CSS pixels. */
async function expectTouchTargets(page: Page, label: string): Promise<void> {
  const undersized = await page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        'button, input:not([type="hidden"]), select, textarea, a[href], [role="button"]',
      ),
    ]
      .filter((element) => element.getClientRects().length > 0)
      .map((element) => {
        // A choice mark is 20 px by design; its target is the 44 px label row around it.
        const target =
          element instanceof HTMLInputElement &&
          (element.type === 'checkbox' || element.type === 'radio')
            ? (element.closest('label') ?? element)
            : element;
        const rect = target.getBoundingClientRect();
        return {
          control: `${element.tagName.toLowerCase()}:${(element.textContent ?? '').trim().slice(0, 24) || element.id}`,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      })
      .filter((entry) => entry.width < 44 || entry.height < 44),
  );
  expect(undersized, `${label}: controls smaller than 44x44`).toEqual([]);
}

/** The prose blocks a reader reads: each wraps inside its own box, not just the document. */
async function expectProseReflows(page: Page, label: string): Promise<void> {
  const clipped = await page.evaluate(() => {
    const found: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(
      'p, li, dt, dd, label, legend, output, pre, [data-readiness]',
    )) {
      if (element.getClientRects().length === 0) continue;
      // One-line truncation keeps its overflow inside a clipped box on purpose; its full text
      // is in `title`, which the long-text case asserts. It is not prose reflowing wrongly.
      if (element.classList.contains('axiom-truncate')) continue;
      // A visually hidden label is one pixel wide on purpose; its text is for the accessibility
      // tree, not for reflow. The checkbox group's legend is the case that reaches here.
      if (
        element.classList.contains('ax-visually-hidden') ||
        element.classList.contains('axiom-visually-hidden') ||
        getComputedStyle(element).position === 'absolute'
      ) {
        continue;
      }
      if (element.scrollWidth > element.clientWidth + 1) {
        found.push(
          `${element.tagName.toLowerCase()} ${String(element.scrollWidth)}>${String(element.clientWidth)} ` +
            `${(element.textContent ?? '').trim().slice(0, 40)}`,
        );
      }
    }
    return found.slice(0, 10);
  });
  expect(clipped, `${label}: prose wider than its box`).toEqual([]);
}

/** A 44-byte PCM WAV header: enough for the server's content sniffer to confirm `audio/wav`. */
const WAV = Buffer.from('UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=', 'base64');

/** The capture fixture: the served page whose host ports answer scan and capture. */
async function openCaptureFixture(page: Page): Promise<void> {
  await page.goto('/?fixture=capture');
  await expect(page.locator('[data-render-tree]')).toBeVisible();
}

/** Attaches a WAV through the host's media panel and waits for the inline player. */
async function attachRecording(page: Page): Promise<void> {
  const control = page.locator('[data-binding="f_voice_note"]');
  await control.getByRole('button', { name: 'Attach file' }).click();
  const dialog = page.locator('dialog[data-capture-dialog="media"]');
  await expect(dialog).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'note.wav',
    mimeType: 'audio/wav',
    buffer: WAV,
  });
  await expect(dialog.getByRole('button', { name: 'Use this recording' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Use this recording' }).click();
  await expect(dialog).toBeHidden();
  await expect(control.locator('audio.ax-media-audio')).toBeVisible();
}

async function openLayoutFixture(page: Page): Promise<void> {
  await page.goto('/?fixture=layout');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-render-tree]')).toBeVisible();
}

async function switchLocale(page: Page, locale: string): Promise<void> {
  await openSettings(page);
  await page
    .getByRole('navigation', { name: 'Language' })
    .getByRole('button', { name: locale, exact: true })
    .click();
}

/**
 * Closes the app bar's settings disclosures.
 *
 * The panel floats over the page by design, so a journey that used it must put it away before
 * it clicks anything the panel covers; a reader would do the same.
 */
async function closeSettings(page: Page): Promise<void> {
  for (const selector of ['.app-bar__settings', '.app-bar__overflow']) {
    const disclosure = page.locator(selector);
    if ((await disclosure.count()) > 0 && (await disclosure.getAttribute('open')) !== null) {
      await disclosure.locator('summary').first().click();
    }
  }
}

test.describe('measured overflow at both viewport widths', () => {
  for (const viewport of [PHONE, DESKTOP]) {
    test(`every fixture fits ${String(viewport.width)}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      for (const fixture of FIXTURES) {
        await page.goto('/');
        await page.locator(`[data-fixture-open="${fixture}"]`).click();
        await expect(page.locator('[data-render-tree]')).toBeVisible();
        await expectNoHorizontalOverflow(page, `${fixture} at ${String(viewport.width)}px`);
        await expectProseReflows(page, `${fixture} at ${String(viewport.width)}px`);
      }
    });
  }

  test('the layout fixture fits a phone and a desktop', async ({ page }) => {
    for (const viewport of [PHONE, DESKTOP]) {
      await page.setViewportSize(viewport);
      await openLayoutFixture(page);
      await expectNoHorizontalOverflow(page, `layout fixture at ${String(viewport.width)}px`);
      await expectProseReflows(page, `layout fixture at ${String(viewport.width)}px`);
    }
  });
});

test.describe('right-to-left', () => {
  test.use({ viewport: PHONE });

  test('reaches the document root and mirrors the layout', async ({ page }) => {
    await openLayoutFixture(page);

    // Left-to-right first: the logical start border is physically on the left.
    const row = page.locator('[data-records="f_rows"] [data-row]').first();
    const ltr = await row.evaluate((element) => {
      const style = getComputedStyle(element);
      return { left: style.borderLeftWidth, right: style.borderRightWidth };
    });
    expect(ltr).toEqual({ left: '2px', right: '0px' });

    await switchLocale(page, 'ar');

    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const shell = page.locator('[data-locale="ar"]');
    await expect(shell).toHaveAttribute('lang', 'ar');
    await expect(shell).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('أداة فحص التخطيط');

    // The same border rule, same markup, on the other side: `border-inline-start` mirrored.
    const rtl = await row.evaluate((element) => {
      const style = getComputedStyle(element);
      return { left: style.borderLeftWidth, right: style.borderRightWidth };
    });
    expect(rtl).toEqual({ left: '0px', right: '2px' });

    await expectNoHorizontalOverflow(page, 'layout fixture in Arabic');
    await expectProseReflows(page, 'layout fixture in Arabic');
  });

  test('keeps the error summary clear of its rule in Arabic', async ({ page }) => {
    await openFixture(page, 'signup');
    await switchLocale(page, 'ar');
    await closeSettings(page);

    // A cleared required answer asks the workspace for its summary: the failure sentence is
    // what a reader reading right to left needs beside the danger rule.
    await input(page, 'f_full_name').fill('');
    await input(page, 'f_full_name').blur();
    const summary = page.locator('[data-error-summary]');
    await expect(summary).toBeVisible();

    const measured = await summary.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        paddingInlineStart: style.paddingInlineStart,
        paddingLeft: style.paddingLeft,
        paddingRight: style.paddingRight,
        borderLeftWidth: style.borderLeftWidth,
        borderRightWidth: style.borderRightWidth,
      };
    });
    // The rule moved to the right with the text, and the 12px gap moved with it; physical left
    // padding would leave the two-pixel border alone against the Arabic heading.
    expect(measured.borderRightWidth).toBe('2px');
    expect(measured.borderLeftWidth).toBe('0px');
    expect(measured.paddingInlineStart).toBe('12px');
    expect(measured.paddingRight).toBe('12px');
    expect(measured.paddingLeft).toBe('0px');
  });

  test('serves an RTL locale on a committed fixture', async ({ page }) => {
    await openFixture(page, 'signup');
    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'ar', exact: true })
      .click();

    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const shell = page.locator('[data-locale="ar"]');
    await expect(shell).toHaveAttribute('lang', 'ar');
    await expect(shell).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { name: 'بياناتك' })).toBeVisible();
    // The summary card's number is an isolated run inside the Arabic paragraph.
    await expect(page.locator('[data-summary] dd bdi').first()).toHaveText('6');

    await expectNoHorizontalOverflow(page, 'signup in Arabic');
    await expectProseReflows(page, 'signup in Arabic');
    await closeSettings(page);

    // A canonical report is data: it stays left-to-right under the Arabic page and wraps. The
    // receipt keeps the machine body behind its proof disclosure, so a reader (and this check)
    // opens it first; the direction fact is unchanged by the click.
    await submitControl(page).click();
    const proof = page.locator('[data-receipt] details').first();
    if ((await proof.getAttribute('open')) === null) {
      await proof.locator('summary').first().click();
    }
    const report = page.getByTestId('report');
    await expect(report).toBeVisible();
    await expect(report).toHaveAttribute('dir', 'ltr');
    await expectNoHorizontalOverflow(page, 'signup report in Arabic');
  });

  test('keeps a number, a money amount and an identifier in their own direction', async ({
    page,
  }) => {
    await openLayoutFixture(page);
    await switchLocale(page, 'ar');

    const shellDirection = await page
      .locator('[data-locale="ar"]')
      .evaluate((element) => getComputedStyle(element).direction);
    expect(shellDirection).toBe('rtl');

    // The summary card renders the money amount and the identifier as isolated runs, so the
    // RTL paragraph's punctuation cannot reorder them.
    const readouts = page.locator('[data-summary] dd bdi');
    await expect(readouts).toHaveCount(3);
    for (const readout of await readouts.all()) {
      expect(await readout.evaluate((element) => getComputedStyle(element).unicodeBidi)).toBe(
        'isolate',
      );
    }
    await expect(readouts.first()).toContainText('1,234,567.89');
    await expect(readouts.first()).toHaveAttribute('dir', 'ltr');

    // A computed value is a read-only output, isolated inside the same RTL line.
    const value = page.locator('[data-readonly="f_total"]');
    await expect(value.locator('bdi')).toHaveCount(1);
    // Arabic writes the currency mark after the amount, separated by a no-break space; the
    // grouped digits are the locale's own table and no host formatter decides them.
    await expect(value.locator('bdi')).toHaveText('1,234,567.89\u00A0$');
    await expect(value.locator('bdi')).toHaveAttribute('dir', 'ltr');
    expect(await value.evaluate((element) => getComputedStyle(element).direction)).toBe('rtl');
  });
});

test.describe('long and unbounded text', () => {
  test.use({ viewport: PHONE });

  test('wraps a 200-character label, a 2,000-character help text and an identifier with no spaces', async ({
    page,
  }) => {
    await openLayoutFixture(page);
    const control = page.locator('[data-binding="f_long_label"]');
    const label = control.locator('label');
    const help = control.locator('p');

    expect((await label.textContent())?.length ?? 0).toBeGreaterThanOrEqual(200);
    expect((await help.textContent())?.length ?? 0).toBeGreaterThanOrEqual(2000);

    for (const block of [label, help]) {
      const measured = await block.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        height: element.clientHeight,
      }));
      expect(
        measured.scrollWidth,
        await block.evaluate((element) => element.tagName),
      ).toBeLessThanOrEqual(measured.clientWidth + 1);
      expect(measured.height).toBeGreaterThan(0);
    }

    // The description is the control's described-by target, not decoration beside it.
    const describedBy = await control.locator('input').getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    const description = page.locator(`[id="${String(describedBy)}"]`);
    expect((await description.textContent())?.length ?? 0).toBeGreaterThanOrEqual(2000);

    // An identifier with no break opportunity wraps rather than widening the page.
    const identifier = page.locator('[data-summary] dd bdi').filter({ hasText: 'urn:axiom:' });
    expect((await identifier.textContent())?.length ?? 0).toBeGreaterThan(150);
    expect(
      await identifier.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);

    // A host that truncates to one line keeps the full value in `title`, for pointer and
    // assistive technology alike.
    const truncated = page.locator('[data-fixture-truncated]');
    const title = await truncated.getAttribute('title');
    const text = (await truncated.textContent()) ?? '';
    expect(title).toBe(text);
    expect(title?.length ?? 0).toBeGreaterThan(100);
    expect(await truncated.evaluate((element) => getComputedStyle(element).textOverflow)).toBe(
      'ellipsis',
    );

    await expectNoHorizontalOverflow(page, 'layout fixture with long text');
  });

  test('renders every plural branch in the locale it is read in', async ({ page }) => {
    await openLayoutFixture(page);
    await expect(page.locator('[data-fixture-plural]')).toHaveText('3 entries');
    await switchLocale(page, 'ar');
    // Three selects `few` in Arabic; the artifact's registry decided the branch.
    await expect(page.locator('[data-fixture-plural]')).toHaveText('3 مدخلات');
    await switchLocale(page, 'de');
    await expect(page.locator('[data-fixture-plural]')).toHaveText('3 Einträge');
    await expectNoHorizontalOverflow(page, 'layout fixture in German');
  });

  test('keeps a record row inside the page', async ({ page }) => {
    await openLayoutFixture(page);
    const row = page.locator('[data-records="f_rows"] [data-row]').first();
    await expect(row).toBeVisible();
    const measured = await row.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    expect(measured.left).toBeGreaterThanOrEqual(0);
    expect(measured.right).toBeLessThanOrEqual(PHONE.width + 0.5);
    expect(measured.width).toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page, 'layout fixture record row');
  });
});

test.describe('small screens and reflow', () => {
  test('offers every control as a 44-pixel target at both widths', async ({ page }) => {
    for (const viewport of [PHONE, DESKTOP]) {
      await page.setViewportSize(viewport);
      await openLayoutFixture(page);
      await expectTouchTargets(page, `layout fixture at ${String(viewport.width)}px`);
    }
    for (const viewport of [PHONE, DESKTOP]) {
      await page.setViewportSize(viewport);
      for (const fixture of FIXTURES) {
        await page.goto('/');
        await page.locator(`[data-fixture-open="${fixture}"]`).click();
        await expect(page.locator('[data-render-tree]')).toBeVisible();
        await expectTouchTargets(page, `${fixture} at ${String(viewport.width)}px`);
      }
    }
  });

  test('reaches the submit action with the keyboard on a shortened viewport', async ({ page }) => {
    await page.setViewportSize(PHONE_WITH_KEYBOARD);
    await openLayoutFixture(page);

    // Tab from the start of the document until the submit control holds focus. A control that
    // is painted but skipped by the tab order fails here rather than in a manual audit.
    let reached = false;
    for (let press = 0; press < 60; press += 1) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(
        () => document.activeElement?.hasAttribute('data-fixture-submit') ?? false,
      );
      if (reached) break;
    }
    expect(reached, 'the submit control is in the tab order').toBe(true);
    await expect(submitControl(page)).toBeInViewport();

    await submitControl(page).click();
    await expect(page.locator('[data-fixture-submitted]')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'layout fixture with the keyboard open');

    // The real form is longer than the layout fixture; the same shortened viewport must still bring its
    // submit control into reach without a fixed bar covering it.
    await page.setViewportSize(PHONE_WITH_KEYBOARD);
    await openFixture(page, 'signup');
    await submitControl(page).focus();
    await expect(submitControl(page)).toBeInViewport();
    await expectNoHorizontalOverflow(page, 'signup with the keyboard open');
  });

  test('keeps a blocker message readable on a phone', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openFixture(page, 'signup');
    await input(page, 'f_full_name').fill('');
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    await expect(page.locator('[data-status-chip]')).toContainText('Blocked');
    await expect(page.locator('[data-error-summary]')).toBeInViewport();
    await expectNoHorizontalOverflow(page, 'blocked signup at 390px');
    await expectProseReflows(page, 'blocked signup at 390px');
  });

  test('reflows at 320px and at 200% zoom without a two-dimensional scroll', async ({ page }) => {
    await page.setViewportSize(REFLOW);
    await openLayoutFixture(page);
    await expectNoHorizontalOverflow(page, 'layout fixture at 320px');
    await expectProseReflows(page, 'layout fixture at 320px');
    await expectTouchTargets(page, 'layout fixture at 320px');

    await page.setViewportSize(DESKTOP);
    await openLayoutFixture(page);
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await expectNoHorizontalOverflow(page, 'layout fixture at 200% zoom');
    await expectProseReflows(page, 'layout fixture at 200% zoom');
  });

  test('reflows the capture fixture at 320px, scan trigger included', async ({ page }) => {
    // The capture fixture is the one served page that paints a barcode row and an inline player,
    // and the fixtures above paint neither, so this asks the same measured questions of it.
    await page.setViewportSize(REFLOW);
    await openCaptureFixture(page);

    const trigger = page
      .locator('[data-binding="f_asset_code"]')
      .getByRole('button', { name: 'Scan barcode for Asset barcode' });
    await expect(trigger).toBeVisible();
    const box = await trigger.boundingBox();
    expect(box, 'the scan trigger has no box').not.toBeNull();
    if (box === null) return;
    expect(box.height, 'scan trigger height').toBeGreaterThanOrEqual(44);
    expect(box.width, 'scan trigger width').toBeGreaterThanOrEqual(44);

    await expectNoHorizontalOverflow(page, 'capture fixture at 320px');
    await expectTouchTargets(page, 'capture fixture at 320px');
  });

  test('opens the date picker at 320px with the calendar inside the page', async ({ page }) => {
    // The calendar is the one control that paints a wider box than its field, so opening it is
    // the state a 320px reflow gate has to measure; the closed form already fits.
    await page.setViewportSize(REFLOW);
    await openFixture(page, 'scheduling');
    const field = page.locator('[data-binding="f_start_date"]');
    await field.locator('.ax-date-toggle').click();
    const popover = field.locator('.ax-date-popover');
    await expect(popover).toBeVisible();

    const box = await popover.boundingBox();
    expect(box, 'the date popover has no box').not.toBeNull();
    if (box === null) return;
    expect(box.x, 'popover left edge').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'popover right edge').toBeLessThanOrEqual(REFLOW.width + 0.5);

    // Seven day cells live inside the grid rather than inside a scrollable overflow.
    const grid = await popover.locator('.rdp-month_grid').evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(grid.scrollWidth).toBeLessThanOrEqual(grid.clientWidth + 1);
    expect(await popover.locator('.rdp-day_button').count()).toBeGreaterThanOrEqual(28);

    await expectNoHorizontalOverflow(page, 'scheduling with the date picker open at 320px');

    // And the calendar is usable at that width: choosing another day closes it and commits the
    // date into the entry.
    const day = popover
      .locator('.rdp-day:not(.rdp-outside):not(.rdp-selected) .rdp-day_button:not(:disabled)')
      .first();
    await expect(day).toBeInViewport();
    const before = await field.locator('input').inputValue();
    await day.click();
    await expect(popover).toBeHidden();
    await expect(field.locator('input')).not.toHaveValue(before);
  });

  test('keeps a stored recording inside the row it belongs to', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openCaptureFixture(page);
    await attachRecording(page);

    const player = page.locator('[data-binding="f_voice_note"] audio.ax-media-audio');
    const box = await player.boundingBox();
    expect(box, 'the recording player has no box').not.toBeNull();
    if (box === null) return;
    expect(box.width, 'player width').toBeGreaterThan(0);
    expect(box.height, 'player height').toBeGreaterThanOrEqual(44);
    // The player spans its row rather than pushing the row past the viewport.
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width + 0.5);
    await expectNoHorizontalOverflow(page, 'capture fixture with a recording at 390px');
    await expectTouchTargets(page, 'capture fixture with a recording');

    await page.setViewportSize(REFLOW);
    await expectNoHorizontalOverflow(page, 'capture fixture with a recording at 320px');
  });
});
