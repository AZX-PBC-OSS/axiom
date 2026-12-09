import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { RenderNode } from '@azx-pbc/axiom-react';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, FieldAccess, WireValue } from '@azx-pbc/axiom-runtime';
import { HostCopyContext, LayoutTree, RenderedForm, hostCopy } from '@azx-pbc/axiom-native';

/**
 * Cross-adapter render-contract seam proofs on the mounted React Native tree.
 *
 * These tests run in the glob-collected device lane (`examples/mobile-rn-expo/vitest.config.mts`)
 * against `react-native-web` so the native adapter's mounted behaviour is held to the same
 * contract as the DOM adapter:
 * - F1: a compiler-admitted nested array inside a row paints a localized refusal instead of throwing.
 * - F3: repeating rows share row naming with web, speaking container label + position instead of raw
 *   assigned keys and naming each row group.
 * - F4: undecided summary readouts, summary fields and read-only values paint the shared dash
 *   instead of blank text, while withheld values paint no dash.
 * - F5: container headings carry `accessibilityLevel` through to `h2`..`h6` on web-mapped targets.
 */

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

function compileOrThrow(source: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(JSON.stringify(source));
  if (!result.ok) {
    throw new Error(`compile failed: ${JSON.stringify(result.diagnostics, null, 2)}`);
  }
  return result.schema;
}

function accessOf(
  fields: readonly string[],
  level: FieldAccess = 'read_write',
): readonly { readonly fieldId: string; readonly access: FieldAccess }[] {
  return fields.map((fieldId) => ({ fieldId, access: level }));
}

function translateFrom(table: Readonly<Record<string, string>>): (key: string) => string {
  return (key) => table[key] ?? key;
}

describe('F1: nested array inside a row renders a refusal without throwing', () => {
  const nestedDoc = compileOrThrow({
    schemaId: 's_native_nested_list',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en', 'es'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_rooms',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        labelKey: 'l.rooms',
        fields: [
          { fieldId: 'f_room_name', primitive: 'string', control: 'text', labelKey: 'l.room_name' },
          {
            fieldId: 'f_measures',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            labelKey: 'l.measures',
            fields: [
              { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'l.code' },
            ],
          },
        ],
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_rooms', colSpan: 1 }],
      },
    ],
    messages: {
      'l.section': { en: 'Assessment', es: 'Evaluación' },
      'l.rooms': { en: 'Rooms', es: 'Habitaciones' },
      'l.room_name': { en: 'Room name', es: 'Nombre' },
      'l.measures': { en: 'Measures', es: 'Medidas' },
      'l.code': { en: 'Code', es: 'Código' },
    },
  });

  const translate = translateFrom({
    'l.section': 'Assessment',
    'l.rooms': 'Rooms',
    'l.room_name': 'Room name',
    'l.measures': 'Measures',
    'l.code': 'Code',
  });

  it('paints outer rows and the English refusal sentence without throwing', () => {
    expect(() =>
      render(
        <HostCopyContext.Provider value={hostCopy('en')}>
          <FormProvider
            compiled={nestedDoc}
            initialValues={{ f_rooms: [{ f_room_name: 'Kitchen' }] }}
            access={accessOf(['f_rooms', 'f_room_name', 'f_measures', 'f_code'])}
            idPrefix="nested-en"
            idFactory={seededIdFactory('nested-en')}
            showErrors="touched"
          >
            <RenderedForm fields={nestedDoc.fields} translate={translate} />
          </FormProvider>
        </HostCopyContext.Provider>,
      ),
    ).not.toThrow();

    const roomInput = document.querySelector<HTMLInputElement>(
      '[data-testid^="control:f_room_name:"] input',
    );
    expect(roomInput?.value).toBe('Kitchen');
    const refusal = screen.getByTestId('nested-records:f_measures');
    expect(refusal.textContent).toContain('contains another list');
  });

  it('paints the localized refusal sentence when a non-English copy table is active', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('es')}>
        <FormProvider
          compiled={nestedDoc}
          initialValues={{ f_rooms: [{ f_room_name: 'Cocina' }] }}
          access={accessOf(['f_rooms', 'f_room_name', 'f_measures', 'f_code'])}
          idPrefix="nested-es"
          idFactory={seededIdFactory('nested-es')}
          showErrors="touched"
        >
          <RenderedForm fields={nestedDoc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const refusal = screen.getByTestId('nested-records:f_measures');
    expect(refusal.textContent).toContain('filas dentro de filas');
  });
});

