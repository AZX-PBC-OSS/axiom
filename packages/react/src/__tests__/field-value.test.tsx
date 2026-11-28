// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFieldValue } from '@azx-pbc/axiom-react';
import type { FieldValue } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * The value a control reads, narrowed by the declaration that gives it its domain.
 *
 * `useField().value` is the wire union — string, number, boolean, `null`, money, timeslot,
 * list, record — so every control wrote its own `typeof` chain and the money and authored-empty
 * cases fell through it. `field.text` is the display text and `useFieldValue` is the tagged
 * union; both are asserted here for the domains a form actually paints.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'field_value_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_money', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    { fieldId: 'f_unscaled', primitive: 'money', currency: 'AUD', scale: 0, control: 'money' },
    { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot' },
    { fieldId: 'f_date', primitive: 'date', control: 'date' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_area',
      primitive: 'quantity',
      control: 'quantity',
      units: ['sqm'],
      scale: 2,
    },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_empty', primitive: 'string', control: 'text' },
    { fieldId: 'f_masked', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      fields: [{ fieldId: 'f_row', primitive: 'string', control: 'text' }],
    },
  ],
};

const ACCESS = [
  { fieldId: 'f_money', access: 'read_write' },
  { fieldId: 'f_unscaled', access: 'read_write' },
  { fieldId: 'f_slot', access: 'read_write' },
  { fieldId: 'f_date', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_area', access: 'read_write' },
  { fieldId: 'f_flag', access: 'read_write' },
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_empty', access: 'read_write' },
  { fieldId: 'f_masked', access: 'masked' },
  { fieldId: 'f_rows', access: 'read_write' },
] as const;

const VALUES: Readonly<Record<string, WireValue>> = {
  f_money: { minor: '1250', currency: 'AUD', scale: 2 },
  f_unscaled: { minor: '-7', currency: 'AUD', scale: 0 },
  f_slot: {
    slotId: 'slot-1',
    localDate: '2026-03-01',
    start: '2026-03-01T09:00:00.000Z',
    end: '2026-03-01T09:30:00.000Z',
  },
  f_date: '2026-03-01',
  f_qty: 3,
  f_area: { value: '24', unit: 'sqm' },
  f_flag: true,
  f_note: 'hello',
  f_empty: null,
  f_masked: 'SECRET-VALUE',
  f_rows: [{ f_row: 'a' }],
};

interface Snapshot {
  readonly text: string;
  readonly value: FieldValue;
}

function mount(fieldIds: readonly string[]): Map<string, Snapshot> {
  const log = new Map<string, Snapshot>();
  function Field({ fieldId }: { readonly fieldId: string }): ReactElement {
    const field = useField(fieldId);
    log.set(fieldId, { text: field.text, value: useFieldValue(fieldId) });
    return <span data-testid={fieldId} />;
  }
  render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={VALUES}
      access={ACCESS}
      maskedDisplay={{ f_masked: 'Hidden by policy' }}
    >
      {fieldIds.map((fieldId) => (
        <Field key={fieldId} fieldId={fieldId} />
      ))}
    </FormProvider>,
  );
  return log;
}

describe('the value a control reads', () => {
  const log = mount([
    'f_money',
    'f_unscaled',
    'f_slot',
    'f_date',
    'f_qty',
    'f_area',
    'f_flag',
    'f_note',
    'f_empty',
    'f_masked',
    'f_rows',
  ]);

  it('states a money amount in its declared scale as text and as members', () => {
    expect(log.get('f_money')).toEqual({
      text: '12.50',
      value: { kind: 'money', minor: '1250', currency: 'AUD', scale: 2 },
    });
    expect(log.get('f_unscaled')).toEqual({
      text: '-7',
      value: { kind: 'money', minor: '-7', currency: 'AUD', scale: 0 },
    });
  });

  it('states a timeslot and a civil date as the text a control shows', () => {
    expect(log.get('f_slot')).toEqual({
      // `renderValueText` states a slot as its civil date and the window, both as instants.
      text: '2026-03-01 2026-03-01T09:00:00.000Z–2026-03-01T09:30:00.000Z',
      value: {
        kind: 'timeslot',
        localDate: '2026-03-01',
        start: '2026-03-01T09:00:00.000Z',
        end: '2026-03-01T09:30:00.000Z',
      },
    });
    expect(log.get('f_date')).toEqual({
      text: '2026-03-01',
      value: { kind: 'text', text: '2026-03-01' },
    });
  });

  it('tags a scalar by its primitive rather than by typeof', () => {
    expect(log.get('f_qty')).toEqual({ text: '3', value: { kind: 'integer', value: 3 } });
    // A quantity states the amount and the unit together, as text and as members.
    expect(log.get('f_area')).toEqual({
      text: '24 sqm',
      value: { kind: 'quantity', value: '24', unit: 'sqm' },
    });
    // A boolean has no neutral text: `valueDisplay` is the host's word for it, and without
    // one the text is empty rather than the English `true`.
    expect(log.get('f_flag')).toEqual({ text: '', value: { kind: 'boolean', value: true } });
    expect(log.get('f_note')).toEqual({ text: 'hello', value: { kind: 'text', text: 'hello' } });
  });

  it('reads the authored null as absent, with empty text', () => {
    expect(log.get('f_empty')).toEqual({ text: '', value: { kind: 'absent' } });
  });

  it('reports a masked value as unreadable and shows only the host’s stand-in', () => {
    expect(log.get('f_masked')).toEqual({
      text: 'Hidden by policy',
      value: { kind: 'unreadable' },
    });
  });

  it('states a repeating record as its own kind', () => {
    expect(log.get('f_rows')?.value).toEqual({ kind: 'list', items: [{ f_row: 'a' }] });
  });
});
