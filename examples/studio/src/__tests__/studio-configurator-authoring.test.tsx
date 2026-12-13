// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDocument, readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringOption, AuthoringRule } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { studioCopy } from '../copy.js';
import { canDeclareAvailability, rowArrayOf } from '../editor/commands.js';
import { suggestionTargetsOf } from '../studio/rule-context.js';
import { readSource } from '../studio/source.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * The configurator surface, authored in the rail.
 *
 * A choice's availability, the sentence that says why it cannot be kept and the alternatives a
 * person may accept are edited where the choice is: on the question's own row. A check's
 * alternatives are edited in the check's row, and only a check that states a verdict offers any.
 * Every case reads the document the store actually holds, through the source panel the Studio
 * writes from that same document, and compiles it, so a control that paints without writing fails
 * here.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Opens the four-language survey, whose scores are choices and whose comment is conditional. */
function openSurvey(): HTMLElement {
  const view = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
  return view.container;
}

/** Selects one question row and returns its rail. */
function selectRow(container: HTMLElement, fieldId: string): HTMLElement {
  const label = container.querySelector(`[data-question-row="${fieldId}"] .studio-row__label`);
  expect(label).not.toBeNull();
  fireEvent.click(label as Element);
  const rail = container.querySelector('[data-region="rail"]');
  expect(rail).not.toBeNull();
  return rail as HTMLElement;
}

/** Opens one pane of the rail's own tab strip. */
function openRailTab(rail: HTMLElement, name: string): void {
  fireEvent.mouseDown(within(rail).getByRole('tab', { name }));
}

/** The document the editor holds, read through the source panel that writes it. */
function draft(): AuthoringDocument {
  const read = readDocument(JSON.parse(sourceEditorText()));
  if (!read.ok) throw new Error(`the draft is not readable: ${read.refusal.code}`);
  return read.document;
}

/** One declared choice, by the field that declares it and its code. */
function optionOf(
  document: AuthoringDocument,
  fieldId: string,
  code: string | number,
): AuthoringOption | undefined {
  return document.fields
    .find((field) => field.fieldId === fieldId)
    ?.options?.find((option) => option.code === code);
}

/** One declared rule, by id. */
function ruleOf(document: AuthoringDocument, ruleId: string): AuthoringRule | undefined {
  return document.rules?.find((rule) => rule.ruleId === ruleId);
}

/** The reasons a document does not build, or none when it does. */
function buildProblems(documentIn: AuthoringDocument) {
  const built = buildDocument(documentIn);
  return built.ok ? [] : built.diagnostics;
}

/** Types into one labelled control and leaves it, which is what commits the row. */
function writeRow(scope: ParentNode, label: string, text: string): void {
  const control = within(scope as HTMLElement).getByLabelText(label) as HTMLInputElement;
  fireEvent.change(control, { target: { value: text } });
  fireEvent.blur(control);
}

/** The disclosure that holds one choice's availability. */
function availabilityOf(rail: HTMLElement, code: string | number): HTMLElement {
  const details = rail.querySelector<HTMLElement>(`[data-availability="${String(code)}"]`);
  if (details === null) throw new Error(`no availability editor for choice ${String(code)}`);
  return details;
}

/** Replaces the open draft with `next` through the Source panel, the door an import takes. */
async function importDraft(next: AuthoringDocument): Promise<void> {
  const sourceText = JSON.stringify(next);
  const read = readSource(sourceText, 'json');
  expect(read.ok ? [] : read.problems).toEqual([]);
  fireEvent.click(screen.getByRole('tab', { name: 'Source' }));
  await replaceSourceEditorText(sourceText);
  fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Questions' }));
}

/**
 * The survey's fifth score as an imported document states it: an availability whose reason names an
 * argument and whose replacement sentence states every declared language.
 *
 * The alternate is key-only, so the Source door is the one surface that writes it; the rail then
 * edits the same choice, which is where a restatement could drop what it does not show.
 */
function surveyWithWithheldAlternate(document: AuthoringDocument): AuthoringDocument {
  return {
    ...document,
    fields: document.fields.map((field) =>
      field.fieldId === 'f_score' && field.options !== undefined
        ? {
            ...field,
            options: field.options.map((option) =>
              option.code === 5
                ? {
                    ...option,
                    availableWhen: 'f_ease >= 4',
                    unavailableMessageKey: 'custom.unavailable',
                    unavailableParams: { ease: 'f_ease' },
                    unavailableWithheldMessageKey: 'custom.unavailable.withheld',
                  }
                : option,
            ),
          }
        : field,
    ),
    messages: {
      ...document.messages,
      'custom.unavailable': {
        en: 'Ease {ease} is too low.',
        es: 'La facilidad es baja.',
        pt: 'A facilidade é baixa.',
        fr: 'La facilité est trop basse.',
      },
      'custom.unavailable.withheld': {
        en: 'Ease is hidden.',
        es: 'La facilidad está oculta.',
        pt: 'A facilidade está oculta.',
        fr: 'La facilité est masquée.',
      },
    },
  };
}