describe('F3: repeating row names match web and never speak raw assigned row keys', () => {
  const assignedDoc = compileOrThrow({
    schemaId: 's_native_assigned_rows',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        labelKey: 'l.lines',
        fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text', labelKey: 'l.item' }],
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_lines', colSpan: 1 }],
      },
    ],
    messages: {
      'l.section': { en: 'Order' },
      'l.lines': { en: 'Lines' },
      'l.item': { en: 'Item' },
    },
  });

  const naturalDoc = compileOrThrow({
    schemaId: 's_native_natural_rows',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        labelKey: 'l.lines',
        fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'l.code' }],
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_lines', colSpan: 1 }],
      },
    ],
    messages: {
      'l.section': { en: 'Order' },
      'l.lines': { en: 'Lines' },
      'l.code': { en: 'Code' },
    },
  });

  const translate = translateFrom({
    'l.section': 'Order',
    'l.lines': 'Lines',
    'l.item': 'Item',
    'l.code': 'Code',
  });

  it('uses container label and position for assigned-key rows instead of raw row_1', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={assignedDoc}
          initialValues={{ f_lines: [{ f_item: 'First' }] }}
          access={accessOf(['f_lines', 'f_item'])}
          idPrefix="rows-assigned"
          idFactory={seededIdFactory('row')}
          showErrors="touched"
        >
          <RenderedForm fields={assignedDoc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Add row'));

    const removeLabels = [...document.querySelectorAll('[role="button"]')]
      .map((element) => element.getAttribute('aria-label') ?? '')
      .filter((label) => label.startsWith('Remove row'));
    expect(removeLabels).toEqual(['Remove row Lines 1', 'Remove row Lines 2']);

    const rows = [...document.querySelectorAll('[data-testid^="row:f_lines:"]')];
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Lines 1', 'Lines 2']);
  });

  it('uses the authored natural key when present and names each row group', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={naturalDoc}
          initialValues={{ f_lines: [{ f_code: 'kitchen' }, { f_code: 'garage' }] }}
          access={accessOf(['f_lines', 'f_code'])}
          idPrefix="rows-natural"
          idFactory={seededIdFactory('row')}
          showErrors="touched"
        >
          <RenderedForm fields={naturalDoc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const removeLabels = [...document.querySelectorAll('[role="button"]')]
      .map((element) => element.getAttribute('aria-label') ?? '')
      .filter((label) => label.startsWith('Remove row'));
    expect(removeLabels).toEqual(['Remove row kitchen', 'Remove row garage']);

    const rows = [...document.querySelectorAll('[data-testid^="row:f_lines:"]')];
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['kitchen', 'garage']);

    // Appending a natural-key row mints a placeholder key (`row_1`) so the engine accepts the
    // row; the accessible group and remove labels must still fall back to label + position rather
    // than speaking `row_1`.
    fireEvent.click(screen.getByLabelText('Add row'));

    const removeLabelsAfterAdd = [...document.querySelectorAll('[role="button"]')]
      .map((element) => element.getAttribute('aria-label') ?? '')
      .filter((label) => label.startsWith('Remove row'));
    expect(removeLabelsAfterAdd).toEqual([
      'Remove row kitchen',
      'Remove row garage',
      'Remove row Lines 3',
    ]);

    const rowsAfterAdd = [...document.querySelectorAll('[data-testid^="row:f_lines:"]')];
    expect(rowsAfterAdd.map((row) => row.getAttribute('aria-label'))).toEqual([
      'kitchen',
      'garage',
      'Lines 3',
    ]);
  });
});

