import { screen } from '@testing-library/react';

/**
 * The grid cell one control is painted in, read from the page the adapter produced.
 *
 * The control is the cell's only child, so a suite reads the layout the adapter actually painted
 * rather than walking back from a heading through whatever chrome a section may add. The layout
 * suite reads authored columns through it and the scale screen reads its painted grid through it,
 * so both speak about one measurement.
 */
export function cellOf(fieldId: string): HTMLElement {
  const cell = screen.getByTestId(`control:${fieldId}:`).parentElement;
  if (!(cell instanceof HTMLElement)) throw new Error(`control ${fieldId} has no cell`);
  return cell;
}

/**
 * The percentage width of one cell, rounded to the hundredth the assertions speak in: a rendered
 * percentage keeps four decimals of the share it was given.
 */
export function cellWidthPercent(fieldId: string): number {
  return Math.round(Number.parseFloat(cellOf(fieldId).style.width) * 100) / 100;
}

/** The percentage width of every named cell, in author order. */
export function cellWidthsPercent(fieldIds: readonly string[]): readonly number[] {
  return fieldIds.map(cellWidthPercent);
}