describe('a choice’s availability', () => {
  it('writes the condition, the reason and an alternative onto the choice', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    const five = availabilityOf(rail, 5);

    writeRow(five, 'Picked only when', 'f_ease >= 4');
    expect(optionOf(draft(), 'f_score', 5)?.availableWhen).toBe('f_ease >= 4');

    writeRow(five, 'Why it cannot be picked', 'Only a very easy survey can score five.');
    const scored = optionOf(draft(), 'f_score', 5);
    const reasonKey = String(scored?.unavailableMessageKey);
    expect(draft().messages[reasonKey]?.['en']).toBe('Only a very easy survey can score five.');

    fireEvent.click(within(five).getByRole('button', { name: 'Add an alternative' }));
    const alternative = five.querySelector<HTMLElement>('fieldset[data-suggestion]');
    expect(alternative).not.toBeNull();
    // A fresh write names the first answer the form offers, which is the first choice list.
    expect(optionOf(draft(), 'f_score', 5)?.suggests?.[0]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_ease' }, value: '1' },
    ]);

    writeRow(alternative as HTMLElement, 'Name', 'Score the survey as easy');
    writeRow(alternative as HTMLElement, 'Value', '4');
    fireEvent.change(within(alternative as HTMLElement).getByLabelText('Answer'), {
      target: { value: 'f_score' },
    });

    const suggests = optionOf(draft(), 'f_score', 5)?.suggests ?? [];
    expect(suggests).toHaveLength(1);
    expect(suggests[0]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_score' }, value: '4' },
    ]);
    const labelKey = String(suggests[0]?.labelKey);
    expect(draft().messages[labelKey]?.['en']).toBe('Score the survey as easy');

    // The journey ends where a person reads it: the only thing the compile still asks for is the
    // translation of the two sentences just written, in the languages this form declares.
    const problems = buildProblems(draft());
    expect(problems.map((problem) => problem.code)).toEqual(problems.map(() => 'MESSAGE_LOCALE'));
    expect(problems.map((problem) => problem.messageKey)).toEqual(
      expect.arrayContaining([reasonKey, labelKey]),
    );
  });

  it('does not collect a reason before the choice has a condition', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    const five = availabilityOf(rail, 5);
    const reason = within(five).getByLabelText('Why it cannot be picked');

    // Without a condition the store can only clear availability, which would silently discard the
    // sentence. The row therefore states that it is not editable yet.
    expect(reason.hasAttribute('readonly')).toBe(true);
    expect((reason as HTMLInputElement).value).toBe('');
    expect(optionOf(draft(), 'f_score', 5)?.unavailableMessageKey).toBeUndefined();
  });

  it('keeps the preview mounted when an empty condition is cleared again', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    const five = availabilityOf(rail, 5);

    // Whitespace is an empty condition. The store keeps the same snapshot, so the live preview
    // keeps the session its form opened over.
    writeRow(five, 'Picked only when', '   ');
    expect(optionOf(draft(), 'f_score', 5)?.availableWhen).toBeUndefined();
    expect(container.querySelector('[data-preview-binding="f_score"]')).not.toBeNull();
  });

  it('keeps the preview mounted when condition whitespace leaves the bytes unchanged', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    const five = availabilityOf(rail, 5);
    writeRow(five, 'Picked only when', 'f_ease >= 4');

    writeRow(five, 'Picked only when', '  f_ease >= 4  ');

    expect(optionOf(draft(), 'f_score', 5)?.availableWhen).toBe('f_ease >= 4');
    expect(container.querySelector('[data-preview-binding="f_score"]')).not.toBeNull();
  });

  it('carries imported message keys, translations and reason arguments through a rail edit', async () => {
    const container = openSurvey();
    const initial = draft();
    const imported: AuthoringDocument = {
      ...initial,
      fields: initial.fields.map((field) =>
        field.fieldId === 'f_score' && field.options !== undefined
          ? {
              ...field,
              options: field.options.map((option) =>
                option.code === 5
                  ? {
                      ...option,
                      availableWhen: 'f_ease >= 4',
                      unavailableMessageKey: 'custom.unavailable',
                      unavailableParams: { score: 'f_score' },
                      suggests: [
                        {
                          labelKey: 'custom.alternative',
                          operations: [{ kind: 'value', ref: { fieldId: 'f_score' }, value: '4' }],
                        },
                      ],
                    }
                  : option,
              ),
            }
          : field,
      ),
      messages: {
        ...initial.messages,
        'custom.unavailable': { en: 'Keep a lower score than {score}.', es: 'Puntuación menor.' },
        'custom.alternative': { en: 'Use four', es: 'Usa cuatro' },
      },
    };
    fireEvent.click(screen.getByRole('tab', { name: 'Source' }));
    await replaceSourceEditorText(JSON.stringify(imported));
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Questions' }));

    const rail = selectRow(container, 'f_score');
    writeRow(availabilityOf(rail, 5), 'Picked only when', 'f_ease >= 5');

    const option = optionOf(draft(), 'f_score', 5);
    expect(option?.unavailableMessageKey).toBe('custom.unavailable');
    expect(option?.unavailableParams).toEqual({ score: 'f_score' });
    expect(option?.suggests?.[0]?.labelKey).toBe('custom.alternative');
    expect(draft().messages['custom.unavailable']?.['es']).toBe('Puntuación menor.');
    expect(draft().messages['custom.alternative']?.['es']).toBe('Usa cuatro');
  });

  it('keeps an imported withheld alternate and its translations through a rail edit', async () => {
    const container = openSurvey();
    await importDraft(surveyWithWithheldAlternate(draft()));

    const rail = selectRow(container, 'f_score');
    writeRow(availabilityOf(rail, 5), 'Picked only when', 'f_ease >= 5');
    expect(optionOf(draft(), 'f_score', 5)?.unavailableWithheldMessageKey).toBe(
      'custom.unavailable.withheld',
    );

    writeRow(
      availabilityOf(rail, 5),
      'Why it cannot be picked',
      'Only an easy survey can score five.',
    );
    const option = optionOf(draft(), 'f_score', 5);
    expect(option?.unavailableMessageKey).toBe('custom.unavailable');
    expect(option?.unavailableWithheldMessageKey).toBe('custom.unavailable.withheld');
    expect(draft().messages['custom.unavailable.withheld']).toEqual({
      en: 'Ease is hidden.',
      es: 'La facilidad está oculta.',
      pt: 'A facilidade está oculta.',
      fr: 'La facilité est masquée.',
    });
    // The reason now says something else, and the compile still finds a document it can build.
    expect(buildProblems(draft())).toEqual([]);
  });

  it('clears an alternate with the unavailable sentence it replaces', async () => {
    const container = openSurvey();
    await importDraft(surveyWithWithheldAlternate(draft()));

    // The store refuses an alternate whose reason and arguments are gone, so clearing the sentence
    // clears the alternate and its catalogue entry rather than sending a command that is refused.
    const rail = selectRow(container, 'f_score');
    writeRow(availabilityOf(rail, 5), 'Why it cannot be picked', '');

    const option = optionOf(draft(), 'f_score', 5);
    expect(option?.unavailableMessageKey).toBeUndefined();
    expect(option?.unavailableWithheldMessageKey).toBeUndefined();
    expect(draft().messages['custom.unavailable.withheld']).toBeUndefined();
    expect(buildProblems(draft())).toEqual([]);
  });

  it('writes the reason in the form’s main language while another language is shown', () => {
    const container = openSurvey();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    const rail = selectRow(container, 'f_score');
    const es = studioCopy('es').rail;

    writeRow(availabilityOf(rail, 4), es.pickedOnlyWhen, 'f_ease >= 3');
    writeRow(availabilityOf(rail, 4), es.whyUnavailable, 'Not for a difficult survey.');

    const option = optionOf(draft(), 'f_score', 4);
    const entry = draft().messages[String(option?.unavailableMessageKey)];
    expect(entry?.['en']).toBe('Not for a difficult survey.');
    expect(entry?.['es']).toBeUndefined();
  });
});

