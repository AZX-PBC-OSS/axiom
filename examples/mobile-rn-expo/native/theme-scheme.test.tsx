import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RenderNode } from '@azx-pbc/axiom-react';
import { Appearance, Text } from 'react-native';
import {
  LayoutTree,
  NativeThemeProvider,
  darkTheme,
  theme,
  useNativeTheme,
} from '@azx-pbc/axiom-native';
import type { NativeTheme, NativeThemePair, NativeThemeScheme } from '@azx-pbc/axiom-native';

/**
 * The native palette, its contrast, and the controlled scheme.
 *
 * A React Native host states the appearance in `NativeThemeProvider`, so the provider has to be
 * able to switch palettes itself: a package that ships one palette forces every host to restate
 * eight colour roles to stop painting a white page in a dark system. `auto` follows the platform's
 * own answer, and an override composes over whichever base the scheme selected — including
 * falling back to that base when the host stops restating a key.
 */

function srgbChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const digits = hex.replace('#', '');
  const red = srgbChannel(Number.parseInt(digits.slice(0, 2), 16) / 255);
  const green = srgbChannel(Number.parseInt(digits.slice(2, 4), 16) / 255);
  const blue = srgbChannel(Number.parseInt(digits.slice(4, 6), 16) / 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
  const lighter = values[0] ?? 0;
  const darker = values[1] ?? 0;
  return (lighter + 0.05) / (darker + 0.05);
}

/** Renders three tokens of the active theme as real DOM colours. */
function PaletteSwatch(): ReturnType<typeof Text> {
  const active = useNativeTheme();
  return (
    <Text
      testID="palette-swatch"
      style={{ color: active.color.background, backgroundColor: active.color.surface }}
    >
      {active.color.ink}
    </Text>
  );
}

function readPalette(container: HTMLElement): {
  readonly color: string;
  readonly background: string;
  readonly text: string;
} {
  const node = container.querySelector<HTMLElement>('[data-testid="palette-swatch"]');
  if (node === null) throw new Error('the palette swatch rendered no element');
  const style = getComputedStyle(node);
  return { color: style.color, background: style.backgroundColor, text: node.textContent ?? '' };
}

function renderScheme(
  scheme: NativeThemeScheme | undefined,
  overrides?: Parameters<typeof NativeThemeProvider>[0]['theme'],
): ReturnType<typeof render> {
  return render(
    <NativeThemeProvider
      {...(scheme === undefined ? {} : { scheme })}
      {...(overrides === undefined ? {} : { theme: overrides })}
    >
      <PaletteSwatch />
    </NativeThemeProvider>,
  );
}

