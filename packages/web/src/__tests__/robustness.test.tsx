// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField, useFormHandle } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { FormRenderError, RenderTranslate } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { CONTROL_FIXTURES, mountControl, schemaFor, storedValue } from './control-harness.js';
import { message } from './compiled-message.js';

afterEach(cleanup);

/**
 * The measured robustness defects, each held by the reproduction the pass used.
 *
 * They are one file because they share a property: the session must not silently replace what
 * the reader did. A row keeps its identity, a bad date stays on screen and writes nothing, a
 * dialog closes on Escape, and a refused upload names the file size and the limit.
 */

/** A record array with an assigned identity: the row's key is the session's, not the cell's. */
function recordsSchema(): CompiledSchema {
  const member: CompiledField = {
    fieldId: 'f_make',
    primitive: 'string',
    control: 'text',
    labelKey: 'l.make',
  };
  return {
    schemaId: 'robust_records',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_cars',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.cars',
        rowKey: { mode: 'assigned' },
        fields: [member],
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.cars',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_cars', colSpan: 1 }],
      },
    ],
    messages: { 'l.cars': { en: message('Cars') }, 'l.make': { en: message('Make') } },
    locales: ['en'],
    defaultLocale: 'en',
  };
}

function mountRecords(values: WireRecord): HTMLElement {
  const schema = recordsSchema();
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={values}
      access={[
        { fieldId: 'f_cars', access: 'read_write' },
        { fieldId: 'f_make', access: 'read_write' },
      ]}
      showErrors="submit"
      idPrefix="robust"
      idFactory={seededIdFactory('robust')}
    >
      <RenderedForm fields={schema.fields} translate={(key) => key} />
      <CarsValueReader />
    </FormProvider>,
  );
  return container;
}

/** The record the session holds, read through the binding rather than the markup. */
function CarsValueReader(): ReactElement {
  const field = useField('f_cars');
  return <output data-testid="cars">{JSON.stringify(field.value ?? null)}</output>;
}

function carsValue(container: HTMLElement): unknown {
  return JSON.parse(container.querySelector('[data-testid="cars"]')?.textContent ?? 'null');
}

describe('a record row keeps its identity while it is edited', () => {
  it('keeps the focused cell and the value while four characters are typed', () => {
    const container = mountRecords({ f_cars: [{ f_make: '' }] });
    const cell = container.querySelector<HTMLInputElement>('[data-row] input');
    if (cell === null) throw new Error('no row cell');
    const row = container.querySelector('[data-row]');
    expect(row).not.toBeNull();

    for (const [index, character] of ['A', 'B', 'C', 'D'].entries()) {
      cell.focus();
      expect(document.activeElement).toBe(cell);
      fireEvent.change(cell, { target: { value: `${'ABCD'.slice(0, index)}${character}` } });
      // The row is keyed by the session's address token, so the input is the same node and
      // still owns focus after each keystroke; keying by the cell value would remount it.
      expect(container.querySelector('[data-row]')).toBe(row);
      expect(document.activeElement).toBe(cell);
    }
    expect(cell.value).toBe('ABCD');
    expect(carsValue(container)).toEqual([{ f_make: 'ABCD' }]);
  });
});

/**
 * A repeating record whose rows are named by a cell of their own.
 *
 * Editing that cell renames the row, so it is the one control whose own keystroke moves the
 * committed key its sibling controls bind under.
 */
