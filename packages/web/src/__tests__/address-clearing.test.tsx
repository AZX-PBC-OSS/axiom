// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { mountControl, storedValue } from './control-harness.js';

/**
 * An address the reader empties must not stay a complete record in the store.
 *
 * The defect: `recordOf` returned `undefined` for an incomplete draft and the editor wrote
 * nothing, so deleting `line1` left the old address in the record while the control showed a
 * blank line. A submit then exported an address the page no longer showed. The rule now clears a
 * record the stored value satisfied; a draft over a record that was never complete stays local,
 * because there is nothing to clear and the reader may still be typing.
 */

afterEach(cleanup);

const STORED: WireRecord = {
  line1: '1 Test Street',
  city: 'Sydney',
  postalCode: '2000',
  country: 'AU',
};

function mount(initial: WireValue): HTMLElement {
  const { container } = mountControl(
    'address',
    { primitive: 'address' },
    { initialValues: { f_value: initial } },
  );
  return container;
}

function member(name: RegExp): HTMLInputElement | HTMLSelectElement {
  return screen.getByLabelText(name) as HTMLInputElement | HTMLSelectElement;
}

function clear(element: HTMLInputElement | HTMLSelectElement): void {
  fireEvent.change(element, { target: { value: '' } });
  fireEvent.blur(element);
}

describe('clearing a required address member', () => {
  it('clears the stored address so the record and the screen agree', () => {
    const container = mount(STORED);
    clear(member(/Line 1/));
    expect(member(/Line 1/)).toHaveProperty('value', '');
    expect(storedValue(container)).toBeNull();
  });

  it.each([
    { label: 'Line 1', name: /Line 1/ },
    { label: 'City', name: /City/ },
    { label: 'Country', name: /Country/ },
  ])('writes a clear when $label becomes empty', ({ name }) => {
    const container = mount(STORED);
    clear(member(name));
    expect(storedValue(container)).toBeNull();
  });

  it('keeps the rest of the address reachable as the reader retypes', () => {
    const container = mount(STORED);
    clear(member(/Line 1/));
    expect(storedValue(container)).toBeNull();
    fireEvent.change(member(/Line 1/), { target: { value: '2 New Street' } });
    expect(storedValue(container)).toEqual({ ...STORED, line1: '2 New Street' });
  });
});

describe('an address that was never complete', () => {
  it('keeps the partial draft local and writes nothing', () => {
    const container = mount(null);
    fireEvent.change(member(/Line 1/), { target: { value: '1 Test Street' } });
    fireEvent.blur(member(/Line 1/));
    expect((member(/Line 1/) as HTMLInputElement).value).toBe('1 Test Street');
    expect(storedValue(container)).toBeNull();
  });
});

describe('clearing an optional address member', () => {
  it('keeps the complete record, without the optional member', () => {
    const container = mount({ ...STORED, line2: 'Unit 4' });
    clear(member(/Line 2/));
    expect(storedValue(container)).toEqual(STORED);
  });

  it('keeps the complete address when Postal code becomes empty', () => {
    const container = mount(STORED);
    clear(member(/Postal code/));
    const stored = storedValue(container);
    expect(stored).toEqual({ line1: '1 Test Street', city: 'Sydney', country: 'AU' });
    expect(stored !== null && typeof stored === 'object' && 'postalCode' in stored).toBe(false);
  });

  it('keeps the address reachable as the reader retypes the Postal code', () => {
    const container = mount(STORED);
    clear(member(/Postal code/));
    fireEvent.change(member(/Postal code/), { target: { value: '  2000  ' } });
    expect(storedValue(container)).toEqual(STORED);
  });
});
