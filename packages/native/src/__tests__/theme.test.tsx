// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type {
  NativeTheme,
  NativeThemeColors,
  NativeThemeOverrides,
  NativeThemePair,
  NativeThemeProviderProps,
} from '../index.js';

const platform = vi.hoisted(() => ({
  useColorScheme: vi.fn<() => 'light' | 'dark' | null | undefined>(() => 'light'),
}));

// A worker keeps one mock registry across the files it runs when isolation is off, so the mock is
// registered against a reset module graph and removed in `afterAll`: a later file in the same
// worker gets the real `react-native`, and this one gets the platform answer it is proving.
afterAll(() => {
  vi.doUnmock('react-native');
  vi.resetModules();
});

vi.resetModules();
vi.doMock('react-native', () => ({ useColorScheme: platform.useColorScheme }));

const { NativeThemeProvider, createNativeTheme, darkTheme, theme, useNativeTheme } = await import(
  '../theme.js'
);

const SEMANTIC_COLOR_KEYS = [
  'ok',
  'okSoft',
  'warn',
  'warnSoft',
  'danger',
  'dangerSoft',
  'info',
  'infoSoft',
] as const satisfies readonly (keyof NativeThemeColors)[];

function ThemeObserver({ onCommit }: { readonly onCommit: (active: NativeTheme) => void }): null {
  const active = useNativeTheme();
  useEffect(() => {
    onCommit(active);
  });
  return null;
}

function observeTheme(renderTree: (observer: ReactElement) => ReactElement): {
  readonly snapshots: NativeTheme[];
  readonly latest: () => NativeTheme;
  readonly rerender: (next: (observer: ReactElement) => ReactElement) => void;
} {
  const snapshots: NativeTheme[] = [];
  const onCommit = (active: NativeTheme): void => {
    snapshots.push(active);
  };
  const utils = render(renderTree(<ThemeObserver onCommit={onCommit} />));
  return {
    snapshots,
    latest: () => {
      const last = snapshots.at(-1);
      if (last === undefined) throw new Error('ThemeObserver did not commit');
      return last;
    },
    rerender: (next) => {
      utils.rerender(next(<ThemeObserver onCommit={onCommit} />));
    },
  };
}

beforeEach(() => {
  platform.useColorScheme.mockReset();
  platform.useColorScheme.mockReturnValue('light');
});

afterEach(() => {
  cleanup();
});

