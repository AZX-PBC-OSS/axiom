// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Gallery } from './gallery.js';
import { Button } from './Button.js';
import { Menu } from './Menu.js';
import type { MenuEntry } from './Menu.js';
import { Spinner } from './Spinner.js';

// The stylesheet scan reads the files rather than importing them: Vitest stubs CSS imports
// (`?raw` included) when CSS processing is off, and an empty string would make every declaration
// assertion pass for the wrong reason. The documented command runs from the workspace root and
// the package's own script runs from `examples/studio`, so both spellings are accepted.
const UI_DIR = ['examples/studio/src/ui', 'src/ui'].find((candidate) =>
  existsSync(`${candidate}/tokens.css`),
);
if (UI_DIR === undefined) throw new Error('the gallery test cannot locate the kit stylesheets');
const tokensCss = readFileSync(`${UI_DIR}/tokens.css`, 'utf8');
const componentsCss = readFileSync(`${UI_DIR}/components.css`, 'utf8');
const galleryCss = readFileSync(`${UI_DIR}/gallery.css`, 'utf8');
// The kit's geometry roles are aliases of the shared contract, so the specimen is only faithful
// with that contract present: without it a `--ui-radius` resolves to nothing at all.
const SHARED_TOKENS_CSS = [
  'packages/web/src/theme/tokens.css',
  '../../packages/web/src/theme/tokens.css',
].find((candidate) => existsSync(candidate));
if (SHARED_TOKENS_CSS === undefined) {
  throw new Error('the gallery test cannot locate the shared token contract');
}
const sharedTokensCss = readFileSync(SHARED_TOKENS_CSS, 'utf8');

/**
 * The gallery is the design review artefact, so its assertions are about invariants the whole kit
 * must keep rather than about a handful of snapshots.
 *
 * jsdom has no layout engine: `scrollWidth` and `clientWidth` are both zero. The 320px case
 * therefore checks the structural guarantees behind "nothing overflows" — every control states
 * `white-space: nowrap`, the narrow column is `min(320px, 100%)`, and no declared `min-width`
 * exceeds the viewport — and the browser screenshots at 390×844 are the layout proof. The
 * computed-style loop is still run, and the stylesheet scan makes the result independent of
 * whether jsdom resolves a custom property.
 */

interface Declaration {
  readonly property: string;
  readonly value: string;
}

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function declarationsOf(css: string): readonly Declaration[] {
  const found: Declaration[] = [];
  for (const match of withoutComments(css).matchAll(/(--[a-z0-9-]+|[a-z-]+)\s*:\s*([^;{}]+)/gi)) {
    const property = match[1];
    const value = match[2];
    if (property === undefined || value === undefined) continue;
    found.push({ property: property.toLowerCase(), value: value.trim() });
  }
  return found;
}

function customProperties(css: string): ReadonlyMap<string, string> {
  return new Map(
    declarationsOf(css)
      .filter((declaration) => declaration.property.startsWith('--'))
      .map((declaration) => [declaration.property, declaration.value]),
  );
}

function resolveVariables(value: string, properties: ReadonlyMap<string, string>): string {
  return value.replace(/var\((--[a-z0-9-]+)\)/gi, (whole, name: string) => {
    return properties.get(name.toLowerCase()) ?? whole;
  });
}

function pixelsOf(value: string): number | undefined {
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim());
  if (match === null) return undefined;
  const [, amount] = match;
  if (amount === undefined) return undefined;
  return Number(amount);
}

function blockFor(css: string, selector: string): string {
  const selectorIndex = css.indexOf(`${selector} {`);
  if (selectorIndex === -1) return '';
  const start = css.indexOf('{', selectorIndex) + 1;
  const end = css.indexOf('}', start);
  if (end === -1) return '';
  return css.slice(start, end);
}

const ALL_CSS = [tokensCss, componentsCss, galleryCss].join('\n');
const TOKENS = customProperties(tokensCss);
const SHARED_TOKENS = customProperties(sharedTokensCss);
const SPECIMEN_CSS = [sharedTokensCss, tokensCss, componentsCss, galleryCss].join('\n');

