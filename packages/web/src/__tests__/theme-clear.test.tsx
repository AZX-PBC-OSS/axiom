// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  ALPHA2_COUNTRY_CODES,
  THEME_ATTRIBUTES,
  ThemeScope,
  applyBrandAccent,
  applyTheme,
  clearTheme,
} from '@azx-pbc/axiom-web';
import type {
  AccentBrand,
  ApplyThemeResult,
  ThemeOptions,
  ThemeScopeProps,
  ThemeTokens,
} from '@azx-pbc/axiom-web';

/**
 * Ownership-aware theme unwinding (`clearTheme`) and widened optional theme types under
 * `exactOptionalPropertyTypes`.
 */

const BLUE_BRAND: AccentBrand = {
  accent: '#1f46cc',
  accentHover: '#1a3aa8',
  accentSoft: '#eef2ff',
  accentContrast: '#1b2f6e',
  onAccent: '#ffffff',
};

function createRoot(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearTheme(document.documentElement);
  document.body.innerHTML = '';
  document.documentElement.removeAttribute(THEME_ATTRIBUTES.scheme);
  document.documentElement.removeAttribute(THEME_ATTRIBUTES.density);
  document.documentElement.removeAttribute(THEME_ATTRIBUTES.densityMirror);
  document.documentElement.style.cssText = '';
});

describe('clearTheme target resolution and idempotence', () => {
  it('treats null as a no-op without touching document.documentElement', () => {
    expect(applyTheme(document.documentElement, { scheme: 'dark', density: 'compact' })).toEqual({
      kind: 'applied',
    });
    expect(applyTheme(null, { scheme: 'light' })).toEqual({ kind: 'skipped' });

    clearTheme(null);

    expect(document.documentElement.getAttribute(THEME_ATTRIBUTES.scheme)).toBe('dark');
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTES.density)).toBe('compact');
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBe('compact');
  });

  it('is a no-op when document is absent', () => {
    vi.stubGlobal('document', undefined);
    expect(() => clearTheme()).not.toThrow();
    expect(() => clearTheme(undefined)).not.toThrow();
    expect(() => clearTheme(null)).not.toThrow();
  });

  it('defaults to document.documentElement when root is omitted', () => {
    expect(
      applyTheme(undefined, {
        scheme: 'dark',
        density: 'compact',
        tokens: { '--ax-surface': '#101014' },
      }),
    ).toEqual({ kind: 'applied' });

    clearTheme();

    expect(document.documentElement.getAttribute(THEME_ATTRIBUTES.scheme)).toBeNull();
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTES.density)).toBeNull();
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--ax-surface')).toBe('');
  });

  it('never touches a target Axiom never wrote to', () => {
    const element = createRoot();
    element.setAttribute(THEME_ATTRIBUTES.scheme, 'dark');
    element.setAttribute(THEME_ATTRIBUTES.density, 'compact');
    element.setAttribute(THEME_ATTRIBUTES.densityMirror, 'compact');
    element.style.setProperty('--ax-surface', '#fafafa');
    element.style.setProperty('padding', '8px');
    const cssTextSpy = vi.spyOn(element.style, 'cssText', 'set');

    clearTheme(element);

    expect(cssTextSpy).not.toHaveBeenCalled();
    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBe('dark');
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBe('compact');
    expect(element.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBe('compact');
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#fafafa');
    expect(element.style.getPropertyValue('padding')).toBe('8px');
  });

  it('is idempotent across repeated calls and never assigns style.cssText', () => {
    const element = createRoot();
    element.setAttribute(THEME_ATTRIBUTES.scheme, 'light');
    element.style.setProperty('--ax-surface', '#fafafa');
    element.style.setProperty('padding', '4px');

    applyTheme(element, {
      scheme: 'dark',
      density: 'compact',
      tokens: { '--ax-surface': '#101014', '--ax-bg': '#0b0b0d' },
    });

    const cssTextSpy = vi.spyOn(element.style, 'cssText', 'set');
    clearTheme(element);
    clearTheme(element);

    expect(cssTextSpy).not.toHaveBeenCalled();
    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBe('light');
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBeNull();
    expect(element.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBeNull();
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#fafafa');
    expect(element.style.getPropertyValue('--ax-bg')).toBe('');
    expect(element.style.getPropertyValue('padding')).toBe('4px');
  });
});

