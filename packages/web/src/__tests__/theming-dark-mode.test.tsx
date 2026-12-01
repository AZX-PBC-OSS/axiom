// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignatureCapture, applyBrandAccent } from '@azx-pbc/axiom-web';

/**
 * Diagnosis pins for `@azx-pbc/axiom-web` and `@azx-pbc/axiom-form-builder` dark-mode and
 * token-scoping defects.
 */

const TOKENS_CSS = readFileSync(path.resolve(import.meta.dirname, '../theme/tokens.css'), 'utf8');
const BASE_CSS = readFileSync(path.resolve(import.meta.dirname, '../theme/base.css'), 'utf8');
const RULES_CSS = readFileSync(
  path.resolve(import.meta.dirname, '../../../form-builder/src/styles/rules.css'),
  'utf8',
);

interface CssRuleBlock {
  readonly media: string | undefined;
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

function parseTokenBlocks(css: string): readonly CssRuleBlock[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found: CssRuleBlock[] = [];
  let cursor = 0;

  const collectRule = (selectorText: string, body: string, media: string | undefined): void => {
    const declarations = new Map<string, string>();
    for (const declaration of body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon === -1) continue;
      const name = declaration.slice(0, colon).trim();
      if (!name.startsWith('--ax-')) continue;
      declarations.set(name, declaration.slice(colon + 1).trim());
    }
    if (declarations.size === 0) return;
    const selectors = selectorText
      .split(',')
      .map((entry) => entry.trim().replaceAll("'", '"'))
      .filter((entry) => entry !== '');
    found.push({ media, selectors, declarations });
  };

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
        const innerSelector = (match[1] ?? '').trim();
        const innerBody = match[2] ?? '';
        if (innerSelector !== '') collectRule(innerSelector, innerBody, header);
      }
    } else if (header !== '' && !header.startsWith('@')) {
      collectRule(header, body, undefined);
    }
    cursor = index;
  }
  return found;
}

function resolveSchemeTokens(
  blocks: readonly CssRuleBlock[],
  chain: readonly { readonly selector: string; readonly media?: string }[],
): Readonly<Record<string, string>> {
  const merged = new Map<string, string>();
  for (const step of chain) {
    for (const block of blocks) {
      if (block.media !== step.media) continue;
      if (!block.selectors.includes(step.selector)) continue;
      for (const [name, value] of block.declarations) merged.set(name, value);
    }
  }
  return Object.fromEntries(merged);
}

function cssBlockFor(css: string, selector: string): string {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const index = source.indexOf(selector);
  if (index === -1) return '';
  const open = source.indexOf('{', index);
  if (open === -1) return '';
  let depth = 0;
  for (let at = open; at < source.length; at += 1) {
    if (source[at] === '{') depth += 1;
    else if (source[at] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, at);
    }
  }
  return '';
}

const TOKEN_BLOCKS = parseTokenBlocks(TOKENS_CSS);
const LIGHT_COLOUR_KEYS = [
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
] as const;

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('packages/web token scoping', () => {
  it('restores every light colour token on a nested [data-ax-scheme="light"] inside dark', () => {
    const rootLight = resolveSchemeTokens(TOKEN_BLOCKS, [{ selector: ':root' }]);
    const nestedLight = resolveSchemeTokens(TOKEN_BLOCKS, [
      { selector: ':root' },
      { selector: '[data-ax-scheme="dark"]' },
      { selector: '[data-ax-scheme="light"]' },
    ]);

    for (const token of LIGHT_COLOUR_KEYS) {
      expect(nestedLight[token], `nested light ${token}`).toBe(rootLight[token]);
    }
  });

  it('restores light colour tokens on a nested [data-ax-scheme="auto"] inside dark when OS is light', () => {
    const rootLight = resolveSchemeTokens(TOKEN_BLOCKS, [{ selector: ':root' }]);
    const nestedAutoLight = resolveSchemeTokens(TOKEN_BLOCKS, [
      { selector: ':root' },
      { selector: '[data-ax-scheme="dark"]' },
      { selector: '[data-ax-scheme="auto"]' },
    ]);

    for (const token of LIGHT_COLOUR_KEYS) {
      expect(nestedAutoLight[token], `nested auto (OS light) ${token}`).toBe(rootLight[token]);
    }
  });
});

