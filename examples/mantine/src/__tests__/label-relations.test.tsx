// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { App } from '../App';

/**
 * The page must not carry an IDREF that names no element.
 *
 * `packages/react` states the contract in `FieldA11y`: "A control sets
 * `aria-describedby={showError ? a11y.errorId : a11y.descriptionId}` and renders `<p
 * id={a11y.errorId}>`, so the relation resolves without a host-wide id convention". A `<label
 * for>` that names nothing is the same failure from the other side: the visible label is not the
 * control's accessible name, so a screen-reader user hears an unnamed control and a speech-input
 * user cannot say the words on screen.
 *
 * The check is over the rendered document rather than over the source: a wrapper that generates its
 * own id, or a composite editor that composes several Mantine inputs, produces a dangling relation
 * the source reads as correct. Every relation an assistive technology follows is inspected, and
 * `aria-controls` is deliberately not among them because a combobox's listbox exists only while the
 * popup is open.
 */

/** jsdom has no layout engine; Mantine asks for a media list and a resize observer on mount. */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const platformRestores: (() => void)[] = [];

function installPlatform(target: object, key: PropertyKey, value: unknown): void {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, value });
  platformRestores.push(() => {
    if (original === undefined) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, original);
  });
}

function mediaQueryList(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  };
}

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    installPlatform(globalThis, 'ResizeObserver', ResizeObserverStub);
  }
  installPlatform(window, 'matchMedia', mediaQueryList);
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    installPlatform(Element.prototype, 'scrollIntoView', () => undefined);
  }
  if (document.fonts === undefined) {
    installPlatform(document, 'fonts', {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
  }
});

afterAll(() => {
  for (const restore of platformRestores.splice(0)) restore();
});

afterEach(cleanup);

/** The attributes whose value is a space-separated list of element ids. */
const REFERRING_ATTRIBUTES = ['for', 'aria-describedby', 'aria-labelledby', 'aria-errormessage'];

/** Every reference in the document that names no element, with the control it sits in. */
function danglingReferences(): readonly string[] {
  const found: string[] = [];
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of REFERRING_ATTRIBUTES) {
      const value = element.getAttribute(attribute);
      if (value === null) continue;
      for (const token of value.split(/\s+/u)) {
        if (token === '' || document.getElementById(token) !== null) continue;
        const frame = element.closest('[data-testid]');
        const label = (element.textContent ?? '').trim().slice(0, 40);
        found.push(
          `${element.tagName.toLowerCase()}[${attribute}=${token}] "${label}" in ${frame?.getAttribute('data-testid') ?? 'the page chrome'}`,
        );
      }
    }
  }
  return found;
}

/** Every id the binding reserved for a description or a failure that no relation names. */
function orphanedText(): readonly string[] {
  const referenced = new Set<string>();
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of REFERRING_ATTRIBUTES) {
      const value = element.getAttribute(attribute);
      if (value === null) continue;
      for (const token of value.split(/\s+/u)) if (token !== '') referenced.add(token);
    }
  }
  const found: string[] = [];
  for (const role of ['description', 'error']) {
    for (const element of document.querySelectorAll(`[id$="@${role}"]`)) {
      const id = element.getAttribute('id') ?? '';
      if (referenced.has(id)) continue;
      const frame = element.closest('[data-testid]');
      const text = (element.textContent ?? '').trim().slice(0, 40);
      found.push(`${id} "${text}" in ${frame?.getAttribute('data-testid') ?? 'the page chrome'}`);
    }
  }
  return found;
}

describe('the painted page', () => {
  it('names an element for every label and every accessibility relation', () => {
    render(<App />);
    expect(danglingReferences()).toEqual([]);
  });

  it('names the description and the failure it renders beside every control', () => {
    render(<App />);
    expect(orphanedText()).toEqual([]);
  });

  it('gives the rating, coordinate, rank and signature controls their visible accessible names', () => {
    render(<App />);

    const rating = within(screen.getByTestId('rating-f_satisfaction')).getByRole('radiogroup', {
      name: /Satisfaction/,
    });
    expect(rating.id).toBe('mantine-example-f_satisfaction');

    const coordinate = within(screen.getByTestId('coordinate-f_site_location')).getByRole('group', {
      name: /Site location/,
    });
    expect(coordinate.id).toBe('mantine-example-f_site_location');
    expect(coordinate.getAttribute('aria-describedby')).toContain(
      'mantine-example-f_site_location@description',
    );

    const rankFrame = screen.getByTestId('rank-f_ranked_priorities');
    const rankGroup = within(rankFrame).getByRole('group', {
      name: /Priorities, most important first/,
    });
    expect(rankGroup.id).toBe('mantine-example-f_ranked_priorities');
    expect(rankGroup.getAttribute('aria-describedby')).toContain(
      'mantine-example-f_ranked_priorities@description',
    );
    expect(
      within(rankFrame).getByRole('combobox', { name: /Priorities, most important first/ }),
    ).toBeTruthy();

    const signature = within(screen.getByTestId('field-f_signature')).getByLabelText(/Signature/);
    expect(signature.tagName.toLowerCase()).toBe('output');
    expect(signature.id).toBe('mantine-example-f_signature');
  });
});
