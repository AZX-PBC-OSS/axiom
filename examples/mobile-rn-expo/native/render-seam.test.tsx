import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider, renderLayout, seededIdFactory, useFormHandle } from '@azx-pbc/axiom-react';
import type { FormHandle, RenderControlNode, RenderNode } from '@azx-pbc/axiom-react';
import { isRecord, isTimeslotValue as runtimeIsTimeslotValue } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  FieldAccess,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  Control,
  ErrorSummary,
  FormFocusProvider,
  HostActionsContext,
  HostCopyContext,
  LayoutTree,
  RenderedForm,
  hostCopy,
  isTimeslotValue,
} from '@azx-pbc/axiom-native';
import type { HostAbortSignal, HostActions } from '@azx-pbc/axiom-native';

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
 * - The root door publishes the runtime's canonical `timeslot` guard by reference, so a device
 *   control and the engine judge one slot by one rule.
 * - Rows and the controls inside them mount on the session's `renderKey`, so an in-place
 *   natural-key edit keeps every element (and its local draft, focus and host capture) where it
 *   was while the committed `testID`, focus registration and summary shortcut follow the new key.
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

/** The catalogue labels both row fixtures below declare, shared so one `translate` reads both. */
const ROW_LABELS: Readonly<Record<string, string>> = {
  'l.section': 'Assessment',
  'l.site': 'Site',
  'l.lines': 'Lines',
  'l.code': 'Code',
  'l.note': 'Note',
  'l.count': 'Count',
  'l.duration': 'Duration',
  'l.location': 'Location',
  'l.start': 'Start',
  'l.barcode': 'Barcode',
  'l.photos': 'Photos',
  'l.signature': 'Signature',
  'l.rooms': 'Rooms',
  'l.number': 'Room number',
};

const rowTranslate = translateFrom(ROW_LABELS);

function rowMessages(keys: readonly string[]): Readonly<Record<string, { readonly en: string }>> {
  return Object.fromEntries(keys.map((key) => [key, { en: ROW_LABELS[key] ?? key }]));
}

const MEDIA: WireRecord = {
  id: 'm_existing',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  byteSize: 4096,
  status: 'READY',
  tags: [],
};

/**
 * One natural-key row holding a required member and the four drafting controls covered below.
 *
 * Editing `f_code` in place rewrites the row's committed `rowKey`/`bindingKey` on every
 * keystroke, so this record is where a row re-keyed on the address would remount mid-typing.
 * `f_note` is required and unanswered, so the announced summary holds a row-scoped shortcut whose
 * focus target is the row's own committed key.
 */
const ROW_DOCUMENT = compileOrThrow({
  schemaId: 's_native_row_identity',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_site', primitive: 'string', control: 'text', labelKey: 'l.site' },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      labelKey: 'l.lines',
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'l.code' },
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          required: true,
          labelKey: 'l.note',
        },
        {
          fieldId: 'f_count',
          primitive: 'quantity',
          control: 'quantity',
          units: ['kg', 'lb'],
          scale: 1,
          labelKey: 'l.count',
        },
        {
          fieldId: 'f_duration',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
          labelKey: 'l.duration',
        },
        { fieldId: 'f_location', primitive: 'coordinate', control: 'map', labelKey: 'l.location' },
        { fieldId: 'f_start', primitive: 'time', control: 'time', labelKey: 'l.start' },
        { fieldId: 'f_barcode', primitive: 'string', control: 'barcode', labelKey: 'l.barcode' },
        {
          fieldId: 'f_photos',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
          labelKey: 'l.photos',
        },
        {
          fieldId: 'f_signature',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_site'],
          labelKey: 'l.signature',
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
      children: [
        { kind: 'field', fieldId: 'f_site', colSpan: 1 },
        { kind: 'field', fieldId: 'f_lines', colSpan: 1 },
      ],
    },
  ],
  messages: rowMessages([
    'l.section',
    'l.site',
    'l.lines',
    'l.code',
    'l.note',
    'l.count',
    'l.duration',
    'l.location',
    'l.start',
    'l.barcode',
    'l.photos',
    'l.signature',
  ]),
});

/**
 * The same shape with an integer natural key, so the row keys on the wire are numbers.
 *
 * The Add row button mints a text placeholder (`row_1`), which an integer key cannot hold, so this
 * list is only ever renamed in place.
 */
