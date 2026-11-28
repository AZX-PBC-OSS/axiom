// @vitest-environment jsdom
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { formCopy } from '@azx-pbc/axiom-web';
import { mountControl, storedValue } from './control-harness.js';

/**
 * An empty slider must not paint the browser's midpoint over a record that holds nothing.
 *
 * The defect: with `value=""` a range input draws at `(min + max) / 2` while the output beside it
 * reads empty and `aria-valuenow` is that invented midpoint. The empty control now pins the thumb
 * at the declared minimum — the value the first nudge steps away from — and states, visibly and
 * through `aria-valuetext`, that it has no answer yet. An answered slider keeps the thumb, the
 * output and `aria-valuenow` on the stored value.
 */

afterEach(cleanup);

function mount(initial: WireValue): HTMLElement {
  const { container } = mountControl(
    'slider',
    { primitive: 'integer', field: { minimum: 0, maximum: 10, step: 1 } },
    { initialValues: { f_value: initial } },
  );
  return container;
}

function slider(container: HTMLElement): HTMLInputElement {
  const element = container.querySelector<HTMLInputElement>('input[type="range"]');
  if (element === null) throw new Error('the slider painted no range input');
  return element;
}

function output(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>('.ax-slider-value');
  if (element === null) throw new Error('the slider painted no output');
  return element;
}

describe('an empty slider', () => {
  it('states that it has no answer and pins the thumb to the declared minimum', () => {
    const container = mount(null);
    const unanswered = formCopy('en').notAnswered('l.value');
    // The platform midpoint for 0–10 is 5; the track must not claim it.
    expect(slider(container).value).toBe('0');
    expect(slider(container).getAttribute('aria-valuenow')).toBe('0');
    expect(output(container).textContent).toBe(unanswered);
    expect(slider(container).getAttribute('aria-valuetext')).toBe(unanswered);
    expect(storedValue(container)).toBeNull();
  });
});

describe('an answered slider', () => {
  it('keeps the thumb, aria-valuenow and the visible text on the stored value', () => {
    const container = mount(4);
    expect(slider(container).value).toBe('4');
    expect(slider(container).getAttribute('aria-valuenow')).toBe('4');
    expect(output(container).textContent).toBe('4');
    expect(slider(container).hasAttribute('aria-valuetext')).toBe(false);
  });

  it('writes the nudged value and moves the visible reading with it', () => {
    const container = mount(null);
    fireEvent.change(slider(container), { target: { value: '3' } });
    expect(storedValue(container)).toBe(3);
    expect(slider(container).value).toBe('3');
    expect(slider(container).getAttribute('aria-valuenow')).toBe('3');
    expect(output(container).textContent).toBe('3');
  });
});
