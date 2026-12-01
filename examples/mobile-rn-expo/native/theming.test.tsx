import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Appearance } from 'react-native';
import { NativeThemeProvider, createNativeTheme, theme } from '@azx-pbc/axiom-native';
import App from '../App';
import { ScaleScreen } from '../src/bench/mounted';
import CacheScreen from '../src/offline/CacheScreen';

/**
 * Diagnosis pins for `@azx-pbc/axiom-native` and `examples/mobile-rn-expo` dark-mode and
 * contrast defects.
 */

const DARK_TEST_THEME = createNativeTheme({
  color: {
    background: '#0f0f11',
    surface: '#161618',
    ink: '#f4f4f5',
    muted: '#a1a1aa',
    border: '#8b8b93',
    accent: '#6d8bff',
    onAccent: '#0b1020',
    danger: '#ff8a80',
  },
});

function srgbChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function rgbLuminance(red: number, green: number, blue: number): number {
  return (
    0.2126 * srgbChannel(red / 255) +
    0.7152 * srgbChannel(green / 255) +
    0.0722 * srgbChannel(blue / 255)
  );
}

function parseColor(cssColor: string): readonly [number, number, number] | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(cssColor.trim());
  if (hex?.[1] !== undefined) {
    return [
      Number.parseInt(hex[1].slice(0, 2), 16),
      Number.parseInt(hex[1].slice(2, 4), 16),
      Number.parseInt(hex[1].slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(cssColor.trim());
  if (rgb?.[1] !== undefined && rgb[2] !== undefined && rgb[3] !== undefined) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return undefined;
}

function contrastRatio(foreground: string, background: string): number {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  if (fg === undefined || bg === undefined) {
    throw new Error(`unparseable colours: ${foreground} on ${background}`);
  }
  const l1 = rgbLuminance(fg[0], fg[1], fg[2]);
  const l2 = rgbLuminance(bg[0], bg[1], bg[2]);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function leafTextElements(root: ParentNode): readonly HTMLElement[] {
  const elements: HTMLElement[] = [];
  for (const node of root.querySelectorAll<HTMLElement>('*')) {
    const hasDirectText = [...node.childNodes].some(
      (child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim() !== '',
    );
    if (hasDirectText) elements.push(node);
  }
  return elements;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('packages/native theme contrast', () => {
  it('meets WCAG 1.4.11 (3:1) non-text contrast for light theme.color.border on background and surface', () => {
    expect(contrastRatio(theme.color.border, theme.color.background)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(theme.color.border, theme.color.surface)).toBeGreaterThanOrEqual(3);
  });
});

describe('examples/mobile-rn-expo dark mode and theming', () => {
  it('enables automatic OS appearance in app.json', () => {
    const raw: unknown = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, '../app.json'), 'utf8'),
    );
    const expo = typeof raw === 'object' && raw !== null && 'expo' in raw ? raw.expo : undefined;
    const style =
      typeof expo === 'object' && expo !== null && 'userInterfaceStyle' in expo
        ? expo.userInterfaceStyle
        : undefined;
    expect(style).toBe('automatic');
  });

  it('follows dark color scheme in App and styles every text node for dark backgrounds', () => {
    vi.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    const { container } = render(<App />);

    const safeArea = container.querySelector<HTMLElement>('[data-testid="screen-safe-area"]');
    expect(safeArea).not.toBeNull();
    const bg = safeArea === null ? '' : getComputedStyle(safeArea).backgroundColor;
    const bgRgb = parseColor(bg);
    expect(bgRgb, `expected parseable dark background, got ${bg}`).toBeDefined();
    if (bgRgb !== undefined) {
      // Dark background luminance must be low (< 0.1), not white (1.0).
      expect(rgbLuminance(bgRgb[0], bgRgb[1], bgRgb[2])).toBeLessThan(0.1);
    }

    const unstyledOrLowContrast: string[] = [];
    for (const element of leafTextElements(container)) {
      const color = getComputedStyle(element).color;
      if (color === '' || color === 'rgb(0, 0, 0)') {
        unstyledOrLowContrast.push(`${element.textContent?.trim() ?? ''}: ${color || 'unset'}`);
      }
    }
    expect(unstyledOrLowContrast).toEqual([]);
  });

  it('styles ScaleScreen text from the active NativeThemeProvider instead of unstyled black', () => {
    const { container } = render(
      <NativeThemeProvider theme={DARK_TEST_THEME}>
        <ScaleScreen />
      </NativeThemeProvider>,
    );

    const screen = container.querySelector<HTMLElement>('[data-testid="scale-screen"]');
    expect(screen).not.toBeNull();
    const heading = [...leafTextElements(container)].find(
      (element) => element.textContent?.trim() === 'Scale screen',
    );
    expect(heading).toBeDefined();
    if (heading !== undefined) {
      expect(getComputedStyle(heading).color).toBe('rgb(244, 244, 245)');
    }
  });

  it('styles CacheScreen text from the active NativeThemeProvider instead of unstyled black', async () => {
    const { container } = render(
      <NativeThemeProvider theme={DARK_TEST_THEME}>
        <CacheScreen openStore={async () => Promise.reject(new Error('offline unavailable'))} />
      </NativeThemeProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-testid="cache-failure"]')).not.toBeNull();
    });

    const failure = container.querySelector<HTMLElement>('[data-testid="cache-failure"]');
    expect(failure).not.toBeNull();
    const unstyled: string[] = [];
    if (failure !== null) {
      for (const element of leafTextElements(failure)) {
        const color = getComputedStyle(element).color;
        if (color === '' || color === 'rgb(0, 0, 0)') {
          unstyled.push(`${element.textContent?.trim() ?? ''}: ${color || 'unset'}`);
        }
      }
    }
    expect(unstyled).toEqual([]);
  });
});
