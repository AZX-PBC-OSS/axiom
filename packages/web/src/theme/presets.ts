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
 * The type and the two weights stay the system and have no call; a host that wants a different
 * corner or focus ring restates the radius and focus-ring geometry tokens below.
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
  readonly scheme?: ThemeScheme | undefined;
  /** Density; defaults to `comfortable`. */
  readonly density?: ThemeDensity | undefined;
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

type ThemeAttributeName = (typeof THEME_ATTRIBUTES)[keyof typeof THEME_ATTRIBUTES];

/** One value Axiom wrote to an element alongside what stood there before it. */
interface OwnedWrite {
  readonly prior: string | null;
  readonly written: string;
}

/**
 * The inline custom properties each target's last `applyTheme` call wrote, what stood there
 * before it, and the value it wrote.
 *
 * A token override is not a one-way write. When a host stops restating `--ax-surface`, or calls
 * `clearTheme`, the value that has to come back is whatever was there first — the host's own
 * inline override, or an `applyBrandAccent` brand — unless the host has since overwritten it.
 * Recording both `prior` (`null` when absent) and `written` lets withdrawal restore without
 * clobbering post-apply host writes.
 */
const OWNED_OVERRIDES = new WeakMap<HTMLElement, Map<string, OwnedWrite>>();

function ownedOverridesOf(target: HTMLElement): Map<string, OwnedWrite> {
  const existing = OWNED_OVERRIDES.get(target);
  if (existing !== undefined) return existing;
  const created = new Map<string, OwnedWrite>();
  OWNED_OVERRIDES.set(target, created);
  return created;
}

/**
 * The theme axis attributes each target's `applyTheme` calls wrote, what stood there before, and
 * the value written.
 */
const OWNED_ATTRIBUTES = new WeakMap<HTMLElement, Map<ThemeAttributeName, OwnedWrite>>();

function ownedAttributesOf(target: HTMLElement): Map<ThemeAttributeName, OwnedWrite> {
  const existing = OWNED_ATTRIBUTES.get(target);
  if (existing !== undefined) return existing;
  const created = new Map<ThemeAttributeName, OwnedWrite>();
  OWNED_ATTRIBUTES.set(target, created);
  return created;
}

/** The inline value a property held before this module wrote it, or `null` when it held none. */
function previousInline(target: HTMLElement, property: string): string | null {
  const existing = target.style.getPropertyValue(property);
  return existing === '' ? null : existing;
}

/** Resolve `root` to an element, treating an explicit `null` or missing `document` as absent. */
function resolveThemeTarget(root: HTMLElement | null | undefined): HTMLElement | undefined {
  if (root === null) return undefined;
  if (root !== undefined) return root;
  return typeof document === 'undefined' ? undefined : (document.documentElement ?? undefined);
}

