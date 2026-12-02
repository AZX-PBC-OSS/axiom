// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { mountStatusLine } from '../offline/status';
import { ThemePanel, applyTheme, useTheme } from '../theme';

/**
 * Diagnosis pins for `examples/web`, `examples/shared`, `examples/storybook`, and
 * `examples/preview` dark-mode and host-override defects.
 */

const WEB_APP_CSS = readFileSync(path.resolve(import.meta.dirname, '../app.css'), 'utf8');
const CONFIGURATOR_CSS = readFileSync(
  path.resolve(import.meta.dirname, '../../../shared/src/configurator.css'),
  'utf8',
);
const STORYBOOK_PREVIEW_CSS = readFileSync(
  path.resolve(import.meta.dirname, '../../../storybook/.storybook/preview.css'),
  'utf8',
);
const PREVIEW_CSS = readFileSync(
  path.resolve(import.meta.dirname, '../../../preview/src/style.css'),
  'utf8',
);

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

afterEach(() => {
  cleanup();
  // `useTheme`'s effect persists the theme; a case that renders it would otherwise hand the
  // next file in a shared worker the scheme it chose.
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-ax-scheme');
  document.documentElement.removeAttribute('data-ax-density');
  document.documentElement.removeAttribute('data-density');
  document.documentElement.style.cssText = '';
  document.getElementById('axiom-offline-status-style')?.remove();
  document.querySelector('[data-offline-status]')?.remove();
});

describe('examples/web ThemePanel and host overrides', () => {
  it('displays the active dark-mode --ax-accent and --ax-focus-ring values instead of hardcoded #2b5cff', () => {
    document.documentElement.setAttribute('data-ax-scheme', 'dark');
    document.documentElement.style.setProperty('--ax-accent', '#6d8bff');
    document.documentElement.style.setProperty('--ax-focus-ring', '#6d8bff');

    const { container } = render(
      <ThemePanel theme={{ scheme: 'dark', density: 'comfortable' }} onChange={() => undefined} />,
    );

    expect(container.querySelector('[data-token="accent"]')?.textContent).toBe('#6d8bff');
    expect(container.querySelector('[data-token="focus-ring"]')?.textContent).toBe('#6d8bff');
  });

  it('restores every host axis, including the density mirror, on unmount', () => {
    const root = document.documentElement;
    root.setAttribute('data-ax-scheme', 'dark');
    root.setAttribute('data-ax-density', 'compact');
    root.setAttribute('data-density', 'compact');
    function Harness(): null {
      useTheme();
      return null;
    }
    const { unmount } = render(<Harness />);
    expect(root.getAttribute('data-density')).toBe('comfortable');

    unmount();
    expect(root.getAttribute('data-ax-scheme')).toBe('dark');
    expect(root.getAttribute('data-ax-density')).toBe('compact');
    expect(root.getAttribute('data-density')).toBe('compact');
  });

  it('does not wipe host-applied --ax-accent or --ax-focus-ring overrides on applyTheme', () => {
    document.documentElement.style.setProperty('--ax-accent', '#1f46cc');
    document.documentElement.style.setProperty('--ax-focus-ring', '#1f46cc');

    applyTheme({ scheme: 'light', density: 'comfortable' });

    expect(document.documentElement.style.getPropertyValue('--ax-accent')).toBe('#1f46cc');
    expect(document.documentElement.style.getPropertyValue('--ax-focus-ring')).toBe('#1f46cc');
  });
});

describe('examples/web offline status styles', () => {
  it('uses --ax-* theme tokens instead of raw hex literals (#1f2937, #f9fafb, #b42318)', () => {
    mountStatusLine();
    const style = document.getElementById('axiom-offline-status-style');
    expect(style).not.toBeNull();
    const css = style?.textContent ?? '';
    expect(css).not.toMatch(/#1f2937|#f9fafb|#b42318/i);
    expect(css).toContain('var(--ax-');
  });
});

describe('dialog backdrops and segmented controls in dark mode', () => {
  it('uses --ax-overlay-scrim instead of color-mix(--ax-fg) for .capture-dialog::backdrop', () => {
    const stripped = withoutComments(WEB_APP_CSS);
    const rule = /\.capture-dialog::backdrop\s*\{[^}]*\}/su.exec(stripped)?.[0] ?? '';
    expect(rule).not.toContain('--ax-fg');
    expect(rule).toContain('--ax-overlay-scrim');
  });

  it('uses --ax-overlay-scrim instead of color-mix(--ax-fg) for .ax-configurator__dialog::backdrop', () => {
    const stripped = withoutComments(CONFIGURATOR_CSS);
    const rule = /\.ax-configurator__dialog::backdrop\s*\{[^}]*\}/su.exec(stripped)?.[0] ?? '';
    expect(rule).not.toContain('--ax-fg');
    expect(rule).toContain('--ax-overlay-scrim');
  });

  it('uses --ax-accent-contrast on pressed segmented buttons in examples/web', () => {
    const stripped = withoutComments(WEB_APP_CSS);
    const rule =
      /\.segmented\s+button\[aria-pressed="true"\]\s*\{[^}]*\}/su.exec(stripped)?.[0] ?? '';
    expect(rule).toContain('color: var(--ax-accent-contrast)');
  });
});

describe('examples/storybook and examples/preview stylesheets', () => {
  it('removes light-only hardcoded hex literals from examples/storybook/.storybook/preview.css', () => {
    const stripped = withoutComments(STORYBOOK_PREVIEW_CSS);
    const hexLiterals = [...stripped.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((match) => match[0]);
    expect(hexLiterals).toEqual([]);
  });

  it('adapts error summary border and focus outline in examples/preview/src/style.css for dark mode', () => {
    const stripped = withoutComments(PREVIEW_CSS);
    const errorRule = /\[data-error-summary\]\s*\{[^}]*\}/su.exec(stripped)?.[0] ?? '';
    const focusRule = /:focus-visible\s*\{[^}]*\}/su.exec(stripped)?.[0] ?? '';
    expect(errorRule).not.toMatch(/border:\s*2px solid #b3261e/i);
    expect(focusRule).not.toMatch(/outline:\s*3px solid #0067c0/i);
  });
});
