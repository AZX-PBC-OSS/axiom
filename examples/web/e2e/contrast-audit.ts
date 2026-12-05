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
 * The colour tokens the contract requires, in the order the theme guide documents them.
 *
 * A host restates any of these; a sheet that stops declaring one leaves every `var()` reference
 * to it falling back to whatever the host had, which is invisible until it is not.
 */
export const REQUIRED_COLOUR_TOKENS = [
  '--ax-bg',
  '--ax-surface',
  '--ax-surface-2',
  '--ax-surface-3',
  '--ax-fg',
  '--ax-fg-muted',
  '--ax-fg-subtle',
  '--ax-fg-on-accent',
  '--ax-border',
  '--ax-border-strong',
  '--ax-divider',
  '--ax-accent',
  '--ax-accent-hover',
  '--ax-accent-soft',
  '--ax-accent-contrast',
  '--ax-ok',
  '--ax-ok-soft',
  '--ax-warn',
  '--ax-warn-soft',
  '--ax-danger',
  '--ax-danger-soft',
  '--ax-info',
  '--ax-info-soft',
  '--ax-focus-ring',
] as const;

/** Every colour token the resolved cascade declares on the document root, by name. */
export async function palette(page: Page): Promise<Readonly<Record<string, string>>> {
  return page.evaluate(
    (names) => {
      const style = getComputedStyle(document.documentElement);
      const resolved: Record<string, string> = {};
      for (const name of names) {
        const value = style.getPropertyValue(name).trim();
        if (value !== '') resolved[name] = value;
      }
      return resolved;
    },
    REQUIRED_COLOUR_TOKENS as readonly string[],
  );
}

/** The channels of one `#rgb`, `#rrggbb` or `rgb()` colour, as 0..255. */
function channelsOf(colour: string): {
  readonly r: number;
  readonly g: number;
  readonly b: number;
} {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(colour.trim());
  if (hex?.[1] !== undefined) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((digit) => `${digit}${digit}`)
            .join('')
        : hex[1];
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
    };
  }
  const rgb = /^rgba?\(\s*([^)]*)\)$/iu.exec(colour.trim());
  const body = rgb?.[1];
  if (body === undefined) throw new Error(`not a colour: ${colour}`);
  const [r, g, b] = body
    .split(/[\s,/]+/u)
    .filter((part) => part !== '')
    .map((part) => Number.parseFloat(part));
  if (r === undefined || g === undefined || b === undefined) {
    throw new Error(`not a colour: ${colour}`);
  }
  return { r, g, b };
}

function relativeLuminance(colour: string): number {
  const { r, g, b } = channelsOf(colour);
  const channel = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * The WCAG contrast ratio between two resolved colours.
 *
 * The element sweep below runs inside the page and cannot reach a Node function, so its luminance
 * walk is inlined there. This one reads token values the browser resolved, which is the other
 * half of the same question: what the palette promises rather than what one element paints.
 */
export function contrastRatio(foreground: string, background: string): number {
  const values = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (left, right) => right - left,
  );
  return ((values[0] ?? 0) + 0.05) / ((values[1] ?? 0) + 0.05);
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
