import { createContext, createElement, useContext, useMemo } from 'react';
import type { Context, ReactElement, ReactNode } from 'react';

/**
 * Portable React Native font weight values accepted across iOS, Android, and react-native-web.
 */
export type NativeFontWeight =
  | 'normal'
  | 'bold'
  | '100'
  | '200'
  | '300'
  | '400'
  | '500'
  | '600'
  | '700'
  | '800'
  | '900';

/** Color roles read by every native control, layout container, and confirmation surface. */
export interface NativeThemeColors {
  /** The one accent: the primary action and the selected chip's border. */
  readonly accent: string;
  /** Ink on the accent, for a filled button. */
  readonly onAccent: string;
  /** Body and heading text. */
  readonly ink: string;
  /** Secondary text: a description, a reason. */
  readonly muted: string;
  /** A refusal or a failed check. */
  readonly danger: string;
  /** The page background. */
  readonly background: string;
  /** The raised surface a panel sits on. */
  readonly surface: string;
  /** Hairline and control borders. */
  readonly border: string;
}

/** Spacing scale in points. */
export interface NativeThemeSpace {
  readonly none: number;
  readonly tight: number;
  readonly small: number;
  readonly medium: number;
  readonly large: number;
  readonly section: number;
}

/** Corner radii in points. */
export interface NativeThemeRadius {
  readonly chip: number;
  readonly panel: number;
}

/** Minimum interactive dimensions in points. */
export interface NativeThemeSize {
  /** The smallest pressable a touch can reliably hit, in points. */
  readonly target: number;
}

/** Typography scale in points. */
export interface NativeThemeText {
  readonly title: number;
  readonly section: number;
  readonly body: number;
  readonly label: number;
  readonly caption: number;
}

/** Font weights for body, labels, and headings. */
export interface NativeThemeWeight {
  readonly regular: NativeFontWeight;
  readonly semibold: NativeFontWeight;
  readonly bold: NativeFontWeight;
}

/** The complete design-token shape read by `@azx-pbc/axiom-native`. */
export interface NativeTheme {
  readonly color: NativeThemeColors;
  readonly space: NativeThemeSpace;
  readonly radius: NativeThemeRadius;
  readonly size: NativeThemeSize;
  readonly text: NativeThemeText;
  readonly weight: NativeThemeWeight;
}

/** Partial nested token overrides accepted by `createNativeTheme` and `NativeThemeProvider`. */
export interface NativeThemeOverrides {
  readonly color?: Partial<NativeThemeColors>;
  readonly space?: Partial<NativeThemeSpace>;
  readonly radius?: Partial<NativeThemeRadius>;
  readonly size?: Partial<NativeThemeSize>;
  readonly text?: Partial<NativeThemeText>;
  readonly weight?: Partial<NativeThemeWeight>;
}

/**
 * The default light design tokens.
 *
 * A host rebrands a React Native screen by passing partial overrides to `NativeThemeProvider` or
 * `createNativeTheme` rather than editing every component: the controls, the layout adapter, and
 * the confirmation surface all read these names. The scale is deliberately small: accent roles, a
 * danger role, a short spacing scale, two radii, and five type sizes.
 *
 * The values are points, the unit every React Native style takes. They are also the numbers the
 * accessibility contract needs: a pressable is at least `theme.size.target` in both dimensions, and
 * body text is at least 15 points so the platform's own text scaling stays legible.
 */
export const theme: NativeTheme = Object.freeze({
  color: Object.freeze({
    accent: '#2b5cff',
    onAccent: '#ffffff',
    ink: '#111113',
    muted: '#52525b',
    danger: '#b3261e',
    background: '#ffffff',
    surface: '#f4f4f5',
    border: '#d4d4d8',
  }),
  space: Object.freeze({
    none: 0,
    tight: 4,
    small: 8,
    medium: 12,
    large: 16,
    section: 24,
  }),
  radius: Object.freeze({
    chip: 4,
    panel: 8,
  }),
  size: Object.freeze({
    target: 44,
  }),
  text: Object.freeze({
    title: 22,
    section: 17,
    body: 15,
    label: 13,
    caption: 12,
  }),
  weight: Object.freeze({
    regular: '400',
    semibold: '600',
    bold: '700',
  }),
});

/**
 * Merges partial token overrides onto a base theme without mutating `base` or the default `theme`.
 */
export function createNativeTheme(
  overrides?: NativeThemeOverrides,
  base: NativeTheme = theme,
): NativeTheme {
  if (overrides === undefined) {
    return {
      color: { ...base.color },
      space: { ...base.space },
      radius: { ...base.radius },
      size: { ...base.size },
      text: { ...base.text },
      weight: { ...base.weight },
    };
  }
  return {
    color: {
      accent: overrides.color?.accent ?? base.color.accent,
      onAccent: overrides.color?.onAccent ?? base.color.onAccent,
      ink: overrides.color?.ink ?? base.color.ink,
      muted: overrides.color?.muted ?? base.color.muted,
      danger: overrides.color?.danger ?? base.color.danger,
      background: overrides.color?.background ?? base.color.background,
      surface: overrides.color?.surface ?? base.color.surface,
      border: overrides.color?.border ?? base.color.border,
    },
    space: {
      none: overrides.space?.none ?? base.space.none,
      tight: overrides.space?.tight ?? base.space.tight,
      small: overrides.space?.small ?? base.space.small,
      medium: overrides.space?.medium ?? base.space.medium,
      large: overrides.space?.large ?? base.space.large,
      section: overrides.space?.section ?? base.space.section,
    },
    radius: {
      chip: overrides.radius?.chip ?? base.radius.chip,
      panel: overrides.radius?.panel ?? base.radius.panel,
    },
    size: {
      target: overrides.size?.target ?? base.size.target,
    },
    text: {
      title: overrides.text?.title ?? base.text.title,
      section: overrides.text?.section ?? base.text.section,
      body: overrides.text?.body ?? base.text.body,
      label: overrides.text?.label ?? base.text.label,
      caption: overrides.text?.caption ?? base.text.caption,
    },
    weight: {
      regular: overrides.weight?.regular ?? base.weight.regular,
      semibold: overrides.weight?.semibold ?? base.weight.semibold,
      bold: overrides.weight?.bold ?? base.weight.bold,
    },
  };
}