const INTEGER_KEY_DOCUMENT = compileOrThrow({
  schemaId: 's_native_integer_row_identity',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_rooms',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_number' },
      labelKey: 'l.rooms',
      fields: [
        { fieldId: 'f_number', primitive: 'integer', control: 'integer', labelKey: 'l.number' },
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
  messages: rowMessages(['l.section', 'l.rooms', 'l.number']),
});

/** Publishes the session's handle to a suite that calls `reset()` from outside the tree. */
function HandleBridge({ publish }: { readonly publish: (handle: FormHandle) => void }): null {
  const handle = useFormHandle();
  useLayoutEffect(() => {
    publish(handle);
  }, [handle, publish]);
  return null;
}

/** Every declared field, including the members nested inside a repeating record. */
function declaredFieldIds(fields: readonly CompiledField[]): readonly string[] {
  return fields.flatMap((field) => [field.fieldId, ...declaredFieldIds(field.fields ?? [])]);
}

interface FormSurfaceProps {
  readonly schema: CompiledSchema;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly idPrefix: string;
  readonly host?: HostActions | undefined;
  readonly onHandle?: ((handle: FormHandle) => void) | undefined;
}

/** One document opened as a real session, with the announced summary beside the form it targets. */
function FormSurface({ schema, values, idPrefix, host, onHandle }: FormSurfaceProps): ReactElement {
  const form = (
    <FormProvider
      compiled={schema}
      initialValues={values}
      access={accessOf(declaredFieldIds(schema.fields))}
      idPrefix={idPrefix}
      idFactory={seededIdFactory(idPrefix)}
      showErrors="touched"
    >
      <FormFocusProvider>
        <ErrorSummary translate={rowTranslate} />
        <RenderedForm fields={schema.fields} translate={rowTranslate} />
      </FormFocusProvider>
      {onHandle === undefined ? null : <HandleBridge publish={onHandle} />}
    </FormProvider>
  );
  return host === undefined ? (
    form
  ) : (
    <HostActionsContext.Provider value={host}>{form}</HostActionsContext.Provider>
  );
}

/** One member node from the row fixture, for a host that reuses a Control across rows. */
function rowControlNode(fieldId: string): RenderControlNode {
  const [records] = renderLayout({
    layout: [{ kind: 'field', nodeId: 'selected', fieldId: 'f_lines', colSpan: 1, visible: true }],
    fields: ROW_DOCUMENT.fields,
    translate: rowTranslate,
  });
  if (records?.kind !== 'records') throw new Error('the row fixture paints no rows');
  const member = records.members.find((node) => node.kind === 'field' && node.fieldId === fieldId);
  if (member?.kind !== 'field') throw new Error(`the row fixture paints no ${fieldId} control`);
  return member;
}

/** A single row member, rebound in place as a host-controlled reader moves between rows. */
function RowControlSurface({
  fieldId,
  rowKey,
}: {
  readonly fieldId: string;
  readonly rowKey: string;
}): ReactElement {
  return (
    <FormProvider
      compiled={ROW_DOCUMENT}
      initialValues={{ f_lines: [{ f_code: 'kitchen' }, { f_code: 'garage' }] }}
      access={accessOf(declaredFieldIds(ROW_DOCUMENT.fields))}
      idPrefix="row-control-switch"
      idFactory={seededIdFactory('row-control-switch')}
      showErrors="touched"
    >
      <Control node={rowControlNode(fieldId)} rowKey={rowKey} translate={rowTranslate} />
    </FormProvider>
  );
}

/** The painted control region for one member of one row. */
function controlIn(rowKey: string | number, fieldId: string): HTMLElement {
  return screen.getByTestId(`control:${fieldId}:${String(rowKey)}`);
}

/** The text entry inside one member's painted control. */
function entryIn(rowKey: string | number, fieldId: string): HTMLInputElement {
  const input = controlIn(rowKey, fieldId).querySelector('input');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`${fieldId} in row ${String(rowKey)} paints no text entry`);
  }
  return input;
}

/** One coordinate member entry, which the composite control gives its own test id. */
function coordinateIn(rowKey: string | number, member: 'latitude' | 'longitude'): HTMLInputElement {
  const input = screen.getByTestId(`coordinate:f_location:${String(rowKey)}:${member}`);
  if (!(input instanceof HTMLInputElement)) throw new Error(`no ${member} entry`);
  return input;
}