/** The corner each kit alias states once the shared contract resolves it. */
const KIT_RADII = ['--ui-radius', '--ui-radius-md', '--ui-radius-sm'].map((name) =>
  resolveVariables(TOKENS.get(name) ?? '', SHARED_TOKENS),
);
const KIT_RADIUS_PIXELS = KIT_RADII.map(pixelsOf).filter(
  (value): value is number => value !== undefined,
);

/**
 * Platform stubs are installed once and removed when the file ends, and the viewport is put back
 * after every case. Isolation is not what makes this file hermetic; this is.
 */
const platformRestores: (() => void)[] = [];

function installPlatform(target: object, key: PropertyKey, value: unknown): void {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, value });
  platformRestores.push(() => {
    if (original === undefined) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, original);
  });
}

const originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');

beforeAll(() => {
  class ResizeObserverStub {
    observe(): void {
      return undefined;
    }

    unobserve(): void {
      return undefined;
    }

    disconnect(): void {
      return undefined;
    }
  }

  if (typeof globalThis.ResizeObserver !== 'function') {
    installPlatform(globalThis, 'ResizeObserver', ResizeObserverStub);
  }

  for (const method of [
    'hasPointerCapture',
    'setPointerCapture',
    'releasePointerCapture',
  ] as const) {
    if (typeof Element.prototype[method] !== 'function') {
      installPlatform(
        Element.prototype,
        method,
        method === 'hasPointerCapture' ? () => false : () => undefined,
      );
    }
  }

  if (typeof Element.prototype.scrollIntoView !== 'function') {
    installPlatform(Element.prototype, 'scrollIntoView', () => undefined);
  }
});

beforeEach(() => {
  const style = document.createElement('style');
  style.setAttribute('data-ui-kit', 'true');
  style.textContent = SPECIMEN_CSS;
  document.head.append(style);
});

afterEach(() => {
  cleanup();
  document.querySelector('style[data-ui-kit]')?.remove();
  if (originalInnerWidth === undefined) Reflect.deleteProperty(window, 'innerWidth');
  else Object.defineProperty(window, 'innerWidth', originalInnerWidth);
});

afterAll(() => {
  for (const restore of platformRestores.splice(0)) restore();
});

