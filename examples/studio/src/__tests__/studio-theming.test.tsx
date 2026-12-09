// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeScope } from '@azx-pbc/axiom-web';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { Button } from '../ui/Button.js';
import { Dialog } from '../ui/Dialog.js';
import { Menu } from '../ui/Menu.js';
import { Popover } from '../ui/Popover.js';
import { Tooltip } from '../ui/Tooltip.js';

/**
 * Diagnosis pins for Admin Studio (`examples/studio`) light-on-white dark-mode breakage,
 * split-brain token palettes, and missing root scheme synchronisation.
 */

const STUDIO_CSS = readFileSync(path.resolve(import.meta.dirname, '../studio.css'), 'utf8');
const UI_TOKENS_CSS = readFileSync(path.resolve(import.meta.dirname, '../ui/tokens.css'), 'utf8');
const UI_COMPONENTS_CSS = readFileSync(
  path.resolve(import.meta.dirname, '../ui/components.css'),
  'utf8',
);
const SHARED_TOKENS_CSS = readFileSync(
  path.resolve(import.meta.dirname, '../../../../packages/web/src/theme/tokens.css'),
  'utf8',
);

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

afterEach(() => {
  cleanup();
  document.querySelector('style[data-theme-override]')?.remove();
  document.documentElement.removeAttribute('data-ax-scheme');
  document.documentElement.removeAttribute('data-ax-density');
  document.documentElement.removeAttribute('data-density');
  document.documentElement.classList.remove('theme-dark', 'theme-light');
});

beforeEach(() => {
  globalThis.localStorage.clear();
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

  it('preserves a host scheme written after mount when Studio unmounts', () => {
    const root = document.documentElement;
    root.setAttribute('data-ax-scheme', 'dark');
    const { unmount } = render(<App />);
    expect(root.getAttribute('data-ax-scheme')).toBe('auto');

    root.setAttribute('data-ax-scheme', 'light');
    unmount();
    expect(root.getAttribute('data-ax-scheme')).toBe('light');
  });
});

describe('Studio settings state', () => {
  it('keeps a checked theme setting when its menu label is localized', async () => {
    render(<App />);
    fireEvent.click(document.querySelector('[data-fixture="multi_locale_feedback"]') as Element);

    fireEvent.keyDown(screen.getByRole('button', { name: 'Settings' }), {
      key: 'Enter',
      code: 'Enter',
    });
    const dark = await screen.findByRole('menuitemcheckbox', { name: 'Dark theme' });
    fireEvent.click(dark);
    expect(dark.getAttribute('aria-checked')).toBe('true');
    if (screen.queryByRole('menu') !== null) {
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape', code: 'Escape' });
    }
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.documentElement.getAttribute('data-ax-scheme')).toBe('dark');

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }));
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Language' })).getByRole('button', {
        name: 'es',
      }),
    );

    fireEvent.keyDown(screen.getByRole('button', { name: 'Ajustes' }), {
      key: 'Enter',
      code: 'Enter',
    });
    const localized = await screen.findByRole('menuitemcheckbox', { name: 'Tema oscuro' });
    expect(localized.getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.getAttribute('data-ax-scheme')).toBe('dark');
  });
});