/** The entry a drafting control owns in one row. */
function draftEntryIn(rowKey: string, fieldId: string): HTMLInputElement {
  return fieldId === 'f_location' ? coordinateIn(rowKey, 'latitude') : entryIn(rowKey, fieldId);
}

/** The signature the host is asked for, recorded at the request boundary. */
interface SignatureRequest {
  readonly fieldId: string;
  readonly rowKey: string | number | undefined;
  readonly signal: HostAbortSignal | undefined;
}

interface SignatureHost {
  readonly actions: HostActions;
  readonly requests: () => readonly SignatureRequest[];
  /** Answers the pending signature, as a signing sheet that closed without a failure does. */
  readonly settle: () => Promise<void>;
}

function signatureHost(): SignatureHost {
  const answer = Promise.withResolvers<string | undefined>();
  const requests: SignatureRequest[] = [];
  return {
    actions: {
      captureSignature: (fieldId, request) => {
        requests.push({ fieldId, rowKey: request?.rowKey, signal: request?.signal });
        return answer.promise;
      },
    },
    requests: () => requests,
    settle: async () => {
      answer.resolve(undefined);
      await answer.promise;
    },
  };
}

/** Types one whole value into an entry, as the platform dispatches it on a change. */
function typeInto(entry: HTMLInputElement, value: string): void {
  fireEvent.change(entry, { target: { value } });
}

describe('rows and controls mount on the session render key', () => {
  it('keeps a string natural-key row and its entry mounted and focused across in-place edits', () => {
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }, { f_code: 'garage' }] }}
        idPrefix="row-identity"
      />,
    );
    const entry = entryIn('kitchen', 'f_code');
    const control = controlIn('kitchen', 'f_code');
    const sibling = entryIn('garage', 'f_code');
    entry.focus();

    for (const next of ['kitchen9', 'kitchen99']) {
      typeInto(entry, next);
      // The committed address moved: the row's test id, its accessible name and the control's test
      // id all name the new key.
      expect(screen.getByTestId(`row:f_lines:${next}`).getAttribute('aria-label')).toBe(next);
      expect(controlIn(next, 'f_code')).toBe(control);
      // The elements did not: the same entry node is still the one holding focus.
      expect(entryIn(next, 'f_code')).toBe(entry);
      expect(document.activeElement).toBe(entry);
    }

    expect(screen.queryByTestId('row:f_lines:kitchen')).toBeNull();
    expect(screen.queryByTestId('row:f_lines:kitchen9')).toBeNull();
    expect(entryIn('garage', 'f_code')).toBe(sibling);
  });

  it('keeps a newly appended natural-key row mounted while its authored key is typed', () => {
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }] }}
        idPrefix="row-identity-append"
      />,
    );
    fireEvent.click(screen.getByLabelText('Add row'));

    // Appending moves focus into the new row's first member, which is the key itself.
    const added = entryIn('row_1', 'f_code');
    expect(document.activeElement).toBe(added);

    for (const next of ['pantry', 'pantry9']) {
      typeInto(added, next);
      expect(entryIn(next, 'f_code')).toBe(added);
      expect(document.activeElement).toBe(added);
    }

    expect(screen.queryByTestId('row:f_lines:row_1')).toBeNull();
    expect(screen.queryByTestId('row:f_lines:pantry')).toBeNull();
  });

  it('keeps an integer natural-key row mounted while its digits are typed', () => {
    render(
      <FormSurface
        schema={INTEGER_KEY_DOCUMENT}
        values={{ f_rooms: [{ f_number: 1 }] }}
        idPrefix="row-identity-integer"
      />,
    );
    const entry = entryIn(1, 'f_number');
    entry.focus();

    for (const next of ['12', '123']) {
      typeInto(entry, next);
      expect(screen.getByTestId(`row:f_rooms:${next}`)).toBeDefined();
      expect(entryIn(next, 'f_number')).toBe(entry);
      expect(document.activeElement).toBe(entry);
    }

    expect(screen.queryByTestId('row:f_rooms:1')).toBeNull();
    expect(entryIn(123, 'f_number').value).toBe('123');
  });

  it('points the summary shortcut at the renamed row without remounting the control it focuses', () => {
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }, { f_code: 'garage', f_note: 'checked' }] }}
        idPrefix="row-identity-summary"
      />,
    );
    const note = entryIn('kitchen', 'f_note');
    const code = entryIn('kitchen', 'f_code');

    const shortcut = (name: RegExp): HTMLElement =>
      within(screen.getByRole('status')).getByRole('button', { name });
    fireEvent.click(shortcut(/in kitchen still needs an answer/u));
    expect(document.activeElement).toBe(note);

    typeInto(code, 'kitchenA');

    // The registration and the summary's target both moved to the committed key: the shortcut still
    // names and reaches the same mounted entry under its new key.
    expect(entryIn('kitchenA', 'f_note')).toBe(note);
    fireEvent.click(shortcut(/in kitchenA still needs an answer/u));
    expect(document.activeElement).toBe(note);
  });

  it('keeps an inline required failure text node mounted across a natural-key rename', () => {
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }] }}
        idPrefix="row-identity-error-node"
      />,
    );
    const note = entryIn('kitchen', 'f_note');
    const code = entryIn('kitchen', 'f_code');
    fireEvent.blur(note);

    const failure = within(controlIn('kitchen', 'f_note')).getByText(/required/iu);
    typeInto(code, 'kitchenA');

    const failureAfter = within(controlIn('kitchenA', 'f_note')).getByText(/required/iu);
    expect(failureAfter).toBe(failure);
  });

  it('uses the renamed row key for move and remove focus restoration', () => {
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }, { f_code: 'garage' }] }}
        idPrefix="row-identity-structural-focus"
      />,
    );
    typeInto(entryIn('kitchen', 'f_code'), 'kitchenA');

    fireEvent.click(screen.getByRole('button', { name: 'Move kitchenA down' }));
    expect(screen.getByText('kitchenA is now at position 2 of 2.')).toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move kitchenA up' }));

    fireEvent.click(screen.getByRole('button', { name: 'Remove row kitchenA' }));
    expect(screen.queryByTestId('row:f_lines:kitchenA')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove row garage' }));
  });
});