/**
 * Select the scheme, density and controlled token overrides a subtree paints with.
 *
 * `root` is the element that owns the form — usually `document.documentElement`, but a scoped
 * panel may pass its own container. Omitted, it is the document root; when `root` is `null` or
 * during SSR when there is no `document`, the call reports `skipped` without touching a global.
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
  const target = resolveThemeTarget(root);
  if (target === undefined) return { kind: 'skipped' };
  const scheme = options.scheme ?? 'auto';
  const density = options.density ?? 'comfortable';
  const ownedAttrs = ownedAttributesOf(target);
  const attributeWrites: readonly (readonly [ThemeAttributeName, string])[] = [
    [THEME_ATTRIBUTES.scheme, scheme],
    [THEME_ATTRIBUTES.density, density],
    [THEME_ATTRIBUTES.densityMirror, density],
  ];
  for (const [attribute, value] of attributeWrites) {
    const existing = ownedAttrs.get(attribute);
    const current = target.getAttribute(attribute);
    const prior = existing !== undefined && current === existing.written ? existing.prior : current;
    ownedAttrs.set(attribute, { prior, written: value });
    target.setAttribute(attribute, value);
  }
  if (options.tokens === undefined) return { kind: 'applied' };
  const owned = ownedOverridesOf(target);
  const { properties } = validation;
  for (const [property, value] of Object.entries(properties)) {
    const existing = owned.get(property);
    const current = previousInline(target, property);
    const prior = existing !== undefined && current === existing.written ? existing.prior : current;
    owned.set(property, { prior, written: value });
    target.style.setProperty(property, value);
  }
  // A key this call no longer restates returns to what it held before this module wrote it,
  // unless the host manually overwrote it since.
  for (const [property, entry] of [...owned]) {
    if (property in properties) continue;
    owned.delete(property);
    if (previousInline(target, property) !== entry.written) continue;
    if (entry.prior === null) target.style.removeProperty(property);
    else target.style.setProperty(property, entry.prior);
  }
  const branded = BRAND_OVERRIDES.get(target);
  if (branded !== undefined) {
    for (const [property, write] of branded) {
      if (property in properties || owned.has(property) || write.themePrior === undefined) continue;
      // Withdrawing a controlled value hidden by a brand must survive the brand's retirement.
      // Rebase the brand to what preceded that controlled value, not to the withdrawn value.
      branded.set(property, {
        prior: write.themePrior.prior,
        written: write.written,
        themePrior: undefined,
      });
    }
  }
  return { kind: 'applied' };
}

/**
 * Undo the attributes, controlled token overrides and brand accent roles Axiom wrote on `root`.
 *
 * Unwinding is ownership-aware and idempotent: every custom property and axis attribute is
 * restored to what stood there before Axiom wrote it (or removed when none stood there), provided
 * the element still holds the value Axiom wrote. Values a host wrote after `applyTheme` or
 * `applyBrandAccent` are preserved, `style.cssText` is never overwritten, and a target Axiom
 * never wrote to — or `null`, or a server render with no `document` — is a no-op.
 */
export function clearTheme(root?: HTMLElement | null): void {
  const target = resolveThemeTarget(root);
  if (target === undefined) return;
  // Retire brand roles first so `brand -> theme` rebases `OWNED_OVERRIDES.prior` past the retired
  // brand value and `theme -> brand` restores `OWNED_OVERRIDES` from `themePrior`.
  if (BRAND_OVERRIDES.has(target)) {
    writeBrandRoles(target, {});
    BRAND_OVERRIDES.delete(target);
  }
  const owned = OWNED_OVERRIDES.get(target);
  if (owned !== undefined) {
    for (const [name, entry] of owned) {
      if (previousInline(target, name) !== entry.written) continue;
      if (entry.prior === null) target.style.removeProperty(name);
      else target.style.setProperty(name, entry.prior);
    }
    OWNED_OVERRIDES.delete(target);
  }
  const ownedAttrs = OWNED_ATTRIBUTES.get(target);
  if (ownedAttrs !== undefined) {
    for (const [attr, entry] of ownedAttrs) {
      if (target.getAttribute(attr) !== entry.written) continue;
      if (entry.prior === null) target.removeAttribute(attr);
      else target.setAttribute(attr, entry.prior);
    }
    OWNED_ATTRIBUTES.delete(target);
  }
}

/**
 * The accent role a host restates, as hex spellings.
 *
 * The brand is one accent, so the information role follows it: it is the accent under another
 * name in the sheet, and a brand that left the reference blue behind in notices would paint two
 * accents. The one exception is a brand that would read as the success role itself; information
 * keeps the sheet's own hue there, so a green brand never collapses notices onto `--ax-ok` (see
 * `applyBrandAccent`). Success does not follow the brand either way: `--ax-ok` and `--ax-ok-soft`
 * stay a distinct semantic green. The shape, the type, and the danger role are not members; they
 * stay independent tokens.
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
  readonly focusRing?: string | undefined;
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

/**
 * The success ink a brand is compared against when no stylesheet is loaded.
 *
 * Mirrors `tokens.css` for the same reason the surface fallback does: a brand applied from a
 * script before the sheet paints, or in a test without one, must still be judged against the
 * semantic green the form will use. The brand test pins both spellings to the sheet.
 */
const BRAND_SUCCESS_FALLBACK = {
  light: '#157347',
  dark: '#4ade80',
} as const;

