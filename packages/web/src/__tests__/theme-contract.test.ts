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
  '--ax-radius-0',
  '--ax-radius-xs',
  '--ax-radius-sm',
  '--ax-radius-md',
  '--ax-radius-lg',
  '--ax-radius-full',
  '--ax-focus-ring-width',
  '--ax-focus-ring-offset',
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
  /** The `@media` query the block sits inside, or `undefined` for an unconditional rule. */
  readonly media: string | undefined;
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

/** One step of a cascade walk: a selector, under an optional media query. */
interface Step {
  readonly selector: string;
  readonly media?: string;
}

const DARK_MEDIA = '(prefers-color-scheme: dark)';

function declarationsOf(body: string): ReadonlyMap<string, string> {
  const declarations = new Map<string, string>();
  for (const declaration of body.split(';')) {
    const at = declaration.indexOf(':');
    if (at === -1) continue;
    const name = declaration.slice(0, at).trim();
    if (!name.startsWith('--ax-')) continue;
    declarations.set(name, declaration.slice(at + 1).trim());
  }
  return declarations;
}

/**
 * Every innermost rule in a sheet, with the selectors split so `a, b { … }` is two entries and
 * the enclosing `@media` query kept, because an axis is a selector *and* the media it is read
 * under: `auto` resolves to the dark palette only when the system asks for dark.
 */
function blocks(css: string): readonly Block[] {
  const found: Block[] = [];
  // Comments are prose, not selectors. A `/* … */` immediately before `:root` would otherwise
  // become part of that selector and make the base block unreachable.
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let cursor = 0;
  while (cursor < source.length) {
    const open = source.indexOf('{', cursor);
    if (open === -1) break;
    const header = source.slice(cursor, open).trim();
    let depth = 1;
    let index = open + 1;
    while (index < source.length && depth > 0) {
      if (source[index] === '{') depth += 1;
      else if (source[index] === '}') depth -= 1;
      index += 1;
    }
    const body = source.slice(open + 1, index - 1);
    if (header.startsWith('@media')) {
      for (const match of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectorText = (match[1] ?? '').trim();
        const declarations = declarationsOf(match[2] ?? '');
        if (selectorText === '' || declarations.size === 0) continue;
        found.push({
          media: header.slice('@media'.length).trim(),
          selectors: splitSelectors(selectorText),
          declarations,
        });
      }
    } else if (header !== '' && !header.startsWith('@')) {
      const declarations = declarationsOf(body);
      if (declarations.size > 0) {
        found.push({ media: undefined, selectors: splitSelectors(header), declarations });
      }
    }
    cursor = index;
  }
  return found;
}

/**
 * Attribute quotes are spelling, not identity: `[data-ax-scheme='dark']` and
 * `[data-ax-scheme="dark"]` name the same block, so the parser normalises every selector once and
 * the resolve below compares the normalised form. Without this the DARK and AUTO_DARK walks found
 * no block and silently measured the light palette; the guards below are what keep that honest.
 */
function splitSelectors(selectorText: string): readonly string[] {
  return selectorText
    .split(',')
    .map((entry) => entry.trim().replaceAll("'", '"'))
    .filter((entry) => entry !== '');
}

const SHEET = blocks(TOKENS);

/** The declarations one public axis resolves to, later blocks winning as CSS would. */
function resolve(steps: readonly Step[]): ReadonlyMap<string, string> {
  const merged = new Map<string, string>();
  for (const step of steps) {
    // The caller's spelling is normalised too: an axis written `[data-ax-scheme='dark']` and a
    // block written `[data-ax-scheme="dark"]` are the same block, and a walk that missed it would
    // silently measure the light palette instead of failing.
    const selector = step.selector.replaceAll("'", '"');
    for (const block of SHEET) {
      if (block.media !== step.media) continue;
      if (!block.selectors.includes(selector)) continue;
      for (const [name, value] of block.declarations) merged.set(name, value);
    }
  }
  return merged;
}

/** One axis value as an object, so a test reads `theme['--ax-bg']` rather than a map lookup. */
function themeOf(steps: readonly Step[]): Readonly<Record<string, string>> {
  return Object.fromEntries(resolve(steps));
}