describe('row-local drafts and host work follow the mounted row lifetime', () => {
  it.each([
    { fieldId: 'f_count', draft: '-' },
    { fieldId: 'f_duration', draft: '1.5' },
    { fieldId: 'f_location', draft: '12.' },
    { fieldId: 'f_start', draft: '09:3' },
  ] as const)(
    'abandons the $fieldId draft when its control leaves a row and returns',
    ({ fieldId, draft }) => {
      const view = render(<RowControlSurface fieldId={fieldId} rowKey="kitchen" />);
      typeInto(draftEntryIn('kitchen', fieldId), draft);
      expect(draftEntryIn('kitchen', fieldId).value).toBe(draft);

      view.rerender(<RowControlSurface fieldId={fieldId} rowKey="garage" />);
      expect(draftEntryIn('garage', fieldId).value).toBe('');
      view.rerender(<RowControlSurface fieldId={fieldId} rowKey="kitchen" />);
      expect(draftEntryIn('kitchen', fieldId).value).toBe('');
    },
  );

  it('abandons a write refusal when its control leaves a row and returns', () => {
    const view = render(<RowControlSurface fieldId="f_code" rowKey="kitchen" />);
    typeInto(entryIn('kitchen', 'f_code'), '');
    expect(within(controlIn('kitchen', 'f_code')).getByRole('alert')).toBeDefined();

    view.rerender(<RowControlSurface fieldId="f_code" rowKey="garage" />);
    expect(within(controlIn('garage', 'f_code')).queryByRole('alert')).toBeNull();
    view.rerender(<RowControlSurface fieldId="f_code" rowKey="kitchen" />);
    expect(within(controlIn('kitchen', 'f_code')).queryByRole('alert')).toBeNull();
  });

  it('keeps every sibling member draft while the row key is edited', () => {
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }] }}
        idPrefix="row-identity-drafts"
      />,
    );
    const code = entryIn('kitchen', 'f_code');
    const count = entryIn('kitchen', 'f_count');
    const duration = entryIn('kitchen', 'f_duration');
    const latitude = coordinateIn('kitchen', 'latitude');
    const start = entryIn('kitchen', 'f_start');

    // Each entry holds keystrokes the wire cannot take yet: a lone sign, a fractional duration,
    // half a coordinate, and a partial time.
    typeInto(count, '-');
    typeInto(duration, '1.5');
    typeInto(latitude, '12.');
    typeInto(start, '09:3');
    expect(count.value).toBe('-');
    expect(duration.value).toBe('1.5');
    expect(latitude.value).toBe('12.');
    expect(start.value).toBe('09:3');

    typeInto(code, 'kitchenA');

    expect(entryIn('kitchenA', 'f_count')).toBe(count);
    expect(count.value).toBe('-');
    expect(entryIn('kitchenA', 'f_duration')).toBe(duration);
    expect(duration.value).toBe('1.5');
    expect(coordinateIn('kitchenA', 'latitude')).toBe(latitude);
    expect(latitude.value).toBe('12.');
    expect(entryIn('kitchenA', 'f_start')).toBe(start);
    expect(start.value).toBe('09:3');
  });

  it('keeps a signature capture the row asked for in flight while the row key is edited', async () => {
    const host = signatureHost();
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }] }}
        idPrefix="row-identity-capture"
        host={host.actions}
      />,
    );
    const captured = controlIn('kitchen', 'f_signature');
    const button = within(captured).getByRole('button');
    fireEvent.click(button);

    expect(host.requests()).toHaveLength(1);
    const request = host.requests()[0];
    expect(request?.fieldId).toBe('f_signature');
    expect(request?.rowKey).toBe('kitchen');
    expect(request?.signal?.aborted).toBe(false);
    expect(button.getAttribute('aria-busy')).toBe('true');

    typeInto(entryIn('kitchen', 'f_code'), 'kitchenA');

    // The capture belongs to the row, not to the key it was started under: no second request, the
    // signal stays live and the control stays mounted and busy.
    expect(host.requests()).toHaveLength(1);
    expect(controlIn('kitchenA', 'f_signature')).toBe(captured);
    expect(within(captured).getByRole('button')).toBe(button);
    expect(request?.signal?.aborted).toBe(false);
    expect(button.getAttribute('aria-busy')).toBe('true');

    await act(async () => {
      await host.settle();
    });
    // The answer still belongs to the mounted binding: the entry returns to rest, with no failure.
    expect(button.getAttribute('aria-busy')).not.toBe('true');
    expect(within(captured).queryByRole('alert')).toBeNull();
  });

  it('appends a media-list answer to the row renamed while its picker was open', async () => {
    const concurrent: WireRecord = { ...MEDIA, id: 'm_concurrent' };
    const captured: WireRecord = { ...MEDIA, id: 'm_captured' };
    const pending = Promise.withResolvers<WireRecord | undefined>();
    const requests: (HostAbortSignal | undefined)[] = [];
    let handle: FormHandle | undefined;
    const host: HostActions = {
      captureMedia: (_fieldId, request) => {
        requests.push(request?.signal);
        return pending.promise;
      },
    };
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen', f_photos: [MEDIA] }] }}
        idPrefix="row-identity-media-list"
        host={host}
        onHandle={(next) => {
          handle = next;
        }}
      />,
    );
    const control = controlIn('kitchen', 'f_photos');
    const attach = within(control).getByRole('button', { name: /Attach file/u });
    fireEvent.click(attach);

    typeInto(entryIn('kitchen', 'f_code'), 'kitchenA');
    expect(controlIn('kitchenA', 'f_photos')).toBe(control);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.aborted).toBe(false);
    expect(within(control).getByRole('button', { name: /Attach file/u })).toBe(attach);

    act(() => {
      // A host write under the new address must survive the picker answer as well.
      handle?.setValue('f_photos', [MEDIA, concurrent], 'kitchenA');
    });
    await act(async () => {
      pending.resolve(captured);
      await pending.promise;
    });

    expect(handle?.getValues()['f_lines']).toEqual([
      { f_code: 'kitchenA', f_photos: [MEDIA, concurrent, captured] },
    ]);
    expect(within(control).getAllByRole('button', { name: /^Remove /u })).toHaveLength(3);
  });

  it('commits a barcode scan to the row renamed while its scanner was open', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const requests: (HostAbortSignal | undefined)[] = [];
    const host: HostActions = {
      scanBarcode: (_fieldId, request) => {
        requests.push(request?.signal);
        return pending.promise;
      },
    };
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }] }}
        idPrefix="row-identity-barcode"
        host={host}
      />,
    );
    const control = controlIn('kitchen', 'f_barcode');
    const scan = within(control).getByRole('button', { name: /Scan barcode/u });
    fireEvent.click(scan);

    typeInto(entryIn('kitchen', 'f_code'), 'kitchenA');
    expect(controlIn('kitchenA', 'f_barcode')).toBe(control);
    expect(within(control).getByRole('button', { name: /Scan barcode/u })).toBe(scan);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.aborted).toBe(false);

    await act(async () => {
      pending.resolve('SCANNED-1');
      await pending.promise;
    });

    expect(entryIn('kitchenA', 'f_barcode').value).toBe('SCANNED-1');
    expect(requests[0]?.aborted).toBe(false);
  });

  it('clears every surviving draft and cancels the capture when the session resets', async () => {
    const host = signatureHost();
    let handle: FormHandle | undefined;
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }] }}
        idPrefix="row-identity-reset"
        host={host.actions}
        onHandle={(next) => {
          handle = next;
        }}
      />,
    );
    const count = entryIn('kitchen', 'f_count');
    const duration = entryIn('kitchen', 'f_duration');
    const latitude = coordinateIn('kitchen', 'latitude');
    const start = entryIn('kitchen', 'f_start');
    typeInto(count, '-');
    typeInto(duration, '1.5');
    typeInto(latitude, '12.');
    typeInto(start, '09:3');
    fireEvent.click(within(controlIn('kitchen', 'f_signature')).getByRole('button'));
    typeInto(entryIn('kitchen', 'f_code'), 'kitchenA');

    expect(host.requests()[0]?.signal?.aborted).toBe(false);
    expect(entryIn('kitchenA', 'f_count').value).toBe('-');

    await act(async () => {
      handle?.reset();
    });

    // The record is back at its initial key, and the reset minted fresh mounted identities: the
    // drafts and the capture belonged to the record that is gone.
    expect(host.requests()[0]?.signal?.aborted).toBe(true);
    expect(entryIn('kitchen', 'f_count')).not.toBe(count);
    expect(entryIn('kitchen', 'f_count').value).toBe('');
    expect(entryIn('kitchen', 'f_duration')).not.toBe(duration);
    expect(entryIn('kitchen', 'f_duration').value).toBe('');
    expect(coordinateIn('kitchen', 'latitude')).not.toBe(latitude);
    expect(coordinateIn('kitchen', 'latitude').value).toBe('');
    expect(entryIn('kitchen', 'f_start')).not.toBe(start);
    expect(entryIn('kitchen', 'f_start').value).toBe('');
    expect(
      within(controlIn('kitchen', 'f_signature')).getByRole('button').getAttribute('aria-busy'),
    ).not.toBe('true');
    expect(within(controlIn('kitchen', 'f_signature')).queryByRole('alert')).toBeNull();
  });

  it('does not carry a draft into the row that replaces the one it was typed in', () => {
    render(
      <FormSurface
        schema={ROW_DOCUMENT}
        values={{ f_lines: [{ f_code: 'kitchen' }] }}
        idPrefix="row-identity-replace"
      />,
    );
    const count = entryIn('kitchen', 'f_count');
    typeInto(count, '-');
    expect(count.value).toBe('-');

    fireEvent.click(screen.getByLabelText('Remove row kitchen'));
    fireEvent.click(screen.getByLabelText('Add row'));

    const replacement = entryIn('row_1', 'f_count');
    expect(replacement).not.toBe(count);
    expect(replacement.value).toBe('');
  });
});

describe('the native root door', () => {
  const slot = {
    slotId: 'slot-1',
    localDate: '2026-09-02',
    start: '2026-09-02T09:00:00.000Z',
    end: '2026-09-02T10:00:00.000Z',
  };

  it('publishes the runtime canonical timeslot guard by reference', () => {
    expect(isTimeslotValue).toBe(runtimeIsTimeslotValue);
    expect(isTimeslotValue(slot)).toBe(true);
    expect(isTimeslotValue({ ...slot, localDate: '2026-02-30' })).toBe(false);
  });
});