/**
 * How far apart, in degrees on the colour wheel, two colours may sit and still read as one family.
 *
 * An eighth of the wheel is the span that holds greens, teals and spring greens together while
 * leaving the blues, purples, ambers and reds the system also uses clearly outside it.
 */
const BRAND_HUE_TOLERANCE = 45;

/**
 * The chroma below which a colour has no hue a reader can name, on a 0 to 1 sRGB scale.
 *
 * A grey accent is information in neutral ink, not an information role wearing a green; giving it
 * a family would be an artefact of how round channels happen to fall.
 */
const BRAND_NEUTRAL_CHROMA = 0.1;

const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const HEX_ALPHA_PATTERN = /^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i;
const RGB_FUNCTION_PATTERN = /^rgba?\(\s*([^)]+?)\s*\)$/i;
const COLOR_SRGB_PATTERN = /^color\(\s*srgb\s+([^/)]+?)(?:\s*\/\s*([^)]+?))?\s*\)$/i;
const OKLCH_PATTERN = /^oklch\(\s*([^/)]+?)(?:\s*\/\s*([^)]+?))?\s*\)$/i;
const ANGLE_PATTERN = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(deg|rad|grad|turn)?$/i;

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

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function toHexByte(channel: number): string {
  return Math.round(Math.min(255, Math.max(0, channel)))
    .toString(16)
    .padStart(2, '0');
}

function rgbBytesToHex(red: number, green: number, blue: number): string {
  return `#${toHexByte(red)}${toHexByte(green)}${toHexByte(blue)}`;
}

/**
 * Whether an optional alpha channel is fully opaque (`1` or `100%`).
 *
 * A translucent surface or ink blends with whatever sits behind it, so a single contrast ratio
 * against that token alone would overstate readability. Any alpha below `1` fails closed.
 */
function isOpaqueAlpha(raw: string | undefined): boolean {
  if (raw === undefined) return true;
  const text = raw.trim();
  if (text === '') return false;
  if (text.endsWith('%')) {
    const amount = Number(text.slice(0, -1));
    return Number.isFinite(amount) && amount >= 100;
  }
  const amount = Number(text);
  return Number.isFinite(amount) && amount >= 1;
}

function parseHexWithOptionalAlpha(value: string): string | undefined {
  if (HEX_COLOR_PATTERN.test(value)) return normalizeHex(value);
  if (!HEX_ALPHA_PATTERN.test(value)) return undefined;
  const digits = value.slice(1).toLowerCase();
  if (digits.length === 4) {
    return digits[3] === 'f' ? normalizeHex(`#${digits.slice(0, 3)}`) : undefined;
  }
  return digits.slice(6) === 'ff' ? `#${digits.slice(0, 6)}` : undefined;
}

function parseRgbChannel(token: string, expectPercent: boolean | undefined): number | undefined {
  if (token.endsWith('%')) {
    if (expectPercent === false) return undefined;
    const amount = Number(token.slice(0, -1));
    return Number.isFinite(amount) ? (amount / 100) * 255 : undefined;
  }
  if (expectPercent === true) return undefined;
  const amount = Number(token);
  return Number.isFinite(amount) ? amount : undefined;
}

