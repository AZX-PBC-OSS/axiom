// @vitest-environment jsdom
import { applyBrandAccent, applyTheme } from '../theme/presets.js';
import type { AccentBrand } from '../theme/presets.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The accent brand, measured before it is written.
 *
 * `applyBrandAccent` restates the accent role as scoped overrides and refuses a pair below
 * the AA threshold with the measured ratio, leaving the target untouched. The fallback
 * surfaces below mirror `tokens.css`, so the last test pins them to the sheet.
 */

function root(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

/**
 * The published WCAG contrast ratios the hand-rolled guard is checked against.
 *
 * `applyBrandAccent` decides with its own sRGB luminance and the 4.5:1 AA minimum, so the ratio
 * it refuses with is the only ratio it exposes. These four pairs are the reference values the
 * WCAG 2 relative-luminance definition produces; an oracle that reproduces them can check a
 * refusal, or an acceptance, where the guard's own arithmetic is otherwise unobservable. The
 * guard stays hand-rolled: this is the missing reference, not a second implementation of it.
 */
const WCAG_REFERENCE = [
  { foreground: '#000000', background: '#ffffff', ratio: 21.0 },
  { foreground: '#777777', background: '#ffffff', ratio: 4.48 },
  { foreground: '#1f46cc', background: '#ffffff', ratio: 7.48 },
  { foreground: '#ffffff', background: '#161618', ratio: 18.07 },
] as const;

function srgbChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const digits = hex.slice(1);
  const red = Number.parseInt(digits.slice(0, 2), 16);
  const green = Number.parseInt(digits.slice(2, 4), 16);
  const blue = Number.parseInt(digits.slice(4, 6), 16);
  return (
    0.2126 * srgbChannel(red / 255) +
    0.7152 * srgbChannel(green / 255) +
    0.0722 * srgbChannel(blue / 255)
  );
}

function wcagContrast(foreground: string, background: string): number {
  const ordered = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (left, right) => right - left,
  );
  const lighter = ordered[0] ?? 0;
  const darker = ordered[1] ?? 0;
  return (lighter + 0.05) / (darker + 0.05);
}

const PASSING: AccentBrand = {
  accent: '#1f46cc',
  accentHover: '#1a3aa8',
  accentSoft: '#eef2ff',
  accentContrast: '#1b2f6e',
  onAccent: '#ffffff',
};

/**
 * A corporate green brand: the hue the shipped `--ax-ok` already uses for success.
 *
 * It is a valid brand on its own terms (every pair it carries clears AA), and that is exactly the
 * danger: branding information with it would paint a notice in the same colour as a saved state.
 */
const GREEN: AccentBrand = {
  accent: '#157347',
  accentHover: '#0f5132',
  accentSoft: '#eaf7f0',
  accentContrast: '#0f5132',
  onAccent: '#ffffff',
};