describe('F4: undecided values paint the shared dash on native just like web', () => {
  const summaryAndComputedDoc = compileOrThrow({
    schemaId: 's_native_undecided_dash',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_qty', primitive: 'decimal', control: 'decimal', labelKey: 'l.qty' },
      {
        fieldId: 'f_total',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'l.total',
      },
      {
        fieldId: 'f_secret',
        primitive: 'string',
        control: 'text',
        labelKey: 'l.secret',
      },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'f_qty * 2',
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_qty', colSpan: 1 },
          { kind: 'field', fieldId: 'f_total', colSpan: 1 },
          { kind: 'field', fieldId: 'f_secret', colSpan: 1 },
          {
            kind: 'summary_card',
            titleKey: 'l.summary',
            readouts: [{ labelKey: 'l.readout_total', value: 'f_total' }],
            fields: ['f_total'],
          },
        ],
      },
    ],
    messages: {
      'l.section': { en: 'Amounts' },
      'l.qty': { en: 'Quantity' },
      'l.total': { en: 'Total' },
      'l.secret': { en: 'Secret' },
      'l.summary': { en: 'Summary' },
      'l.readout_total': { en: 'Computed readout' },
    },
  });

  const timeslotReadoutDoc = compileOrThrow({
    schemaId: 's_native_timeslot_readout',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot', labelKey: 'l.slot' }],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
          {
            kind: 'summary_card',
            titleKey: 'l.summary',
            readouts: [
              { labelKey: 'l.readout_slot', value: 'f_slot' },
              {
                labelKey: 'l.readout_other',
                value: {
                  kind: 'literal',
                  domain: 'timeslot',
                  value: {
                    slotId: 'other',
                    localDate: '2026-09-09',
                    start: '2026-09-09T13:00:00.000Z',
                    end: '2026-09-09T14:00:00.000Z',
                  },
                },
              },
            ],
            fields: ['f_slot'],
          },
        ],
      },
    ],
    messages: {
      'l.section': { en: 'Booking' },
      'l.slot': { en: 'Slot' },
      'l.summary': { en: 'Summary' },
      'l.readout_slot': { en: 'Morning readout' },
      'l.readout_other': { en: 'Afternoon readout' },
    },
  });

  const translate = translateFrom({
    'l.section': 'Amounts',
    'l.qty': 'Quantity',
    'l.total': 'Total',
    'l.secret': 'Secret',
    'l.summary': 'Summary',
    'l.readout_total': 'Computed readout',
  });

  it('paints the em dash for undecided readouts, summary fields, and computed controls, and blank for withheld write-only', () => {
    const initialValues: Readonly<Record<string, WireValue>> = {
      f_secret: 'stored secret',
    };
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={summaryAndComputedDoc}
          initialValues={initialValues}
          access={[
            { fieldId: 'f_qty', access: 'read_write' },
            { fieldId: 'f_total', access: 'read_only' },
            { fieldId: 'f_secret', access: 'write_only' },
          ]}
          redacted={[{ fieldId: 'f_secret' }]}
          idPrefix="dash"
          idFactory={seededIdFactory('dash')}
          showErrors="touched"
          valueDisplay={hostCopy('en').display}
        >
          <RenderedForm fields={summaryAndComputedDoc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const totalControl = screen.getByTestId('control:f_total:');
    expect(totalControl.textContent).toContain('Total');
    expect(totalControl.textContent).toContain('—');

    expect(screen.getByText('Computed readout: —')).toBeTruthy();
    expect(screen.getByText('Total: —')).toBeTruthy();

    const secretControl = screen.getByTestId('control:f_secret:');
    expect(secretControl.textContent).not.toContain('—');
  });

  it('words a decided readout through the port the form provider was given', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={summaryAndComputedDoc}
          initialValues={{ f_qty: '2' }}
          access={[
            { fieldId: 'f_qty', access: 'read_write' },
            { fieldId: 'f_total', access: 'read_only' },
            { fieldId: 'f_secret', access: 'write_only' },
          ]}
          idPrefix="port"
          idFactory={seededIdFactory('port')}
          valueDisplay={() => 'Host total'}
        >
          <RenderedForm fields={summaryAndComputedDoc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    // The catalogue format belongs to the copy context; a host that states its own port on the
    // provider has it honoured without cloning that context.
    expect(screen.getByText('Computed readout: Host total')).toBeTruthy();
  });

  it('keeps a host-built readout on the public LayoutTree renderable without a session', () => {
    const node = {
      kind: 'summary_card',
      nodeId: 'host-readout',
      level: 2,
      title: 'Summary',
      readouts: [{ label: 'Confirmed', value: true }],
      fields: [],
    } satisfies RenderNode;
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <LayoutTree nodes={[node]} translate={translate} />
      </HostCopyContext.Provider>,
    );

    // A boolean has no canonical display word: this proves the catalogue still answers, not just
    // that a provider-less tree avoids the required-session hook's throw.
    expect(screen.getByText('Confirmed: Yes')).toBeTruthy();
  });

  it('gives a summary timeslot its domain before falling back to the catalogue', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={timeslotReadoutDoc}
          initialValues={{
            f_slot: {
              slotId: 'morning',
              localDate: '2026-09-09',
              start: '2026-09-09T09:00:00.000Z',
              end: '2026-09-09T11:00:00.000Z',
            },
          }}
          access={[{ fieldId: 'f_slot', access: 'read_only' }]}
          idPrefix="timeslot-readout"
          idFactory={seededIdFactory('timeslot-readout')}
          valueDisplay={(value, primitive) =>
            primitive === 'timeslot' && isRecord(value) && value['slotId'] === 'morning'
              ? 'Morning, 07:00 AEST'
              : undefined
          }
        >
          <RenderedForm
            fields={timeslotReadoutDoc.fields}
            translate={translateFrom({
              'l.section': 'Booking',
              'l.slot': 'Slot',
              'l.summary': 'Summary',
              'l.readout_slot': 'Morning readout',
              'l.readout_other': 'Afternoon readout',
            })}
          />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    expect(screen.getByText('Morning readout: Morning, 07:00 AEST')).toBeTruthy();
    expect(
      screen.getByText('Afternoon readout: 9 September 2026, 1:00 PM–2:00 PM UTC'),
    ).toBeTruthy();
  });

  it('falls back to the catalogue for read-only controls and summary fields', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={timeslotReadoutDoc}
          initialValues={{
            f_slot: {
              slotId: 'morning',
              localDate: '2026-09-09',
              start: '2026-09-09T09:00:00.000Z',
              end: '2026-09-09T11:00:00.000Z',
            },
          }}
          access={[{ fieldId: 'f_slot', access: 'read_only' }]}
          idPrefix="timeslot-readout-fallback"
          idFactory={seededIdFactory('timeslot-readout-fallback')}
          valueDisplay={() => undefined}
        >
          <RenderedForm
            fields={timeslotReadoutDoc.fields}
            translate={translateFrom({
              'l.section': 'Booking',
              'l.slot': 'Slot',
              'l.summary': 'Summary',
              'l.readout_slot': 'Morning readout',
              'l.readout_other': 'Afternoon readout',
            })}
          />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const fallback = '9 September 2026, 9:00 AM–11:00 AM UTC';
    expect(screen.getByTestId('control:f_slot:').textContent).toContain(fallback);
    expect(screen.getByText(`Slot: ${fallback}`)).toBeTruthy();
  });
});