describe('packages/web presets fallbackSurface under auto dark', () => {
  it('measures against a nearest dark ancestor when the target restates no scheme', () => {
    const parent = document.createElement('div');
    parent.setAttribute('data-ax-scheme', 'dark');
    const element = document.createElement('div');
    parent.append(element);
    document.body.append(parent);

    const result = applyBrandAccent(element, {
      accent: '#8ca4ff',
      accentHover: '#a6b9ff',
      accentSoft: '#1a2240',
      accentContrast: '#cfe0ff',
      onAccent: '#0b1020',
    });
    expect(result).toEqual({ kind: 'applied' });
  });

  it('measures applyBrandAccent against the dark surface when data-ax-scheme="auto" and OS prefers dark', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }));

    const element = document.createElement('div');
    element.setAttribute('data-ax-scheme', 'auto');
    document.body.append(element);

    // #8ca4ff has 7.63:1 contrast on dark #161618 (AA pass) and 2.37:1 on light #ffffff (AA fail).
    const result = applyBrandAccent(element, {
      accent: '#8ca4ff',
      accentHover: '#a6b9ff',
      accentSoft: '#1a2240',
      accentContrast: '#cfe0ff',
      onAccent: '#0b1020',
    });

    expect(result).toEqual({ kind: 'applied' });
    expect(element.style.getPropertyValue('--ax-accent')).toBe('#8ca4ff');
  });
});

describe('packages/web base.css dark-mode pairings', () => {
  it('uses --ax-fg-on-accent on the current checkpoint marker instead of --ax-surface', () => {
    const block = cssBlockFor(
      BASE_CSS,
      '.ax-checkpoint__item[aria-current="step"] .ax-checkpoint__marker',
    );
    expect(block).toContain('color: var(--ax-fg-on-accent)');
    expect(block).not.toContain('color: var(--ax-surface)');
  });

  it('does not paint .ax-capture__live with --ax-fg (bright white in dark mode)', () => {
    const block = cssBlockFor(BASE_CSS, '.ax-capture__live');
    expect(block).not.toMatch(/background:\s*var\(--ax-fg\)/u);
  });

  it('gives the unchecked switch thumb visible contrast against its track', () => {
    const thumb = cssBlockFor(BASE_CSS, 'input.ax-control--switch::after');
    expect(thumb).not.toMatch(/background:\s*var\(--ax-surface\)/u);
  });

  it('styles navigation buttons inside .ax-date-popover for dark-mode readability', () => {
    expect(
      /(?:\.ax-date-popover|:is\([^)]*\.ax-date-popover[^)]*\))\s+\.rdp-button_previous/u.test(
        BASE_CSS,
      ),
    ).toBe(true);
    expect(
      /(?:\.ax-date-popover|:is\([^)]*\.ax-date-popover[^)]*\))\s+\.rdp-button_next/u.test(
        BASE_CSS,
      ),
    ).toBe(true);
  });
});

describe('packages/web SignatureCapture dark-mode canvas', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;

  afterEach(() => {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: originalGetContext,
    });
  });

  it('paints the canvas background from --ax-surface instead of hardcoded #ffffff in dark mode', () => {
    const filledBackgrounds: string[] = [];
    const recordingContext = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: () => {
        filledBackgrounds.push(recordingContext.fillStyle);
      },
      fillText: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
    };

    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => recordingContext,
    });

    const host = document.createElement('div');
    host.setAttribute('data-ax-scheme', 'dark');
    host.style.setProperty('--ax-surface', '#161618');
    host.style.setProperty('--ax-accent', '#6d8bff');
    document.body.append(host);

    render(<SignatureCapture name="Signature" store={async () => undefined} />, {
      container: host,
    });

    expect(filledBackgrounds.length).toBeGreaterThan(0);
    expect(filledBackgrounds).not.toContain('#ffffff');
    expect(filledBackgrounds).toContain('#161618');
  });
});

describe('packages/form-builder rules.css dark-mode and brand pairings', () => {
  it('switches .axb-button--quiet:hover ink to --ax-accent-contrast on --ax-accent-soft', () => {
    const block = cssBlockFor(RULES_CSS, '.axb-button--quiet:hover');
    expect(block).toContain('color: var(--ax-accent-contrast)');
  });

  it('sets explicit placeholder colour on form-builder text inputs', () => {
    expect(/::placeholder/u.test(RULES_CSS)).toBe(true);
  });
});
