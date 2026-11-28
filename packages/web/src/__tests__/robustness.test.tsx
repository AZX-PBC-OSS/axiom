// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { CONTROL_FIXTURES, mountControl, schemaFor, storedValue } from './control-harness.js';

afterEach(cleanup);

/**
 * The measured robustness defects, each held by the reproduction the pass used.
 *
 * They are one file because they share a property: the session must not silently replace what
 * the reader did. A row keeps its identity, a bad date stays on screen and writes nothing, a
 * dialog closes on Escape, and a refused upload names the file size and the limit.
 */

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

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
      <CarsProbe />
    </FormProvider>,
  );
  return container;
}

/** The record the session holds, read through the binding rather than the markup. */
function CarsProbe(): ReactElement {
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
        <MediaProbe />
      </HostActionsContext.Provider>
    </FormProvider>,
  );
  return container;
}

function MediaProbe(): ReactElement {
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