function naturalRecordsSchema(key: CompiledField): CompiledSchema {
  return {
    schemaId: `robust_natural_${key.fieldId}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rooms',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.rooms',
        rowKey: { mode: 'natural', fieldId: key.fieldId },
        fields: [
          key,
          { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
        ],
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.rooms',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_rooms', colSpan: 1 }],
      },
    ],
    messages: {
      'l.rooms': { en: message('Rooms') },
      'l.note': { en: message('Note') },
      'l.code': { en: message('Room code') },
      'l.seq': { en: message('Room number') },
    },
    locales: ['en'],
    defaultLocale: 'en',
  };
}

const TEXT_KEY: CompiledField = {
  fieldId: 'f_room_code',
  primitive: 'string',
  control: 'text',
  labelKey: 'l.code',
};

const INTEGER_KEY: CompiledField = {
  fieldId: 'f_seq',
  primitive: 'integer',
  control: 'integer',
  labelKey: 'l.seq',
};

interface MountedRecords {
  readonly container: HTMLElement;
  /**
   * The session handle, read when the assertion runs.
   *
   * The handle never subscribes, so a reader that re-rendered would still read a committed record
   * from the render it last painted; asking it at assertion time is what makes the answer the
   * record the last keystroke committed.
   */
  readonly form: () => FormHandle;
}

function FormHandleReader({
  handleRef,
}: {
  readonly handleRef: { current: FormHandle | undefined };
}): null {
  const form = useFormHandle();
  useLayoutEffect(() => {
    handleRef.current = form;
  }, [form, handleRef]);
  return null;
}

function mountNaturalRecords(
  key: CompiledField,
  rows: readonly Readonly<Record<string, WireValue>>[],
): MountedRecords {
  const schema = naturalRecordsSchema(key);
  const handleRef: { current: FormHandle | undefined } = { current: undefined };
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={{ f_rooms: rows }}
      access={[
        { fieldId: 'f_rooms', access: 'read_write' },
        { fieldId: key.fieldId, access: 'read_write' },
        { fieldId: 'f_note', access: 'read_write' },
      ]}
      showErrors="submit"
      idPrefix="robust-natural"
      idFactory={seededIdFactory('robust-natural')}
    >
      <RenderedForm fields={schema.fields} translate={(key) => key} />
      <FormHandleReader handleRef={handleRef} />
    </FormProvider>,
  );
  return {
    container,
    form: () => {
      const handle = handleRef.current;
      if (handle === undefined) throw new Error('the session handle was not captured');
      return handle;
    },
  };
}

/** One listed row, found by the key the record currently holds for it. */
function listedRow(container: HTMLElement, rowKey: string): HTMLElement {
  const row = container.querySelector<HTMLElement>(
    `[data-records="f_rooms"] [data-row="${rowKey}"]`,
  );
  if (row === null) throw new Error(`no row keyed ${rowKey}`);
  return row;
}

/** One row's entry for a member, without assuming which key the row now holds. */
function rowEntry(row: HTMLElement, fieldId: string): HTMLInputElement {
  const input = row.querySelector<HTMLInputElement>(`[data-binding="${fieldId}"] input`);
  if (input === null) throw new Error(`the row paints no ${fieldId} entry`);
  return input;
}

/**
 * The keys one row holds after each keystroke of a word typed a character at a time.
 *
 * Each entry is the committed key the next keystroke produces, so a case can hold the row and its
 * entry to the same node after every character rather than only at the end of the word.
 */
function typedKeys(word: string): readonly string[] {
  return word.split('').map((_, index) => word.slice(0, index + 1));
}

/**
 * Typing a row's natural key is an edit inside the row, not a replacement of it.
 *
 * Every keystroke in the key cell commits a new row key, so the row and the controls inside it
 * are addressed by something new on every character. Keyed by that address, React unmounts the
 * row and the entry the reader is typing in, focus falls to the body, and the rest of the word is
 * lost; keyed by the row's mounted lifetime, the caret stays where the reader put it and the
 * record ends up holding the whole word.
 */
describe('a natural-key row keeps its identity while its own key is edited', () => {
  it('keeps the row and the key entry mounted, focused and appended to', async () => {
    const user = userEvent.setup();
    const mounted = mountNaturalRecords(TEXT_KEY, [
      { f_room_code: 'row_1', f_note: 'west' },
      { f_room_code: 'row_2', f_note: 'east' },
    ]);
    const row = listedRow(mounted.container, 'row_1');
    const input = rowEntry(row, 'f_room_code');
    await user.click(input);
    expect(document.activeElement).toBe(input);

    for (const suffix of typedKeys('abc')) {
      await user.keyboard(suffix.slice(-1));
      const key = `row_1${suffix}`;
      // The same element, now addressed by the key the reader just typed: the address moved and
      // the node did not.
      expect(listedRow(mounted.container, key)).toBe(row);
      expect(rowEntry(row, 'f_room_code')).toBe(input);
      expect(row.getAttribute('data-row')).toBe(key);
      expect(document.activeElement).toBe(input);
    }

    const committed = {
      f_rooms: [
        { f_room_code: 'row_1abc', f_note: 'west' },
        { f_room_code: 'row_2', f_note: 'east' },
      ],
    };
    expect(mounted.form().getValues()).toEqual(committed);
    expect(mounted.form().exportSubmission()).toEqual(committed);
  });

  it('keeps the row mounted across a replaced key and its sibling across the rename', async () => {
    const user = userEvent.setup();
    const mounted = mountNaturalRecords(TEXT_KEY, [
      { f_room_code: 'row_1', f_note: 'west' },
      { f_room_code: 'row_2', f_note: 'east' },
    ]);
    const renamed = listedRow(mounted.container, 'row_1');
    const sibling = listedRow(mounted.container, 'row_2');
    const input = rowEntry(renamed, 'f_room_code');
    await user.click(input);
    input.select();

    // Replacing the key whole: the reader selects the cell and types a new name over it, so the
    // row has no committed address of its own until the first character lands.
    for (const key of typedKeys('kitchen')) {
      await user.keyboard(key.slice(-1));
      expect(listedRow(mounted.container, key)).toBe(renamed);
      expect(rowEntry(renamed, 'f_room_code')).toBe(input);
      expect(document.activeElement).toBe(input);
      // The row the reader is not in keeps its own element and value throughout.
      expect(listedRow(mounted.container, 'row_2')).toBe(sibling);
      expect(rowEntry(sibling, 'f_room_code').value).toBe('row_2');
    }
    const committed = [
      { f_room_code: 'kitchen', f_note: 'west' },
      { f_room_code: 'row_2', f_note: 'east' },
    ];
    expect(mounted.form().getValues()['f_rooms']).toEqual(committed);
    expect(mounted.form().exportSubmission()['f_rooms']).toEqual(committed);
  });

  it('keeps a row added by the Add action mounted while its key is typed', async () => {
    const user = userEvent.setup();
    const mounted = mountNaturalRecords(TEXT_KEY, [{ f_room_code: 'kitchen', f_note: 'west' }]);
    const add = screen.getByRole('button', { name: /Add row/u });
    await user.click(add);
    // The added row carries the placeholder key the adapter mints, and focus moved into it.
    const added = listedRow(mounted.container, 'row_1');
    const input = rowEntry(added, 'f_room_code');
    expect(document.activeElement).toBe(input);
    input.select();

    for (const key of typedKeys('hall')) {
      await user.keyboard(key.slice(-1));
      expect(listedRow(mounted.container, key)).toBe(added);
      expect(rowEntry(added, 'f_room_code')).toBe(input);
      expect(document.activeElement).toBe(input);
    }
    const committed = [{ f_room_code: 'kitchen', f_note: 'west' }, { f_room_code: 'hall' }];
    expect(mounted.form().getValues()['f_rooms']).toEqual(committed);
    expect(mounted.form().exportSubmission()['f_rooms']).toEqual(committed);
  });

  it('keeps a buffered integer key row mounted and its digits while they are typed', async () => {
    const user = userEvent.setup();
    const mounted = mountNaturalRecords(INTEGER_KEY, [
      { f_seq: 1, f_note: 'west' },
      { f_seq: 2, f_note: 'east' },
    ]);
    const row = listedRow(mounted.container, '1');
    const input = rowEntry(row, 'f_seq');
    await user.click(input);
    await user.keyboard('{End}');

    // A buffered entry holds the digits the reader has typed, so the number grows one digit at a
    // time and commits each completed one; a row that remounted on the first committed digit
    // would take the rest of the number, and the caret, with it.
    for (const digits of ['12', '123']) {
      await user.keyboard(digits.slice(-1));
      expect(listedRow(mounted.container, digits)).toBe(row);
      expect(rowEntry(row, 'f_seq')).toBe(input);
      expect(input.value).toBe(digits);
      expect(document.activeElement).toBe(input);
    }
    expect(mounted.form().getValues()['f_rooms']).toEqual([
      { f_seq: 123, f_note: 'west' },
      { f_seq: 2, f_note: 'east' },
    ]);
    expect(mounted.form().exportSubmission()['f_rooms']).toEqual([
      { f_seq: 123, f_note: 'west' },
      { f_seq: 2, f_note: 'east' },
    ]);
  });

  it('keeps the key entry mounted and focused across a refused empty key', async () => {
    const user = userEvent.setup();
    const mounted = mountNaturalRecords(TEXT_KEY, [
      { f_room_code: 'kitchen', f_note: 'west' },
      { f_room_code: 'garage', f_note: 'east' },
    ]);
    const row = listedRow(mounted.container, 'garage');
    const input = rowEntry(row, 'f_room_code');
    await user.click(input);
    input.select();

    // An empty key names no row, so the engine refuses it. The refusal is painted beside the
    // entry the reader is still in, and the committed key survives it.
    await user.keyboard('{Backspace}');
    expect(rowEntry(row, 'f_room_code')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(row.getAttribute('data-row')).toBe('garage');
    const refusal = mounted.container.querySelector('[data-write="refused"]');
    expect(refusal).not.toBeNull();
    expect(refusal?.querySelector('[data-write-detail]')?.textContent ?? '').not.toBe('');
    expect(mounted.form().getValues()['f_rooms']).toEqual([
      { f_room_code: 'kitchen', f_note: 'west' },
      { f_room_code: 'garage', f_note: 'east' },
    ]);
  });

  it('keeps the key entry mounted and focused across a refused duplicate key', async () => {
    const user = userEvent.setup();
    const mounted = mountNaturalRecords(TEXT_KEY, [
      { f_room_code: 'kitchen', f_note: 'west' },
      { f_room_code: 'kitche', f_note: 'east' },
    ]);
    const row = listedRow(mounted.container, 'kitche');
    const input = rowEntry(row, 'f_room_code');
    await user.click(input);
    await user.keyboard('{End}');

    // A key a sibling already holds is refused on the keystroke that would name it: the row stays
    // on the last key that was accepted, and the sentence sits beside the entry the reader is in.
    await user.keyboard('n');
    expect(rowEntry(row, 'f_room_code')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(row.getAttribute('data-row')).toBe('kitche');
    expect(row.textContent).toContain('another row already uses kitchen');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(mounted.form().getValues()['f_rooms']).toEqual([
      { f_room_code: 'kitchen', f_note: 'west' },
      { f_room_code: 'kitche', f_note: 'east' },
    ]);
  });

  it('keeps an inline required failure node mounted inside its live region across a rename', () => {
    const requiredNote: CompiledRule = {
      ruleId: 'r_note_req',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      messageKey: 'm.required',
    };
    const naturalBase = naturalRecordsSchema(TEXT_KEY);
    const naturalWithRequired: CompiledSchema = {
      ...naturalBase,
      schemaId: 'robust_live_region_natural',
      rules: [requiredNote],
      messages: {
        ...naturalBase.messages,
        'm.required': { en: message('This answer is required.') },
      },
    };
    const assignedWithRequired: CompiledSchema = {
      ...naturalWithRequired,
      schemaId: 'robust_live_region_assigned',
      fields: [
        {
          fieldId: 'f_rooms',
          primitive: 'array',
          control: 'multiselect',
          labelKey: 'l.rooms',
          rowKey: { mode: 'assigned' },
          fields: [
            TEXT_KEY,
            { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
          ],
        },
      ],
    };
    const mountRequired = (schema: CompiledSchema): HTMLElement =>
      render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_rooms: [{ f_room_code: 'row_1', f_note: null }] }}
          access={[
            { fieldId: 'f_rooms', access: 'read_write' },
            { fieldId: 'f_room_code', access: 'read_write' },
            { fieldId: 'f_note', access: 'read_write' },
          ]}
          idPrefix={`robust-live-${schema.schemaId}`}
          idFactory={seededIdFactory(`robust-live-${schema.schemaId}`)}
          showErrors="always"
        >
          <FormCopyContext.Provider value={formCopy('en')}>
            <RenderedForm fields={schema.fields} translate={(key) => key} />
          </FormCopyContext.Provider>
        </FormProvider>,
      ).container;

    // Control: editing a cell that does not rename an assigned row keeps the failure element.
    const assigned = mountRequired(assignedWithRequired);
    const assignedFailure = assigned.querySelector('[data-binding="f_note"] .ax-error');
    const assignedCode = assigned.querySelector<HTMLInputElement>(
      '[data-binding="f_room_code"] input',
    );
    if (assignedFailure === null || assignedCode === null) {
      throw new Error('assigned fixture did not paint the code input and failure');
    }
    fireEvent.change(assignedCode, { target: { value: 'renamed' } });
    expect(assigned.querySelector('[data-binding="f_note"] .ax-error')).toBe(assignedFailure);
    cleanup();

    // Natural-key rename: both the polite live region and the failure paragraph stay mounted so
    // assistive technology does not re-announce an unchanged error on every keystroke.
    const natural = mountRequired(naturalWithRequired);
    const region = natural.querySelector('[data-binding="f_note"] [aria-live="polite"]');
    const failure = natural.querySelector('[data-binding="f_note"] .ax-error');
    const keyInput = natural.querySelector<HTMLInputElement>('[data-binding="f_room_code"] input');
    if (region === null || failure === null || keyInput === null) {
      throw new Error('natural fixture did not paint the live region, failure, and key input');
    }
    fireEvent.change(keyInput, { target: { value: 'row_1a' } });

    const regionAfter = natural.querySelector('[data-binding="f_note"] [aria-live="polite"]');
    const failureAfter = natural.querySelector('[data-binding="f_note"] .ax-error');
    expect(regionAfter).toBe(region);
    expect(failureAfter?.textContent).toBe(failure.textContent);
    expect(failure.textContent).not.toBe('');
    expect(failureAfter).toBe(failure);
  });
});

describe('an impossible date stays as typed', () => {
  const REFUSAL = 'Use YYYY-MM-DD or the date as it is shown.';

  it.each(['2026-02-30', '31/02/2026', 'Sep 31, 2026'])(
    'refuses %s without writing a different date',
    (typed) => {
      const { container } = mountControl('date', CONTROL_FIXTURES.date as never, {
        schema: schemaFor('date', CONTROL_FIXTURES.date as never, { required: false }),
        initialValues: { f_value: null },
        showErrors: 'submit',
      });
      const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
      if (input === null) throw new Error('no date input');
      fireEvent.change(input, { target: { value: typed } });
      fireEvent.blur(input);

      expect(storedValue(container)).toBeNull();
      expect(input.value).toBe(typed);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      const refusal = container.querySelector('[data-date-invalid]');
      expect(refusal?.textContent).toBe(REFUSAL);
      expect(input.getAttribute('aria-describedby')).toContain(refusal?.id ?? '');
    },
  );
});

describe('the date dialog closes on Escape', () => {
  it('removes the dialog and returns focus to the input', async () => {
    const { container } = mountControl('date', CONTROL_FIXTURES.date as never, {
      schema: schemaFor('date', CONTROL_FIXTURES.date as never, { required: false }),
      initialValues: { f_value: '2026-09-03' },
      showErrors: 'submit',
    });
    const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
    const toggle = container.querySelector<HTMLButtonElement>('[data-binding="f_value"] button');
    if (input === null || toggle === null) throw new Error('no date control');
    fireEvent.click(toggle);
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).not.toBeNull());
    const day = container.querySelector<HTMLButtonElement>('[role="dialog"] button');
    day?.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeNull());
    expect(document.activeElement).toBe(input);
  });
});

/** One media field, with the host's capture action supplied by the case. */
function mountMedia(
  captureMedia: () => Promise<WireRecord | undefined>,
  maxBytes: number,
): HTMLElement {
  const schema = schemaFor(
    'media_capture',
    { primitive: 'media_ref' },
    { field: { control: 'media_capture', maxBytes }, required: false },
  );
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={{ f_value: null }}
      access={[{ fieldId: 'f_value', access: 'read_write' }]}
      showErrors="submit"
      idPrefix="media"
      idFactory={seededIdFactory('media')}
    >
      <HostActionsContext.Provider value={{ captureMedia }}>
        <RenderedForm fields={schema.fields} translate={(key) => key} />
        <MediaValueReader />
      </HostActionsContext.Provider>
    </FormProvider>,
  );
  return container;
}

function MediaValueReader(): ReactElement {
  const field = useField('f_value');
  return <output data-testid="value">{JSON.stringify(field.value ?? null)}</output>;
}

function reference(byteSize: number): WireRecord {
  return {
    mediaId: 'm_1',
    mimeType: 'image/jpeg',
    byteSize,
    sha256: 'a'.repeat(64),
    name: 'photo.jpg',
  };
}

describe('a large upload names the size and the limit', () => {
  it('refuses a 20 MB file against a declared 10 MB limit before writing', async () => {
    const container = mountMedia(async () => reference(20_000_000), 10_000_000);
    const attach = container.querySelector<HTMLButtonElement>('[data-binding="f_value"] button');
    if (attach === null) throw new Error('no attach action');
    fireEvent.click(attach);
    await waitFor(() =>
      expect(container.querySelector('[data-media-failure="too-large"]')).not.toBeNull(),
    );
    expect(container.querySelector('[data-media-failure="too-large"]')?.textContent).toBe(
      'This file is 20 MB; the limit is 10 MB.',
    );
    expect(storedValue(container)).toBeNull();
    expect(container.querySelector('[aria-invalid="true"]')).not.toBeNull();
  });

  it('maps a store refusal to the host sentence without a status code', async () => {
    const container = mountMedia(
      async () => Promise.reject(new Error('the media store answered 413')),
      10_000_000,
    );
    const attach = container.querySelector<HTMLButtonElement>('[data-binding="f_value"] button');
    if (attach === null) throw new Error('no attach action');
    fireEvent.click(attach);
    await waitFor(() =>
      expect(container.querySelector('[data-media-failure="server"]')).not.toBeNull(),
    );
    const text = container.querySelector('[data-media-failure="server"]')?.textContent ?? '';
    expect(text).toBe('The server refused this file.');
    expect(text).not.toContain('413');
  });
});

describe('the axe critical on required groups', () => {
  it('never puts aria-required on a fieldset, and states it on the group’s controls', () => {
    for (const [control, fixture] of Object.entries(CONTROL_FIXTURES)) {
      if (fixture === undefined) continue;
      const { container } = mountControl(control as never, fixture, { showErrors: 'never' });
      // `aria-required` is not supported on `fieldset`; axe reports it as a critical defect
      // because the required state is then announced nowhere. The group states it per control.
      expect(
        container.querySelectorAll('fieldset[aria-required]').length,
        `${control} puts aria-required on a fieldset`,
      ).toBe(0);
      const fieldset = container.querySelector('fieldset');
      if (fieldset !== null) {
        const controls = fieldset.querySelectorAll(
          'input[aria-required="true"], select[aria-required="true"], textarea[aria-required="true"]',
        );
        expect(controls.length, `${control} states no required member`).toBeGreaterThan(0);
      }
    }
  });
});

function ThrowingControl(): ReactElement {
  throw new Error('a control threw while painting');
}

/** A schema whose one control carries the label `translate` is asked for, and nothing else. */
function labelledSchema(): CompiledSchema {
  return schemaFor('text', { primitive: 'string' }, { required: false });
}

describe('a render failure on a localized web form', () => {
  it('paints the active FormCopy locale sentence instead of hardcoded English', () => {
    const schema = labelledSchema();
    render(
      <FormCopyContext.Provider value={formCopy('es')}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: null }}
          access={[{ fieldId: 'f_value', access: 'read_write' }]}
          idPrefix="render-error-locale"
          idFactory={seededIdFactory('render-error-locale')}
        >
          <RenderedForm
            fields={schema.fields}
            translate={(key) => key}
            locale="es"
            components={{ text: ThrowingControl }}
          />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('No se pudo mostrar');
    expect(alert.textContent).not.toMatch(/could not be displayed/u);
    expect(alert.textContent).toContain('a control threw while painting');
  });

  it('catches a throwing host translate callback, so the layout walk runs inside the boundary', () => {
    const schema = labelledSchema();
    // A field label is resolved by `renderLayout`, before any control renders. If the walk ran
    // above the localized boundary the throw would escape to the provider's English default.
    const translate: RenderTranslate = (key) => {
      if (key === 'l.value') throw new Error('the host catalogue is unreadable');
      return key;
    };
    render(
      <FormCopyContext.Provider value={formCopy('fr')}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: null }}
          access={[{ fieldId: 'f_value', access: 'read_write' }]}
          idPrefix="render-error-translate"
          idFactory={seededIdFactory('render-error-translate')}
        >
          <RenderedForm fields={schema.fields} translate={translate} locale="fr" />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(formCopy('fr').formRenderError());
    expect(alert.textContent).toContain('the host catalogue is unreadable');
  });

  it('states the language and direction of the locale it paints in', () => {
    const schema = labelledSchema();
    render(
      <FormCopyContext.Provider value={formCopy('ar')}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: null }}
          access={[{ fieldId: 'f_value', access: 'read_write' }]}
          idPrefix="render-error-rtl"
          idFactory={seededIdFactory('render-error-rtl')}
        >
          <RenderedForm
            fields={schema.fields}
            translate={(key) => key}
            locale="ar"
            components={{ text: ThrowingControl }}
          />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('lang')).toBe('ar');
    expect(alert.getAttribute('dir')).toBe('rtl');
  });

  it('states no language when the host named no locale', () => {
    const schema = labelledSchema();
    render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_value: null }}
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        idPrefix="render-error-unlocalized"
        idFactory={seededIdFactory('render-error-unlocalized')}
      >
        <RenderedForm
          fields={schema.fields}
          translate={(key) => key}
          components={{ text: ThrowingControl }}
        />
      </FormProvider>,
    );
    const alert = screen.getByRole('alert');
    // An invented `lang="en"` would overrule a page that owns the language on an ancestor.
    expect(alert.getAttribute('lang')).toBeNull();
    expect(alert.getAttribute('dir')).toBeNull();
  });

  it('keeps a custom renderError the host passed to its provider', () => {
    const schema = labelledSchema();
    const custom: FormRenderError = () => (
      <p data-testid="host-render-error">The form is unavailable.</p>
    );
    render(
      <FormCopyContext.Provider value={formCopy('es')}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: null }}
          access={[{ fieldId: 'f_value', access: 'read_write' }]}
          idPrefix="render-error-custom"
          idFactory={seededIdFactory('render-error-custom')}
          renderError={custom}
        >
          <RenderedForm
            fields={schema.fields}
            translate={(key) => key}
            locale="es"
            components={{ text: ThrowingControl }}
          />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    // An unconditional adapter boundary would catch first and paint its own sentence over this.
    expect(screen.getByTestId('host-render-error').textContent).toBe('The form is unavailable.');
    expect(screen.queryByText(formCopy('es').formRenderError())).toBeNull();
  });

  it('preserves an in-progress buffered answer when the host fallback is added or removed', () => {
    const schema = schemaFor('date', CONTROL_FIXTURES.date as never, { required: false });
    const custom: FormRenderError = () => <p>The form is unavailable.</p>;
    const surface = (renderError?: FormRenderError): ReactElement => (
      <FormProvider
        compiled={schema}
        initialValues={{ f_value: null }}
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        idPrefix="render-error-live-prop"
        idFactory={seededIdFactory('render-error-live-prop')}
        {...(renderError === undefined ? {} : { renderError })}
      >
        <RenderedForm fields={schema.fields} translate={(key) => key} />
      </FormProvider>
    );
    const view = render(surface());
    const input = view.container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
    if (input === null) throw new Error('no date input');
    fireEvent.change(input, { target: { value: '2026-02-30' } });
    expect(input.value).toBe('2026-02-30');

    view.rerender(surface(custom));
    expect(view.container.querySelector('[data-binding="f_value"] input')).toBe(input);
    expect(input.value).toBe('2026-02-30');

    view.rerender(surface());
    expect(view.container.querySelector('[data-binding="f_value"] input')).toBe(input);
    expect(input.value).toBe('2026-02-30');
  });

  it('still propagates a documented binding refusal out of the localized boundary', () => {
    const schema = labelledSchema();
    function RefusingControl(): ReactElement {
      throw new Error('@azx-pbc/axiom-react: an invalid binding');
    }
    expect(() =>
      render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: null }}
          access={[{ fieldId: 'f_value', access: 'read_write' }]}
          idPrefix="render-error-refusal"
          idFactory={seededIdFactory('render-error-refusal')}
        >
          <RenderedForm
            fields={schema.fields}
            translate={(key) => key}
            components={{ text: RefusingControl }}
          />
        </FormProvider>,
      ),
    ).toThrow(/an invalid binding/u);
  });
});