describe('applyBrandAccent', () => {
  it('writes the accent role as scoped overrides and follows with information', () => {
    const element = root();
    const result = applyBrandAccent(element, PASSING);
    expect(result).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');
    expect(element.style.getPropertyValue('--ax-accent-hover')).toBe('#1a3aa8');
    expect(element.style.getPropertyValue('--ax-accent-soft')).toBe(PASSING.accentSoft);
    expect(element.style.getPropertyValue('--ax-accent-contrast')).toBe('#1b2f6e');
    expect(element.style.getPropertyValue('--ax-fg-on-accent')).toBe('#ffffff');
    expect(element.style.getPropertyValue('--ax-focus-ring')).toBe('#1f46cc');
    // Information follows the one accent; success is a distinct semantic green and is not written.
    expect(element.style.getPropertyValue('--ax-info')).toBe('#1f46cc');
    expect(element.style.getPropertyValue('--ax-info-soft')).toBe(PASSING.accentSoft);
    expect(element.style.getPropertyValue('--ax-ok')).toBe('');
    expect(element.style.getPropertyValue('--ax-ok-soft')).toBe('');
  });

  it('leaves a semantic success state the host already painted untouched', () => {
    const element = root();
    element.style.setProperty('--ax-ok', '#157347');
    element.style.setProperty('--ax-ok-soft', '#eaf7f0');
    expect(applyBrandAccent(element, PASSING)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-ok')).toBe('#157347');
    expect(element.style.getPropertyValue('--ax-ok-soft')).toBe('#eaf7f0');
    // The rest of the brand still lands, so the untouched success is not a half-applied brand.
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');
    expect(element.style.getPropertyValue('--ax-info')).toBe('#1f46cc');
  });

  it('honours an explicit focus ring', () => {
    const element = root();
    const result = applyBrandAccent(element, { ...PASSING, focusRing: '#0f2fa0' });
    expect(result).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-focus-ring')).toBe('#0f2fa0');
  });

  it('leaves the information role to the sheet when the brand reads as success', () => {
    const element = root();
    expect(applyBrandAccent(element, GREEN)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#157347');
    // Nothing is written for information, so the sheet's own distinct hue stays in force; the
    // information and success roles cannot become the same colour, and the words are not the
    // only thing telling a notice from a saved state.
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
    expect(element.style.getPropertyValue('--ax-info-soft')).toBe('');
    expect(element.style.getPropertyValue('--ax-ok')).toBe('');
    expect(element.style.getPropertyValue('--ax-ok-soft')).toBe('');
  });

  it('hands information back to the sheet when a brand turns success green', () => {
    const element = root();
    expect(applyBrandAccent(element, PASSING)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#1f46cc');

    // The second brand replaces the first: information must not keep the previous brand's blue
    // once the new accent is the success green.
    expect(applyBrandAccent(element, GREEN)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#157347');
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
    expect(element.style.getPropertyValue('--ax-info-soft')).toBe('');
  });

  it('keeps a host’s own information override when a green brand leaves the role alone', () => {
    const element = root();
    element.style.setProperty('--ax-info', '#6a1b9a');
    expect(applyBrandAccent(element, GREEN)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#6a1b9a');
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#157347');
  });

  it('leaves an information value a host wrote after the brand alone', () => {
    const element = root();
    expect(applyBrandAccent(element, PASSING)).toEqual({ kind: 'applied' });
    // The host restated the role itself after the brand, so retiring the brand's information
    // override must not take the host's value with it.
    element.style.setProperty('--ax-info', '#6a1b9a');
    expect(applyBrandAccent(element, GREEN)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-info')).toBe('#6a1b9a');
  });

  it('refuses an accent below the threshold and states the measured ratio', () => {
    const element = root();
    const result = applyBrandAccent(element, {
      ...PASSING,
      accent: '#777777',
      accentHover: '#666666',
    });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the brand was expected to be refused');
    expect(result.ratio).toBeDefined();
    if (result.ratio === undefined) throw new Error('a contrast refusal states its ratio');
    expect(result.ratio).toBeLessThan(4.5);
    expect(result.reason).toContain('#777777 on #ffffff');
    expect(result.reason).toContain(`${result.ratio.toFixed(2)}:1`);
    expect(result.reason).toContain('4.5:1');
    expect(result.reason).toContain('accent text on the surface');
    // A refusal writes nothing: the target keeps the system accent.
    expect(element.style.getPropertyValue('--ax-accent')).toBe('');
  });

  it('refuses unreadable on-accent text on the hover fill used by primary buttons', () => {
    const element = root();
    const brand: AccentBrand = {
      accent: '#767676',
      accentHover: '#747474',
      accentSoft: '#e4e9fb',
      accentContrast: '#1b2f6e',
      onAccent: '#000000',
    };
    // This is not a setup that the existing pairs already reject: hover ink on the page passes,
    // while the same fill under the button's on-accent text does not.
    expect(wcagContrast(brand.accent, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.onAccent, brand.accent)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.accentHover, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.onAccent, brand.accentHover)).toBeLessThan(4.5);

    const result = applyBrandAccent(element, brand);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the brand was expected to be refused');
    expect(result.reason).toContain('hovered accent');
    expect(element.style.getPropertyValue('--ax-accent')).toBe('');
  });

  it('refuses a soft fill that hides any ordinary text role painted on it', () => {
    const brand: AccentBrand = {
      ...PASSING,
      accentSoft: '#1a2240',
      accentContrast: '#cfe0ff',
    };
    // Every existing brand pair passes; only the page's own ink on the new soft fill fails.
    expect(wcagContrast(brand.accent, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.accentHover, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.onAccent, brand.accent)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.onAccent, brand.accentHover)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.accentContrast, brand.accentSoft)).toBeGreaterThanOrEqual(4.5);
    for (const [property, ink, earlierRoles] of [
      ['--ax-fg', '#111113', []],
      ['--ax-fg-muted', '#6c6c74', ['--ax-fg']],
      ['--ax-fg-subtle', '#6c6c74', ['--ax-fg', '--ax-fg-muted']],
    ] as const) {
      expect(wcagContrast(ink, brand.accentSoft)).toBeLessThan(4.5);
      const element = root();
      // Let every earlier role pass so this iteration reaches the role it names.
      for (const earlier of earlierRoles) element.style.setProperty(earlier, '#f4f4f5');
      const result = applyBrandAccent(element, brand);
      expect(result.kind, property).toBe('refused');
      if (result.kind !== 'refused') throw new Error('the brand was expected to be refused');
      expect(result.reason).toContain(property);
      expect(element.style.getPropertyValue('--ax-accent')).toBe('');
    }
  });

  it('refuses information ink that is unreadable on its own soft fill', () => {
    const element = root();
    // A host that owns the surrounding palette can make every existing pair readable while the
    // accent that becomes --ax-info still disappears into the fill that becomes --ax-info-soft.
    for (const property of ['--ax-fg', '--ax-fg-muted', '--ax-fg-subtle']) {
      element.style.setProperty(property, '#111113');
    }
    const brand: AccentBrand = {
      accent: '#666666',
      accentHover: '#555555',
      accentSoft: '#dddddd',
      accentContrast: '#111113',
      onAccent: '#ffffff',
    };
    expect(wcagContrast(brand.accent, brand.accentSoft)).toBeLessThan(4.5);
    expect(wcagContrast(brand.accent, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(brand.accentContrast, brand.accentSoft)).toBeGreaterThanOrEqual(4.5);

    const result = applyBrandAccent(element, brand);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the brand was expected to be refused');
    expect(result.reason).toContain('information text on the soft fill');
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
  });

  it('refuses unreadable text on a filled accent', () => {
    const element = root();
    const result = applyBrandAccent(element, { ...PASSING, onAccent: '#8a94c2' });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the brand was expected to be refused');
    expect(result.reason).toContain('text on a filled accent');
    expect(element.style.getPropertyValue('--ax-accent')).toBe('');
  });

  it('refuses a spelling it cannot measure', () => {
    const element = root();
    const result = applyBrandAccent(element, { ...PASSING, accent: 'brand-blue' });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the brand was expected to be refused');
    expect(result.ratio).toBeUndefined();
    expect(result.reason).toContain('brand-blue');
    expect(element.style.getPropertyValue('--ax-accent')).toBe('');
  });

  it('measures against the dark surface under a dark scheme', () => {
    const element = root();
    element.setAttribute('data-ax-scheme', 'dark');
    // A light accent fails on a light surface but passes on the dark one.
    const result = applyBrandAccent(element, {
      accent: '#8ca4ff',
      accentHover: '#8ca4ff',
      accentSoft: '#1a2240',
      accentContrast: '#cfe0ff',
      onAccent: '#0b1020',
    });
    expect(result).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#8ca4ff');
  });

  it('measures the collision against the success ink of the scheme in force', () => {
    // No stylesheet is loaded here, so the guard's own fallback palette is what it measures: the
    // light success green in the light scheme and the dark one under `dark`. A fallback that
    // drifted from the sheet would let a green brand collapse information onto success in every
    // environment that renders without the sheet.
    const dark = root();
    dark.setAttribute('data-ax-scheme', 'dark');
    expect(
      applyBrandAccent(dark, {
        accent: '#4ade80',
        accentHover: '#86efac',
        accentSoft: '#12301f',
        accentContrast: '#bbf7d0',
        onAccent: '#0b1f14',
      }),
    ).toEqual({ kind: 'applied' });
    expect(dark.style.getPropertyValue('--ax-accent')).toBe('#4ade80');
    expect(dark.style.getPropertyValue('--ax-info')).toBe('');

    const light = root();
    expect(applyBrandAccent(light, GREEN)).toEqual({ kind: 'applied' });
    expect(light.style.getPropertyValue('--ax-info')).toBe('');
  });
});

describe('the WCAG contrast oracle', () => {
  it.each(WCAG_REFERENCE)(
    'measures $foreground on $background at $ratio:1',
    ({ foreground, background, ratio }) => {
      expect(wcagContrast(foreground, background)).toBeCloseTo(ratio, 2);
    },
  );

  it('agrees with the guard on the pair it refuses and the pair it applies', () => {
    const refused = root();
    const refusal = applyBrandAccent(refused, {
      ...PASSING,
      accent: '#777777',
      accentHover: '#666666',
    });
    expect(refusal.kind).toBe('refused');
    if (refusal.kind !== 'refused') throw new Error('the brand was expected to be refused');
    expect(refusal.ratio).toBeCloseTo(wcagContrast('#777777', '#ffffff'), 2);
    expect(wcagContrast('#777777', '#ffffff')).toBeLessThan(4.5);

    const applied = root();
    expect(applyBrandAccent(applied, PASSING)).toEqual({ kind: 'applied' });
    expect(wcagContrast('#1f46cc', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('agrees with the guard that white on the dark surface clears AA', () => {
    const element = root();
    element.setAttribute('data-ax-scheme', 'dark');
    const result = applyBrandAccent(element, {
      accent: '#ffffff',
      accentHover: '#ffffff',
      accentSoft: '#161618',
      accentContrast: '#ffffff',
      onAccent: '#161618',
    });
    expect(result).toEqual({ kind: 'applied' });
    expect(wcagContrast('#ffffff', '#161618')).toBeGreaterThanOrEqual(4.5);
  });
});

function stubComputedSurface(value: string): void {
  vi.stubGlobal('getComputedStyle', () => ({
    getPropertyValue: (property: string) => (property === '--ax-surface' ? value : ''),
  }));
}

describe('a brand measured on a host surface spelled outside hex', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it.each([
    ['space-separated rgb()', 'rgb(75 85 99)'],
    ['comma-separated rgb()', 'rgb(75, 85, 99)'],
    ['color(srgb)', 'color(srgb 0.294 0.333 0.388)'],
    ['oklch()', 'oklch(0.45 0.02 257)'],
    ['hex equivalent', '#4b5563'],
  ] as const)('refuses the brand on a dark %s surface (%s)', (_label, surface) => {
    const element = root();
    stubComputedSurface(surface);

    const result = applyBrandAccent(element, PASSING);

    expect(result.kind).toBe('refused');
    expect(element.style.getPropertyValue('--ax-accent')).toBe('');
  });

  it.each([
    ['space-separated rgb()', 'rgb(255 255 255)'],
    ['comma-separated rgb()', 'rgb(255, 255, 255)'],
    ['color(srgb)', 'color(srgb 1 1 1)'],
    ['oklch()', 'oklch(0.99 0 0)'],
  ] as const)('applies the brand on a light %s surface (%s)', (_label, surface) => {
    const element = root();
    stubComputedSurface(surface);

    expect(applyBrandAccent(element, PASSING)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');
  });

  it('resolves named surfaces through the host CSS engine and refuses unreadable ones fail-closed', () => {
    const darkNamed = root();
    darkNamed.style.setProperty('--ax-surface', 'darkslategray');
    expect(applyBrandAccent(darkNamed, PASSING).kind).toBe('refused');

    const lightNamed = root();
    lightNamed.style.setProperty('--ax-surface', 'white');
    expect(applyBrandAccent(lightNamed, PASSING)).toEqual({ kind: 'applied' });

    // Translucent or unresolvable non-empty surfaces must fail closed rather than falling back
    // to the scheme default #ffffff and approving an unmeasured surface.
    for (const unreadable of [
      'rgba(75, 85, 99, 0.5)',
      'rgb(75 85 99 / 50%)',
      'color-mix(in srgb, #111113 70%, white)',
      'not-a-real-colour',
    ]) {
      const element = root();
      stubComputedSurface(unreadable);
      const result = applyBrandAccent(element, PASSING);
      expect(result.kind, unreadable).toBe('refused');
      if (result.kind !== 'refused') throw new Error(`expected refusal for ${unreadable}`);
      expect(result.ratio).toBeUndefined();
      expect(result.reason).toContain('--ax-surface');
      expect(element.style.getPropertyValue('--ax-accent')).toBe('');
    }
  });

  it('accepts explicit undefined for optional ThemeOptions members', () => {
    const element = root();
    expect(
      applyTheme(element, {
        scheme: undefined,
        density: undefined,
        tokens: undefined,
      }),
    ).toEqual({ kind: 'applied' });
    expect(element.getAttribute('data-ax-scheme')).toBe('auto');
    expect(element.getAttribute('data-ax-density')).toBe('comfortable');
  });
});