/** One declaration per place an option-bearing field can sit, with a nested table to place one. */
const places: AuthoringDocument = {
  schemaId: 'availability_places',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_answer',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.f_answer',
      options: [{ code: 'a', labelKey: 'option.f_answer.a' }],
    },
    {
      fieldId: 'f_answers',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'string' },
      labelKey: 'field.f_answers',
      options: [{ code: 'a', labelKey: 'option.f_answers.a' }],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      labelKey: 'field.f_rows',
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text', labelKey: 'field.f_key' },
        {
          fieldId: 'f_row_choice',
          primitive: 'string',
          control: 'select',
          labelKey: 'field.f_row_choice',
          options: [{ code: 'a', labelKey: 'option.f_row_choice.a' }],
        },
        {
          fieldId: 'f_inner_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
          labelKey: 'field.f_inner_rows',
          fields: [
            {
              fieldId: 'f_inner_key',
              primitive: 'string',
              control: 'text',
              labelKey: 'field.f_inner_key',
            },
            {
              fieldId: 'f_inner_choice',
              primitive: 'string',
              control: 'select',
              labelKey: 'field.f_inner_choice',
              options: [{ code: 'a', labelKey: 'option.f_inner_choice.a' }],
            },
          ],
        },
      ],
    },
  ],
  layout: [
    { kind: 'field', fieldId: 'f_answer' },
    { kind: 'field', fieldId: 'f_answers' },
    { kind: 'field', fieldId: 'f_rows' },
  ],
  messages: {},
};

describe('where a choice can state its availability', () => {
  it.each([
    ['a question the record holds once', 'f_answer', true],
    ['a list the record holds once', 'f_answers', true],
    ['a member of one table row', 'f_row_choice', true],
    ['an answer of a table inside a table row', 'f_inner_choice', false],
    ['a list inside a table row', 'f_inner_rows', false],
    ['a declaration that is not there', 'f_gone', false],
  ] as const)('%s %s', (_label, fieldId, expected) => {
    // An availability answer belongs to one binding: a field, plus at most one row key.
    expect(canDeclareAvailability(places, fieldId)).toBe(expected);
  });
});

describe('the row an option belongs to', () => {
  it('names the nearest array so an alternative can write the current row', () => {
    expect(rowArrayOf(places, 'f_answer')).toBeUndefined();
    expect(rowArrayOf(places, 'f_row_choice')).toBe('f_rows');
    expect(rowArrayOf(places, 'f_inner_choice')).toBe('f_inner_rows');
  });
});

