// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { mountControl, storedValue } from './control-harness.js';

/**
 * A coordinate the reader empties must not stay a complete point in the store.
 *
 * The defect was the address defect in a second shape: one member of a stored pair was emptied,
 * the change wrote nothing because the pair was incomplete, and the old point survived behind a
 * control that no longer showed it. Emptying either member now clears the stored record; a draft
 * over a record that was never complete stays local.
 */

afterEach(cleanup);

const STORED: WireRecord = { latitude: '-33.8688', longitude: '151.2093' };

function mount(initial: WireValue): HTMLElement {
  const { container } = mountControl(
    'map',
    { primitive: 'coordinate' },
    { initialValues: { f_value: initial } },
  );
  return container;
}

function member(name: RegExp): HTMLInputElement {
  return screen.getByLabelText(name) as HTMLInputElement;
}

function clear(element: HTMLInputElement): void {
  fireEvent.change(element, { target: { value: '' } });
  fireEvent.blur(element);
}

describe('clearing a coordinate member', () => {
  it.each([
    { label: 'latitude', name: /Latitude/ },
    { label: 'longitude', name: /Longitude/ },
  ])('clears the stored point when $label is emptied', ({ name }) => {
    const container = mount(STORED);
    clear(member(name));
    expect(member(name).value).toBe('');
    expect(storedValue(container)).toBeNull();
  });

  it('keeps the other member as the reader retypes the cleared one', () => {
    const container = mount(STORED);
    clear(member(/Latitude/));
    expect(storedValue(container)).toBeNull();
    fireEvent.change(member(/Latitude/), { target: { value: '-34' } });
    expect(storedValue(container)).toEqual({ latitude: '-34', longitude: '151.2093' });
  });
});

describe('a coordinate that was never complete', () => {
  it('keeps the partial draft local and writes nothing', () => {
    const container = mount(null);
    fireEvent.change(member(/Latitude/), { target: { value: '-33.8688' } });
    fireEvent.blur(member(/Latitude/));
    expect(member(/Latitude/).value).toBe('-33.8688');
    expect(storedValue(container)).toBeNull();
  });
});
