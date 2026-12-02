/**
 * The reference theme's typed API.
 *
 * The two sheets are separate doors on purpose: a host with its own design system can import the
 * class hooks without importing any CSS, and a host that wants the reference look imports
 * `@azx-pbc/axiom-web/tokens.css` (tokens) plus `@azx-pbc/axiom-web/styles.css` (components).
 * Importing every sheet through this module would make one code import load two stylesheets a
 * bundler cannot tree-shake.
 */
export {
  THEME_ATTRIBUTES,
  THEME_DENSITIES,
  THEME_SCHEMES,
  applyBrandAccent,
  applyTheme,
} from './presets.js';
export type {
  AccentBrand,
  ApplyBrandResult,
  ApplyThemeResult,
  ThemeDensity,
  ThemeOptions,
  ThemeScheme,
} from './presets.js';

/**
 * The controlled override surface and the declarative boundary that consumes it.
 *
 * `ThemeScope` is the declarative spelling of `applyTheme(container, { tokens })`: a host with the
 * theme in React state renders it around the form instead of writing its own effect, and gets
 * per-key cleanup and one-shot refusal reporting from the same validator the imperative call runs.
 */
export { THEME_TOKEN_NAMES } from './token-overrides.js';
export type {
  ThemeTokenName,
  ThemeTokens,
  TokenOverrideRefusal,
} from './token-overrides.js';
export { ThemeScope } from './ThemeScope.js';
export type { ThemeScopeProps, ThemeScopeStyle } from './ThemeScope.js';
