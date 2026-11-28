/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The token contract, measured rather than trusted.
 *
 * The theme is only a design system if its pairings keep the contrast it claims. This test reads
 * the two sheets as text, resolves the public axes (`light`, `dark`, `auto`), and recomputes
 * every body-text, boundary and focus-ring contrast. It also proves that `base.css`
 * names no colour of its own and no token the token sheet does not declare, so a typo is a red
 * test rather than an invisible fallback.
 */

const TOKENS = readFileSync(new URL('../theme/tokens.css', import.meta.url), 'utf8');
const BASE = readFileSync(new URL('../theme/base.css', import.meta.url), 'utf8');

/** The names the contract requires, in the order `theme/README.md` documents them. */
const REQUIRED_TOKENS = [
  '--ax-bg',
  '--ax-surface',
  '--ax-surface-2',
  '--ax-surface-3',
  '--ax-fg',
  '--ax-fg-muted',
  '--ax-fg-subtle',
  '--ax-fg-on-accent',
  '--ax-border',
  '--ax-border-strong',
  '--ax-divider',
  '--ax-accent',
  '--ax-accent-hover',
  '--ax-accent-soft',
  '--ax-accent-contrast',
  '--ax-ok',
  '--ax-ok-soft',
  '--ax-warn',
  '--ax-warn-soft',
  '--ax-danger',
  '--ax-danger-soft',
  '--ax-info',
  '--ax-info-soft',
  '--ax-focus-ring',
  '--ax-overlay-scrim',
  '--ax-dialog-surface',
  '--ax-dialog-width',
  '--ax-radius-sm',
  '--ax-radius-md',
  '--ax-radius-lg',
  '--ax-radius-full',
  '--ax-space-1',
  '--ax-space-2',
  '--ax-space-3',
  '--ax-space-4',
  '--ax-space-5',
  '--ax-space-6',
  '--ax-space-7',
  '--ax-space-8',
  '--ax-font-sans',
  '--ax-font-mono',
  '--ax-text-xs',
  '--ax-text-sm',
  '--ax-text-base',
  '--ax-text-lg',
  '--ax-text-xl',
  '--ax-text-2xl',
  '--ax-weight-regular',
  '--ax-weight-medium',
  '--ax-weight-semibold',
  '--ax-control-height',
  '--ax-duration-fast',
  '--ax-duration-base',
  '--ax-ease',
] as const;

/** The tokens whose value is a single colour, and which the contrast matrix reads. */
const COLOUR_TOKENS = [
  '--ax-bg',
  '--ax-surface',
  '--ax-surface-2',
  '--ax-surface-3',
  '--ax-fg',
  '--ax-fg-muted',
  '--ax-fg-subtle',
  '--ax-fg-on-accent',
  '--ax-border',
  '--ax-border-strong',
  '--ax-divider',
  '--ax-accent',
  '--ax-accent-hover',
  '--ax-accent-soft',
  '--ax-accent-contrast',
  '--ax-ok',
  '--ax-ok-soft',
  '--ax-warn',
  '--ax-warn-soft',
  '--ax-danger',
  '--ax-danger-soft',
  '--ax-info',
  '--ax-info-soft',
  '--ax-focus-ring',
] as const;

interface Block {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

/** Every innermost rule in a sheet, with the selectors split so `a, b { … }` is two entries. */
function blocks(css: string): readonly Block[] {
  const found: Block[] = [];
  // Comments are prose, not selectors. A `/* … */` immediately before `:root` would otherwise
  // become part of that selector and make the base block unreachable.
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of source.matchAll(pattern)) {
    const selectorText = (match[1] ?? '').trim();
    const body = match[2] ?? '';
    if (selectorText === '' || selectorText.startsWith('@')) continue;
    const declarations = new Map<string, string>();
    for (const declaration of body.split(';')) {
      const at = declaration.indexOf(':');
      if (at === -1) continue;
      const name = declaration.slice(0, at).trim();
      if (!name.startsWith('--ax-')) continue;
      declarations.set(name, declaration.slice(at + 1).trim());
    }
    if (declarations.size === 0) continue;
    // Attribute quotes are spelling, not identity: `[data-ax-scheme='dark']` and
    // `[data-ax-scheme="dark"]` name the same block, and the resolve below must see that.
    const selectors = selectorText.split(',').map((entry) => entry.trim().replaceAll("'", '"'));
    found.push({ selectors, declarations });
  }
  return found;
}

const SHEET = blocks(TOKENS);

/** The declarations one public axis resolves to, later blocks winning as CSS would. */
function resolve(selectors: readonly string[]): ReadonlyMap<string, string> {
  const merged = new Map<string, string>();
  for (const selector of selectors) {
    for (const block of SHEET) {
      if (!block.selectors.includes(selector)) continue;
      for (const [name, value] of block.declarations) merged.set(name, value);
    }
  }
  return merged;
}

/** One axis value as an object, so a test reads `theme['--ax-bg']` rather than a map lookup. */
function themeOf(selectors: readonly string[]): Readonly<Record<string, string>> {
  return Object.fromEntries(resolve(selectors));
}

const LIGHT = themeOf([':root']);
const DARK = themeOf([':root', "[data-ax-scheme='dark']"]);
const AUTO_DARK = themeOf([':root', "[data-ax-scheme='auto']"]);

function channel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const digits = hex.replace('#', '');
  expect(digits).toMatch(/^[0-9a-f]{6}$/i);
  const red = channel(Number.parseInt(digits.slice(0, 2), 16) / 255);
  const green = channel(Number.parseInt(digits.slice(2, 4), 16) / 255);
  const blue = channel(Number.parseInt(digits.slice(4, 6), 16) / 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
  const lighter = values[0] ?? 0;
  const darker = values[1] ?? 0;
  return (lighter + 0.05) / (darker + 0.05);
}

