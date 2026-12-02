// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { clearHostState, openFixture } from './open-fixture';

afterEach(() => {
  cleanup();
  clearHostState();
});

/**
 * The authored columns reach the page.
 *
 * A layout states a column count per container and a span per control; the adapter paints them
 * as a CSS grid. Without this assertion a section's `columns` and a field's `colSpan` could be
 * resolved into the tree and then ignored, and a two-column layout would render as one.
 */
describe('the authored layout columns', () => {
  it('paints each section as a grid of its declared column count', () => {
    render(<App />);
    openFixture('signup');

    // `sec_identity` is authored with two columns; its body is the grid.
    const identity = document.querySelector('[data-node="layout[2]"]');
    if (identity === null) throw new Error('no identity section');
    const body = identity.querySelector('[id$=".children"]');
    if (!(body instanceof HTMLElement)) throw new Error('no section body');
    expect(body.style.gridTemplateColumns).toBe('repeat(2, minmax(0px, 1fr))');
  });

  it('paints a wizard step as a grid of its declared column count', () => {
    render(<App />);
    openFixture('home-inspection');

    const step = document.querySelector('[data-step="step_intake"]');
    const body = step?.lastElementChild;
    if (!(body instanceof HTMLElement)) throw new Error('no step body');
    expect(body.style.gridTemplateColumns).toBe('repeat(2, minmax(0px, 1fr))');
  });

  it('paints a field across the columns its declaration spans', () => {
    render(<App />);
    openFixture('signup');

    const control = document.querySelector('[data-binding="f_site"]');
    if (control === null) throw new Error('no site control');
    const cell = control.parentElement;
    if (cell === null) throw new Error('no cell');
    // `f_site` is authored with `colSpan: 2` inside a two-column section.
    expect(cell.style.gridColumn).toBe('span 2');

    const phone = document.querySelector('[data-binding="f_phone"]')?.parentElement;
    expect(phone?.style.gridColumn).toBe('span 1');
  });
});
