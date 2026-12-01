/**
 * The typed front door to the token contract.
 *
 * The renderer is deliberately headless: it emits class hooks and state attributes and never
 * imports CSS. This module is the small, framework-free bridge a host calls once — from an
 * effect, a route loader or a server-rendered layout's inline script — to choose which token
 * block the subtree reads.
 *
 * There are two axes: the colour scheme and the density. Type is fixed by design: density
 * re-scales spacing only, never type. The accent role is an explicit third option rather than
 * a second axis: `applyBrandAccent` restates the one accent as scoped custom-property
 * overrides on the target subtree and refuses a pair below the AA threshold, so a host can
 * rebrand without forking the sheet and without breaking the contrast the sheet guarantees.
 * The square shape and the two weights stay the system and have no call.
 *
 * A host that owns the palette itself passes `tokens`: the same call then restates individual
 * `--ax-*` roles on the target, validated against the token contract before a single property is
 * written. `token-overrides.ts` owns that allow-list and the grammars it accepts.
 *
 * Nothing here reads or writes a global other than the target element. A server render has no
 * `document`, so `applyTheme()` with no root is a no-op rather than a crash; pass a root when
 * one exists and the same call works in the browser and under SSR.
 */
import { validateTokenOverrides } from './token-overrides.js';
import type { ThemeTokens } from './token-overrides.js';

/** The three colour schemes `tokens.css` declares. `auto` follows `prefers-color-scheme`. */
export const THEME_SCHEMES = ['light', 'dark', 'auto'] as const;

/** The density a form paints with. Compact tightens the rhythm, not the control height. */
export const THEME_DENSITIES = ['comfortable', 'compact'] as const;

export type ThemeScheme = (typeof THEME_SCHEMES)[number];
export type ThemeDensity = (typeof THEME_DENSITIES)[number];

/**
 * What a caller chooses. Every member is optional; an omitted member states the default.
 *
 * `tokens` is the controlled override surface: a typed partial map of the active `--ax-*` token
 * contract, validated before anything is written. Omitting it leaves every inline custom property
 * on the target exactly as it was — the host's own, and a brand `applyBrandAccent` wrote — because
 * a call that says nothing about tokens must not be able to destroy one.
 */
export interface ThemeOptions {
  /** Colour scheme; defaults to `auto`. */
  readonly scheme?: ThemeScheme;
  /** Density; defaults to `comfortable`. */
  readonly density?: ThemeDensity;
  /** The tokens to restate on this target; omit to leave every inline token untouched. */
  readonly tokens?: ThemeTokens | undefined;
}

/**
 * How a theme request ended.
 *
 * `skipped` is the server render (or a caller with no root and no document): there is nothing to
 * paint, and that is not an error. `refused` is a rejected override map — the reason names the
 * token and the value, and the target is left exactly as it was.
 */
export type ApplyThemeResult =
  | { readonly kind: 'applied' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'refused'; readonly reason: string; readonly token: string };

/** The attributes the theme owns, so a test and a host can name them once. */
export const THEME_ATTRIBUTES = {
  scheme: 'data-ax-scheme',
  density: 'data-ax-density',
  /** Mirrors `density` for host CSS that wants the renderer's own spelling. */
  densityMirror: 'data-density',
} as const;

/**
 * Inline values an earlier build left behind that no supported call writes any more.
 *
 * The system is square, so a page upgraded from a themed build drops the old per-page radius
 * instead of layering the system under it. The accent entries used to live here; they no
 * longer do, because `applyBrandAccent` is the supported way to restate the accent and
 * `applyTheme` must not wipe a brand it did not write.
 */
const RETIRED_PROPERTIES = ['--ax-radius-sm', '--ax-radius-md', '--ax-radius-lg'] as const;

/**
 * The inline custom properties each target's last `applyTheme` call wrote, and what stood there
 * before it.
 *
 * A token override is not a one-way write. When a host stops restating `--ax-surface`, the value
 * that has to come back is whatever was there first — the host's own inline override, or an
 * `applyBrandAccent` brand — and a `Set` of owned names cannot carry that. The map records the
 * prior value (`null` when the property was absent), so removing an override restores rather than
 * erases.
 */