describe('the answers a write may name', () => {
  /** One table keyed by a whole number, one by text, and one answer a rule produces. */
  const targets: AuthoringDocument = {
    ...places,
    fields: [
      ...places.fields,
      {
        fieldId: 'f_signed',
        primitive: 'string',
        control: 'text',
        labelKey: 'field.f_signed',
      },
      {
        fieldId: 'f_signature',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_answer'],
        labelKey: 'field.f_signature',
      },
      {
        fieldId: 'f_numbered_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_point' },
        labelKey: 'field.f_numbered_rows',
        fields: [
          {
            fieldId: 'f_point',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'field.f_point',
          },
          {
            fieldId: 'f_point_note',
            primitive: 'string',
            control: 'text',
            labelKey: 'field.f_point_note',
          },
        ],
      },
      {
        fieldId: 'f_photos',
        primitive: 'array',
        control: 'media_capture',
        items: { primitive: 'media_ref' },
        labelKey: 'field.f_photos',
      },
      {
        fieldId: 'f_assigned_photos',
        primitive: 'array',
        control: 'media_capture',
        items: { primitive: 'media_ref' },
        rowKey: { mode: 'assigned' },
        labelKey: 'field.f_assigned_photos',
      },
      {
        fieldId: 'f_decimal_rows',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'decimal' },
        labelKey: 'field.f_decimal_rows',
        options: [{ code: 1, labelKey: 'option.f_decimal_rows.one' }],
      },
      {
        fieldId: 'f_date_rows',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'date' },
        labelKey: 'field.f_date_rows',
        options: [{ code: '2026-01-01', labelKey: 'option.f_date_rows.start' }],
      },
      {
        fieldId: 'f_profile',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_nickname',
            primitive: 'string',
            control: 'text',
            labelKey: 'field.f_nickname',
          },
          {
            fieldId: 'f_contact',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_opt_in',
                primitive: 'boolean',
                control: 'checkbox',
                labelKey: 'field.f_opt_in',
              },
            ],
          },
          {
            fieldId: 'f_saved_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_saved_key' },
            labelKey: 'field.f_saved_rows',
            fields: [
              {
                fieldId: 'f_saved_key',
                primitive: 'integer',
                control: 'integer',
                labelKey: 'field.f_saved_key',
              },
              {
                fieldId: 'f_saved_note',
                primitive: 'string',
                control: 'text',
                labelKey: 'field.f_saved_note',
              },
            ],
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_signed',
        evaluateOn: 'client',
        expr: '"computed"',
      },
    ],
    messages: {},
  };

  it('offers exactly the record and row answers a write can address', () => {
    const offered = suggestionTargetsOf(targets, 'en').map((target) => target.fieldId);
    expect(offered).toEqual([
      'f_answer',
      'f_answers',
      'f_answers',
      'f_rows',
      'f_key',
      'f_row_choice',
      'f_inner_rows',
      'f_numbered_rows',
      'f_point',
      'f_point_note',
      'f_photos',
      'f_assigned_photos',
      'f_decimal_rows',
      'f_decimal_rows',
      'f_date_rows',
      'f_date_rows',
      'f_profile',
      'f_nickname',
      'f_contact',
      'f_opt_in',
      'f_saved_rows',
      'f_saved_key',
      'f_saved_note',
    ]);
    // Containers are writable values too: a whole list or record can be replaced, and a scalar
    // list's current element is a binding of its own. Only computed answers and signatures are
    // absent. Natural keys stay available for a valid value write.
    expect(offered).not.toContain('f_signed');
    expect(offered).not.toContain('f_signature');
    expect(offered).not.toContain('f_inner_choice');
  });

  it('offers value-identified elements only where their values can address a row', () => {
    const photos = suggestionTargetsOf(targets, 'en', 'f_photos').filter(
      (target) => target.fieldId === 'f_photos',
    );
    expect(photos).toHaveLength(1);
    expect(photos[0]?.address).toEqual({ kind: 'whole' });

    const assigned = suggestionTargetsOf(targets, 'en', 'f_assigned_photos').find(
      (target) => target.targetId === 'f_assigned_photos[]',
    );
    expect(assigned?.address).toMatchObject({
      kind: 'arrayElement',
      allowsCurrentRow: true,
      allowsLiteralRowKey: false,
      rowIdentity: false,
    });
    const decimal = suggestionTargetsOf(targets, 'en').find(
      (target) => target.targetId === 'f_decimal_rows[]',
    );
    expect(decimal?.address).toMatchObject({ kind: 'arrayElement', numericRowKey: true });
    const date = suggestionTargetsOf(targets, 'en').find(
      (target) => target.targetId === 'f_date_rows[]',
    );
    expect(date?.address).toMatchObject({
      kind: 'arrayElement',
      numericRowKey: false,
      rowIdentity: true,
    });
    expect(date?.defaultExpression).toBe('"2026-01-01"');
  });

  it('keeps the enclosing row and its key type through records', () => {
    const saved = suggestionTargetsOf(targets, 'en').find(
      (target) => target.fieldId === 'f_saved_note',
    );
    expect(saved?.address).toMatchObject({
      kind: 'row',
      container: { fieldId: 'f_saved_rows' },
      numericRowKey: true,
    });
  });

  it('states a row key as the type its table declares', () => {
    const rows = suggestionTargetsOf(targets, 'en').find(
      (target) => target.fieldId === 'f_point_note',
    );
    // The integer 7 and the text "7" are different row keys, so the descriptor carries the type
    // the author's typing has to be read as.
    expect(rows?.address).toMatchObject({ kind: 'row', numericRowKey: true });
    expect(rows?.defaultExpression).toBe('null');
    const naturalKey = suggestionTargetsOf(targets, 'en').find(
      (target) => target.fieldId === 'f_point',
    );
    expect(naturalKey?.defaultExpression).toBe('1');
    const choice = suggestionTargetsOf(targets, 'en').find(
      (target) => target.fieldId === 'f_answer',
    );
    expect(choice?.address).toEqual({ kind: 'whole' });
    expect(choice?.defaultExpression).toBe('"a"');
  });
});

describe('the availability editor as software', () => {
  /** Whether one control's accessible name comes from a label, a title or an aria-label. */
  function isNamed(control: Element): boolean {
    if (control.getAttribute('aria-label') !== null) return true;
    if (control.getAttribute('title') !== null) return true;
    if (control.tagName === 'SUMMARY' || control.tagName === 'BUTTON') {
      return (control.textContent ?? '').trim() !== '';
    }
    const id = control.getAttribute('id');
    return id !== null && control.ownerDocument.querySelector(`label[for="${id}"]`) !== null;
  }

  it('names every control and keeps the disclosure in the keyboard’s reach', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    const five = availabilityOf(rail, 5);
    writeRow(five, 'Picked only when', 'f_ease >= 4');
    fireEvent.click(within(five).getByRole('button', { name: 'Add an alternative' }));

    const controls = [...five.querySelectorAll('button, input, select, summary')];
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(isNamed(control), `${control.tagName} ${control.outerHTML.slice(0, 80)}`).toBe(true);
    }
    // A closed disclosure is opened from the keyboard, so it has to be a real tab stop.
    const summary = five.querySelector('summary') as HTMLElement;
    summary.focus();
    expect(globalThis.document.activeElement).toBe(summary);
    expect(summary.textContent).toBe('5 of 5');
  });
});