/** One theme's token value, as a non-optional string for a test that already read the key. */
function token(theme: Readonly<Record<string, string>>, name: string): string {
  const value = theme[name];
  if (value === undefined) throw new Error(`the theme does not declare ${name}`);
  return value;
}

describe('the token contract', () => {
  it('declares every required token in both schemes, with the same colour set', () => {
    for (const name of REQUIRED_TOKENS) {
      expect(LIGHT[name], `light ${name}`).toBeDefined();
      expect(DARK[name], `dark ${name}`).toBeDefined();
    }
    const lightColours = COLOUR_TOKENS.filter((name) => LIGHT[name] !== undefined).sort();
    const darkColours = COLOUR_TOKENS.filter((name) => DARK[name] !== undefined).sort();
    expect(darkColours).toEqual(lightColours);
  });

  it('gives auto the same dark values as the explicit dark scheme, so the copy cannot drift', () => {
    for (const name of REQUIRED_TOKENS) {
      expect(AUTO_DARK[name], `auto ${name}`).toBe(DARK[name]);
    }
  });

  it('meets AA for text and 3:1 for boundaries on every surface, in both schemes', () => {
    for (const [scheme, theme] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      const surfaces = ['--ax-bg', '--ax-surface', '--ax-surface-2', '--ax-surface-3'] as const;
      for (const surface of surfaces) {
        const background = token(theme, surface);
        for (const text of ['--ax-fg', '--ax-fg-muted', '--ax-fg-subtle'] as const) {
          expect(
            contrast(token(theme, text), background),
            `${scheme} ${text} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        for (const boundary of ['--ax-border', '--ax-focus-ring'] as const) {
          expect(
            contrast(token(theme, boundary), background),
            `${scheme} ${boundary} on ${surface}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      for (const [foreground, background] of [
        ['--ax-ok', '--ax-ok-soft'],
        ['--ax-warn', '--ax-warn-soft'],
        ['--ax-danger', '--ax-danger-soft'],
        ['--ax-info', '--ax-info-soft'],
        ['--ax-accent-contrast', '--ax-accent-soft'],
        ['--ax-fg-on-accent', '--ax-accent'],
      ] as const) {
        expect(
          contrast(token(theme, foreground), token(theme, background)),
          `${scheme} ${foreground} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps the one accent readable on its filled and soft backgrounds', () => {
    for (const [scheme, theme] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      for (const surface of ['--ax-bg', '--ax-surface'] as const) {
        expect(
          contrast(token(theme, '--ax-accent'), token(theme, surface)),
          `${scheme} accent on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(token(theme, '--ax-fg-on-accent'), token(theme, '--ax-accent')),
        `${scheme} on-accent text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(token(theme, '--ax-accent-contrast'), token(theme, '--ax-accent-soft')),
        `${scheme} accent text on soft`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('declares every token base.css references, and no literal colour', () => {
    const declared = new Set(Object.keys(LIGHT));
    const referenced = [...BASE.matchAll(/var\(\s*(--ax-[a-z0-9-]+)/g)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]],
    );
    expect(referenced.length).toBeGreaterThan(0);
    expect([...new Set(referenced)].filter((name) => !declared.has(name))).toEqual([]);
    expect(BASE).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('consumes every token the sheet declares, or names why it is reserved', () => {
    // Type is fixed by design: density re-scales spacing only, never type.
    const prose = TOKENS.replace(/\/\*[\s\S]*?\*\//g, '');
    const declared = new Set<string>();
    for (const match of prose.matchAll(/--(ax-[a-z0-9-]+)\s*:/g)) {
      const name = match[1];
      if (name !== undefined) declared.add(`--${name}`);
    }
    const referenced = new Set<string>();
    for (const match of BASE.matchAll(/var\(\s*(--ax-[a-z0-9-]+)/g)) {
      const name = match[1];
      if (name !== undefined) referenced.add(name);
    }
    const unreferenced = [...declared].filter((name) => !referenced.has(name)).sort();
    // A token is either consumed by base.css or reserved here with its reason, so a
    // declaration nobody paints is a red test rather than silent dead weight.
    const reserved: Readonly<Record<string, string>> = {
      '--ax-space-0': 'the zero step; the spacing scale starts at --ax-space-1',
      '--ax-space-6': 'an upper spacing step for host chrome; the reference grid tops out below it',
      '--ax-text-lg':
        'a larger prose step the form never paints; the form tops out at --ax-text-page',
      '--ax-text-xl':
        'a larger prose step the form never paints; the form tops out at --ax-text-page',
      '--ax-text-2xl':
        'a larger prose step the form never paints; the form tops out at --ax-text-page',
      '--ax-text-question':
        'the question-text role, pinned by typography.test.ts; no reference rule paints it yet',
      '--ax-chrome-height': 'editor chrome; the renderer ships no editor',
      '--ax-bg': 'the page canvas; the host paints it and the form root stays transparent',
      '--ax-duration-base':
        'the slow step, reserved for disclosure-length motion; the reference sheet moves fast',
      '--ax-radius-sm': 'a retired shape placeholder; the system is square',
      '--ax-radius-md': 'a retired shape placeholder; the system is square',
      '--ax-radius-lg': 'a retired shape placeholder; the system is square',
      '--ax-radius-full': 'a retired shape placeholder; the system is square',
    };
    expect(unreferenced).toEqual(Object.keys(reserved).sort());
    for (const name of Object.keys(reserved)) {
      expect(declared.has(name), `${name} left the sheet but stayed reserved`).toBe(true);
    }
  });
});
