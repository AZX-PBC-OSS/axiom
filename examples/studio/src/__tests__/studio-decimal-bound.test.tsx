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

  it('rolls back both the bound and its generated message in one Undo step', () => {
    openReading();
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveProperty('disabled', true);

    const before = draft();
    const beforeField = before.fields.find((entry) => entry.fieldId === 'f_reading');
    expect(beforeField?.minimum).toBeUndefined();
    expect(beforeField?.minimumMessageKey).toBeUndefined();
    expect(before.messages['f_reading.minimum']).toBeUndefined();

    const row = screen.getByLabelText('Minimum value');
    fireEvent.change(row, { target: { value: '2.5' } });
    fireEvent.blur(row);

    expect(document.querySelector('[data-refusal-code]')).toBeNull();
    const edited = draft();
    const editedField = edited.fields.find((entry) => entry.fieldId === 'f_reading');
    expect(editedField?.minimum).toBe('2.5');
    expect(editedField?.minimumMessageKey).toBe('f_reading.minimum');
    expect(edited.messages['f_reading.minimum']?.['en']).toBe('This value is too small.');
    expect(undo).toHaveProperty('disabled', false);

    fireEvent.click(undo);

    const reverted = draft();
    const revertedField = reverted.fields.find((entry) => entry.fieldId === 'f_reading');
    expect(revertedField?.minimum).toBeUndefined();
    expect(revertedField?.minimumMessageKey).toBeUndefined();
    expect(reverted.messages['f_reading.minimum']).toBeUndefined();
    expect(undo).toHaveProperty('disabled', true);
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

describe('rail numeric validation, placeholder support, help text persistence, and retirement controls', () => {
  it('shows distinct inline errors for non-integers, out-of-range integers, invalid decimals, and non-positive steps', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('[data-blank]') as Element);

    // Decimal field: invalid decimal and non-positive step errors.
    fireEvent.click(container.querySelector('[data-tray-item="number"]') as Element);
    const minDecimal = screen.getByLabelText('Minimum value') as HTMLInputElement;
    fireEvent.change(minDecimal, { target: { value: 'abc' } });
    fireEvent.blur(minDecimal);
    expect(screen.getByText('Enter a valid number.')).toBeDefined();

    const stepDecimal = screen.getByLabelText('Step') as HTMLInputElement;
    fireEvent.change(stepDecimal, { target: { value: '0' } });
    fireEvent.blur(stepDecimal);
    expect(screen.getByText('Enter a number greater than zero.')).toBeDefined();

    // Money field: Decimal places has min=0 max=6; entering 9 reports the range, 1.5 reports whole number.
    fireEvent.click(container.querySelector('[data-tray-item="money"]') as Element);
    const decimalPlaces = screen.getByLabelText('Decimal places') as HTMLInputElement;
    fireEvent.change(decimalPlaces, { target: { value: '9' } });
    fireEvent.blur(decimalPlaces);
    expect(screen.getByText('Enter a whole number between 0 and 6.')).toBeDefined();

    fireEvent.change(decimalPlaces, { target: { value: '1.5' } });
    fireEvent.blur(decimalPlaces);
    expect(screen.getByText('Enter a whole number.')).toBeDefined();

    // Short text field: Minimum length has min=0; entering -1 reports the lower bound.
    fireEvent.click(container.querySelector('[data-tray-item="short_text"]') as Element);
    const minLen = screen.getByLabelText('Minimum length') as HTMLInputElement;
    fireEvent.change(minLen, { target: { value: '-1' } });
    fireEvent.blur(minLen);
    expect(screen.getByText('Enter a whole number of at least 0.')).toBeDefined();
  });

  it('offers Placeholder only for controls that render it, and persists create/clear for Help text and Placeholder', async () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('[data-blank]') as Element);

    // Date and date_time controls do not render node.placeholder -> omitted from rail.
    for (const tile of ['date', 'date_time'] as const) {
      fireEvent.click(container.querySelector(`[data-tray-item="${tile}"]`) as Element);
      expect(screen.queryByLabelText('Placeholder')).toBeNull();
    }

    // Time also does not render node.placeholder, while duration does -> verify via imported doc.
    const docWithTimeAndDuration: AuthoringDocument = {
      schemaId: 'placeholder_support_check',
      schemaVersion: 1,
      exprVersion: 1,
      defaultLocale: 'en',
      locales: ['en'],
      fields: [
        { fieldId: 'f_time', primitive: 'time', control: 'time', labelKey: 'field.f_time' },
        {
          fieldId: 'f_dur',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
          labelKey: 'field.f_dur',
        },
        { fieldId: 'f_text', primitive: 'string', control: 'text', labelKey: 'field.f_text' },
      ],
      layout: [
        { kind: 'field', fieldId: 'f_time' },
        { kind: 'field', fieldId: 'f_dur' },
        { kind: 'field', fieldId: 'f_text' },
      ],
      messages: {
        'field.f_time': { en: 'Start time' },
        'field.f_dur': { en: 'Length' },
        'field.f_text': { en: 'Full name' },
      },
    };
    fireEvent.mouseDown(screen.getByRole('tab', { name: /^(Source|Code)$/u }), { button: 0 });
    await replaceSourceEditorText(JSON.stringify(docWithTimeAndDuration, null, 2));
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Questions' }), { button: 0 });

    fireEvent.click(
      container.querySelector('[data-question-row="f_time"] .studio-row__label') as Element,
    );
    expect(screen.queryByLabelText('Placeholder')).toBeNull();

    fireEvent.click(
      container.querySelector('[data-question-row="f_dur"] .studio-row__label') as Element,
    );
    expect(screen.queryByLabelText('Placeholder')).not.toBeNull();

    fireEvent.click(
      container.querySelector('[data-question-row="f_text"] .studio-row__label') as Element,
    );
    const helpInput = screen.getByLabelText('Help text') as HTMLInputElement;
    const placeholderInput = screen.getByLabelText('Placeholder') as HTMLInputElement;

    fireEvent.change(helpInput, { target: { value: 'Use legal name.' } });
    fireEvent.blur(helpInput);
    fireEvent.change(placeholderInput, { target: { value: 'Ada Lovelace' } });
    fireEvent.blur(placeholderInput);

    let field = draft().fields.find((entry) => entry.fieldId === 'f_text');
    expect(field?.descriptionKey).toBe('f_text.description');
    expect(draft().messages['f_text.description']?.['en']).toBe('Use legal name.');
    expect(field?.placeholderKey).toBe('f_text.placeholder');
    expect(draft().messages['f_text.placeholder']?.['en']).toBe('Ada Lovelace');

    // Clearing both removes the keys and prunes their catalogue messages.
    fireEvent.change(helpInput, { target: { value: '' } });
    fireEvent.blur(helpInput);
    fireEvent.change(placeholderInput, { target: { value: '' } });
    fireEvent.blur(placeholderInput);

    field = draft().fields.find((entry) => entry.fieldId === 'f_text');
    expect(field?.descriptionKey).toBeUndefined();
    expect(field?.placeholderKey).toBeUndefined();
    expect(draft().messages['f_text.description']).toBeUndefined();
    expect(draft().messages['f_text.placeholder']).toBeUndefined();
  });

  it('writes deprecated state through the UI retire-choice and retire-question controls', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Regional rate lookup' }));

    fireEvent.click(
      container.querySelector('[data-question-row="f_region"] .studio-row__label') as Element,
    );
    const retireChoice = container.querySelector<HTMLButtonElement>('[data-retire-option]');
    expect(retireChoice).not.toBeNull();
    const optionCode = retireChoice?.getAttribute('data-retire-option');
    fireEvent.click(retireChoice as HTMLButtonElement);

    const retiredOption = draft()
      .fields.find((field) => field.fieldId === 'f_region')
      ?.options?.find((opt) => String(opt.code) === optionCode);
    expect(retiredOption?.deprecated).toBe(true);
    expect(
      container
        .querySelector(`[data-option-code="${optionCode ?? ''}"]`)
        ?.getAttribute('data-option-deprecated'),
    ).toBe('true');

    const retireField = container.querySelector<HTMLButtonElement>(
      '[data-retire-field="f_region"]',
    );
    expect(retireField).not.toBeNull();
    fireEvent.click(retireField as HTMLButtonElement);

    const retiredField = draft().fields.find((field) => field.fieldId === 'f_region');
    expect(retiredField?.annotations?.['deprecated']).toBe(true);
    expect(container.querySelector('[data-field-deprecated="true"]')).not.toBeNull();
  });
});
