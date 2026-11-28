// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LayoutTree } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * The width contract on the renderer's root.
 *
 * The host states a name once and the form root carries `data-width`, so the theme owns the
 * sizes and the host invents no class. A number of rem is the one value CSS cannot enumerate, so
 * it arrives as `custom` with its own `max-inline-size`.
 */
describe('the rendered form width', () => {
  function formOf(width: 'measure' | 'fill' | 'narrow' | number | undefined): HTMLElement {
    const { container } = render(
      <LayoutTree
        nodes={[]}
        translate={(key) => key}
        {...(width === undefined ? {} : { width })}
      />,
    );
    const form = container.querySelector<HTMLElement>('.ax-form');
    if (form === null) throw new Error('the renderer painted no form root');
    return form;
  }

  it('defaults to the reading measure', () => {
    expect(formOf(undefined).getAttribute('data-width')).toBe('measure');
  });

  it.each(['measure', 'fill', 'narrow'] as const)('marks %s on the form root', (width) => {
    expect(formOf(width).getAttribute('data-width')).toBe(width);
  });

  it('takes a number of rem as a custom width', () => {
    const form = formOf(52);
    expect(form.getAttribute('data-width')).toBe('custom');
    expect(form.style.maxInlineSize).toBe('52rem');
  });
});