function parseCssRgb(value: string): string | undefined {
  const match = RGB_FUNCTION_PATTERN.exec(value);
  const inner = match?.[1];
  if (inner === undefined) return undefined;
  if (inner.includes(',')) {
    if (inner.includes('/')) return undefined;
    const parts = inner.split(',').map((part) => part.trim());
    if (parts.length !== 3 && parts.length !== 4) return undefined;
    const [rawRed, rawGreen, rawBlue, rawAlpha] = parts;
    if (rawRed === undefined || rawGreen === undefined || rawBlue === undefined) return undefined;
    const expectPercent = rawRed.endsWith('%');
    const red = parseRgbChannel(rawRed, expectPercent);
    const green = parseRgbChannel(rawGreen, expectPercent);
    const blue = parseRgbChannel(rawBlue, expectPercent);
    if (red === undefined || green === undefined || blue === undefined) return undefined;
    return isOpaqueAlpha(rawAlpha) ? rgbBytesToHex(red, green, blue) : undefined;
  }
  const slashParts = inner.split('/');
  if (slashParts.length > 2) return undefined;
  const channels = (slashParts[0] ?? '').trim().split(/\s+/u);
  if (channels.length !== 3) return undefined;
  const [rawRed, rawGreen, rawBlue] = channels;
  if (rawRed === undefined || rawGreen === undefined || rawBlue === undefined) return undefined;
  const red = parseRgbChannel(rawRed, undefined);
  const green = parseRgbChannel(rawGreen, undefined);
  const blue = parseRgbChannel(rawBlue, undefined);
  if (red === undefined || green === undefined || blue === undefined) return undefined;
  return isOpaqueAlpha(slashParts[1]) ? rgbBytesToHex(red, green, blue) : undefined;
}

function parseUnitChannel(token: string): number | undefined {
  if (token.endsWith('%')) {
    const amount = Number(token.slice(0, -1));
    return Number.isFinite(amount) ? amount / 100 : undefined;
  }
  const amount = Number(token);
  return Number.isFinite(amount) ? amount : undefined;
}

function parseColorSrgb(value: string): string | undefined {
  const match = COLOR_SRGB_PATTERN.exec(value);
  const rawChannels = match?.[1];
  if (rawChannels === undefined) return undefined;
  const channels = rawChannels.trim().split(/\s+/u);
  if (channels.length !== 3) return undefined;
  const [rawRed, rawGreen, rawBlue] = channels;
  if (rawRed === undefined || rawGreen === undefined || rawBlue === undefined) return undefined;
  const red = parseUnitChannel(rawRed);
  const green = parseUnitChannel(rawGreen);
  const blue = parseUnitChannel(rawBlue);
  if (red === undefined || green === undefined || blue === undefined) return undefined;
  if (!isOpaqueAlpha(match?.[2])) return undefined;
  return rgbBytesToHex(clampUnit(red) * 255, clampUnit(green) * 255, clampUnit(blue) * 255);
}

function parseHueRadians(token: string): number | undefined {
  if (token.toLowerCase() === 'none') return 0;
  const match = ANGLE_PATTERN.exec(token);
  if (match === null) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  const unit = (match[2] ?? 'deg').toLowerCase();
  if (unit === 'rad') return amount;
  if (unit === 'grad') return (amount * Math.PI) / 200;
  if (unit === 'turn') return amount * 2 * Math.PI;
  return (amount * Math.PI) / 180;
}