describe('the UI kit gallery', () => {
  it('draws every corner from the kit radius aliases and no shadow', () => {
    render(<Gallery />);

    // The aliases are the whole point: a control asks for the kit's role, and a scope or scheme
    // override of the shared radius reaches it without any component naming a pixel value.
    expect(TOKENS.get('--ui-radius')).toBe('var(--ax-radius-sm)');
    expect(TOKENS.get('--ui-radius-md')).toBe('var(--ax-radius-md)');
    expect(TOKENS.get('--ui-radius-sm')).toBe('var(--ax-radius-xs)');
    expect(KIT_RADIUS_PIXELS.length).toBe(KIT_RADII.length);

    const radiusDeclarations = declarationsOf(ALL_CSS).filter(
      (declaration) => declaration.property === 'border-radius',
    );
    expect(radiusDeclarations.length).toBeGreaterThan(0);
    for (const declaration of radiusDeclarations) {
      expect(['var(--ui-radius)', 'var(--ui-radius-md)', 'var(--ui-radius-sm)', '0']).toContain(
        declaration.value,
      );
    }

    expect(declarationsOf(ALL_CSS).filter((entry) => entry.property === 'box-shadow')).toEqual([]);

    const allowed = new Set([0, ...KIT_RADIUS_PIXELS]);
    const rendered = document.querySelectorAll<HTMLElement>('.ui-gallery, .ui-gallery *');
    expect(rendered.length).toBeGreaterThan(0);
    for (const element of rendered) {
      const computed = window.getComputedStyle(element);
      // jsdom leaves unsupported longhands `undefined` rather than `none`. The stylesheet scan
      // above is the exact assertion; this loop catches a value that reached the DOM another way.
      const shadow: unknown = computed.boxShadow;
      if (typeof shadow === 'string' && shadow !== '' && !shadow.trim().endsWith('none')) {
        throw new Error(`a shadow reached <${element.tagName.toLowerCase()}>`);
      }

      const radius =
        typeof computed.borderRadius === 'string' ? pixelsOf(computed.borderRadius) : undefined;
      if (radius !== undefined && !allowed.has(radius)) {
        throw new Error(`a ${radius}px radius reached <${element.tagName.toLowerCase()}>`);
      }

      const inlineRadius = pixelsOf(element.style.borderRadius);
      if (inlineRadius !== undefined && !allowed.has(inlineRadius)) {
        throw new Error(`an inline radius left the scale on <${element.tagName.toLowerCase()}>`);
      }

      expect(element.style.boxShadow).toBe('');
    }
  });

  it('gives every icon-only button an accessible name', () => {
    render(<Gallery />);

    const iconButtons = document.querySelectorAll<HTMLButtonElement>('[data-ui="icon-button"]');
    expect(iconButtons.length).toBeGreaterThan(0);
    for (const button of iconButtons) {
      const name = button.getAttribute('aria-label')?.trim() ?? '';
      expect(name.length).toBeGreaterThan(0);
    }
  });

  it('wires a field label, its error and its control together', () => {
    render(<Gallery />);

    const label = screen.getByText('Revision slug');
    const field = label.closest('.ui-field');
    const controlId = label.getAttribute('for');
    if (field === null || controlId === null) {
      throw new Error('the invalid field specimen has no label target');
    }

    const control = document.getElementById(controlId);
    if (control === null) throw new Error('the field label points at no control');
    expect(control.getAttribute('aria-invalid')).toBe('true');

    const error = field.querySelector('.ui-field-error');
    if (error === null || error.id === '') throw new Error('the invalid field has no error node');
    expect(control.getAttribute('aria-describedby')?.split(' ')).toContain(error.id);
    expect(error.getAttribute('role')).toBe('alert');
  });

  it('moves tab selection with ArrowRight and keeps focus in the strip', async () => {
    render(<Gallery />);

    const tabList = screen.getByRole('tablist', { name: 'Revision sections' });
    const allTabs = within(tabList).getAllByRole('tab');
    const [first, second] = allTabs;
    if (first === undefined || second === undefined) {
      throw new Error('the gallery rendered fewer than two tabs');
    }

    expect(first.getAttribute('aria-selected')).toBe('true');
    first.focus();
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'ArrowRight', code: 'ArrowRight' });

    // Radix defers the roving focus move to a timer, and the trigger's focus handler performs
    // automatic activation. Waiting is the real contract, not a test detail.
    await waitFor(() => {
      expect(second.getAttribute('aria-selected')).toBe('true');
    });
    expect(first.getAttribute('aria-selected')).toBe('false');
    await waitFor(() => {
      expect(document.activeElement).toBe(second);
    });
    expect(tabList.contains(document.activeElement)).toBe(true);
  });

  it('opens the menu with Enter, closes it with Escape and returns focus', async () => {
    render(<Gallery />);

    const trigger = document.querySelector<HTMLButtonElement>('[data-ui="menu-trigger"]');
    if (trigger === null) throw new Error('the gallery rendered no menu trigger');

    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' });

    const menu = await screen.findByRole('menu');
    expect(menu).not.toBeNull();
    expect(
      within(menu)
        .getByRole('menuitemcheckbox', { name: /Show archived/ })
        .getAttribute('aria-checked'),
    ).toBe('true');

    fireEvent.keyDown(menu, { key: 'Escape', code: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });

  it('keeps a loading button busy without adding a second status announcement', () => {
    render(
      <>
        <Spinner label="Loading revisions" />
        <Button loading>Saving</Button>
      </>,
    );

    expect(screen.getByText('Loading revisions')).toBeDefined();
    const button = screen.getByRole('button', { name: 'Saving' });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button).toHaveProperty('disabled', true);
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('keeps an uncontrolled menu checkbox checked across close and reopen', async () => {
    render(
      <Menu
        label="Row actions"
        items={[
          { kind: 'checkbox', id: 'show-archived', label: 'Show archived', defaultChecked: true },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Row actions' });
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' });
    const initial = await screen.findByRole('menuitemcheckbox', { name: 'Show archived' });
    expect(initial.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(initial);
    expect(initial.getAttribute('aria-checked')).toBe('false');
    if (screen.queryByRole('menu') !== null) {
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape', code: 'Escape' });
    }
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' });
    const reopened = await screen.findByRole('menuitemcheckbox', { name: 'Show archived' });
    expect(reopened.getAttribute('aria-checked')).toBe('false');
  });

  it('keeps each menu checkbox’s state with its own id when the entries move', () => {
    const label = { alpha: 'Alpha', beta: 'Beta', gamma: 'Gamma' };
    const entries = (order: readonly (keyof typeof label)[]): readonly MenuEntry[] =>
      order.map((id) => ({
        kind: 'checkbox',
        id,
        label: label[id],
        defaultChecked: id !== 'alpha',
      }));
    const checked = (name: string): string | null | undefined =>
      screen.getByRole('menuitemcheckbox', { name }).getAttribute('aria-checked');
    const open = (): void => {
      // Selecting a checkbox closes this menu, so the reopen is what an author does next.
      if (screen.queryByRole('menu') !== null) return;
      fireEvent.keyDown(screen.getByRole('button', { name: 'Row actions' }), {
        key: 'Enter',
        code: 'Enter',
      });
    };

    const { rerender } = render(<Menu label="Row actions" items={entries(['alpha', 'beta'])} />);
    open();
    expect(checked('Beta')).toBe('true');
    expect(checked('Alpha')).toBe('false');
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Alpha' }));

    // A checked entry keeps its own state when a new entry is inserted above it: the id is the
    // identity, and the position an entry occupied is only a position.
    rerender(<Menu label="Row actions" items={entries(['gamma', 'alpha', 'beta'])} />);
    open();
    expect(checked('Gamma')).toBe('true');
    expect(checked('Alpha')).toBe('true');
    expect(checked('Beta')).toBe('true');

    rerender(<Menu label="Row actions" items={entries(['beta', 'gamma', 'alpha'])} />);
    expect(checked('Beta')).toBe('true');
    expect(checked('Gamma')).toBe('true');
    expect(checked('Alpha')).toBe('true');
  });

  it('keeps its structure inside a 320px viewport', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
    render(<Gallery />);

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);

    const containers = document.querySelectorAll<HTMLElement>(
      '.ui-gallery__inner, .ui-gallery__panel, .ui-gallery__narrow',
    );
    expect(containers.length).toBeGreaterThan(0);
    for (const container of containers) {
      expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth + 1);
    }

    const narrow = document.querySelector<HTMLElement>('[data-gallery-narrow]');
    if (narrow === null) throw new Error('the gallery has no narrow-column specimen');
    expect(narrow.scrollWidth).toBeLessThanOrEqual(narrow.clientWidth + 1);
    expect(galleryCss).toMatch(
      /\.ui-gallery__narrow\s*\{[^}]*width:\s*min\(var\(--ui-narrow-width\),\s*100%\)/,
    );

    const minimumWidths = declarationsOf(ALL_CSS).filter(
      (declaration) => declaration.property === 'min-width',
    );
    for (const declaration of minimumWidths) {
      const resolved = resolveVariables(declaration.value, TOKENS);
      const pixels = pixelsOf(resolved);
      if (pixels !== undefined) expect(pixels).toBeLessThanOrEqual(320);
    }

    for (const selector of ['.ui-button.ui-button', '.ui-tab.ui-tab', '.ui-chip.ui-chip']) {
      expect(blockFor(componentsCss, selector)).toMatch(/white-space:\s*nowrap/);
    }
  });
});
