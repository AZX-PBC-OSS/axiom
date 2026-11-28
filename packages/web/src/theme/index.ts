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
  ThemeDensity,
  ThemeOptions,
  ThemeScheme,
} from './presets.js';