describe('F5: mounted native headings forward RenderNode.level through accessibilityLevel', () => {
  const headingsDoc = compileOrThrow({
    schemaId: 's_native_headings',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          {
            kind: 'group',
            titleKey: 'l.group',
            columns: 1,
            children: [
              { kind: 'heading', titleKey: 'l.heading' },
              { kind: 'sop_block', titleKey: 'l.sop', textKey: 'l.sop_body' },
              { kind: 'field', fieldId: 'f_note', colSpan: 1 },
            ],
          },
        ],
      },
    ],
    messages: {
      'l.section': { en: 'Top section' },
      'l.group': { en: 'Nested group' },
      'l.heading': { en: 'Deep heading' },
      'l.sop': { en: 'Procedure' },
      'l.sop_body': { en: 'Follow the steps.' },
      'l.note': { en: 'Note' },
    },
  });

  const translate = translateFrom({
    'l.section': 'Top section',
    'l.group': 'Nested group',
    'l.heading': 'Deep heading',
    'l.sop': 'Procedure',
    'l.sop_body': 'Follow the steps.',
    'l.note': 'Note',
  });

  it('renders h2, h3, and h4 headings instead of collapsing every header to h1', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={headingsDoc}
          initialValues={{}}
          access={accessOf(['f_note'])}
          idPrefix="headings"
          idFactory={seededIdFactory('headings')}
          showErrors="touched"
        >
          <RenderedForm fields={headingsDoc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const headings = [...document.querySelectorAll('[role="heading"]')].map((element) => ({
      tag: element.tagName,
      label: element.getAttribute('aria-label'),
      level: element.getAttribute('aria-level'),
    }));
    expect(headings).toEqual([
      { tag: 'H2', label: 'Top section', level: '2' },
      { tag: 'H3', label: 'Nested group', level: '3' },
      { tag: 'H4', label: 'Deep heading', level: '4' },
      { tag: 'H4', label: 'Procedure', level: '4' },
    ]);
  });
});
