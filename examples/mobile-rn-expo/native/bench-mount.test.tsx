import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import App from '../App';
import { ROW_COUNT, SCALAR_FIELDS, SCREEN_COLUMNS } from '../src/bench/screen';

/**
 * The scale screen, mounted and counted.
 *
 * The screen is opened from the application's own picker and painted by the real adapter, so the
 * numbers below are read from the page: 500 field controls, 20 painted measure rows of three
 * members each, and one list control standing for 30,000 items. A `records` adapter that stopped
 * painting rows would fail here, which a count of the document could not see.
 */
afterEach(cleanup);

const count = (selector: string): number => document.querySelectorAll(selector).length;

describe('the scale screen, mounted', () => {
  it('paints 500 fields, 20 rows and one list control', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('scale'));

    expect(screen.getByTestId('scale-screen')).toBeDefined();
    expect(screen.getByTestId('scale-columns').textContent).toBe(String(SCREEN_COLUMNS));

    // One control per scalar field, three per painted row, one for the list itself.
    expect(count('[data-testid^="control:"]')).toBe(SCALAR_FIELDS + ROW_COUNT * 3 + 1);
    expect(count('[data-testid^="row:f_measures:"]')).toBe(ROW_COUNT);
  });

  it('paints the list as one control, never one per item', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('scale'));
    // The 30,000-item list is a single binding: one control, not 30,000.
    expect(count('[data-testid="control:f_codes:"]')).toBe(1);
  });
});