describe('the kit radius and focus aliases', () => {
  /** The stylesheets the page loads, so a computed value resolves the way the browser resolves it. */
  function loadStyles(): void {
    const style = document.createElement('style');
    style.setAttribute('data-theme-override', 'true');
    style.textContent = [SHARED_TOKENS_CSS, UI_TOKENS_CSS, UI_COMPONENTS_CSS, STUDIO_CSS].join(
      '\n',
    );
    document.head.append(style);
  }

  function computedOf(element: Element): CSSStyleDeclaration {
    return globalThis.getComputedStyle(element);
  }

  /** One token's declared value in a stylesheet, used as the contract a computed value must match. */
  function declaredValue(css: string, name: string): string | undefined {
    const match = new RegExp(`${name}:\\s*([^;]+);`, 'u').exec(withoutComments(css));
    return match?.[1]?.trim();
  }

  it('resolves the aliases from the shared contract outside any override', () => {
    loadStyles();
    render(
      <div className="studio-app">
        <div data-theme-sample="" />
      </div>,
    );
    const computed = computedOf(document.querySelector('[data-theme-sample]') as Element);
    // The expected value is the contract's own declaration, not a pixel this test chose: the
    // invariant is the alias chain, so a host that re-seeds its scale does not fail it.
    for (const [alias, token] of [
      ['--ui-radius', '--ax-radius-sm'],
      ['--ui-radius-md', '--ax-radius-md'],
      ['--ui-radius-sm', '--ax-radius-xs'],
      ['--ui-focus-offset', '--ax-focus-ring-offset'],
    ] as const) {
      const declared = declaredValue(SHARED_TOKENS_CSS, token);
      expect(declared, `the shared contract declares ${token}`).toBeDefined();
      expect(computed.getPropertyValue(alias).trim(), `${alias} follows ${token}`).toBe(declared);
    }
  });

  it('carries a nested scope’s aliases into every portaled kit control', async () => {
    loadStyles();
    render(
      <ThemeScope
        tokens={{
          '--ax-radius-md': '16px',
          '--ax-focus-ring-width': '4px',
          '--ax-focus-ring-offset': '3px',
        }}
      >
        <div className="ui-gallery">
          <Menu label="Row actions" items={[{ kind: 'item', label: 'Open in editor' }]} />
          <Dialog
            trigger={<Button>Delete draft</Button>}
            title="Delete this draft?"
            description="The draft is removed."
          />
          <Popover title="Visible columns" trigger={<Button>Columns</Button>}>
            <p>Choose columns.</p>
          </Popover>
          <Tooltip label="Copy a canonical link">
            <Button>Copy link</Button>
          </Tooltip>
        </div>
      </ThemeScope>,
    );

    fireEvent.keyDown(screen.getByRole('button', { name: 'Row actions' }), {
      key: 'Enter',
      code: 'Enter',
    });
    const menu = await screen.findByRole('menu');

    const expectScopedGeometry = (element: Element): void => {
      const computed = computedOf(element);
      const ring = computed.getPropertyValue('--ax-focus-ring').trim();
      expect(computed.getPropertyValue('--ui-radius-md').trim()).toBe('16px');
      expect(computed.borderRadius).toBe('16px');
      expect(computed.getPropertyValue('--ui-focus').trim()).toBe(`4px solid ${ring}`);
      expect(computed.getPropertyValue('--ui-focus-offset').trim()).toBe('3px');
    };
    expectScopedGeometry(menu);

    fireEvent.keyDown(menu, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Delete draft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this draft?' });
    expectScopedGeometry(dialog);

    fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const popover = await screen.findByRole('dialog', { name: 'Visible columns' });
    expectScopedGeometry(popover);

    fireEvent.keyDown(popover, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.focus(screen.getByRole('button', { name: 'Copy link' }));
    expectScopedGeometry(await screen.findByRole('tooltip'));
  });

  it('carries a nested scope’s radius and focus ring through the aliases', () => {
    loadStyles();
    const { container } = render(
      <ThemeScope
        tokens={{
          '--ax-radius-sm': '12px',
          '--ax-focus-ring-width': '4px',
          '--ax-focus-ring-offset': '3px',
        }}
      >
        <div className="studio-app">
          <div data-theme-sample="" />
        </div>
      </ThemeScope>,
    );
    const scope = container.firstElementChild;
    if (!(scope instanceof HTMLElement)) throw new Error('the scope rendered no element');
    // The scope restates the shared names; the kit's aliases are what the controls read.
    expect(scope.style.getPropertyValue('--ax-radius-sm')).toBe('12px');
    expect(scope.style.getPropertyValue('--ax-focus-ring-width')).toBe('4px');
    expect(scope.style.getPropertyValue('--ax-focus-ring-offset')).toBe('3px');

    const computed = computedOf(document.querySelector('[data-theme-sample]') as Element);
    expect(computed.getPropertyValue('--ui-radius').trim()).toBe('12px');
    const ring = computed.getPropertyValue('--ax-focus-ring').trim();
    expect(computed.getPropertyValue('--ui-focus').trim()).toBe(`4px solid ${ring}`);
    expect(computed.getPropertyValue('--ui-focus-offset').trim()).toBe('3px');
  });
});
