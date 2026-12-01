// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * Diagnosis pins for Admin Studio (`examples/studio`) light-on-white dark-mode breakage,
 * split-brain token palettes, and missing root scheme synchronisation.
 */

const STUDIO_CSS = readFileSync(path.resolve(import.meta.dirname, '../studio.css'), 'utf8');
const UI_TOKENS_CSS = readFileSync(path.resolve(import.meta.dirname, '../ui/tokens.css'), 'utf8');

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-ax-scheme');
  document.documentElement.removeAttribute('data-ax-density');
  document.documentElement.removeAttribute('data-density');
  document.documentElement.classList.remove('theme-dark', 'theme-light');
});

beforeEach(() => {
  globalThis.localStorage.clear();
});

describe('examples/studio stylesheet token unity', () => {
  it('contains no hardcoded hex colour literals overriding themed surfaces, borders or ink', () => {
    const stripped = withoutComments(STUDIO_CSS);
    const hexLiterals = [...stripped.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((match) => match[0]);
    expect(hexLiterals).toEqual([]);
  });

  it('does not shadow the canonical --ax-* colour palette owned by @azx-pbc/axiom-web/tokens.css', () => {
    const stripped = withoutComments(STUDIO_CSS);
    const shadowedColourTokens = [
      ...stripped.matchAll(
        /(--ax-(?:bg|surface|surface-2|surface-3|fg|fg-muted|fg-subtle|fg-on-accent|border|border-strong|divider|accent|accent-hover|accent-soft|accent-contrast|ok|ok-soft|warn|warn-soft|danger|danger-soft|info|info-soft|focus-ring))\s*:/g,
      ),
    ].map((match) => match[1]);
    expect(shadowedColourTokens).toEqual([]);
  });

  it('has no trailing-comma CSS syntax error on input transition declarations', () => {
    const trailingCommas = [...STUDIO_CSS.matchAll(/[^;\n]*,\s*;/gu)].map((match) =>
      match[0].trim(),
    );
    expect(trailingCommas).toEqual([]);
  });

  it('unifies ui/tokens.css onto the shared --ax-* palette and data-ax-scheme instead of :root:not(.theme-light) warm beige/pine', () => {
    const stripped = withoutComments(UI_TOKENS_CSS);
    expect(stripped.includes(':root:not(.theme-light)')).toBe(false);
    const warmPaletteHexes = [
      ...stripped.matchAll(/#f5f2ec|#fffdf8|#2b5c47|#17140f|#f2ede4/gi),
    ].map((match) => match[0]);
    expect(warmPaletteHexes).toEqual([]);
  });
});

describe('examples/studio App scheme synchronisation', () => {
  it('syncs data-ax-scheme on document.documentElement on initial mount', () => {
    render(<App />);
    const scheme = document.documentElement.getAttribute('data-ax-scheme');
    expect(scheme === 'auto' || scheme === 'light' || scheme === 'dark').toBe(true);
  });

  it('restores the host’s density mirror as well as its primary attributes on unmount', () => {
    const root = document.documentElement;
    root.setAttribute('data-ax-scheme', 'dark');
    root.setAttribute('data-ax-density', 'compact');
    root.setAttribute('data-density', 'compact');
    const { unmount } = render(<App />);
    expect(root.getAttribute('data-density')).toBe('comfortable');

    unmount();
    expect(root.getAttribute('data-ax-scheme')).toBe('dark');
    expect(root.getAttribute('data-ax-density')).toBe('compact');
    expect(root.getAttribute('data-density')).toBe('compact');
  });
});