/** The same theme the provider should have selected, for the expected values below. */
function rgb(hex: string): string {
  const digits = hex.replace('#', '');
  return `rgb(${String(Number.parseInt(digits.slice(0, 2), 16))}, ${String(
    Number.parseInt(digits.slice(2, 4), 16),
  )}, ${String(Number.parseInt(digits.slice(4, 6), 16))})`;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the shipped dark palette', () => {
  it('keeps body ink, the accent and on-accent text at AA on their surfaces', () => {
    for (const [name, palette] of [
      ['light', theme],
      ['dark', darkTheme],
    ] as const satisfies readonly (readonly [string, NativeTheme])[]) {
      for (const surface of ['background', 'surface'] as const) {
        expect(
          contrast(palette.color.ink, palette.color[surface]),
          `${name} ink on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(palette.color.muted, palette.color[surface]),
          `${name} muted on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(palette.color.accent, palette.color[surface]),
          `${name} accent on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(palette.color.onAccent, palette.color.accent),
        `${name} on-accent text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(palette.color.danger, palette.color.surface),
        `${name} danger on surface`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const [fgRole, softRole] of [
        ['ok', 'okSoft'],
        ['warn', 'warnSoft'],
        ['danger', 'dangerSoft'],
        ['info', 'infoSoft'],
      ] as const) {
        expect(
          contrast(palette.color[fgRole], palette.color[softRole]),
          `${name} ${fgRole} on ${softRole}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(palette.color.ink, palette.color[softRole]),
          `${name} ink on ${softRole}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps every control boundary distinguishable at 3:1 (WCAG 1.4.11)', () => {
    for (const [name, palette] of [
      ['light', theme],
      ['dark', darkTheme],
    ] as const satisfies readonly (readonly [string, NativeTheme])[]) {
      for (const surface of ['background', 'surface'] as const) {
        expect(
          contrast(palette.color.border, palette.color[surface]),
          `${name} border on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('changes ink and surface between the schemes, and no rhythm', () => {
    expect(darkTheme.color.background).not.toBe(theme.color.background);
    expect(darkTheme.color.ink).not.toBe(theme.color.ink);
    expect(darkTheme.space).toEqual(theme.space);
    expect(darkTheme.text).toEqual(theme.text);
  });
});

describe('NativeThemeProvider scheme', () => {
  it('selects the stated palette', () => {
    const light = renderScheme('light');
    expect(readPalette(light.container)).toEqual({
      color: rgb(theme.color.background),
      background: rgb(theme.color.surface),
      text: theme.color.ink,
    });
    light.unmount();

    const dark = renderScheme('dark');
    expect(readPalette(dark.container)).toEqual({
      color: rgb(darkTheme.color.background),
      background: rgb(darkTheme.color.surface),
      text: darkTheme.color.ink,
    });
  });

  it('follows the platform appearance under auto', () => {
    vi.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    const { container } = renderScheme('auto');
    expect(readPalette(container).color).toBe(rgb(darkTheme.color.background));
  });

  it('repaints when the platform appearance changes under auto', () => {
    let system: 'light' | 'dark' = 'light';
    let listener: Parameters<typeof Appearance.addChangeListener>[0] | undefined;
    vi.spyOn(Appearance, 'getColorScheme').mockImplementation(() => system);
    vi.spyOn(Appearance, 'addChangeListener').mockImplementation((next) => {
      listener = next;
      return {
        remove: () => {
          listener = undefined;
        },
      };
    });
    const { container } = renderScheme('auto');
    expect(readPalette(container).color).toBe(rgb(theme.color.background));

    act(() => {
      system = 'dark';
      listener?.({ colorScheme: 'dark' });
    });
    expect(readPalette(container).color).toBe(rgb(darkTheme.color.background));
  });

  it('composes an override over the scheme’s base and falls back when it is withdrawn', () => {
    const { container, rerender } = renderScheme('dark', { color: { surface: '#101014' } });
    expect(readPalette(container).background).toBe(rgb('#101014'));

    rerender(
      <NativeThemeProvider scheme="dark" theme={{}}>
        <PaletteSwatch />
      </NativeThemeProvider>,
    );
    expect(readPalette(container).background).toBe(rgb(darkTheme.color.surface));
  });

  it('defaults themes pair to auto, follows Appearance changes, and composes over built-in palettes', () => {
    let system: 'light' | 'dark' = 'light';
    let listener: Parameters<typeof Appearance.addChangeListener>[0] | undefined;
    vi.spyOn(Appearance, 'getColorScheme').mockImplementation(() => system);
    vi.spyOn(Appearance, 'addChangeListener').mockImplementation((next) => {
      listener = next;
      return {
        remove: () => {
          listener = undefined;
        },
      };
    });

    const pair: NativeThemePair = {
      light: { color: { surface: '#f0f5ff' } },
      dark: { color: { surface: '#141824' } },
    };

    const { container, rerender } = render(
      <NativeThemeProvider themes={pair}>
        <PaletteSwatch />
      </NativeThemeProvider>,
    );
    expect(readPalette(container)).toEqual({
      color: rgb(theme.color.background),
      background: rgb('#f0f5ff'),
      text: theme.color.ink,
    });

    act(() => {
      system = 'dark';
      listener?.({ colorScheme: 'dark' });
    });
    expect(readPalette(container)).toEqual({
      color: rgb(darkTheme.color.background),
      background: rgb('#141824'),
      text: darkTheme.color.ink,
    });

    rerender(
      <NativeThemeProvider themes={pair} scheme="light">
        <PaletteSwatch />
      </NativeThemeProvider>,
    );
    expect(readPalette(container).background).toBe(rgb('#f0f5ff'));
    expect(readPalette(container).color).toBe(rgb(theme.color.background));
  });
});

describe('callout semantic tone wiring', () => {
  it.each([
    { scheme: 'light' as const, palette: theme },
    { scheme: 'dark' as const, palette: darkTheme },
  ])(
    'paints all four callout tones with semantic border and soft surface in $scheme mode',
    ({ scheme, palette }) => {
      const cases = [
        {
          tone: 'info' as const,
          label: 'Info notice',
          border: palette.color.info,
          background: palette.color.infoSoft,
        },
        {
          tone: 'warning' as const,
          label: 'Warning notice',
          border: palette.color.warn,
          background: palette.color.warnSoft,
        },
        {
          tone: 'danger' as const,
          label: 'Danger notice',
          border: palette.color.danger,
          background: palette.color.dangerSoft,
        },
        {
          tone: 'success' as const,
          label: 'Success notice',
          border: palette.color.ok,
          background: palette.color.okSoft,
        },
      ];
      const nodes: readonly RenderNode[] = cases.map((item) => ({
        kind: 'callout',
        nodeId: `callout_${item.tone}`,
        tone: item.tone,
        title: item.label,
        body: `${item.label} body`,
      }));

      const { container } = render(
        <NativeThemeProvider scheme={scheme}>
          <LayoutTree nodes={nodes} translate={(key) => key} />
        </NativeThemeProvider>,
      );

      for (const item of cases) {
        const node = container.querySelector<HTMLElement>(`[aria-label="${item.label}"]`);
        if (node === null) throw new Error(`missing callout for tone ${item.tone}`);
        const style = getComputedStyle(node);
        expect(style.borderTopColor, `${scheme} ${item.tone} border`).toBe(rgb(item.border));
        expect(style.backgroundColor, `${scheme} ${item.tone} background`).toBe(
          rgb(item.background),
        );
      }
    },
  );
});
