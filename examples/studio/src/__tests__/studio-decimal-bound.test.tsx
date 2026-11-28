// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';

/**
 * A decimal question's bound is a decimal.
 *
 * `BoundsRows` offers the same numeric row for an `integer` and a `decimal` field. The row is the
 * only way an author states a minimum or a maximum, so what it writes has to be the number the
 * author typed: a bound rounded to a whole number changes which answers the published form
 * accepts, and it does so without saying anything.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** The draft as the source editor holds it, which is the document the store applied. */
function draft(): AuthoringDocument {
  const source = document.querySelector<HTMLTextAreaElement>('#source-text');
  if (source === null) throw new Error('the source panel is not mounted');
  const parsed: unknown = JSON.parse(source.value);
  const read = readDocument(parsed);
  if (!read.ok) throw new Error(`the draft is not readable: ${read.refusal.code}`);
  return read.document;
}

/** The Reading answer of the offline assessment: a `decimal` question. */
function openReading(): void {
  render(<App />);
  fireEvent.click(document.querySelector('[data-fixture="offline_assessment"]') as Element);
  fireEvent.click(
    document.querySelector('[data-question-row="f_reading"] .studio-row__label') as Element,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Applies one source edit that gives the Reading question a fractional minimum. */
function applySourceWithBound(bound: string): void {
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Source' }), { button: 0 });
  const textarea = document.querySelector<HTMLTextAreaElement>('#source-text');
  if (textarea === null) throw new Error('the source editor is not mounted');
  const parsed: unknown = JSON.parse(textarea.value);
  if (!isRecord(parsed)) throw new Error('the draft is not an object');
  const fields = parsed['fields'];
  if (!Array.isArray(fields)) throw new Error('the draft declares no fields');
  const reading = fields.find(
    (entry): entry is Record<string, unknown> =>
      isRecord(entry) && entry['fieldId'] === 'f_reading',
  );
  if (reading === undefined) throw new Error('the draft declares no Reading question');
  // Decimal bounds are canonical decimal text in Axiom's restricted JSON, paired with a message key.
  reading['minimum'] = bound;
  reading['minimumMessageKey'] = 'f_reading.minimum';
  const messages = parsed['messages'];
  if (!isRecord(messages)) throw new Error('the draft declares no messages');
  messages['f_reading.minimum'] = { en: 'The reading is too low.' };
  fireEvent.change(textarea, { target: { value: JSON.stringify(parsed, null, 2) } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
  expect(document.querySelector('[data-source-status]')?.getAttribute('data-source-status')).toBe(
    'applied',
  );
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Questions' }), { button: 0 });
}

describe('a decimal question’s minimum', () => {
  it('stores the fractional bound the author types', () => {
    openReading();
    const row = screen.getByLabelText('Minimum value');
    fireEvent.change(row, { target: { value: '2.5' } });
    fireEvent.blur(row);

    expect(document.querySelector('[data-refusal-code]')).toBeNull();
    const field = draft().fields.find((entry) => entry.fieldId === 'f_reading');
    expect(field?.minimum).toBe('2.5');
  });

  it('leaves a fractional bound the document already states alone when the row is only visited', () => {
    openReading();
    applySourceWithBound('2.5');
    expect(draft().fields.find((entry) => entry.fieldId === 'f_reading')?.minimum).toBe('2.5');

    // Opening the question and leaving its minimum row without typing anything.
    const labelButton = document.querySelector(
      '[data-question-row="f_reading"] .studio-row__label',
    );
    if (labelButton === null) throw new Error('the Reading row is not mounted');
    fireEvent.click(labelButton);
    const row = screen.getByLabelText('Minimum value');
    if (!(row instanceof HTMLInputElement)) throw new Error('Minimum value is not an input');
    expect(row.value).toBe('2.5');
    fireEvent.focus(row);
    fireEvent.blur(row);

    expect(draft().fields.find((entry) => entry.fieldId === 'f_reading')?.minimum).toBe('2.5');
  });

  it('preserves fractional maximum, step, and canonical decimal normalization', () => {
    openReading();

    const minimum = screen.getByLabelText('Minimum value');
    fireEvent.change(minimum, { target: { value: '2.50' } });
    fireEvent.blur(minimum);

    const maximum = screen.getByLabelText('Maximum value');
    fireEvent.change(maximum, { target: { value: '99.75' } });
    fireEvent.blur(maximum);

    const step = screen.getByLabelText('Step');
    fireEvent.change(step, { target: { value: '0.25' } });
    fireEvent.blur(step);

    // Zero and negative steps are ignored instead of overwriting the valid step.
    fireEvent.change(step, { target: { value: '0' } });
    fireEvent.blur(step);
    fireEvent.change(step, { target: { value: '-0.5' } });
    fireEvent.blur(step);

    expect(document.querySelector('[data-refusal-code]')).toBeNull();
    const field = draft().fields.find((entry) => entry.fieldId === 'f_reading');
    expect(field?.minimum).toBe('2.5');
    expect(field?.maximum).toBe('99.75');
    expect(field?.step).toBe('0.25');
  });
});
