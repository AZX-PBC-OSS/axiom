// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Gallery } from './gallery.js';
import { Button } from './Button.js';
import { Menu } from './Menu.js';
import type { MenuEntry } from './Menu.js';
import { Spinner } from './Spinner.js';

/**
 * What the kit's own specimens have to do to be usable: a name on every icon-only control, a
 * field whose label, error and control are one relationship, a tab strip and a menu that move
 * with the keyboard, and a busy state that is true and quiet at once.
 *
 * How the specimens look is not this file's question. jsdom lays nothing out and computes no
 * cascade, so a width, a radius or an overflow measured here is a measurement of nothing; the
 * browser lane measures the rendered page, and the unit lane stays on semantics and behaviour.
 */

/** Platform stubs Radix reaches for; jsdom has no pointer capture and no resize notifications. */
const platformRestores: (() => void)[] = [];

function installPlatform(target: object, key: PropertyKey, value: unknown): void {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, value });
  platformRestores.push(() => {
    if (original === undefined) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, original);
  });
}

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

afterEach(cleanup);

afterAll(() => {
  for (const restore of platformRestores.splice(0)) restore();
});

describe('the UI kit gallery', () => {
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
});
