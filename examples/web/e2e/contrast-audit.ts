import type { Page } from '@playwright/test';

/**
 * The real-browser contrast audit.
 *
 * jsdom computes no cascade, so every colour assertion in the unit lanes is a statement about a
 * stylesheet's text rather than about pixels. This walks the served page instead: each element
 * with its own text, its computed ink, and the first opaque background behind it, composited the
 * way the browser composites translucent layers over the canvas.
 *
 * AA is measured per element, so WCAG's large-text allowance is applied where it belongs: 3:1 for
 * text at 24px, or at 18.66px and bold, and 4.5:1 otherwise. Decorative and hidden text is
 * skipped — it is not text a reader is expected to read.
 */

/** One painted text element below the AA minimum for its size. */
export interface ContrastFailure {
  readonly text: string;
  readonly ratio: number;
  readonly foreground: string;
  readonly background: string;
}

/**
 * Every visible text element on the page whose contrast is below AA.
 *
 * Running transitions are finished first. A transition started while its element was not being
 * painted (a panel mounted behind a hidden tab, a store swap during startup) can sit at
 * `currentTime: 0`, and `getComputedStyle` then reports the *old* colour — a measurement of a
 * frame nobody ever saw. Finishing them makes the audit read the state the page settles in.
 */
export async function contrastFailures(page: Page): Promise<readonly ContrastFailure[]> {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      try {
        animation.finish();
      } catch {
        // An infinite animation cannot be finished; it paints no colour this audit reads.
      }
    }
  });
  return page.evaluate(() => {
    interface Rgba {
      readonly r: number;
      readonly g: number;
      readonly b: number;
      readonly a: number;
    }

    const parse = (value: string): Rgba | null => {
      const match = /^rgba?\(\s*([^)]*)\)$/iu.exec(value.trim());
      const body = match?.[1];
      if (body === undefined) return null;
      const parts = body
        .split(/[\s,/]+/u)
        .filter((part) => part !== '')
        .map((part) =>
          part.endsWith('%') ? Number.parseFloat(part) * 2.55 : Number.parseFloat(part),
        );
      const [r, g, b, alpha] = parts;
      if (r === undefined || g === undefined || b === undefined) return null;
      return { r, g, b, a: alpha === undefined ? 1 : alpha };
    };

    const channel = (value: number): number => {
      const scaled = value / 255;
      return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    };

    const luminance = (colour: Rgba): number =>
      0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b);

    const over = (top: Rgba, bottom: Rgba): Rgba =>
      top.a >= 1
        ? top
        : {
            r: top.r * top.a + bottom.r * (1 - top.a),
            g: top.g * top.a + bottom.g * (1 - top.a),
            b: top.b * top.a + bottom.b * (1 - top.a),
            a: 1,
          };

    const show = (colour: Rgba): string =>
      `rgb(${String(Math.round(colour.r))}, ${String(Math.round(colour.g))}, ${String(Math.round(colour.b))})`;

    /** The background the element's text is painted on, composited over the white canvas. */
    const backgroundOf = (element: Element): Rgba => {
      const layers: Rgba[] = [];
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const painted = parse(getComputedStyle(node).backgroundColor);
        if (painted === null || painted.a === 0) continue;
        layers.push(painted);
        if (painted.a >= 1) break;
      }
      let result: Rgba = { r: 255, g: 255, b: 255, a: 1 };
      for (let index = layers.length - 1; index >= 0; index -= 1) {
        const layer = layers[index];
        if (layer !== undefined) result = over(layer, result);
      }
      return result;
    };

    const failures: ContrastFailure[] = [];
    for (const element of document.body.querySelectorAll('*')) {
      const own = [...element.childNodes].some(
        (child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim() !== '',
      );
      if (!own) continue;
      const style = getComputedStyle(element);
      if (style.visibility !== 'visible' || style.display === 'none' || style.opacity === '0') {
        continue;
      }
      if (element.getClientRects().length === 0) continue;
      const size = Number.parseFloat(style.fontSize);
      if (!Number.isFinite(size) || size === 0) continue;

      const background = backgroundOf(element);
      const declared = parse(style.color);
      if (declared === null) continue;
      const foreground = over(declared, background);
      const lighter = Math.max(luminance(foreground), luminance(background));
      const darker = Math.min(luminance(foreground), luminance(background));
      const ratio = (lighter + 0.05) / (darker + 0.05);
      const weight = Number.parseInt(style.fontWeight, 10);
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const minimum = large ? 3 : 4.5;
      if (ratio < minimum) {
        failures.push({
          text: (element.textContent ?? '').trim().slice(0, 80),
          ratio: Math.round(ratio * 100) / 100,
          foreground: show(foreground),
          background: show(background),
        });
      }
      if (failures.length >= 20) break;
    }
    return failures;
  });
}