/** The active runtime theme context; defaults to the shipped light `theme`. */
export const NativeThemeContext: Context<NativeTheme> = createContext<NativeTheme>(theme);

/** Props for `NativeThemeProvider`. */
export interface NativeThemeProviderProps {
  /** Complete theme or partial overrides merged onto the inherited parent theme. */
  readonly theme?: NativeTheme | NativeThemeOverrides | undefined;
  readonly children: ReactNode;
}

/**
 * Provides runtime design tokens to descendant native controls and containers.
 *
 * Nested providers compose cleanly: passing partial `NativeThemeOverrides` merges over the nearest
 * parent `NativeThemeContext` value rather than resetting unspecified tokens back to defaults.
 * Merged token values are memoized by primitive equality so an inline override literal such as
 * `theme={{ color: { accent: '#12b886' } }}` keeps a stable context identity across parent
 * re-renders instead of churning downstream `StyleSheet.create` caches.
 */
export function NativeThemeProvider({
  theme: overrides,
  children,
}: NativeThemeProviderProps): ReactElement {
  const parent = useContext(NativeThemeContext);
  const accent = overrides?.color?.accent ?? parent.color.accent;
  const onAccent = overrides?.color?.onAccent ?? parent.color.onAccent;
  const ink = overrides?.color?.ink ?? parent.color.ink;
  const muted = overrides?.color?.muted ?? parent.color.muted;
  const danger = overrides?.color?.danger ?? parent.color.danger;
  const background = overrides?.color?.background ?? parent.color.background;
  const surface = overrides?.color?.surface ?? parent.color.surface;
  const border = overrides?.color?.border ?? parent.color.border;
  const none = overrides?.space?.none ?? parent.space.none;
  const tight = overrides?.space?.tight ?? parent.space.tight;
  const small = overrides?.space?.small ?? parent.space.small;
  const medium = overrides?.space?.medium ?? parent.space.medium;
  const large = overrides?.space?.large ?? parent.space.large;
  const section = overrides?.space?.section ?? parent.space.section;
  const chip = overrides?.radius?.chip ?? parent.radius.chip;
  const panel = overrides?.radius?.panel ?? parent.radius.panel;
  const target = overrides?.size?.target ?? parent.size.target;
  const title = overrides?.text?.title ?? parent.text.title;
  const textSection = overrides?.text?.section ?? parent.text.section;
  const body = overrides?.text?.body ?? parent.text.body;
  const label = overrides?.text?.label ?? parent.text.label;
  const caption = overrides?.text?.caption ?? parent.text.caption;
  const regular = overrides?.weight?.regular ?? parent.weight.regular;
  const semibold = overrides?.weight?.semibold ?? parent.weight.semibold;
  const bold = overrides?.weight?.bold ?? parent.weight.bold;

  const sameAsParent =
    accent === parent.color.accent &&
    onAccent === parent.color.onAccent &&
    ink === parent.color.ink &&
    muted === parent.color.muted &&
    danger === parent.color.danger &&
    background === parent.color.background &&
    surface === parent.color.surface &&
    border === parent.color.border &&
    none === parent.space.none &&
    tight === parent.space.tight &&
    small === parent.space.small &&
    medium === parent.space.medium &&
    large === parent.space.large &&
    section === parent.space.section &&
    chip === parent.radius.chip &&
    panel === parent.radius.panel &&
    target === parent.size.target &&
    title === parent.text.title &&
    textSection === parent.text.section &&
    body === parent.text.body &&
    label === parent.text.label &&
    caption === parent.text.caption &&
    regular === parent.weight.regular &&
    semibold === parent.weight.semibold &&
    bold === parent.weight.bold;

  const merged = useMemo<NativeTheme>(
    () => ({
      color: { accent, onAccent, ink, muted, danger, background, surface, border },
      space: { none, tight, small, medium, large, section },
      radius: { chip, panel },
      size: { target },
      text: { title, section: textSection, body, label, caption },
      weight: { regular, semibold, bold },
    }),
    [
      accent,
      onAccent,
      ink,
      muted,
      danger,
      background,
      surface,
      border,
      none,
      tight,
      small,
      medium,
      large,
      section,
      chip,
      panel,
      target,
      title,
      textSection,
      body,
      label,
      caption,
      regular,
      semibold,
      bold,
    ],
  );
  const resolved = sameAsParent ? parent : merged;
  return createElement(NativeThemeContext.Provider, { value: resolved }, children);
}

/** Reads the active `NativeTheme` from `NativeThemeContext`. */
export function useNativeTheme(): NativeTheme {
  return useContext(NativeThemeContext);
}
