import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { REQUIRED_COLOUR_TOKENS, contrastRatio, palette } from './contrast-audit.js';
import { openFixture, openSettings } from './journeys.js';

const WEB_THEME_DIST = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/web/dist/theme',
);

/**
 * **The stylesheet's contract, measured in the browser.**
 *
 * jsdom computes no cascade, so a unit lane can only assert a stylesheet's text: it passes on a
 * declaration another rule overrides and fails on a safe reformat. Every claim here is read off
 * the computed style of the page the host actually loads, which is the only place the cascade,
 * the media queries and the custom properties resolve together.
 *
 * The contrast *sweep* lives in `contrast.spec.ts` (every painted text element). This file owns
 * the palette a form is painted from, the type and control metrics it promises, the states a
 * reader can be in, and the layout its authored columns collapse to.
 */

/** One resolved custom property of the document root. */
async function token(page: Page, name: string): Promise<string> {
  const value = await page.evaluate(
    (property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(),
    name,
  );
  if (value === '') throw new Error(`the page resolves no ${name}`);
  return value;
}

async function chooseScheme(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await openSettings(page);
  await page.locator('[data-theme-scheme]').selectOption(scheme);
  await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', scheme);
}

/** The computed metrics one selector resolves to, keyed by the property each case reads. */
async function computed(
  page: Page,
  selector: string,
  properties: readonly string[],
): Promise<Readonly<Record<string, string>>> {
  const elaborated = await page
    .locator(selector)
    .first()
    .evaluate((element, names) => {
      const style = getComputedStyle(element);
      const values: Record<string, string> = {};
      for (const name of names) values[name] = style.getPropertyValue(name).trim();
      return values;
    }, properties);
  return elaborated;
}

test.describe('the palette a form is painted from', () => {
  test('declares every colour role in both schemes', async ({ page }) => {
    await openFixture(page, 'signup');
    const light = await palette(page);
    expect(Object.keys(light).sort()).toEqual([...REQUIRED_COLOUR_TOKENS].sort());

    await chooseScheme(page, 'dark');
    const dark = await palette(page);
    expect(Object.keys(dark).sort()).toEqual([...REQUIRED_COLOUR_TOKENS].sort());
  });

  test('resolves a distinct dark palette, and auto follows the system', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openFixture(page, 'signup');
    const auto = await palette(page);
    await chooseScheme(page, 'dark');
    const dark = await palette(page);
    await chooseScheme(page, 'light');
    const light = await palette(page);

    expect(dark['--ax-bg']).not.toBe(light['--ax-bg']);
    expect(dark['--ax-fg']).not.toBe(light['--ax-fg']);
    // `auto` is the same palette as the explicit dark scheme under a dark system preference, so
    // the two blocks cannot drift into two ideas of dark.
    expect(auto).toEqual(dark);
  });

  test('meets AA for text and 3:1 for boundaries in both schemes', async ({ page }) => {
    await openFixture(page, 'signup');
    const schemes: Record<string, Readonly<Record<string, string>>> = {
      light: await palette(page),
    };
    await chooseScheme(page, 'dark');
    schemes['dark'] = await palette(page);

    const ratio = (scheme: string, foreground: string, background: string): number => {
      const values = schemes[scheme];
      if (values === undefined) throw new Error(`no ${scheme} palette`);
      const ink = values[foreground];
      const fill = values[background];
      if (ink === undefined || fill === undefined) {
        throw new Error(`${scheme} declares no ${foreground} or ${background}`);
      }
      return contrastRatio(ink, fill);
    };

    for (const scheme of ['light', 'dark']) {
      for (const surface of ['--ax-bg', '--ax-surface', '--ax-surface-2', '--ax-surface-3']) {
        for (const text of ['--ax-fg', '--ax-fg-muted', '--ax-fg-subtle']) {
          expect(
            ratio(scheme, text, surface),
            `${scheme} ${text} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        for (const boundary of ['--ax-border', '--ax-focus-ring']) {
          expect(
            ratio(scheme, boundary, surface),
            `${scheme} ${boundary} on ${surface}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      for (const [ink, fill] of [
        ['--ax-ok', '--ax-ok-soft'],
        ['--ax-warn', '--ax-warn-soft'],
        ['--ax-danger', '--ax-danger-soft'],
        ['--ax-info', '--ax-info-soft'],
        ['--ax-accent-contrast', '--ax-accent-soft'],
        ['--ax-fg-on-accent', '--ax-accent'],
        ['--ax-fg-on-accent', '--ax-accent-hover'],
      ] as const) {
        expect(ratio(scheme, ink, fill), `${scheme} ${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
      }
      // Success stays its own green: information tracks the accent, so a host restating the
      // accent cannot collapse success and information onto one hue.
      const values = schemes[scheme];
      if (values === undefined) throw new Error(`no ${scheme} palette`);
      expect(values['--ax-ok']).not.toBe(values['--ax-accent']);
      expect(values['--ax-info']).toBe(values['--ax-accent']);
    }
  });

  test('restores the light palette in a nested light scope on a dark page', async ({ page }) => {
    await openFixture(page, 'signup');
    await chooseScheme(page, 'light');
    const light = await palette(page);
    await chooseScheme(page, 'dark');

    const nested = await page.evaluate(() => {
      const swatch = document.createElement('div');
      swatch.setAttribute('data-ax-scheme', 'light');
      document.querySelector('[data-render-tree]')?.append(swatch);
      const style = getComputedStyle(swatch);
      const values = Object.fromEntries(
        ['--ax-bg', '--ax-surface', '--ax-fg', '--ax-accent'].map((name) => [
          name,
          style.getPropertyValue(name).trim(),
        ]),
      );
      swatch.remove();
      return values;
    });
    // A nested scope that restates the surface but keeps a dark ink is a mixed state no contrast
    // sweep can see, so the whole set is compared with the palette the page paints at light.
    for (const name of ['--ax-bg', '--ax-surface', '--ax-fg', '--ax-accent']) {
      expect(nested[name], name).toBe(light[name]);
    }
  });

  test('measures brand contrast against non-hex host surfaces through the real cascade', async ({
    page,
  }) => {
    await page.route('**/__axiom_theme__/*.js', async (route) => {
      const filename = route.request().url().split('/').at(-1) ?? '';
      if (filename !== 'presets.js' && filename !== 'token-overrides.js') {
        await route.abort();
        return;
      }
      const body = readFileSync(resolve(WEB_THEME_DIST, filename), 'utf8');
      await route.fulfill({ contentType: 'text/javascript; charset=utf-8', body });
    });
    await openFixture(page, 'signup');

    const results = await page.evaluate(async () => {
      const presetsUrl = '/__axiom_theme__/presets.js';
      const presets = (await import(presetsUrl)) as {
        applyTheme: (
          root: HTMLElement,
          options: { readonly tokens?: Readonly<Record<string, string>> },
        ) => { readonly kind: string };
        applyBrandAccent: (
          root: HTMLElement,
          brand: {
            readonly accent: string;
            readonly accentHover: string;
            readonly accentSoft: string;
            readonly accentContrast: string;
            readonly onAccent: string;
          },
        ) => { readonly kind: string; readonly ratio?: number; readonly reason?: string };
      };
      const brand = {
        accent: '#1f46cc',
        accentHover: '#1a3aa8',
        accentSoft: '#eef2ff',
        accentContrast: '#1b2f6e',
        onAccent: '#ffffff',
      };
      const checkSurface = (hostSurface: string) => {
        const swatch = document.createElement('div');
        swatch.style.setProperty('--ui-surface', hostSurface);
        document.body.append(swatch);
        try {
          presets.applyTheme(swatch, { tokens: { '--ax-surface': 'var(--ui-surface)' } });
          return presets.applyBrandAccent(swatch, brand);
        } finally {
          swatch.remove();
        }
      };
      return {
        darkRgb: checkSurface('rgb(75 85 99)'),
        darkOklch: checkSurface('oklch(0.45 0.02 257)'),
        darkColorMix: checkSurface('color-mix(in srgb, #111113 70%, white)'),
        darkNamed: checkSurface('slategray'),
        lightRgb: checkSurface('rgb(255 255 255)'),
        lightOklch: checkSurface('oklch(0.99 0 0)'),
        lightNamed: checkSurface('white'),
      };
    });

    expect(results.darkRgb.kind).toBe('refused');
    expect(results.darkOklch.kind).toBe('refused');
    expect(results.darkColorMix.kind).toBe('refused');
    expect(results.darkNamed.kind).toBe('refused');
    expect(results.lightRgb.kind).toBe('applied');
    expect(results.lightOklch.kind).toBe('applied');
    expect(results.lightNamed.kind).toBe('applied');
  });
});

test.describe('the type scale', () => {
  test('sets the label, the control, the hint and the failure from their own tokens', async ({
    page,
  }) => {
    // The layout fixture paints the renderer with no workspace chrome: the host application's own
    // page styles are what the demo adds on top, and this case measures the shipped sheet.
    await page.goto('/?fixture=layout');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const label = await computed(page, '.ax-label', [
      'font-size',
      'font-weight',
      'letter-spacing',
      'text-transform',
    ]);
    expect(label['font-size']).toBe(await token(page, '--ax-text-label'));
    expect(label['font-weight']).toBe(await token(page, '--ax-weight-semibold'));
    // Letter spacing is declared in `em`, so the browser resolves it against the label's size.
    const labelSize = Number.parseFloat(label['font-size'] ?? '0');
    expect(Number.parseFloat(label['letter-spacing'] ?? '0')).toBeCloseTo(
      labelSize * Number.parseFloat(await token(page, '--ax-letter-label')),
      1,
    );
    expect(label['text-transform']).toBe('uppercase');

    const control = await computed(page, '.ax-control', ['font-size', 'font-weight']);
    expect(control['font-size']).toBe(await token(page, '--ax-text-control'));
    expect(control['font-weight']).toBe(await token(page, '--ax-weight-regular'));
    // Both size and weight differ, so neither alone carries the label/value distinction.
    expect(label['font-size']).not.toBe(control['font-size']);

    const hint = await computed(page, '.ax-hint', ['font-size', 'font-weight']);
    expect(hint['font-size']).toBe(await token(page, '--ax-text-hint'));
    expect(hint['font-weight']).toBe(await token(page, '--ax-weight-regular'));

    const form = await computed(page, '.ax-form', ['font-size', 'line-height']);
    expect(form['font-size']).toBe(await token(page, '--ax-text-body'));
    // A line height is a ratio, so the browser resolves it against the size it inherits.
    const bodySize = Number.parseFloat(form['font-size'] ?? '13');
    expect(Number.parseFloat(form['line-height'] ?? '0')).toBeCloseTo(
      bodySize * Number.parseFloat(await token(page, '--ax-leading-body')),
      1,
    );
  });

  test('states an inline failure in small, medium danger ink with no fill', async ({ page }) => {
    await openFixture(page, 'signup');
    await page.locator('[data-binding="f_full_name"] input').fill('');
    await page.locator('[data-binding="f_full_name"] input').blur();
    const failure = page.locator('.ax-error').first();
    await expect(failure).toBeVisible();
    const error = await computed(page, '.ax-error', [
      'font-size',
      'font-weight',
      'color',
      'background-color',
    ]);
    expect(error['font-size']).toBe(await token(page, '--ax-text-error'));
    expect(error['font-weight']).toBe(await token(page, '--ax-weight-medium'));
    expect(error['background-color']).toBe('rgba(0, 0, 0, 0)');

    const summary = await computed(page, '[data-error-summary]', [
      'background-color',
      'border-inline-start-width',
      'border-inline-start-style',
    ]);
    expect(summary['background-color']).toBe('rgba(0, 0, 0, 0)');
    expect(summary['border-inline-start-width']).toBe('2px');
    expect(summary['border-inline-start-style']).toBe('solid');
  });
});

test.describe('the choice chrome', () => {
  test('sizes the mark, the switch track and the thumb from their tokens', async ({ page }) => {
    await openFixture(page, 'intake-request');
    const checkbox = await computed(page, 'input.ax-control--checkbox', [
      'inline-size',
      'block-size',
    ]);
    expect(checkbox['inline-size']).toBe(await token(page, '--ax-control-mark'));
    expect(checkbox['block-size']).toBe(await token(page, '--ax-control-mark'));

    const radio = await computed(page, 'input.ax-control--radio', ['border-radius']);
    expect(Number.parseFloat(radio['border-radius'] ?? '0')).toBeGreaterThanOrEqual(9);

    // The row the label and its mark share is the touch target, not the 18px box inside it.
    const row = await computed(page, '.ax-choice', ['min-block-size']);
    expect(Number.parseFloat(row['min-block-size'] ?? '0')).toBeGreaterThanOrEqual(
      Number.parseFloat(await token(page, '--ax-touch-height')),
    );
  });

  test('draws the switch track and thumb from the tokens they name', async ({ page }) => {
    await openFixture(page, 'request-info');
    const toggle = page.locator('input.ax-control--switch').first();
    await expect(toggle).toBeVisible();
    const metrics = await toggle.evaluate((element) => {
      const style = getComputedStyle(element);
      const thumb = getComputedStyle(element, '::after');
      return {
        inlineSize: style.inlineSize,
        blockSize: style.blockSize,
        radius: style.borderRadius,
        track: style.backgroundColor,
        thumb: thumb.backgroundColor,
        thumbSize: thumb.inlineSize,
      };
    });
    expect(metrics.inlineSize).toBe(await token(page, '--ax-control-switch-inline'));
    expect(metrics.blockSize).toBe(await token(page, '--ax-control-switch-block'));
    expect(metrics.thumbSize).toBe(await token(page, '--ax-control-switch-thumb'));
    expect(Number.parseFloat(metrics.radius)).toBeGreaterThanOrEqual(9);
    // The thumb is the one part of the control a dark-mode regression can erase: a thumb painted
    // with the track's own fill is an unchecked switch with no visible position.
    expect(metrics.thumb).not.toBe(metrics.track);
  });

  test('shows focus and disabled states without relying on colour alone', async ({ page }) => {
    await openFixture(page, 'intake-request');
    const box = page.locator('input.ax-control--checkbox').first();
    await expect(box).toBeVisible();
    // `:focus-visible` is what paints the ring, and Chromium only matches it once focus arrived
    // from the keyboard: walk there with Tab exactly as a reader does.
    await page.locator('[data-render-tree] input, [data-render-tree] select').first().focus();
    for (let step = 0; step < 20; step += 1) {
      if (await box.evaluate((element) => element === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    expect(await box.evaluate((element) => element === document.activeElement)).toBe(true);
    const focused = await box.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        style: style.outlineStyle,
        width: style.outlineWidth,
        color: style.outlineColor,
        offset: style.outlineOffset,
      };
    });
    expect(focused.style).toBe('solid');
    expect(focused.width).toBe(await token(page, '--ax-focus-ring-width'));
    expect(focused.offset).toBe(await token(page, '--ax-focus-ring-offset'));

    const disabled = await page.evaluate(() => {
      const sample = document.createElement('input');
      sample.type = 'checkbox';
      sample.className = 'ax-control ax-control--checkbox';
      sample.disabled = true;
      document.querySelector('.ax-form')?.append(sample);
      const style = getComputedStyle(sample);
      const border = { style: style.borderTopStyle, color: style.borderTopColor };
      sample.remove();
      return border;
    });
    // A dashed border carries the unavailable state in the shape as well as the ink.
    expect(disabled.style).toBe('dashed');
  });
});

test.describe('the shape contract', () => {
  test('rounds every corner through the radius scale and raises nothing with a shadow', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await openSettings(page);
    const scale = new Set([
      '0px',
      await token(page, '--ax-radius-xs'),
      await token(page, '--ax-radius-sm'),
      await token(page, '--ax-radius-md'),
      await token(page, '--ax-radius-lg'),
      await token(page, '--ax-radius-full'),
    ]);

    const painted = await page.evaluate(() => {
      const found: { label: string; radius: string; shadow: string }[] = [];
      for (const element of document.querySelectorAll<HTMLElement>('body *')) {
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const style = getComputedStyle(element);
        found.push({
          label: `${element.tagName.toLowerCase()}.${element.className}`.slice(0, 60),
          radius: style.borderRadius,
          shadow: style.boxShadow,
        });
      }
      return found;
    });
    const offScale = painted.filter((entry) =>
      // A shorthand may name up to four corners; every part must be on the scale.
      entry.radius
        .split(/[\s/]+/u)
        .filter((part) => part !== '')
        .some((part) => !scale.has(part)),
    );
    expect(offScale).toEqual([]);
    expect(painted.filter((entry) => entry.shadow !== 'none')).toEqual([]);
  });
});

test.describe('the states a reader can be in', () => {
  test('keeps focus and invalid visible in forced colours, never colour alone', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await openFixture(page, 'signup');
    const input = page.locator('[data-binding="f_full_name"] input');
    await input.fill('');
    await input.blur();

    const invalid = await input.evaluate((element) => {
      const style = getComputedStyle(element);
      const field = element.closest('.ax-field');
      const label = field?.querySelector('.ax-label');
      return {
        invalid: element.getAttribute('aria-invalid'),
        fieldInvalid: field?.getAttribute('data-invalid'),
        decoration:
          label === null || label === undefined
            ? 'none'
            : getComputedStyle(label).textDecorationLine,
        borderColour: style.borderTopColor,
      };
    });
    // The platform palette replaces the danger ink, so the underline is what still carries the
    // state once colour is gone.
    expect(invalid.invalid).toBe('true');
    expect(invalid.fieldInvalid).not.toBeNull();
    expect(invalid.decoration).toContain('underline');

    await input.focus();
    const outline = await input.evaluate((element) => {
      const style = getComputedStyle(element);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(outline.style).toBe('solid');
    expect(Number.parseFloat(outline.width)).toBeGreaterThanOrEqual(2);
  });

  test('suppresses motion for a reader who asked for less', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openFixture(page, 'signup');
    const motion = await page.locator('.ax-form').evaluate((form) => {
      const button = form.querySelector('button, input');
      const style = getComputedStyle(button ?? form);
      return {
        animation: style.animationDuration,
        transition: style.transitionDuration,
      };
    });
    // The sheet multiplies every duration down rather than removing the property, so a component
    // that reads it still resolves one.
    for (const duration of [motion.animation, motion.transition]) {
      for (const part of duration.split(',')) {
        expect(Number.parseFloat(part)).toBeLessThanOrEqual(0.01);
      }
    }
    expect(
      await page.evaluate(
        () => getComputedStyle(document.querySelector('.ax-form') ?? document.body).scrollBehavior,
      ),
    ).toBe('auto');
  });

  test('names the current checkpoint with the on-accent ink', async ({ page }) => {
    await openFixture(page, 'home-inspection');
    const marker = page.locator('.ax-checkpoint__item[aria-current="step"] .ax-checkpoint__marker');
    await expect(marker).toBeVisible();
    const painted = await marker.evaluate((element) => getComputedStyle(element).color);
    // The token is authored as `#fff`, so a string comparison would compare two spellings of
    // one colour; the ratio between them is 1 exactly when they are the same ink.
    expect(contrastRatio(painted, await token(page, '--ax-fg-on-accent'))).toBeCloseTo(1, 5);
  });

  test('styles the date popover navigation so the month is reachable', async ({ page }) => {
    await openFixture(page, 'scheduling');
    await chooseScheme(page, 'dark');
    const field = page.locator('[data-binding="f_start_date"]');
    await field.locator('.ax-date-toggle').click();
    const popover = field.locator('.ax-date-popover');
    await expect(popover).toBeVisible();
    for (const selector of ['.rdp-button_previous', '.rdp-button_next']) {
      const button = popover.locator(selector).first();
      await expect(button).toBeVisible();
      const ink = await button.evaluate((element) => getComputedStyle(element).color);
      const fill = await popover.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(ink).not.toBe(fill);
    }
  });
});

test.describe('an authored multi-column section', () => {
  test('collapses to one column at a phone width and keeps its columns above it', async ({
    page,
  }) => {
    /** The authored track count of the first section that declares more than one. */
    const authoredTracks = async (): Promise<number> => {
      const counts = await page.locator('.ax-form .ax-grid').evaluateAll((grids) =>
        grids.map(
          (grid) =>
            getComputedStyle(grid)
              .gridTemplateColumns.split(' ')
              .filter((track) => track !== '').length,
        ),
      );
      return Math.max(...counts);
    };

    await page.setViewportSize({ width: 1440, height: 900 });
    await openFixture(page, 'request-info');
    expect(await authoredTracks()).toBeGreaterThan(1);

    await page.setViewportSize({ width: 390, height: 844 });
    // One track, whatever the authored count: a 2-column section at 390px would be two 183px
    // columns, which is the reflow failure WCAG 1.4.10 names.
    expect(await authoredTracks()).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  });
});
