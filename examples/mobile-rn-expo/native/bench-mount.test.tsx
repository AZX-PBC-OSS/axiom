import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { NATIVE_BREAKPOINTS, NativeViewportProvider } from '@azx-pbc/axiom-native';
import App from '../App';
import { ROW_COUNT, SCALAR_FIELDS, SCREEN_COLUMNS } from '../src/bench/screen';
import { cellWidthPercent } from './rendered-cells';

/**
 * The scale screen, mounted and counted.
 *
 * The screen is opened from the application's own picker and painted by the real adapter, so the
 * numbers below are read from the page: 500 field controls, 20 painted measure rows of three
 * members each, and one list control standing for 30,000 items. A `records` adapter that stopped
 * painting rows would fail here, which a count of the document could not see. The columns are
 * read from the painted cells for the same reason: a caption the screen prints about itself
 * proves nothing about the layout the adapter produced.
 */
afterEach(cleanup);

const count = (selector: string): number => document.querySelectorAll(selector).length;

/** The screen at a width whose band paints the authored columns instead of stacking them. */
function screenAt(width: number): ReactElement {
  return (
    <NativeViewportProvider width={width}>
      <App />
    </NativeViewportProvider>
  );
}

function openScale(): void {
  render(screenAt(NATIVE_BREAKPOINTS.expanded));
  fireEvent.click(screen.getByLabelText('scale'));
}

/** The first scalar control's text input, which carries one of the record's answers. */
function firstScalarInput(): HTMLInputElement {
  const input = screen.getByTestId('control:f_000:').querySelector('input');
  if (!(input instanceof HTMLInputElement)) throw new Error('the first scalar has no input');
  return input;
}

describe('the scale screen, mounted', () => {
  it('paints 500 fields, 20 rows and one list control', () => {
    openScale();

    // One control per scalar field, three per painted row, one for the list itself.
    expect(count('[data-testid^="control:"]')).toBe(SCALAR_FIELDS + ROW_COUNT * 3 + 1);
    expect(count('[data-testid^="row:f_measures:"]')).toBe(ROW_COUNT);
  });

  it('paints the list as one control, never one per item', () => {
    openScale();
    // The 30,000-item list is a single binding: one control, not 30,000.
    expect(count('[data-testid="control:f_codes:"]')).toBe(1);
  });

  it('paints the authored column count as real cell widths', () => {
    openScale();
    // Five sections of one hundred scalars, authored three columns wide: the adapter paints the
    // cells at a third of the section, not as a stack.
    const columns = Array.from({ length: SCREEN_COLUMNS }, (_unused, index) =>
      cellWidthPercent(`f_${String(index).padStart(3, '0')}`),
    );
    expect(columns).toEqual([33.33, 33.33, 33.33]);
  });

  it('keeps the open screen and its record when the viewport width changes', () => {
    const view = render(screenAt(NATIVE_BREAKPOINTS.medium - 1));
    fireEvent.click(screen.getByLabelText('scale'));
    fireEvent.change(firstScalarInput(), { target: { value: '2.5' } });
    expect(cellWidthPercent('f_000')).toBe(100);

    // Rotation and split-view resizes re-render the screen in place. The session has to survive
    // that: rebuilding the artifact per render makes the provider reject its own session, and the
    // screen the reader had open, with the answer they typed, is replaced by a fresh one.
    view.rerender(screenAt(NATIVE_BREAKPOINTS.expanded));

    expect(firstScalarInput().value).toBe('2.5');
    expect(cellWidthPercent('f_000')).toBe(33.33);
  });

  it('grants read_write access to nested repeating-row members so measure rows are editable', () => {
    openScale();

    const firstRowLabel = screen.getByTestId('control:f_measure_label:m_0').querySelector('input');
    const firstRowValue = screen.getByTestId('control:f_measure_value:m_0').querySelector('input');
    const firstRowDeviation = screen
      .getByTestId('control:f_measure_deviation:m_0')
      .querySelector('input');
    if (
      !(firstRowLabel instanceof HTMLInputElement) ||
      !(firstRowValue instanceof HTMLInputElement) ||
      !(firstRowDeviation instanceof HTMLInputElement)
    ) {
      throw new Error('expected editable inputs inside the first measure row');
    }

    expect(firstRowLabel.readOnly).toBe(false);
    expect(firstRowValue.readOnly).toBe(false);
    expect(firstRowDeviation.readOnly).toBe(false);

    fireEvent.change(firstRowValue, { target: { value: '15' } });
    fireEvent.blur(firstRowValue);
    expect(firstRowValue.value).toBe('15');
  });
});