function linearSrgbToEncoded(channel: number): number {
  const clamped = clampUnit(channel);
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

/** Converts an opaque CSS Color 4 `oklch()` spelling to its sRGB `#rrggbb` representation. */
function parseOklch(value: string): string | undefined {
  const match = OKLCH_PATTERN.exec(value);
  const rawChannels = match?.[1];
  if (rawChannels === undefined) return undefined;
  const channels = rawChannels.trim().split(/\s+/u);
  if (channels.length !== 3) return undefined;
  const [rawL, rawC, rawH] = channels;
  if (rawL === undefined || rawC === undefined || rawH === undefined) return undefined;
  const lightness = parseUnitChannel(rawL);
  const chroma = rawC.endsWith('%')
    ? (() => {
        const amount = Number(rawC.slice(0, -1));
        return Number.isFinite(amount) ? (amount / 100) * 0.4 : undefined;
      })()
    : Number(rawC);
  const hue = parseHueRadians(rawH);
  if (
    lightness === undefined ||
    chroma === undefined ||
    !Number.isFinite(chroma) ||
    chroma < 0 ||
    hue === undefined
  ) {
    return undefined;
  }
  if (!isOpaqueAlpha(match?.[2])) return undefined;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const sPrime = lightness - 0.0894841775 * a - 1.291485548 * b;
  const l = lPrime * lPrime * lPrime;
  const m = mPrime * mPrime * mPrime;
  const s = sPrime * sPrime * sPrime;
  const rLinear = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLinear = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLinear = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return rgbBytesToHex(
    linearSrgbToEncoded(rLinear) * 255,
    linearSrgbToEncoded(gLinear) * 255,
    linearSrgbToEncoded(bLinear) * 255,
  );
}

/** Parses an opaque hex, `rgb()`/`rgba()`, `color(srgb ...)`, or `oklch()` colour to `#rrggbb`. */
function parseColorToHex(value: string): string | undefined {
  return (
    parseHexWithOptionalAlpha(value) ??
    parseCssRgb(value) ??
    parseColorSrgb(value) ??
    parseOklch(value)
  );
}

/**
 * Resolves a browser-known CSS colour spelling (named colours, `hsl()`, `color-mix()`, etc.) by
 * letting the target's own CSS engine compute `color` on a temporary hidden swatch inside `target`.
 */
function resolveWithSample(target: HTMLElement, value: string): string | undefined {
  const doc = target.ownerDocument;
  if (doc === null || typeof getComputedStyle !== 'function') return undefined;
  const sample = doc.createElement('span');
  sample.style.setProperty('color', value);
  if (sample.style.getPropertyValue('color').trim() === '') return undefined;
  sample.style.setProperty('display', 'none');
  sample.setAttribute('aria-hidden', 'true');
  target.append(sample);
  try {
    const style = getComputedStyle(sample);
    const resolved = (
      typeof style.color === 'string' && style.color !== ''
        ? style.color
        : style.getPropertyValue('color')
    ).trim();
    if (resolved === '') return undefined;
    return parseColorToHex(resolved);
  } finally {
    sample.remove();
  }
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
 * The hue angle of a colour, in degrees, or `undefined` when it is too near-grey to have one.
 *
 * Hue is the colour family, and a family is what a reader names when they see one: a green accent
 * beside the success green says the same thing twice, whichever of the two is lighter.
 */
function brandHue(hex: string): number | undefined {
  const digits = normalizeHex(hex).slice(1);
  const [red = 0, green = 0, blue = 0] = [0, 2, 4].map(
    (at) => Number.parseInt(digits.slice(at, at + 2), 16) / 255,
  );
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const chroma = max - min;
  if (chroma < BRAND_NEUTRAL_CHROMA) return undefined;
  const sector =
    max === red
      ? ((green - blue) / chroma + 6) % 6
      : max === green
        ? (blue - red) / chroma + 2
        : (red - green) / chroma + 4;
  return sector * 60;
}

/** Whether a brand accent reads as the same colour family as the success ink it will sit beside. */
function brandCollidesWithSuccess(accent: string, successInk: string): boolean {
  const accentHue = brandHue(accent);
  const successHue = brandHue(successInk);
  if (accentHue === undefined || successHue === undefined) return false;
  const distance = Math.abs(accentHue - successHue);
  return Math.min(distance, 360 - distance) <= BRAND_HUE_TOLERANCE;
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

/** Outcome of reading a custom property for brand contrast or collision measurement. */
type ResolvedBrandColour =
  | { readonly kind: 'resolved'; readonly hex: string }
  | { readonly kind: 'unreadable'; readonly property: string; readonly value: string };

/**
 * One colour a brand is measured with: the live custom property, or its scheme fallback when the
 * custom property is genuinely absent/empty.
 *
 * A non-empty computed value spelled outside hex (`rgb()`, `oklch()`, `color-mix()`, named
 * colours) is resolved through CSS colour parsing and the browser's own computed style; if it
 * still cannot be read as an opaque sRGB colour, this returns `unreadable` rather than silently
 * falling back to the light/dark default and approving an unmeasured surface.
 */
function brandColour(
  target: HTMLElement,
  property: string,
  light: string,
  dark: string,
): ResolvedBrandColour {
  if (typeof getComputedStyle === 'function') {
    const computed = getComputedStyle(target).getPropertyValue(property).trim();
    if (computed !== '') {
      const resolved = parseColorToHex(computed) ?? resolveWithSample(target, computed);
      if (resolved !== undefined) return { kind: 'resolved', hex: resolved };
      return { kind: 'unreadable', property, value: computed };
    }
  }
  const scheme = activeScheme(target);
  return {
    kind: 'resolved',
    hex: scheme === 'dark' || (scheme === 'auto' && systemPrefersDark()) ? dark : light,
  };
}

/** The surface the brand is measured against, from the live sheet or its scheme fallback. */
function brandSurface(target: HTMLElement): ResolvedBrandColour {
  return brandColour(
    target,
    '--ax-surface',
    BRAND_SURFACE_FALLBACK.light,
    BRAND_SURFACE_FALLBACK.dark,
  );
}

function unreadableColourRefusal(
  result: Extract<ResolvedBrandColour, { readonly kind: 'unreadable' }>,
): ApplyBrandResult {
  return {
    kind: 'refused',
    reason: `Brand accent refused: ${result.property} resolved to ${JSON.stringify(result.value)}, which cannot be resolved to an opaque sRGB colour, so no ratio can be measured.`,
  };
}

/** One text-carrying pair the brand must keep readable, and the use the refusal names. */
interface BrandPair {
  readonly foreground: string;
  readonly background: string;
  readonly use: string;
}

/**
 * The inline custom properties each target's last `applyBrandAccent` call wrote, what stood there
 * before it, and the value it wrote.
 *
 * A brand is replaced, not only applied: a host that switches from a blue to a green brand calls
 * with the same shape a second time, and every role the new brand stops restating has to return
 * to what the target held before the first brand wrote it. Information is the role that moves,
 * because the sheet owns it again once a green brand collides with success. The written value is
 * kept so a host that wrote its own token after the brand keeps it.
 */
interface BrandWrite {
  readonly prior: string | null;
  readonly written: string;
  /** The controlled-theme write the brand superseded, including what that write must restore. */
  readonly themePrior: OwnedWrite | undefined;
}

const BRAND_OVERRIDES = new WeakMap<HTMLElement, Map<string, BrandWrite>>();

function brandOverridesOf(target: HTMLElement): Map<string, BrandWrite> {
  const existing = BRAND_OVERRIDES.get(target);
  if (existing !== undefined) return existing;
  const created = new Map<string, BrandWrite>();
  BRAND_OVERRIDES.set(target, created);
  return created;
}

/**
 * Write a brand's roles on the target and retire the ones it no longer restates.
 *
 * The prior value is recorded before the first write so a later call can put back what the brand
 * found, which is a host's own inline token or the sheet's own value when nothing was inline. A
 * controlled value withdrawn while the brand owns the role is removed from that restoration
 * chain. A property a host has since overwritten is theirs: the brand leaves it alone rather than
 * erasing a value it no longer owns.
 */
function writeBrandRoles(root: HTMLElement, properties: Readonly<Record<string, string>>): void {
  const owned = brandOverridesOf(root);
  for (const [name, written] of Object.entries(properties)) {
    const existing = owned.get(name);
    const current = previousInline(root, name);
    const theme = OWNED_OVERRIDES.get(root);
    const themeEntry = theme?.get(name);
    if (existing === undefined) {
      const themePrior =
        themeEntry !== undefined && current === themeEntry.written ? themeEntry : undefined;
      owned.set(name, { prior: current, written, themePrior });
    } else if (current === existing.written) {
      owned.set(name, {
        prior: existing.prior,
        written,
        themePrior: existing.themePrior,
      });
    } else if (themeEntry !== undefined && current === themeEntry.written) {
      const rebasedPrior =
        themeEntry.prior === existing.written
          ? existing.themePrior === undefined
            ? existing.prior
            : existing.themePrior.prior
          : themeEntry.prior;
      owned.set(name, {
        prior: current,
        written,
        themePrior: { prior: rebasedPrior, written: themeEntry.written },
      });
    } else {
      owned.set(name, { prior: current, written, themePrior: undefined });
    }
    root.style.setProperty(name, written);
  }
  for (const [name, write] of [...owned]) {
    if (name in properties) continue;
    owned.delete(name);
    const current = previousInline(root, name);
    const theme = OWNED_OVERRIDES.get(root);
    const themeEntry = theme?.get(name);
    if (theme !== undefined && themeEntry !== undefined) {
      // A controlled value written after the brand survives. Withdrawal returns to the host value
      // that controlled write found. If it found the brand now being retired, skip back to what
      // preceded the brand instead of resurrecting the retired value.
      let restoration = themeEntry.prior;
      if (restoration === write.written) {
        restoration = write.themePrior === undefined ? write.prior : write.themePrior.prior;
      }
      theme.set(name, { prior: restoration, written: themeEntry.written });
      continue;
    }
    if (current !== write.written) continue;
    if (write.themePrior !== undefined) {
      // The brand displaced a controlled value. Handing the role back restores both that value
      // and its ownership record, so a later empty token map or `clearTheme` can still withdraw it.
      ownedOverridesOf(root).set(name, write.themePrior);
    }
    if (write.prior === null) root.style.removeProperty(name);
    else root.style.setProperty(name, write.prior);
  }
}

/**
 * Restate the accent role on one subtree, or refuse with the measured ratio.
 *
 * The overrides are scoped custom properties on `root`, so two forms on one page can carry
 * two brands and a later `applyTheme` call leaves them alone. Every text-carrying pair is
 * measured before anything is written: a pair below the AA minimum refuses the whole brand
 * and the target is left exactly as it was. Call this after `applyTheme`, so the scheme the
 * surface is read under is the one the subtree paints.
 *
 * Information follows the accent, because a notice painted in the reference blue would put a
 * second accent beside a branded form. It does not follow an accent that reads as success: a
 * green brand would otherwise paint information and success the same colour, and the words
 * (`Information`, `Saved`) would be the only thing telling a reader which is which. The sheet's
 * own information role is a distinct hue that clears AA on its surface and its soft fill, so a
 * colliding brand leaves those two properties alone and the sheet keeps owning them.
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
  const surface = brandSurface(root);
  if (surface.kind === 'unreadable') return unreadableColourRefusal(surface);
  const success = brandColour(
    root,
    '--ax-ok',
    BRAND_SUCCESS_FALLBACK.light,
    BRAND_SUCCESS_FALLBACK.dark,
  );
  // If `--ax-ok` resolved to an unreadable non-empty colour, leave `--ax-info` to the sheet
  // rather than risking a collision with an unmeasured success colour.
  const informationFollowsAccent =
    success.kind === 'resolved' && !brandCollidesWithSuccess(accent, success.hex);
  const textRolePairs: BrandPair[] = [];
  for (const [property, light, dark] of [
    ['--ax-fg', '#111113', '#f4f4f5'],
    ['--ax-fg-muted', '#6c6c74', '#a1a1aa'],
    ['--ax-fg-subtle', '#6c6c74', '#a1a1aa'],
  ] as const) {
    const ink = brandColour(root, property, light, dark);
    if (ink.kind === 'unreadable') return unreadableColourRefusal(ink);
    textRolePairs.push({
      foreground: ink.hex,
      background: soft,
      use: `${property} on the soft fill`,
    });
  }
  const pairs: readonly BrandPair[] = [
    { foreground: accent, background: surface.hex, use: 'accent text on the surface' },
    {
      foreground: normalizeHex(brand.accentHover),
      background: surface.hex,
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
    ...textRolePairs,
    // Information ink is the accent under another name, so its own soft fill is a text pair too.
    // A colliding brand leaves both properties to the sheet, whose own pairing is the contract.
    ...(informationFollowsAccent
      ? [{ foreground: accent, background: soft, use: 'information text on the soft fill' }]
      : []),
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
    ...(informationFollowsAccent ? { '--ax-info': accent, '--ax-info-soft': soft } : {}),
  };
  writeBrandRoles(root, properties);
  // A brand written now is the newer statement of these roles: `applyTheme` must not restore an
  // older override over it on a later call that stops restating them.
  const owned = OWNED_OVERRIDES.get(root);
  if (owned !== undefined) {
    for (const name of Object.keys(properties)) owned.delete(name);
  }
  return { kind: 'applied' };
}