function linearChannel(byte: number): number {
  const normalized = byte / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const digits = hex.slice(1);
  const red = linearChannel(Number.parseInt(digits.slice(0, 2), 16));
  const green = linearChannel(Number.parseInt(digits.slice(2, 4), 16));
  const blue = linearChannel(Number.parseInt(digits.slice(4, 6), 16));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(foreground: string, background: string): number {
  const lumA = relativeLuminance(foreground);
  const lumB = relativeLuminance(background);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('semantic color roles on shipped palettes', () => {
  it('populates all eight semantic status roles on the frozen light theme', () => {
    expect(Object.isFrozen(theme)).toBe(true);
    expect(Object.isFrozen(theme.color)).toBe(true);
    expect(theme.color).toMatchObject({
      ok: '#157347',
      okSoft: '#eaf7f0',
      warn: '#8a4b00',
      warnSoft: '#fff4e5',
      danger: '#b3261e',
      dangerSoft: '#fdf1f0',
      info: '#2b5cff',
      infoSoft: '#eef2ff',
    });
  });

  it('populates all eight semantic status roles on the frozen darkTheme', () => {
    expect(Object.isFrozen(darkTheme)).toBe(true);
    expect(Object.isFrozen(darkTheme.color)).toBe(true);
    expect(darkTheme.color).toMatchObject({
      ok: '#4ade80',
      okSoft: '#12291c',
      warn: '#f5b841',
      warnSoft: '#2b2110',
      danger: '#ff8a80',
      dangerSoft: '#2b1715',
      info: '#6d8bff',
      infoSoft: '#1a2240',
    });
  });

  it.each([
    ['light', theme],
    ['dark', darkTheme],
  ] as const)(
    'meets WCAG AA (>= 4.5:1) text contrast and 3:1 border contrast on the shipped %s palette',
    (_scheme, palette) => {
      const { color } = palette;
      const textPairs: readonly (readonly [string, string, string])[] = [
        ['ink on background', color.ink, color.background],
        ['ink on surface', color.ink, color.surface],
        ['muted on background', color.muted, color.background],
        ['muted on surface', color.muted, color.surface],
        ['accent on background', color.accent, color.background],
        ['accent on surface', color.accent, color.surface],
        ['onAccent on accent', color.onAccent, color.accent],
        ['ok on background', color.ok, color.background],
        ['ok on surface', color.ok, color.surface],
        ['ok on okSoft', color.ok, color.okSoft],
        ['ink on okSoft', color.ink, color.okSoft],
        ['warn on background', color.warn, color.background],
        ['warn on surface', color.warn, color.surface],
        ['warn on warnSoft', color.warn, color.warnSoft],
        ['ink on warnSoft', color.ink, color.warnSoft],
        ['danger on background', color.danger, color.background],
        ['danger on surface', color.danger, color.surface],
        ['danger on dangerSoft', color.danger, color.dangerSoft],
        ['ink on dangerSoft', color.ink, color.dangerSoft],
        ['info on background', color.info, color.background],
        ['info on surface', color.info, color.surface],
        ['info on infoSoft', color.info, color.infoSoft],
        ['ink on infoSoft', color.ink, color.infoSoft],
      ];
      for (const [label, foreground, background] of textPairs) {
        expect(contrastRatio(foreground, background), label).toBeGreaterThanOrEqual(4.5);
      }

      expect(
        contrastRatio(color.border, color.background),
        'border on background',
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrastRatio(color.border, color.surface),
        'border on surface',
      ).toBeGreaterThanOrEqual(3);
    },
  );
});

describe('createNativeTheme', () => {
  it('merges all eight semantic color overrides onto light and dark bases without mutating bases', () => {
    const customLight = createNativeTheme({
      color: {
        ok: '#0a5c36',
        okSoft: '#d8f3e4',
        warn: '#7c4200',
        warnSoft: '#ffecd1',
        danger: '#991b1b',
        dangerSoft: '#fbe2e0',
        info: '#1d4ed8',
        infoSoft: '#dbeafe',
      },
    });
    expect(customLight.color).toMatchObject({
      ok: '#0a5c36',
      okSoft: '#d8f3e4',
      warn: '#7c4200',
      warnSoft: '#ffecd1',
      danger: '#991b1b',
      dangerSoft: '#fbe2e0',
      info: '#1d4ed8',
      infoSoft: '#dbeafe',
      accent: theme.color.accent,
      background: theme.color.background,
    });
    expect(theme.color.ok).toBe('#157347');
    expect(theme.color.danger).toBe('#b3261e');

    const customDark = createNativeTheme(
      { color: { ok: '#22c55e', infoSoft: '#1e293b' } },
      darkTheme,
    );
    expect(customDark.color.ok).toBe('#22c55e');
    expect(customDark.color.infoSoft).toBe('#1e293b');
    expect(customDark.color.warn).toBe(darkTheme.color.warn);
    expect(customDark.color.background).toBe(darkTheme.color.background);
    expect(darkTheme.color.ok).toBe('#4ade80');
  });

  it('falls back to base tokens when outer or inner override keys are explicitly undefined', () => {
    const outerUndefined = createNativeTheme(
      {
        color: undefined,
        space: undefined,
        radius: undefined,
        size: undefined,
        text: undefined,
        weight: undefined,
      },
      darkTheme,
    );
    expect(outerUndefined).toEqual(darkTheme);

    const innerUndefined = createNativeTheme(
      {
        color: {
          accent: undefined,
          onAccent: undefined,
          ink: undefined,
          muted: undefined,
          danger: undefined,
          dangerSoft: undefined,
          ok: undefined,
          okSoft: undefined,
          warn: undefined,
          warnSoft: undefined,
          info: undefined,
          infoSoft: undefined,
          background: undefined,
          surface: undefined,
          border: undefined,
        },
        space: {
          none: undefined,
          tight: undefined,
          small: undefined,
          medium: undefined,
          large: undefined,
          section: undefined,
        },
        radius: { chip: undefined, panel: undefined },
        size: { target: undefined },
        text: {
          title: undefined,
          section: undefined,
          body: undefined,
          label: undefined,
          caption: undefined,
        },
        weight: { regular: undefined, semibold: undefined, bold: undefined },
      },
      darkTheme,
    );
    expect(innerUndefined).toEqual(darkTheme);
    expect(createNativeTheme(undefined, darkTheme)).toEqual(darkTheme);
  });
});

describe('NativeThemeProvider with themes pair', () => {
  const pair: NativeThemePair = {
    light: {
      color: { accent: '#0055cc', ok: '#0f6b40' },
      radius: { panel: 12 },
    },
    dark: {
      color: { accent: '#99bbff', warn: '#fbbf24' },
      radius: { chip: 6 },
    },
  };

  it('selects themes.light over built-in light theme when scheme="light" even if system is dark', () => {
    platform.useColorScheme.mockReturnValue('dark');
    const { latest } = observeTheme((observer) => (
      <NativeThemeProvider themes={pair} scheme="light">
        {observer}
      </NativeThemeProvider>
    ));

    const resolved = latest();
    expect(resolved.color.accent).toBe('#0055cc');
    expect(resolved.color.ok).toBe('#0f6b40');
    expect(resolved.color.warn).toBe(theme.color.warn);
    expect(resolved.color.background).toBe(theme.color.background);
    expect(resolved.radius.panel).toBe(12);
    expect(resolved.radius.chip).toBe(theme.radius.chip);
  });

  it('selects themes.dark over built-in darkTheme when scheme="dark" even if system is light', () => {
    platform.useColorScheme.mockReturnValue('light');
    const { latest } = observeTheme((observer) => (
      <NativeThemeProvider themes={pair} scheme="dark">
        {observer}
      </NativeThemeProvider>
    ));

    const resolved = latest();
    expect(resolved.color.accent).toBe('#99bbff');
    expect(resolved.color.warn).toBe('#fbbf24');
    expect(resolved.color.ok).toBe(darkTheme.color.ok);
    expect(resolved.color.background).toBe(darkTheme.color.background);
    expect(resolved.radius.chip).toBe(6);
    expect(resolved.radius.panel).toBe(darkTheme.radius.panel);
  });

  it('defaults scheme to auto when omitted and follows useColorScheme()', () => {
    platform.useColorScheme.mockReturnValue('dark');
    const observed = observeTheme((observer) => (
      <NativeThemeProvider themes={pair}>{observer}</NativeThemeProvider>
    ));
    expect(observed.latest().color.background).toBe(darkTheme.color.background);
    expect(observed.latest().color.accent).toBe('#99bbff');
    expect(observed.latest().color.warn).toBe('#fbbf24');

    platform.useColorScheme.mockReturnValue('light');
    observed.rerender((observer) => (
      <NativeThemeProvider themes={pair}>{observer}</NativeThemeProvider>
    ));
    expect(observed.latest().color.background).toBe(theme.color.background);
    expect(observed.latest().color.accent).toBe('#0055cc');
    expect(observed.latest().color.ok).toBe('#0f6b40');
  });

  it.each([
    { label: 'null', value: null },
    { label: 'undefined', value: undefined },
    { label: 'unknown value', value: 'unspecified' as 'light' | 'dark' | null | undefined },
  ])(
    'falls back to light side when scheme is omitted and useColorScheme() returns $label',
    ({ value }) => {
      platform.useColorScheme.mockReturnValue(value);
      const { latest } = observeTheme((observer) => (
        <NativeThemeProvider themes={pair}>{observer}</NativeThemeProvider>
      ));

      expect(latest().color.background).toBe(theme.color.background);
      expect(latest().color.accent).toBe('#0055cc');
      expect(latest().color.ok).toBe('#0f6b40');
    },
  );

  it('composes themes[side] over built-in palette rather than an outer provider or opposite side', () => {
    platform.useColorScheme.mockReturnValue('dark');
    const { latest } = observeTheme((observer) => (
      <NativeThemeProvider
        theme={{
          color: { info: '#ff00ff', dangerSoft: '#330033' },
          space: { large: 32 },
        }}
      >
        <NativeThemeProvider themes={pair}>{observer}</NativeThemeProvider>
      </NativeThemeProvider>
    ));

    const resolved = latest();
    expect(resolved.color.accent).toBe('#99bbff');
    expect(resolved.color.info).toBe(darkTheme.color.info);
    expect(resolved.color.dangerSoft).toBe(darkTheme.color.dangerSoft);
    expect(resolved.space.large).toBe(darkTheme.space.large);
    expect(resolved.radius.panel).toBe(darkTheme.radius.panel);
  });

  it('accepts full NativeTheme objects and explicit undefined overrides inside themes', () => {
    const fullDark = createNativeTheme({ color: { okSoft: '#0d261a' } }, darkTheme);
    const pairWithUndefined: NativeThemePair = {
      light: {
        color: { accent: undefined, info: '#123456', infoSoft: undefined },
        space: undefined,
      },
      dark: fullDark,
    };

    platform.useColorScheme.mockReturnValue('light');
    const observed = observeTheme((observer) => (
      <NativeThemeProvider themes={pairWithUndefined}>{observer}</NativeThemeProvider>
    ));
    expect(observed.latest().color.accent).toBe(theme.color.accent);
    expect(observed.latest().color.info).toBe('#123456');
    expect(observed.latest().color.infoSoft).toBe(theme.color.infoSoft);

    platform.useColorScheme.mockReturnValue('dark');
    observed.rerender((observer) => (
      <NativeThemeProvider themes={pairWithUndefined}>{observer}</NativeThemeProvider>
    ));
    expect(observed.latest()).toEqual(fullDark);
  });

  it('keeps a stable theme identity across parent re-renders with inline themes literals', () => {
    platform.useColorScheme.mockReturnValue('dark');
    const observed = observeTheme((observer) => (
      <NativeThemeProvider
        themes={{
          light: { color: { ok: '#116633' } },
          dark: { color: { ok: '#33dd77' } },
        }}
      >
        {observer}
      </NativeThemeProvider>
    ));

    observed.rerender((observer) => (
      <NativeThemeProvider
        themes={{
          light: { color: { ok: '#116633' } },
          dark: { color: { ok: '#33dd77' } },
        }}
      >
        {observer}
      </NativeThemeProvider>
    ));

    expect(observed.snapshots).toHaveLength(2);
    expect(observed.snapshots[0]).toBe(observed.snapshots[1]);
  });
});

describe('NativeThemeProvider with theme (nested inheritance and memoization)', () => {
  it('preserves nested parent inheritance and sameAsParent reference stability when unchanged', () => {
    const outer = createNativeTheme({ color: { accent: '#006644', ok: '#106030' } });
    const outerSnapshots: NativeTheme[] = [];
    const innerSnapshots: NativeTheme[] = [];

    render(
      <NativeThemeProvider theme={outer}>
        <ThemeObserver
          onCommit={(value) => {
            outerSnapshots.push(value);
          }}
        />
        <NativeThemeProvider theme={{ color: { accent: undefined, ok: '#106030' } }}>
          <ThemeObserver
            onCommit={(value) => {
              innerSnapshots.push(value);
            }}
          />
        </NativeThemeProvider>
      </NativeThemeProvider>,
    );

    expect(innerSnapshots).toHaveLength(1);
    expect(outerSnapshots).toHaveLength(1);
    expect(innerSnapshots[0]).toBe(outerSnapshots[0]);
    expect(innerSnapshots[0]?.color.accent).toBe('#006644');
    expect(innerSnapshots[0]?.color.ok).toBe('#106030');
  });

  it.each(SEMANTIC_COLOR_KEYS)(
    'recomputes memoized theme when nested override changes %s',
    (role) => {
      const outer = createNativeTheme({ color: { accent: '#0044aa' } });
      const overrideColor = '#123456';
      const observed = observeTheme((observer) => (
        <NativeThemeProvider theme={outer}>
          <NativeThemeProvider theme={{ color: { [role]: overrideColor } }}>
            {observer}
          </NativeThemeProvider>
        </NativeThemeProvider>
      ));

      expect(observed.latest().color[role]).toBe(overrideColor);
      expect(observed.latest().color.accent).toBe('#0044aa');

      observed.rerender((observer) => (
        <NativeThemeProvider theme={outer}>
          <NativeThemeProvider theme={{ color: { [role]: overrideColor } }}>
            {observer}
          </NativeThemeProvider>
        </NativeThemeProvider>
      ));
      expect(observed.snapshots).toHaveLength(2);
      expect(observed.snapshots[0]).toBe(observed.snapshots[1]);

      observed.rerender((observer) => (
        <NativeThemeProvider theme={outer}>
          <NativeThemeProvider theme={{ color: { [role]: '#654321' } }}>
            {observer}
          </NativeThemeProvider>
        </NativeThemeProvider>
      ));
      expect(observed.latest().color[role]).toBe('#654321');
      expect(observed.snapshots[2]).not.toBe(observed.snapshots[1]);
    },
  );
});

describe('type-level theme contracts', () => {
  it('enforces mutual exclusivity between theme and themes and permits undefined overrides', () => {
    expectTypeOf<{
      readonly theme: NativeThemeOverrides;
      readonly children: null;
    }>().toExtend<NativeThemeProviderProps>();

    expectTypeOf<{
      readonly themes: NativeThemePair;
      readonly children: null;
    }>().toExtend<NativeThemeProviderProps>();

    expectTypeOf<{
      readonly themes: NativeThemePair;
      readonly scheme: 'dark';
      readonly children: null;
    }>().toExtend<NativeThemeProviderProps>();

    expectTypeOf<{
      readonly theme: NativeThemeOverrides;
      readonly themes: NativeThemePair;
      readonly children: null;
    }>().not.toExtend<NativeThemeProviderProps>();

    expectTypeOf<{
      readonly color: undefined;
      readonly space: { readonly small: undefined };
      readonly radius: { readonly chip: undefined };
      readonly size: { readonly target: undefined };
      readonly text: { readonly body: undefined };
      readonly weight: { readonly bold: undefined };
    }>().toExtend<NativeThemeOverrides>();

    expectTypeOf<{
      readonly light: NativeTheme;
      readonly dark: NativeThemeOverrides;
    }>().toExtend<NativeThemePair>();
  });
});
