// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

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
  const read = readDocument(JSON.parse(sourceEditorText()));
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
async function applySourceWithBound(bound: string): Promise<void> {
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Source' }), { button: 0 });
  const parsed: unknown = JSON.parse(sourceEditorText());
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
  await replaceSourceEditorText(JSON.stringify(parsed, null, 2));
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

  it('leaves a fractional bound the document already states alone when the row is only visited', async () => {
    openReading();
    await applySourceWithBound('2.5');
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

  it('fills an existing bound’s missing sentence in the language being edited', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.click(container.querySelector('[data-tray-item="number"]') as Element);
    const initial = screen.getByLabelText('Minimum value');
    fireEvent.change(initial, { target: { value: '1.5' } });
    fireEvent.blur(initial);
    expect(draft().messages['f_number.minimum']?.['en']).toBe('This value is too small.');

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preguntas' }), { button: 0 });
    fireEvent.click(
      container.querySelector('[data-question-row="f_number"] .studio-row__label') as Element,
    );
    const edited = screen.getByLabelText('Valor mínimo');
    fireEvent.change(edited, { target: { value: '2.5' } });
    fireEvent.blur(edited);

    const written = draft();
    expect(written.fields.find((field) => field.fieldId === 'f_number')?.minimum).toBe('2.5');
    expect(written.messages['f_number.minimum']?.['en']).toBe('This value is too small.');
    expect(written.messages['f_number.minimum']?.['es']).toBe('Este valor es demasiado pequeño.');
  });

  it('writes the bound’s sentence in the language the answer is being written in', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    // The page's language and the language the declaration is written in move together here,
    // and the generated sentence follows the declaration rather than a hardcoded English copy.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preguntas' }), { button: 0 });
    fireEvent.click(container.querySelector('[data-tray-item="number"]') as Element);

    const minimum = screen.getByLabelText('Valor mínimo');
    fireEvent.change(minimum, { target: { value: '2.5' } });
    fireEvent.blur(minimum);

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const written = draft();
    expect(written.messages['f_number.minimum']?.['es']).toBe('Este valor es demasiado pequeño.');
    expect(written.messages['f_number.minimum']?.['en']).toBeUndefined();
    expect(JSON.stringify(written)).not.toContain('This value is too small.');
  });
});