describe('clearTheme ownership restoration', () => {
  it('restores pre-existing host tokens and attributes while removing Axiom-added ones', () => {
    const element = createRoot();
    element.setAttribute(THEME_ATTRIBUTES.scheme, 'dark');
    element.setAttribute(THEME_ATTRIBUTES.density, 'compact');
    element.style.setProperty('--ax-surface', '#f4f4f6');
    element.style.setProperty('--host-gutter', '12px');

    applyTheme(element, {
      scheme: 'light',
      density: 'comfortable',
      tokens: { '--ax-surface': '#ffffff', '--ax-bg': '#f9f9fb' },
    });
    // A second applyTheme call before clearTheme must preserve the original host prior.
    applyTheme(element, {
      scheme: 'auto',
      density: 'compact',
      tokens: { '--ax-surface': '#eeeeee', '--ax-bg': '#e0e0e0' },
    });

    clearTheme(element);

    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBe('dark');
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBe('compact');
    expect(element.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBeNull();
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#f4f4f6');
    expect(element.style.getPropertyValue('--ax-bg')).toBe('');
    expect(element.style.getPropertyValue('--host-gutter')).toBe('12px');
  });

  it('preserves post-apply host manual overwrites on tokens, brands, and attributes', () => {
    const element = createRoot();
    element.setAttribute(THEME_ATTRIBUTES.scheme, 'dark');
    element.style.setProperty('--ax-surface', '#fafafa');

    applyTheme(element, {
      scheme: 'light',
      density: 'compact',
      tokens: { '--ax-surface': '#ffffff', '--ax-bg': '#f4f4f6' },
    });
    expect(applyBrandAccent(element, BLUE_BRAND)).toEqual({ kind: 'applied' });

    // Host manually overwrites one token, one brand token, and two attributes after apply.
    element.style.setProperty('--ax-surface', '#eeeeee');
    element.style.setProperty('--ax-accent', '#990000');
    element.setAttribute(THEME_ATTRIBUTES.scheme, 'auto');
    element.removeAttribute(THEME_ATTRIBUTES.densityMirror);

    clearTheme(element);

    expect(element.style.getPropertyValue('--ax-surface')).toBe('#eeeeee');
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#990000');
    expect(element.style.getPropertyValue('--ax-bg')).toBe('');
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
    expect(element.style.getPropertyValue('--ax-accent-hover')).toBe('');
    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBe('auto');
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBeNull();
    expect(element.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBeNull();
  });

  it('unwinds theme -> brand back to pre-existing host values', () => {
    const element = createRoot();
    element.style.setProperty('--ax-accent', '#000088');
    element.style.setProperty('--ax-surface', '#fafafa');

    applyTheme(element, {
      scheme: 'light',
      density: 'compact',
      tokens: { '--ax-accent': '#3557c8', '--ax-surface': '#ffffff' },
    });
    expect(applyBrandAccent(element, BLUE_BRAND)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');

    clearTheme(element);

    expect(element.style.getPropertyValue('--ax-accent')).toBe('#000088');
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#fafafa');
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
    expect(element.style.getPropertyValue('--ax-accent-hover')).toBe('');
    expect(element.style.getPropertyValue('--ax-focus-ring')).toBe('');
    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBeNull();
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBeNull();
    expect(element.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBeNull();
  });

  it('preserves a host manual overwrite after theme -> brand', () => {
    const element = createRoot();
    element.style.setProperty('--ax-accent', '#000088');

    applyTheme(element, { scheme: 'light', tokens: { '--ax-accent': '#3557c8' } });
    expect(applyBrandAccent(element, BLUE_BRAND)).toEqual({ kind: 'applied' });
    element.style.setProperty('--ax-accent', '#770077');

    clearTheme(element);

    expect(element.style.getPropertyValue('--ax-accent')).toBe('#770077');
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
  });

  it('unwinds brand -> theme without resurrecting the retired brand value', () => {
    const element = createRoot();
    element.style.setProperty('--ax-accent', '#000088');

    expect(applyBrandAccent(element, BLUE_BRAND)).toEqual({ kind: 'applied' });
    applyTheme(element, {
      scheme: 'light',
      density: 'compact',
      tokens: { '--ax-accent': '#3557c8', '--ax-info': '#6a1b9a' },
    });

    clearTheme(element);

    expect(element.style.getPropertyValue('--ax-accent')).toBe('#000088');
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
    expect(element.style.getPropertyValue('--ax-accent-hover')).toBe('');
    expect(element.style.getPropertyValue('--ax-focus-ring')).toBe('');
    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBeNull();
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBeNull();
    expect(element.getAttribute(THEME_ATTRIBUTES.densityMirror)).toBeNull();
  });

  it('preserves a host manual overwrite after brand -> theme', () => {
    const element = createRoot();
    element.style.setProperty('--ax-accent', '#000088');

    expect(applyBrandAccent(element, BLUE_BRAND)).toEqual({ kind: 'applied' });
    applyTheme(element, { scheme: 'light', tokens: { '--ax-accent': '#3557c8' } });
    element.style.setProperty('--ax-accent', '#770077');

    clearTheme(element);

    expect(element.style.getPropertyValue('--ax-accent')).toBe('#770077');
    expect(element.style.getPropertyValue('--ax-info')).toBe('');
  });

  it('captures a fresh host baseline on applyTheme after clearTheme', () => {
    const element = createRoot();
    applyTheme(element, {
      scheme: 'dark',
      density: 'compact',
      tokens: { '--ax-surface': '#101014' },
    });
    clearTheme(element);

    // Host establishes a new baseline after clearing.
    element.setAttribute(THEME_ATTRIBUTES.scheme, 'dark');
    element.style.setProperty('--ax-surface', '#202024');

    applyTheme(element, {
      scheme: 'light',
      density: 'comfortable',
      tokens: { '--ax-surface': '#ffffff' },
    });
    clearTheme(element);

    expect(element.getAttribute(THEME_ATTRIBUTES.scheme)).toBe('dark');
    expect(element.getAttribute(THEME_ATTRIBUTES.density)).toBeNull();
    expect(element.style.getPropertyValue('--ax-surface')).toBe('#202024');
  });
});

describe('widened optional theme types', () => {
  it('keeps applyTheme returning ApplyThemeResult and accepts undefined in optional theme fields', () => {
    expectTypeOf(applyTheme).returns.toEqualTypeOf<ApplyThemeResult>();

    const tokens: ThemeTokens = {
      '--ax-surface': undefined,
      '--ax-bg': '#ffffff',
    };
    const options: ThemeOptions = {
      scheme: undefined,
      density: undefined,
      tokens,
    };
    const brand: AccentBrand = {
      ...BLUE_BRAND,
      focusRing: undefined,
    };
    const scopeProps: ThemeScopeProps = {
      scheme: undefined,
      density: undefined,
      tokens,
      onRefused: undefined,
      className: undefined,
      style: undefined,
      children: undefined,
    };

    const element = createRoot();
    expect(applyTheme(element, options)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-surface')).toBe('');
    expect(element.style.getPropertyValue('--ax-bg')).toBe('#ffffff');

    expect(applyBrandAccent(element, brand)).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-focus-ring')).toBe('#1f46cc');

    const { container } = render(<ThemeScope {...scopeProps} />);
    const scope = container.firstElementChild;
    if (!(scope instanceof HTMLElement))
      throw new Error('expected ThemeScope to render an element');
    expect(scope.style.getPropertyValue('--ax-bg')).toBe('#ffffff');
    expect(scope.style.getPropertyValue('--ax-surface')).toBe('');
  });

  it('publishes all 249 sorted ISO 3166-1 alpha-2 country codes frozen', () => {
    expect(Object.isFrozen(ALPHA2_COUNTRY_CODES)).toBe(true);
    expect(ALPHA2_COUNTRY_CODES).toHaveLength(249);
    expect(ALPHA2_COUNTRY_CODES[0]).toBe('AD');
    expect(ALPHA2_COUNTRY_CODES[248]).toBe('ZW');
  });
});