const LIGHT = themeOf([{ selector: ':root' }]);
// Deliberately spelled with single quotes: the axes the sheet declares are written with double
// quotes, so this walk only reaches the dark blocks through the parser's quote normalisation.
const DARK = themeOf([{ selector: ':root' }, { selector: "[data-ax-scheme='dark']" }]);
const AUTO_DARK = themeOf([
  { selector: ':root' },
  { selector: "[data-ax-scheme='auto']" },
  { selector: "[data-ax-scheme='auto']", media: DARK_MEDIA },
]);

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

  it('declares the light scheme on every selector that paints it, so a nested scope resets too', () => {
    // `color-scheme` decides how the platform paints what it draws itself — a scrollbar, a native
    // option list, a date picker. A nested light subtree that restates the palette but leaves the
    // hint alone keeps a dark hint, which is a mixed state no contrast check can see.
    const source = TOKENS.replace(/\/\*[\s\S]*?\*\//g, '');
    const lightGroup = /([^{}]*)\{([^{}]*--ax-surface:[^{}]*)\}/u.exec(source);
    const selectors = lightGroup?.[1] ?? '';
    const body = lightGroup?.[2] ?? '';
    expect(selectors).toContain('[data-ax-scheme="light"]');
    expect(selectors).toContain('[data-ax-scheme="auto"]');
    expect(selectors).toContain(':root');
    expect(body).toContain('color-scheme: light');
  });

  it('resolves a distinct dark palette, so a selectors-only walk cannot pass as dark', () => {
    expect(DARK['--ax-bg']).not.toBe(LIGHT['--ax-bg']);
    expect(DARK['--ax-fg']).not.toBe(LIGHT['--ax-fg']);
  });

  it('gives auto the same dark values as the explicit dark scheme, so the copy cannot drift', () => {
    expect(AUTO_DARK['--ax-bg']).toBe(DARK['--ax-bg']);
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
        ['--ax-fg-on-accent', '--ax-accent-hover'],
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

  it('keeps every status role readable on the page and its own soft fill, in both schemes', () => {
    for (const [scheme, theme] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      for (const role of ['--ax-ok', '--ax-warn', '--ax-danger', '--ax-info'] as const) {
        for (const background of ['--ax-surface', '--ax-bg'] as const) {
          expect(
            contrast(token(theme, role), token(theme, background)),
            `${scheme} ${role} on ${background}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          contrast(token(theme, role), token(theme, `${role}-soft`)),
          `${scheme} ${role} on its soft fill`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps every text role and focus boundary readable on every soft fill, in both schemes', () => {
    const softFills = [
      '--ax-accent-soft',
      '--ax-ok-soft',
      '--ax-warn-soft',
      '--ax-danger-soft',
      '--ax-info-soft',
    ] as const;
    for (const [scheme, theme] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      for (const fill of softFills) {
        for (const text of ['--ax-fg', '--ax-fg-muted', '--ax-fg-subtle'] as const) {
          expect(
            contrast(token(theme, text), token(theme, fill)),
            `${scheme} ${text} on ${fill}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        for (const boundary of ['--ax-border', '--ax-focus-ring'] as const) {
          expect(
            contrast(token(theme, boundary), token(theme, fill)),
            `${scheme} ${boundary} on ${fill}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('keeps success a distinct green while information tracks the accent', () => {
    for (const [scheme, theme] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      expect(token(theme, '--ax-ok'), `${scheme} success ink`).not.toBe(
        token(theme, '--ax-accent'),
      );
      expect(token(theme, '--ax-ok-soft'), `${scheme} success fill`).not.toBe(
        token(theme, '--ax-accent-soft'),
      );
      expect(token(theme, '--ax-info'), `${scheme} information ink`).toBe(
        token(theme, '--ax-accent'),
      );
      expect(token(theme, '--ax-info-soft'), `${scheme} information fill`).toBe(
        token(theme, '--ax-accent-soft'),
      );
    }
  });

  it('uses the panel radius for signature capture', () => {
    expect(BASE).toMatch(
      /\.ax-control\.ax-control--signature_capture\s*\{[^}]*border-radius:\s*var\(--ax-radius-md\)/u,
    );
  });

  it('keeps compound-control seams square and clips the stepper to its outer corners', () => {
    expect(BASE).toMatch(
      /\.ax-stepper\s*\{[^}]*border-radius:\s*var\(--ax-radius-sm\);[^}]*overflow:\s*clip;/u,
    );
    for (const selector of [
      '.ax-stepper > .ax-control',
      '.ax-stepper__button',
      '.ax-duration > .ax-control',
      '.ax-money > .ax-control',
    ]) {
      const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
      expect(BASE, selector).toMatch(
        new RegExp(`${escaped}\\s*\\{[^}]*border(?:-[a-z-]+)?:\\s*var\\(--ax-radius-0\\)`, 'u'),
      );
    }
  });

  it('uses the focus geometry tokens for every normal-colour focus ring', () => {
    const forcedColors = BASE.indexOf('@media (forced-colors: active)');
    expect(forcedColors).toBeGreaterThan(0);
    const normalColours = BASE.slice(0, forcedColors);
    const rules = [...normalColours.matchAll(/[^{}]+\{([^{}]*)\}/gu)].map(
      (match) => match[1] ?? '',
    );
    const rings = rules.filter((body) =>
      /outline:\s*[^;]*var\(--ax-(?:focus-ring|accent)\)/u.test(body),
    );
    expect(rings.length).toBeGreaterThan(0);
    for (const ring of rings) {
      expect(ring).toContain('outline: var(--ax-focus-ring-width) solid');
      expect(ring).toMatch(
        /outline-offset:\s*(?:var\(--ax-focus-ring-offset\)|calc\(-1 \* var\(--ax-focus-ring-width\)\))/u,
      );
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
    };
    expect(unreferenced).toEqual(Object.keys(reserved).sort());
    for (const name of Object.keys(reserved)) {
      expect(declared.has(name), `${name} left the sheet but stayed reserved`).toBe(true);
    }
  });
});