describe('a check’s alternatives', () => {
  it('names a check by the sentence a person reads, including in its remove control', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    openRailTab(rail, 'Checks');

    const check = rail.querySelector<HTMLElement>('[data-rail-check="r_score_in_range"]');
    expect(check).not.toBeNull();
    if (check === null) throw new Error('the score check is not in the rail');
    const sentence = 'The score must be between one and five.';
    expect(check.textContent).toContain(sentence);
    // `validate` is the engine's name for the check, not the administrator's.
    expect(check.textContent).not.toContain('validate');
    const remove = within(check).getByRole('button', { name: `Remove the check: ${sentence}` });
    expect(remove.getAttribute('aria-label')).toBe(`Remove the check: ${sentence}`);
  });

  it('writes an alternative onto a check that states a verdict', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    openRailTab(rail, 'Checks');

    const check = rail.querySelector<HTMLElement>('[data-rail-check="r_score_in_range"]');
    expect(check).not.toBeNull();
    const disclosure = check?.querySelector<HTMLElement>('details');
    expect(disclosure).not.toBeNull();
    fireEvent.click(
      within(disclosure as HTMLElement).getByRole('button', { name: 'Add an alternative' }),
    );

    const alternative = (disclosure as HTMLElement).querySelector<HTMLElement>(
      'fieldset[data-suggestion]',
    );
    writeRow(alternative as HTMLElement, 'Name', 'Use the middle of the scale');
    writeRow(alternative as HTMLElement, 'Value', '3');

    const suggests = ruleOf(draft(), 'r_score_in_range')?.suggests ?? [];
    expect(suggests).toHaveLength(1);
    expect(suggests[0]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_ease' }, value: '3' },
    ]);
    const labelKey = String(suggests[0]?.labelKey);
    expect(draft().messages[labelKey]?.['en']).toBe('Use the middle of the scale');
    const problems = buildProblems(draft());
    expect(problems.map((problem) => problem.code)).toEqual(problems.map(() => 'MESSAGE_LOCALE'));
    expect(problems.map((problem) => problem.messageKey)).toEqual([labelKey]);
  });

  it('edits a validate check across the whole form from the rail', async () => {
    const container = openSurvey();
    const initial = draft();
    const imported: AuthoringDocument = {
      ...initial,
      rules: [
        ...(initial.rules ?? []),
        {
          ruleId: 'r_whole_form',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_whole_form',
          expr: 'f_ease >= f_score',
          suggests: [
            {
              labelKey: 'rule.r_whole_form.suggestion.easier',
              operations: [{ kind: 'value', ref: { fieldId: 'f_ease' }, value: '5' }],
            },
          ],
        },
      ],
      messages: {
        ...initial.messages,
        'rule.r_whole_form': {
          en: 'Ease must cover the score.',
          es: 'La facilidad debe cubrir la puntuación.',
          pt: 'A facilidade deve cobrir a pontuação.',
          fr: 'La facilité doit couvrir le score.',
        },
        'rule.r_whole_form.suggestion.easier': {
          en: 'Make it easier',
          es: 'Hazlo más fácil',
          pt: 'Torne mais fácil',
          fr: 'Rendre plus facile',
        },
      },
    };
    const sourceText = JSON.stringify(imported);
    const read = readSource(sourceText, 'json');
    expect(read.ok ? [] : read.problems).toEqual([]);
    await importDraft(imported);

    const rail = selectRow(container, 'f_score');
    openRailTab(rail, 'Checks');
    const check = rail.querySelector<HTMLElement>('[data-rail-check="r_whole_form"]');
    expect(check).not.toBeNull();
    writeRow(check as HTMLElement, 'Name', 'Choose the easiest survey');

    expect(ruleOf(draft(), 'r_whole_form')?.suggests).toHaveLength(1);
    const labelKey = String(ruleOf(draft(), 'r_whole_form')?.suggests?.[0]?.labelKey);
    expect(draft().messages[labelKey]?.['en']).toBe('Choose the easiest survey');
  });

  it('keeps an alternative’s unwritten label key when the condition is edited', async () => {
    const container = openSurvey();
    const initial = draft();
    const labelKey = 'option.f_score.p5.suggestion.easier';
    const imported: AuthoringDocument = {
      ...initial,
      fields: initial.fields.map((field) =>
        field.fieldId !== 'f_score' || field.options === undefined
          ? field
          : {
              ...field,
              options: field.options.map((option) =>
                option.code === 5
                  ? {
                      ...option,
                      availableWhen: 'f_ease >= 4',
                      suggests: [
                        {
                          labelKey,
                          operations: [{ kind: 'value', ref: { fieldId: 'f_ease' }, value: '4' }],
                        },
                      ],
                    }
                  : option,
              ),
            },
      ),
      // A translator has written the alternative in Spanish; the English slot is still open.
      messages: { ...initial.messages, [labelKey]: { es: 'Puntúa la encuesta como fácil.' } },
    };
    await importDraft(imported);

    const rail = selectRow(container, 'f_score');
    writeRow(availabilityOf(rail, 5), 'Picked only when', 'f_ease >= 3');

    const option = optionOf(draft(), 'f_score', 5);
    expect(option?.availableWhen).toBe('f_ease >= 3');
    // Editing the condition does not touch the sentence, so the label keeps its slot and its one
    // language instead of filing the key itself as English prose.
    expect(option?.suggests?.[0]?.labelKey).toBe(labelKey);
    expect(draft().messages[labelKey]).toEqual({ es: 'Puntúa la encuesta como fácil.' });
  });

  it('offers no alternatives on a check that decides a branch instead', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_comment');
    openRailTab(rail, 'Checks');

    const branching = rail.querySelector('[data-rail-check="r_comment_when_low"]');
    expect(branching).not.toBeNull();
    expect(branching?.querySelector('details')).toBeNull();
    expect(branching?.textContent).not.toContain('Alternatives');
  });
});

