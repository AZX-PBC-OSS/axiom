import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import {
  ErrorSummary,
  FormFocusProvider,
  HOST_COPY_LOCALES,
  HostCopyContext,
  RenderedForm,
  hostCopy,
} from '@azx-pbc/axiom-native';

/**
 * Verifies that native rendering and value formatting across every shipped locale execute without
 * invoking `Intl` or host prototype locale methods (`Number#toLocaleString`, `Array#toLocaleString`,
 * `Date#toLocale*String`, `String#localeCompare`), matching the Hermes ES2022 runtime floor.
 */

afterEach(cleanup);

async function withPoisonedHostLocales(
  run: (calls: readonly string[]) => void | Promise<void>,
): Promise<void> {
  const calls: string[] = [];
  const restore: (() => void)[] = [];

  const poison = (name: string): (() => never) => {
    return function poisonedHostLocaleApi(): never {
      calls.push(name);
      throw new Error(`${name} was invoked during native rendering or formatting`);
    };
  };

  const replace = (holder: object, key: string, label: string): void => {
    const previous = Object.getOwnPropertyDescriptor(holder, key);
    if (previous === undefined) return;
    Object.defineProperty(holder, key, {
      configurable: true,
      writable: true,
      value: poison(label),
    });
    restore.push(() => {
      Object.defineProperty(holder, key, previous);
    });
  };

  for (const key of [
    'DateTimeFormat',
    'NumberFormat',
    'PluralRules',
    'RelativeTimeFormat',
    'ListFormat',
    'DisplayNames',
    'Collator',
    'Segmenter',
    'DurationFormat',
  ]) {
    replace(Intl, key, `Intl.${key}`);
  }
  replace(Number.prototype, 'toLocaleString', 'Number.prototype.toLocaleString');
  replace(Array.prototype, 'toLocaleString', 'Array.prototype.toLocaleString');
  replace(Date.prototype, 'toLocaleString', 'Date.prototype.toLocaleString');
  replace(Date.prototype, 'toLocaleDateString', 'Date.prototype.toLocaleDateString');
  replace(Date.prototype, 'toLocaleTimeString', 'Date.prototype.toLocaleTimeString');
  replace(String.prototype, 'localeCompare', 'String.prototype.localeCompare');

  try {
    await run(calls);
  } finally {
    for (const undo of restore.reverse()) undo();
    cleanup();
  }
}

const SLOT = {
  slotId: 'slot_1',
  localDate: '2026-09-10',
  start: '2026-09-09T23:00:00.000Z',
  end: '2026-09-10T01:00:00.000Z',
} as const;

const MEDIA: WireRecord = {
  id: 'm_internal_9',
  mime: 'image/jpeg',
  byteSize: 4100,
  sha256: 'a'.repeat(64),
  tags: [],
  status: 'CAPTURED',
};

function multiPrimitiveSchema(): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 's_native_locale_free',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_dec', primitive: 'decimal', control: 'decimal', labelKey: 'l.dec' },
        {
          fieldId: 'f_money',
          primitive: 'money',
          control: 'money',
          currency: 'EUR',
          scale: 2,
          labelKey: 'l.money',
        },
        {
          fieldId: 'f_qty',
          primitive: 'quantity',
          control: 'quantity',
          units: ['sqm'],
          scale: 2,
          labelKey: 'l.qty',
        },
        {
          fieldId: 'f_dur',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
          labelKey: 'l.dur',
        },
        { fieldId: 'f_date', primitive: 'date', control: 'date', labelKey: 'l.date' },
        { fieldId: 'f_instant', primitive: 'instant', control: 'datetime', labelKey: 'l.instant' },
        {
          fieldId: 'f_slot',
          primitive: 'timeslot',
          control: 'timeslot',
          optionSource: { kind: 'host', sourceId: 's_slots' },
          labelKey: 'l.slot',
        },
        { fieldId: 'f_addr', primitive: 'address', control: 'address', labelKey: 'l.addr' },
        { fieldId: 'f_coord', primitive: 'coordinate', control: 'map', labelKey: 'l.coord' },
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.photo',
        },
        {
          fieldId: 'f_req',
          primitive: 'string',
          control: 'text',
          required: true,
          labelKey: 'l.req',
        },
      ],
      messages: {
        'l.section': { en: 'Overview' },
        'l.dec': { en: 'Rate' },
        'l.money': { en: 'Fee' },
        'l.qty': { en: 'Area' },
        'l.dur': { en: 'Duration' },
        'l.date': { en: 'Date' },
        'l.instant': { en: 'Recorded at' },
        'l.slot': { en: 'Window' },
        'l.addr': { en: 'Address' },
        'l.coord': { en: 'Location' },
        'l.photo': { en: 'Photo' },
        'l.req': { en: 'Reference' },
      },
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_dec', colSpan: 1 },
            { kind: 'field', fieldId: 'f_money', colSpan: 1 },
            { kind: 'field', fieldId: 'f_qty', colSpan: 1 },
            { kind: 'field', fieldId: 'f_dur', colSpan: 1 },
            { kind: 'field', fieldId: 'f_date', colSpan: 1 },
            { kind: 'field', fieldId: 'f_instant', colSpan: 1 },
            { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
            { kind: 'field', fieldId: 'f_addr', colSpan: 1 },
            { kind: 'field', fieldId: 'f_coord', colSpan: 1 },
            { kind: 'field', fieldId: 'f_photo', colSpan: 1 },
            { kind: 'field', fieldId: 'f_req', colSpan: 1 },
          ],
        },
      ],
    }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