const OWNED_OVERRIDES = new WeakMap<HTMLElement, Map<string, string | null>>();

function ownedOverridesOf(target: HTMLElement): Map<string, string | null> {
  const existing = OWNED_OVERRIDES.get(target);
  if (existing !== undefined) return existing;
  const created = new Map<string, string | null>();
  OWNED_OVERRIDES.set(target, created);
  return created;
}

/** The inline value a property held before this module wrote it, or `null` when it held none. */
function previousInline(target: HTMLElement, property: string): string | null {
  const existing = target.style.getPropertyValue(property);
  return existing === '' ? null : existing;
}

/**
 * Select the scheme, density and controlled token overrides a subtree paints with.
 *
 * `root` is the element that owns the form — usually `document.documentElement`, but a scoped
 * panel may pass its own container. Omitted, it is the document root; during SSR there is none
 * and the call reports `skipped` without touching a global.
 *
 * The override map is validated as a whole before the first write, so a refused map leaves the
 * target untouched — attributes included. Surface overrides are written for you; a brand is not,
 * because `applyBrandAccent` measures the accent against the surface it will actually paint on.
 * A host that combines both applies its scheme and surface overrides first, then the brand.
 */
export function applyTheme(
  root?: HTMLElement | null,
  options: ThemeOptions = {},
): ApplyThemeResult {
  // The map is checked before a target is resolved: an invalid override is the caller's bug on
  // the server as much as in the browser, and a server render that swallowed it would hide it
  // until the same document reached a browser.
  const validation = validateTokenOverrides(options.tokens);
  if (validation.kind === 'invalid') {
    const { token, reason } = validation.refusal;
    return { kind: 'refused', reason, token };
  }
  const target = root ?? (typeof document === 'undefined' ? undefined : document.documentElement);
  if (target === undefined || target === null) return { kind: 'skipped' };
  const scheme = options.scheme ?? 'auto';
  const density = options.density ?? 'comfortable';
  target.setAttribute(THEME_ATTRIBUTES.scheme, scheme);
  target.setAttribute(THEME_ATTRIBUTES.density, density);
  target.setAttribute(THEME_ATTRIBUTES.densityMirror, density);
  for (const property of RETIRED_PROPERTIES) target.style.removeProperty(property);
  if (options.tokens === undefined) return { kind: 'applied' };
  const owned = ownedOverridesOf(target);
  const { properties } = validation;
  for (const [property, value] of Object.entries(properties)) {
    if (!owned.has(property)) owned.set(property, previousInline(target, property));
    target.style.setProperty(property, value);
  }
  // A key this call no longer restates returns to what it held before this module wrote it.
  for (const [property, prior] of [...owned]) {
    if (property in properties) continue;
    owned.delete(property);
    if (prior === null) target.style.removeProperty(property);
    else target.style.setProperty(property, prior);
  }
  return { kind: 'applied' };
}

/**
 * The accent role a host restates, as hex spellings.
 *
 * The brand is one accent, so the success and information roles follow it: they are the
 * accent under another name in the sheet, and a brand that left the reference blue behind
 * in notices would paint two accents. The shape, the type and the danger role are not
 * members; they stay the system.
 */
export interface AccentBrand {
  /** The one accent: text, borders and fills on the surface. */
  readonly accent: string;
  /** The accent at hover. */
  readonly accentHover: string;
  /** The tinted fill behind accent-contrast text. */
  readonly accentSoft: string;
  /** Text on the soft fill. */
  readonly accentContrast: string;
  /** Text on a filled accent. */
  readonly onAccent: string;
  /** The focus outline; defaults to the accent. */
  readonly focusRing?: string;
}

/**
 * How a brand request ended.
 *
 * A refusal is an expected outcome, not a programmer error, so it is a value: the reason
 * names the failing pair and the ratio it measured, and the target is left untouched.
 */