describe('a refused edit', () => {
  it('states the refusal and keeps the words the form holds', () => {
    const container = openSurvey();
    const rail = selectRow(container, 'f_score');
    const five = availabilityOf(rail, 5);
    // An alternative answers a condition, so the rail collects the condition before the list.
    expect(within(five).queryByRole('button', { name: 'Add an alternative' })).toBeNull();
    writeRow(five, 'Picked only when', 'f_ease >= 4');
    fireEvent.click(within(five).getByRole('button', { name: 'Add an alternative' }));
    const alternative = five.querySelector<HTMLElement>('fieldset[data-suggestion]');
    const name = within(alternative as HTMLElement).getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('Alternative 1');

    // A name is the sentence a person reads, so the store refuses an empty one.
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.blur(name);

    const notice = container.querySelector<HTMLElement>('[data-refusal="draft"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain('label');
    expect(notice?.textContent).toContain('How to fix it');
    expect(notice?.textContent).toContain('not empty');
    // The row shows the words the document still holds rather than the refused text.
    expect(
      (within(alternative as HTMLElement).getByLabelText('Name') as HTMLInputElement).value,
    ).toBe('Alternative 1');
    const labelKey = String(optionOf(draft(), 'f_score', 5)?.suggests?.[0]?.labelKey);
    expect(draft().messages[labelKey]?.['en']).toBe('Alternative 1');
  });
});

describe('preview option availability and guided alternatives', () => {
  it('disables unavailable options with their reason and applies a guided suggestion live', async () => {
    const container = openSurvey();
    const initial = draft();
    const imported: AuthoringDocument = {
      ...initial,
      fields: initial.fields.map((field) =>
        field.fieldId !== 'f_score' || field.options === undefined
          ? field
          : {
              ...field,
              options: field.options.map((option) =>
                option.code === 5
                  ? {
                      ...option,
                      availableWhen: 'f_ease >= 4',
                      unavailableMessageKey: 'option.f_score.p5.unavailable',
                    }
                  : option,
              ),
            },
      ),
      rules: [
        ...(initial.rules ?? []),
        {
          ruleId: 'r_ease_for_top_score',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_ease_for_top_score',
          expr: 'f_score != 5 || f_ease >= 4',
          suggests: [
            {
              labelKey: 'rule.r_ease_for_top_score.suggestion.raise_ease',
              operations: [{ kind: 'value', ref: { fieldId: 'f_ease' }, value: '4' }],
            },
          ],
        },
      ],
      messages: {
        ...initial.messages,
        'option.f_score.p5.unavailable': {
          en: 'Needs an ease rating of 4 or higher.',
          es: 'Necesita una facilidad de 4 o más.',
          pt: 'Precisa de facilidade 4 ou superior.',
          fr: 'Nécessite une facilité de 4 ou plus.',
        },
        'rule.r_ease_for_top_score': {
          en: 'A top score requires ease of at least 4.',
          es: 'Una nota máxima requiere facilidad de al menos 4.',
          pt: 'A pontuação máxima exige facilidade de pelo menos 4.',
          fr: 'La note maximale exige une facilité d’au moins 4.',
        },
        'rule.r_ease_for_top_score.suggestion.raise_ease': {
          en: 'Set ease to 4',
          es: 'Fijar facilidad en 4',
          pt: 'Definir facilidade para 4',
          fr: 'Définir la facilité sur 4',
        },
      },
    };
    await importDraft(imported);

    const previewTab = [...container.querySelectorAll('.studio-tabs .ui-tab')].find(
      (tab) => tab.textContent?.trim() === 'Preview',
    );
    expect(previewTab).toBeDefined();
    fireEvent.mouseDown(previewTab as Element, { button: 0 });

    const preview = container.querySelector<HTMLElement>('[data-studio-preview="live"]');
    expect(preview).not.toBeNull();
    const scoreControl = preview?.querySelector<HTMLSelectElement>(
      '[data-preview-binding="f_score"] select',
    );
    const easeControl = preview?.querySelector<HTMLSelectElement>(
      '[data-preview-binding="f_ease"] select',
    );
    expect(scoreControl).not.toBeNull();
    expect(easeControl).not.toBeNull();

    // Select ease=2 so option 5 becomes unavailable and disabled with its localized reason.
    fireEvent.change(easeControl as HTMLSelectElement, { target: { value: '2' } });
    const optionFive = [...(scoreControl?.options ?? [])].find((opt) => opt.value === '5');
    expect(optionFive?.disabled).toBe(true);
    expect(optionFive?.textContent).toContain('Needs an ease rating of 4 or higher.');
    expect(preview?.querySelector('[data-unavailable-option="5"]')?.textContent).toContain(
      'Needs an ease rating of 4 or higher.',
    );

    // Picking score=5 while ease=2 triggers the suggestion-bearing rule blocker; clicking the
    // guided fix applies the proposal live, clears the unavailability and blocker, moves focus to
    // the preview status rather than document.body, and persists across a document edit remount.
    fireEvent.change(scoreControl as HTMLSelectElement, { target: { value: '5' } });
    const suggestionButton = preview?.querySelector<HTMLButtonElement>(
      '[data-preview-suggestion="rule.r_ease_for_top_score.suggestion.raise_ease"]',
    );
    expect(suggestionButton).not.toBeNull();
    expect(suggestionButton?.textContent).toBe('Apply Set ease to 4');
    suggestionButton?.focus();
    fireEvent.click(suggestionButton as HTMLButtonElement);

    expect(easeControl?.value).toBe('4');
    expect(preview?.querySelector('[data-unavailable-option="5"]')).toBeNull();
    expect(preview?.querySelector('[data-preview-suggestions]')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.getAttribute('data-preview-ready')).not.toBeNull();

    // Re-key StudioPreview by editing the document (adding a question changes documentHash),
    // then return to Preview and assert the applied guided-suggestion value survived remount.
    const questionsTab = [...container.querySelectorAll('.studio-tabs .ui-tab')].find(
      (tab) => tab.textContent?.trim() === 'Questions',
    );
    fireEvent.mouseDown(questionsTab as Element, { button: 0 });
    fireEvent.click(container.querySelector('[data-tray-item="short_text"]') as Element);
    fireEvent.mouseDown(previewTab as Element, { button: 0 });

    const remountedEase = container.querySelector<HTMLSelectElement>(
      '[data-studio-preview="live"] [data-preview-binding="f_ease"] select',
    );
    expect(remountedEase?.value).toBe('4');
  });

  it('surfaces refused guided fixes, explains read-only suggestions, and distinguishes undetermined options', async () => {
    const container = openSurvey();
    const initial = draft();
    const imported: AuthoringDocument = {
      ...initial,
      fields: initial.fields.map((field) =>
        field.fieldId !== 'f_score' || field.options === undefined
          ? field
          : {
              ...field,
              options: field.options.map((option) =>
                option.code === 5 ? { ...option, availableWhen: 'f_ease >= 4' } : option,
              ),
            },
      ),
      rules: [
        ...(initial.rules ?? []),
        {
          ruleId: 'r_lock_ease',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_ease',
          evaluateOn: 'client',
          expr: 'empty(f_score) || f_score != 5',
        },
        {
          ruleId: 'r_ease_for_top_score',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_ease_for_top_score',
          expr: 'f_score != 5 || f_ease >= 4',
          suggests: [
            {
              labelKey: 'rule.r_ease_for_top_score.suggestion.raise_ease',
              operations: [{ kind: 'value', ref: { fieldId: 'f_ease' }, value: '4' }],
            },
          ],
        },
      ],
      messages: {
        ...initial.messages,
        'rule.r_ease_for_top_score': {
          en: 'A top score requires ease of at least 4.',
          es: 'Una nota máxima requiere facilidad de al menos 4.',
          pt: 'A pontuação máxima exige facilidade de pelo menos 4.',
          fr: 'La note maximale exige une facilité d’au moins 4.',
        },
        'rule.r_ease_for_top_score.suggestion.raise_ease': {
          en: 'Set ease to 4',
          es: 'Fijar facilidad en 4',
          pt: 'Definir facilidade para 4',
          fr: 'Définir la facilité sur 4',
        },
      },
    };
    await importDraft(imported);

    const previewTab = [...container.querySelectorAll('.studio-tabs .ui-tab')].find(
      (tab) => tab.textContent?.trim() === 'Preview',
    );
    fireEvent.mouseDown(previewTab as Element, { button: 0 });

    const preview = container.querySelector<HTMLElement>('[data-studio-preview="live"]');
    const scoreControl = preview?.querySelector<HTMLSelectElement>(
      '[data-preview-binding="f_score"] select',
    );
    const easeControl = preview?.querySelector<HTMLSelectElement>(
      '[data-preview-binding="f_ease"] select',
    );

    // Before ease is answered, f_ease >= 4 is undetermined (cause: unknown), not unavailable.
    const undeterminedItem = preview?.querySelector('[data-unavailable-option="5"]');
    expect(undeterminedItem?.getAttribute('data-option-state')).toBe('undetermined');
    expect(undeterminedItem?.getAttribute('data-option-cause')).toBe('unknown');
    expect(undeterminedItem?.textContent).toContain('Availability could not be determined.');

    // With ease=2 and no custom unavailableMessageKey, fallback text is label-free ("Unavailable").
    fireEvent.change(easeControl as HTMLSelectElement, { target: { value: '2' } });
    const unavailableItem = preview?.querySelector('[data-unavailable-option="5"]');
    expect(unavailableItem?.getAttribute('data-option-state')).toBe('unavailable');
    expect(unavailableItem?.textContent).toContain('Unavailable');
    expect(unavailableItem?.textContent).not.toContain('5 is unavailable');

    // Picking score=5 disables f_ease via r_lock_ease, so applying the guided fix is refused and announced.
    fireEvent.change(scoreControl as HTMLSelectElement, { target: { value: '5' } });
    const suggestionButton = preview?.querySelector<HTMLButtonElement>(
      '[data-preview-suggestion="rule.r_ease_for_top_score.suggestion.raise_ease"]',
    );
    expect(suggestionButton).not.toBeNull();
    fireEvent.click(suggestionButton as HTMLButtonElement);
    const refusal = preview?.querySelector('[data-preview-suggestion-refusal]');
    expect(refusal).not.toBeNull();
    expect(refusal?.textContent?.trim()).not.toBe('');

    // A refusal belongs to the reading it was raised in, so the language change starts the summary
    // over: the guided fix stays listed and enabled, and no stale refusal sentence survives it.
    const languages = screen.getByRole('navigation', { name: 'Language' });
    fireEvent.click(within(languages).getByRole('button', { name: 'es' }));
    const es = studioCopy('es');
    expect(container.querySelector('[data-preview-suggestion-refusal]')).toBeNull();
    const switchedButton = container.querySelector<HTMLButtonElement>(
      '[data-preview-suggestion="rule.r_ease_for_top_score.suggestion.raise_ease"]',
    );
    expect(switchedButton?.disabled).toBe(false);

    // Switching to Read only disables the guided fix and explains why visibly and via aria-describedby.
    const principalPicker = screen.getByLabelText(es.preview.principal) as HTMLSelectElement;
    fireEvent.change(principalPicker, { target: { value: 'read_only' } });
    const readOnlyButton = container.querySelector<HTMLButtonElement>(
      '[data-preview-suggestion="rule.r_ease_for_top_score.suggestion.raise_ease"]',
    );
    expect(readOnlyButton?.disabled).toBe(true);
    const reasonId = readOnlyButton?.getAttribute('aria-describedby');
    expect(reasonId).toBeTruthy();
    expect(container.querySelector(`#${reasonId ?? ''}`)?.textContent).toContain(
      es.preview.suggestionReadOnly,
    );
  });

  it('disambiguates per-row guided suggestions by row identity and applies only the chosen row', async () => {
    const container = openSurvey();
    const rowDoc: AuthoringDocument = {
      schemaId: 'row_suggestions_preview',
      schemaVersion: 1,
      exprVersion: 1,
      defaultLocale: 'en',
      locales: ['en'],
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          labelKey: 'field.f_items',
          rowKey: { mode: 'natural', fieldId: 'f_sku' },
          fields: [
            { fieldId: 'f_sku', primitive: 'string', control: 'text', labelKey: 'field.f_sku' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer', labelKey: 'field.f_qty' },
          ],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_items' }],
      rules: [
        {
          ruleId: 'r_row_min_qty',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_items',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_row_min_qty',
          expr: '$it.f_qty >= 5',
          suggests: [
            {
              labelKey: 'rule.r_row_min_qty.suggestion.raise_qty',
              operations: [
                { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'current' }, value: '5' },
              ],
            },
          ],
        },
      ],
      messages: {
        'field.f_items': { en: 'Items' },
        'field.f_sku': { en: 'SKU' },
        'field.f_qty': { en: 'Quantity' },
        'rule.r_row_min_qty': { en: 'Quantity must be at least 5.' },
        'rule.r_row_min_qty.suggestion.raise_qty': { en: 'Set quantity to 5' },
      },
    };
    await importDraft(rowDoc);

    const previewTab = [...container.querySelectorAll('.studio-tabs .ui-tab')].find(
      (tab) => tab.textContent?.trim() === 'Preview',
    );
    fireEvent.mouseDown(previewTab as Element, { button: 0 });

    const preview = container.querySelector<HTMLElement>('[data-studio-preview="live"]');
    const addRowButton = within(preview as HTMLElement).getByRole('button', { name: 'Add row' });
    fireEvent.click(addRowButton);
    fireEvent.click(addRowButton);

    const qtyInputs = preview?.querySelectorAll<HTMLInputElement>(
      '[data-preview-binding="f_qty"] input',
    );
    expect(qtyInputs).toHaveLength(2);

    fireEvent.change(qtyInputs?.[0] as HTMLInputElement, { target: { value: '1' } });
    fireEvent.blur(qtyInputs?.[0] as HTMLInputElement);
    fireEvent.change(qtyInputs?.[1] as HTMLInputElement, { target: { value: '2' } });
    fireEvent.blur(qtyInputs?.[1] as HTMLInputElement);

    const firstRowFix = preview?.querySelector<HTMLButtonElement>(
      '[data-preview-suggestion="rule.r_row_min_qty.suggestion.raise_qty@row_1"]',
    );
    const secondRowFix = preview?.querySelector<HTMLButtonElement>(
      '[data-preview-suggestion="rule.r_row_min_qty.suggestion.raise_qty@row_2"]',
    );
    expect(firstRowFix).not.toBeNull();
    expect(secondRowFix).not.toBeNull();
    expect(firstRowFix?.textContent).toBe('Apply Set quantity to 5 (row row_1)');
    expect(secondRowFix?.textContent).toBe('Apply Set quantity to 5 (row row_2)');

    // Clicking row 2's fix updates row 2 only, leaving row 1's value and suggestion intact.
    fireEvent.click(secondRowFix as HTMLButtonElement);
    const updatedQtyInputs = preview?.querySelectorAll<HTMLInputElement>(
      '[data-preview-binding="f_qty"] input',
    );
    expect(updatedQtyInputs?.[0]?.value).toBe('1');
    expect(updatedQtyInputs?.[1]?.value).toBe('5');
    expect(
      preview?.querySelector(
        '[data-preview-suggestion="rule.r_row_min_qty.suggestion.raise_qty@row_2"]',
      ),
    ).toBeNull();
    expect(
      preview?.querySelector(
        '[data-preview-suggestion="rule.r_row_min_qty.suggestion.raise_qty@row_1"]',
      ),
    ).not.toBeNull();
  });
});