describe('Hermes-safe native rendering and formatting without host locale APIs', () => {
  it('formats all value types across all nine shipped locales with prototype locale methods poisoned', async () => {
    await withPoisonedHostLocales((calls) => {
      for (const locale of HOST_COPY_LOCALES) {
        const copy = hostCopy(locale);
        expect(copy.display('12345.67', 'decimal')).toBeDefined();
        expect(copy.display({ minor: '123450', currency: 'EUR', scale: 2 }, 'money')).toBeDefined();
        expect(copy.display({ value: '1234.5', unit: 'sqm' }, 'quantity')).toBeDefined();
        expect(copy.display({ amount: 2, unit: 'hours' }, 'duration')).toBeDefined();
        expect(copy.display('2026-09-09', 'date')).toBeDefined();
        expect(copy.display('2026-09-09T23:00:00.000Z', 'instant')).toBeDefined();
        expect(copy.display(SLOT, 'timeslot')).toBeDefined();
        expect(
          copy.display({ line1: '1 Main St', city: 'Paris', country: 'FR' }, 'address'),
        ).toBeDefined();
        expect(
          copy.display(
            { latitude: '48.8566', longitude: '2.3522', accuracy: '12.5' },
            'coordinate',
          ),
        ).toBeDefined();
        expect(copy.display(MEDIA, 'media_ref')).not.toContain('m_internal_9');
        expect(copy.display([{ label: 'a' }, { label: 'b' }], 'array', 'record')).toBeDefined();
        expect(
          copy.mediaConstraint('Photo', 'maxBytes', 5_000_000, 12_500_000).length,
        ).toBeGreaterThan(0);
        expect(copy.cacheDraftBody('2026-09-09T23:00:00.000Z').length).toBeGreaterThan(0);
      }
      expect(calls).toEqual([]);
    });
  });

  it('mounts RenderedForm and ErrorSummary across locales with prototype locale methods poisoned', async () => {
    const schema = multiPrimitiveSchema();
    const loader: OptionLoader = async () => ({
      items: [{ value: SLOT, labelKey: '' }],
      nextCursor: null,
    });

    await withPoisonedHostLocales(async (calls) => {
      for (const locale of ['en', 'fr', 'de', 'ar', 'zh'] as const) {
        const copy = hostCopy(locale);
        const { container, unmount } = render(
          <HostCopyContext.Provider value={copy}>
            <FormProvider
              compiled={schema}
              initialValues={{
                f_dec: '12345.67',
                f_money: { minor: '123450', currency: 'EUR', scale: 2 },
                f_qty: { value: '1234.5', unit: 'sqm' },
                f_dur: { amount: 90, unit: 'minutes' },
                f_date: '2026-09-09',
                f_instant: '2026-09-09T23:00:00.000Z',
                f_slot: SLOT,
                f_addr: { line1: '1 Main St', city: 'Paris', country: 'FR' },
                f_coord: { latitude: '48.8566', longitude: '2.3522', accuracy: '12.5' },
                f_photo: MEDIA,
              }}
              access={schema.fields.map((field) => ({
                fieldId: field.fieldId,
                access:
                  field.fieldId === 'f_req' ? ('read_write' as const) : ('read_only' as const),
              }))}
              idPrefix={`locale-free-${locale}`}
              idFactory={seededIdFactory(`locale-free-${locale}`)}
              optionSources={{ s_slots: loader }}
            >
              <FormFocusProvider>
                <ErrorSummary translate={(key) => key} />
                <RenderedForm translate={(key) => key} />
              </FormFocusProvider>
            </FormProvider>
          </HostCopyContext.Provider>,
        );

        const expectedSlot = copy.display(SLOT, 'timeslot') ?? '';
        expect(await screen.findByText(expectedSlot)).toBeDefined();
        expect(container.textContent).not.toContain('m_internal_9');
        expect(screen.getByRole('status').textContent).toContain('l.req');
        unmount();
      }
      expect(calls).toEqual([]);
    });
  });
});