export type ApplyBrandResult =
  | { readonly kind: 'applied' }
  | { readonly kind: 'refused'; readonly reason: string; readonly ratio?: number };

/** The AA minimum every text-carrying brand pair must meet. */
const BRAND_MINIMUM_RATIO = 4.5;

/**
 * The surfaces a brand is measured against when no stylesheet is loaded.
 *
 * The primary path reads the live `--ax-surface` value from the target, so the pair under
 * test is the one the subtree actually paints. These two hexes are the fallback for a host
 * without CSS (tests, SSR snapshots); they mirror `tokens.css`, and the brand test pins
 * them to the sheet so the fallback cannot drift.
 */
const BRAND_SURFACE_FALLBACK = {
  light: '#ffffff',
  dark: '#161618',
} as const;

const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_PATTERN.test(value);
}

function normalizeHex(hex: string): string {
  const digits = hex.slice(1).toLowerCase();
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : digits;
  return `#${full}`;
}

function brandChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function brandLuminance(hex: string): number {
  const digits = normalizeHex(hex).slice(1);
  const red = brandChannel(Number.parseInt(digits.slice(0, 2), 16) / 255);
  const green = brandChannel(Number.parseInt(digits.slice(2, 4), 16) / 255);
  const blue = brandChannel(Number.parseInt(digits.slice(4, 6), 16) / 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function brandContrast(foreground: string, background: string): number {
  const ordered = [brandLuminance(foreground), brandLuminance(background)].sort(
    (left, right) => right - left,
  );
  const lighter = ordered[0] ?? 0;
  const darker = ordered[1] ?? 0;
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * The scheme a subtree paints under: its nearest scheme ancestor's answer, `auto` when unstated.
 *
 * A scoped panel that does not restate the axis inherits its host's, which is exactly what CSS
 * does with the custom properties — so reading only the target would measure a brand against the
 * wrong surface on any nested panel.
 */
function activeScheme(target: HTMLElement): ThemeScheme {
  const owner = target.closest(`[${THEME_ATTRIBUTES.scheme}]`) ?? target;
  const declared = owner.getAttribute(THEME_ATTRIBUTES.scheme);
  return declared === 'light' || declared === 'dark' ? declared : 'auto';
}

/** Whether the operating system asks for dark, in an environment that can be asked at all. */
function systemPrefersDark(): boolean {
  if (typeof matchMedia !== 'function') return false;
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * One colour a brand is measured with: the live custom property, or its scheme fallback.
 *
 * `auto` is the scheme that made this wrong: it paints the dark palette when the system asks for
 * dark, and a fallback that read only the attribute reported the light surface and refused a
 * perfectly readable accent. A host without `matchMedia` (SSR, a snapshot) is told the light
 * answer, which is the scheme the sheet defaults to in the same situation.
 */
function brandColour(target: HTMLElement, property: string, light: string, dark: string): string {
  if (typeof getComputedStyle === 'function') {
    const computed = getComputedStyle(target).getPropertyValue(property).trim().toLowerCase();
    if (isHexColor(computed)) return normalizeHex(computed);
  }
  const scheme = activeScheme(target);
  return scheme === 'dark' || (scheme === 'auto' && systemPrefersDark()) ? dark : light;
}

/** The surface the brand is measured against, from the live sheet or its scheme fallback. */
function brandSurface(target: HTMLElement): string {
  return brandColour(
    target,
    '--ax-surface',
    BRAND_SURFACE_FALLBACK.light,
    BRAND_SURFACE_FALLBACK.dark,
  );
}

/** One text-carrying pair the brand must keep readable, and the use the refusal names. */
interface BrandPair {
  readonly foreground: string;
  readonly background: string;
  readonly use: string;
}

/**
 * Restate the accent role on one subtree, or refuse with the measured ratio.
 *
 * The overrides are scoped custom properties on `root`, so two forms on one page can carry
 * two brands and a later `applyTheme` call leaves them alone. Every text-carrying pair is
 * measured before anything is written: a pair below the AA minimum refuses the whole brand
 * and the target is left exactly as it was. Call this after `applyTheme`, so the scheme the
 * surface is read under is the one the subtree paints.
 */
export function applyBrandAccent(root: HTMLElement, brand: AccentBrand): ApplyBrandResult {
  // The brand crosses from host code, so the spellings are read as unknown and the guard
  // below is the runtime check, not a formality: a non-string here is a refused brand, and
  // String states exactly what was passed rather than what the types promised.
  const spellings: readonly unknown[] = [
    brand.accent,
    brand.accentHover,
    brand.accentSoft,
    brand.accentContrast,
    brand.onAccent,
    brand.focusRing ?? brand.accent,
  ];
  for (const spelling of spellings) {
    if (!isHexColor(spelling)) {
      return {
        kind: 'refused',
        reason: `Brand accent refused: ${String(spelling)} is not a #rgb or #rrggbb spelling, so no ratio can be measured.`,
      };
    }
  }
  const accent = normalizeHex(brand.accent);
  const soft = normalizeHex(brand.accentSoft);
  const pairs: readonly BrandPair[] = [
    { foreground: accent, background: brandSurface(root), use: 'accent text on the surface' },
    {
      foreground: normalizeHex(brand.accentHover),
      background: brandSurface(root),
      use: 'accent hover on the surface',
    },
    {
      foreground: normalizeHex(brand.onAccent),
      background: accent,
      use: 'text on a filled accent',
    },
    {
      foreground: normalizeHex(brand.onAccent),
      background: normalizeHex(brand.accentHover),
      use: 'text on a hovered accent',
    },
    {
      foreground: normalizeHex(brand.accentContrast),
      background: soft,
      use: 'accent text on the soft fill',
    },
    // Selected options, callouts and schedule slots keep their page ink on the soft fill. The
    // brand changes that fill, so all three existing text roles are part of the same pre-write
    // contract rather than being stranded by a check that measures only accent-contrast ink.
    ...(
      [
        ['--ax-fg', '#111113', '#f4f4f5'],
        ['--ax-fg-muted', '#6c6c74', '#a1a1aa'],
        ['--ax-fg-subtle', '#6c6c74', '#a1a1aa'],
      ] as const
    ).map(([property, light, dark]) => ({
      foreground: brandColour(root, property, light, dark),
      background: soft,
      use: `${property} on the soft fill`,
    })),
  ];
  for (const pair of pairs) {
    const ratio = brandContrast(pair.foreground, pair.background);
    if (ratio < BRAND_MINIMUM_RATIO) {
      const text = (Math.round(ratio * 100) / 100).toFixed(2);
      return {
        kind: 'refused',
        reason: `Brand accent refused: ${pair.foreground} on ${pair.background} measures ${text}:1, below the 4.5:1 AA minimum for ${pair.use}.`,
        ratio: Math.round(ratio * 100) / 100,
      };
    }
  }
  const focusRing = normalizeHex(brand.focusRing ?? brand.accent);
  const properties: Readonly<Record<string, string>> = {
    '--ax-accent': accent,
    '--ax-accent-hover': normalizeHex(brand.accentHover),
    '--ax-accent-soft': soft,
    '--ax-accent-contrast': normalizeHex(brand.accentContrast),
    '--ax-fg-on-accent': normalizeHex(brand.onAccent),
    '--ax-focus-ring': focusRing,
    '--ax-ok': accent,
    '--ax-ok-soft': soft,
    '--ax-info': accent,
    '--ax-info-soft': soft,
  };
  for (const name of Object.keys(properties)) {
    const value = properties[name];
    if (value !== undefined) root.style.setProperty(name, value);
  }
  // A brand written now is the newer statement of these roles: `applyTheme` must not restore an
  // older override over it on a later call that stops restating them.
  const owned = OWNED_OVERRIDES.get(root);
  if (owned !== undefined) {
    for (const name of Object.keys(properties)) owned.delete(name);
  }
  return { kind: 'applied' };
}
