// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type {
  CompiledMessage,
  CompiledSchema,
  OptionItem,
  OptionPage,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  PreviewFormProvider,
  seededIdFactory,
  useField,
  useFormHandle,
} from '@azx-pbc/axiom-react';
import type { OptionLoader, RenderTranslate, ValueDisplay } from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';
import { FormCopyContext, formCopy } from '../copy.js';
import type { FormCopy } from '../copy.js';
import { useValueDisplay } from '../display.js';
import { HostActionsContext, LocaleContext } from '../host.js';
import { RenderedForm } from '../render/dom.js';
import { ScheduleField } from '../schedule/SchedulePicker.js';
import { durationLabel, isTimeslotValue, slotOf } from '../schedule/timeslot.js';
import { message } from './compiled-message.js';

/**
 * The scheduler a `timeslot` field paints: which windows it offers, what they are called, and
 * what it says when it can offer none.
 *
 * Every case reads the painted listbox, the status line and the record through the session
 * binding, never the source: the label, the availability sentence, the further-page action and
 * the refusal are what a reader is answered with, and the binding is what a press wrote.
 */

afterEach(cleanup);

/** A window with the UTC instants a host page states. */
function slot(id: string, localDate: string, start: string, end: string): TimeslotValue {
  return { slotId: id, localDate, start, end };
}

/** A page of unlabelled windows, so each case says which label order it is testing. */
function pageOf(...values: readonly TimeslotValue[]): OptionPage {
  return { items: values.map((value) => ({ labelKey: '', value })), nextCursor: null };
}

const LABELS: Readonly<Record<string, string>> = {
  'l.slot': 'Visit slot',
  'l.morning': 'Morning visit',
  'l.kind': 'Kind',
  'l.a': 'First',
  'm.taken': 'Another party booked this window',
};

/** The host's own translator: labels by key, and one sentence that states a parameter. */
const translate: RenderTranslate = (key, params) =>
  key === 'm.taken'
    ? `${LABELS[key] ?? key} (${String(params?.['who'] ?? '')})`
    : (LABELS[key] ?? key);

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.slot': { en: message('Visit slot') },
  'l.morning': { en: message('Morning visit') },
  'l.kind': { en: message('Kind') },
  'l.a': { en: message('First') },
  'm.taken': { en: message('Another party booked this window') },
};

/** The one-field document a scheduler is painted from. */
function timeslotSchema(): CompiledSchema {
  return {
    schemaId: 'schedule_picker',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        labelKey: 'l.slot',
        optionSource: { kind: 'host', sourceId: 's_slot' },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.slot',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_slot', colSpan: 1 }],
      },
    ],
    messages: MESSAGES,
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/** A timeslot whose availability is keyed by a sibling answer. */
function dependentSchema(): CompiledSchema {
  return {
    ...timeslotSchema(),
    fields: [
      {
        fieldId: 'f_kind',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.kind',
        options: [
          { code: 'a', labelKey: 'l.a' },
          { code: 'b', labelKey: 'l.a' },
        ],
      },
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        labelKey: 'l.slot',
        optionSource: { kind: 'host', sourceId: 's_slot', dependsOn: ['f_kind'] },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.slot',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_kind', colSpan: 1 },
          { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
        ],
      },
    ],
  };
}

/** The record the session holds, read through the binding rather than through the markup. */
function FieldValueReader(): ReactElement {
  const field = useField('f_slot');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

interface MountOptions {
  readonly page?: OptionPage | (() => Promise<OptionPage>);
  readonly initial?: WireValue;
  readonly locale?: string;
  readonly copy?: FormCopy;
  readonly schema?: CompiledSchema;
  readonly access?: readonly {
    readonly fieldId: string;
    readonly access: 'read_write' | 'read_only' | 'hidden';
  }[];
  readonly actions?: { readonly nativeTimeslot?: boolean };
  readonly loader?: OptionLoader;
  readonly translate?: RenderTranslate;
  readonly valueDisplay?: ValueDisplay;
  readonly handle?: { current: ReturnType<typeof useFormHandle> | undefined };
}

/** The scheduler mounted in a session, with one value reader for its field. */
function mountSchedule(options: MountOptions = {}): HTMLElement {
  const schema = options.schema ?? timeslotSchema();
  const handle = options.handle;
  function CaptureHandle(): null {
    const captured = useFormHandle();
    useLayoutEffect(() => {
      if (handle !== undefined) handle.current = captured;
    }, [captured]);
    return null;
  }
  const provider = options.page ?? pageOf();
  const loader: OptionLoader =
    options.loader ?? (async () => (typeof provider === 'function' ? provider() : provider));
  const translateField = options.translate ?? translate;
  const form = (
    <FormProvider
      compiled={schema}
      initialValues={{
        f_slot: options.initial ?? null,
        ...(schema.fields.some((field) => field.fieldId === 'f_kind') ? { f_kind: 'a' } : {}),
      }}
      access={options.access ?? [{ fieldId: 'f_slot', access: 'read_write' }]}
      optionSources={{ s_slot: loader }}
      showErrors="always"
      idPrefix="sched"
      idFactory={seededIdFactory('sched')}
      {...(options.valueDisplay === undefined ? {} : { valueDisplay: options.valueDisplay })}
    >
      <RenderedForm
        fields={schema.fields}
        translate={translateField}
        locale={options.locale ?? 'en'}
      />
      <FieldValueReader />
      {handle === undefined ? null : <CaptureHandle />}
    </FormProvider>
  );
  const { container } = render(
    <FormCopyContext.Provider value={options.copy ?? formCopy(options.locale ?? 'en')}>
      {options.actions === undefined ? (
        form
      ) : (
        <HostActionsContext.Provider value={options.actions}>{form}</HostActionsContext.Provider>
      )}
    </FormCopyContext.Provider>,
  );
  return container;
}

/** Every window the listbox paints, in painted order. */
function offered(container: HTMLElement): readonly HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
}

/** Every painted window's label, without its length line. */
function labelsOf(container: HTMLElement): readonly (string | null | undefined)[] {
  return offered(container).map(
    (option) => option.querySelector('.ax-schedule-slot-time')?.textContent,
  );
}

/** The listbox, once the host's page has arrived. */
async function listbox(container: HTMLElement): Promise<HTMLElement> {
  await waitFor(() => {
    if (container.querySelector('[role="listbox"]') === null) {
      throw new Error('the scheduler painted no listbox');
    }
    if (offered(container).length === 0) throw new Error('the offered windows have not arrived');
  });
  const list = container.querySelector<HTMLElement>('[role="listbox"]');
  if (list === null) throw new Error('the scheduler painted no listbox');
  return list;
}

/** The committed record, read from the session's binding after a press. */
function committed(container: HTMLElement): unknown {
  const output = container.querySelector('[data-testid="value"]');
  if (output === null) throw new Error('no value output');
  return JSON.parse(output.textContent ?? 'null');
}

/** The status line the scheduler states, or the empty string when it states none. */
function statusOf(container: HTMLElement): string {
  return container.querySelector('[data-schedule-status]')?.textContent ?? '';
}

describe('the windows a scheduler offers', () => {
  it('paints an overnight arrival and a window ending at midnight instead of dropping them', async () => {
    const container = mountSchedule({
      page: pageOf(
        // A Sydney 09:00 to 11:00 service window, spelled across UTC midnight.
        slot('evening', '2026-09-02', '2026-09-01T23:00:00.000Z', '2026-09-02T01:00:00.000Z'),
        // The last window of the service day, ending at UTC midnight.
        slot('late', '2026-09-02', '2026-09-02T23:00:00.000Z', '2026-09-03T00:00:00.000Z'),
      ),
    });
    await listbox(container);

    expect(offered(container).map((option) => option.textContent)).toEqual([
      '11:00 PM–1:00 AM UTC 2 hours',
      '11:00 PM–12:00 AM UTC 1 hour',
    ]);
  });

  it('reads a window length from its instants rather than from its clock digits', () => {
    expect(
      slotOf(
        slot('overnight', '2026-09-02', '2026-09-01T23:00:00.000Z', '2026-09-02T01:00:00.000Z'),
      )?.durationMinutes,
    ).toBe(120);
    expect(
      slotOf(slot('midnight', '2026-09-02', '2026-09-02T23:00:00.000Z', '2026-09-03T00:00:00.000Z'))
        ?.durationMinutes,
    ).toBe(60);
    // The wire's own `start < end` clause is the only ordering rule, so a reversed or empty
    // window is refused here as well and a malformed host page cannot paint a negative length.
    expect(
      slotOf(
        slot('reversed', '2026-09-02', '2026-09-02T10:00:00.000Z', '2026-09-02T09:00:00.000Z'),
      ),
    ).toBeUndefined();
    expect(
      slotOf(slot('empty', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T09:00:00.000Z')),
    ).toBeUndefined();
  });

  const morning = slot(
    'morning',
    '2026-09-02',
    '2026-09-02T09:00:00.000Z',
    '2026-09-02T10:00:00.000Z',
  );

  it('refuses an empty slotId as the wire and Native do', () => {
    expect(isTimeslotValue(morning)).toBe(true);
    expect(slotOf(morning)?.value.slotId).toBe('morning');

    const unnamed = { ...morning, slotId: '' };
    expect(isTimeslotValue(unnamed)).toBe(false);
    expect(slotOf(unnamed)).toBeUndefined();
  });

  /**
   * The classes of value the published guard has to refuse now that it is the wire's own rule.
   *
   * A host page is untrusted input: a slot whose date no calendar states, whose instant is not the
   * canonical spelling, whose range is empty or reversed, or that carries a member the shape does
   * not declare must not be offered as a bookable window.
   */
  const REFUSED: readonly (readonly [string, Readonly<Record<string, unknown>>])[] = [
    ['a day no calendar states', { localDate: '2026-02-30' }],
    ['a start with no milliseconds', { start: '2026-09-02T09:00:00Z' }],
    ['a window that ends where it starts', { end: '2026-09-02T09:00:00.000Z' }],
    ['a reversed window', { start: '2026-09-02T11:00:00.000Z' }],
    ['an undeclared member', { seat: 'A1' }],
  ];

  it.each(REFUSED)('refuses %s as the wire does', (_name, member) => {
    const refused = { ...morning, ...member };
    expect(isTimeslotValue(refused)).toBe(false);
    expect(slotOf(refused)).toBeUndefined();
  });

  it('refuses a class instance that carries the four members', () => {
    const instance = Object.assign(new Map<string, string>(), morning);
    expect(isTimeslotValue(instance)).toBe(false);
    expect(slotOf(instance)).toBeUndefined();
  });

  it.each([
    ['en', '9:00:00 AM–9:00:30 AM UTC 30 seconds'],
    ['de', '09:00:00–09:00:30 UTC 30 Sekunden'],
  ] as const)('states a sub-minute window honestly in %s', async (locale, expected) => {
    const container = mountSchedule({
      locale,
      page: pageOf(
        slot('brief', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T09:00:30.000Z'),
      ),
    });
    await listbox(container);

    expect(offered(container)[0]?.textContent).toBe(expected);
  });

  it('orders the stack chronologically whatever order the page states', async () => {
    const container = mountSchedule({
      page: pageOf(
        slot('afternoon', '2026-09-02', '2026-09-02T14:00:00.000Z', '2026-09-02T16:00:00.000Z'),
        slot('morning', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T11:00:00.000Z'),
      ),
    });
    await listbox(container);

    expect(offered(container).map((option) => option.textContent)).toEqual([
      '9:00 AM–11:00 AM UTC 2 hours',
      '2:00 PM–4:00 PM UTC 2 hours',
    ]);
  });
});

describe('what a window is called', () => {
  it('prefers the artifact label, then the host display, then the UTC window', async () => {
    const items: OptionItem[] = [
      {
        labelKey: 'l.morning',
        value: slot('keyed', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T10:00:00.000Z'),
      },
      {
        labelKey: '',
        value: slot('host', '2026-09-02', '2026-09-02T11:00:00.000Z', '2026-09-02T12:00:00.000Z'),
      },
      {
        labelKey: '',
        value: slot('bare', '2026-09-02', '2026-09-02T13:00:00.000Z', '2026-09-02T14:00:00.000Z'),
      },
    ];
    const copy = formCopy('en');
    const hostCopy: FormCopy = {
      ...copy,
      display: (value, primitive, itemPrimitive) =>
        isTimeslotValue(value) && value.slotId === 'host'
          ? 'Service window'
          : copy.display(value, primitive, itemPrimitive),
    };
    const container = mountSchedule({ page: { items, nextCursor: null }, copy: hostCopy });
    await listbox(container);

    expect(labelsOf(container)).toEqual(['Morning visit', 'Service window', '1:00 PM–2:00 PM UTC']);
  });

  it('prefers a label key, then the provider port, then the catalogue, then the UTC window', async () => {
    const items: OptionItem[] = [
      {
        labelKey: 'l.morning',
        value: slot('keyed', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T10:00:00.000Z'),
      },
      {
        labelKey: '',
        value: slot('port', '2026-09-02', '2026-09-02T11:00:00.000Z', '2026-09-02T12:00:00.000Z'),
      },
      {
        labelKey: '',
        value: slot(
          'catalogue',
          '2026-09-02',
          '2026-09-02T13:00:00.000Z',
          '2026-09-02T14:00:00.000Z',
        ),
      },
      {
        labelKey: '',
        value: slot('bare', '2026-09-02', '2026-09-02T15:00:00.000Z', '2026-09-02T16:00:00.000Z'),
      },
    ];
    const copy = formCopy('en');
    const hostCopy: FormCopy = {
      ...copy,
      display: (value, primitive, itemPrimitive) =>
        isTimeslotValue(value) && value.slotId === 'catalogue'
          ? 'Catalogue window'
          : copy.display(value, primitive, itemPrimitive),
    };
    const container = mountSchedule({
      page: { items, nextCursor: null },
      copy: hostCopy,
      valueDisplay: (value) =>
        isTimeslotValue(value) && value.slotId === 'port'
          ? 'Morning callout, 07:00 to 09:00 AEST'
          : undefined,
    });
    await listbox(container);

    expect(labelsOf(container)).toEqual([
      'Morning visit',
      'Morning callout, 07:00 to 09:00 AEST',
      'Catalogue window',
      '3:00 PM–4:00 PM UTC',
    ]);
  });

  it('words a committed window the page has not reached through the provider port', async () => {
    const held = slot('held', '2026-09-02', '2026-09-02T15:00:00.000Z', '2026-09-02T16:00:00.000Z');
    const loader: OptionLoader = async () => ({
      items: [
        {
          labelKey: '',
          value: slot(
            'first',
            '2026-09-02',
            '2026-09-02T09:00:00.000Z',
            '2026-09-02T10:00:00.000Z',
          ),
        },
      ],
      nextCursor: 'page-2',
    });
    const container = mountSchedule({
      loader,
      initial: held,
      valueDisplay: (value) =>
        isTimeslotValue(value) && value.slotId === 'held'
          ? 'Afternoon callout, 01:00 to 02:00 AEST'
          : undefined,
    });
    await listbox(container);

    // The domain has not answered whole, so the booking stays on offer under the host's words
    // rather than reverting to the UTC window the instants spell.
    expect(labelsOf(container)).toEqual([
      '9:00 AM–10:00 AM UTC',
      'Afternoon callout, 01:00 to 02:00 AEST',
    ]);
  });

  it('honours the port a preview provider was given without a cloned copy context', async () => {
    const schema = timeslotSchema();
    const { container } = render(
      <PreviewFormProvider
        preview={previewSource(schema)}
        initialValues={{ f_slot: null }}
        access={[{ fieldId: 'f_slot', access: 'read_write' }]}
        optionSources={{
          s_slot: async () =>
            pageOf(
              slot('port', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T10:00:00.000Z'),
            ),
        }}
        valueDisplay={(value) =>
          isTimeslotValue(value) && value.slotId === 'port'
            ? 'Morning callout, 09:00 to 11:00 AEST'
            : undefined
        }
        idPrefix="preview"
        idFactory={seededIdFactory('preview')}
      >
        <RenderedForm fields={schema.fields} translate={translate} locale="en" />
      </PreviewFormProvider>,
    );
    await listbox(container);

    expect(labelsOf(container)).toEqual(['Morning callout, 09:00 to 11:00 AEST']);
  });

  it('falls back past a label key rather than painting it when a direct host states no translator', async () => {
    const schema = timeslotSchema();
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: null }}
        access={[{ fieldId: 'f_slot', access: 'read_write' }]}
        optionSources={{
          s_slot: async () => ({
            items: [
              {
                labelKey: 'l.morning',
                value: slot(
                  'keyed',
                  '2026-09-02',
                  '2026-09-02T09:00:00.000Z',
                  '2026-09-02T10:00:00.000Z',
                ),
              },
            ],
            nextCursor: null,
          }),
        }}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <LocaleContext.Provider value="en">
          <ScheduleField
            fieldId="f_slot"
            label="Visit slot"
            value={undefined}
            hasHostSource
            controlId="sched-control"
            describedBy={undefined}
            required={false}
            invalid={false}
            busy={false}
            disabled={false}
            readOnly={false}
            onBlur={() => undefined}
            onChange={() => undefined}
          />
        </LocaleContext.Provider>
      </FormProvider>,
    );
    await waitFor(() => expect(container.querySelector('[role="listbox"]')).not.toBeNull());

    expect(container.textContent).not.toContain('l.morning');
    expect(container.querySelector('.ax-schedule-slot-time')?.textContent).toBe(
      '9:00 AM–10:00 AM UTC',
    );
  });

  it('localizes the length in the host language rather than printing English abbreviations', async () => {
    const container = mountSchedule({
      locale: 'de',
      page: pageOf(
        slot('morning', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T11:30:00.000Z'),
      ),
    });
    await listbox(container);

    expect(container.querySelector('.ax-schedule-slot-duration')?.textContent).toBe(
      '2 Stunden 30 Minuten',
    );
  });

  it.each([
    ['en', '2 hours 30 minutes'],
    ['es', '2 horas 30 minutos'],
    ['pt', '2 horas 30 minutos'],
    ['fr', '2 heures 30 minutes'],
    ['de', '2 Stunden 30 Minuten'],
    ['it', '2 ore 30 minuti'],
    ['ru', '2 часа 30 минут'],
    ['zh', '2 小时 30 分钟'],
    ['ar', 'ساعتان 30 دقيقة'],
  ] as const)('states a 150 minute window in %s in its own duration words', (locale, expected) => {
    expect(durationLabel(150, locale)).toBe(expected);
  });

  it('keeps the English answer for a caller that states no locale', () => {
    expect(durationLabel(90)).toBe('1 hour 30 minutes');
    expect(durationLabel(0)).toBe('0 minutes');
  });
});

describe('a paginated domain', () => {
  it('offers the next page and keeps a committed window the first page does not hold', async () => {
    const requested: (string | null)[] = [];
    const second = slot(
      'second',
      '2026-09-02',
      '2026-09-02T15:00:00.000Z',
      '2026-09-02T16:00:00.000Z',
    );
    const loader: OptionLoader = async (request) => {
      requested.push(request.cursor);
      return request.cursor === null
        ? {
            items: [
              {
                labelKey: '',
                value: slot(
                  'first',
                  '2026-09-02',
                  '2026-09-02T09:00:00.000Z',
                  '2026-09-02T10:00:00.000Z',
                ),
              },
            ],
            nextCursor: 'page-2',
          }
        : { items: [{ labelKey: '', value: second }], nextCursor: null };
    };
    const handle: NonNullable<MountOptions['handle']> = { current: undefined };
    const container = mountSchedule({ loader, initial: second, handle });
    await listbox(container);

    // The committed window is on the page the picker has not asked for yet, and it stays on
    // offer under the record's own selection rather than vanishing from under the reader.
    expect(offered(container)).toHaveLength(2);
    expect(offered(container)[1]?.getAttribute('aria-selected')).toBe('true');
    expect(handle.current?.getState().verdict).toBe('SUBMIT');
    expect(handle.current?.getState().blockers).toEqual([]);
    expect(handle.current?.getState().errors).toEqual([]);
    expect(handle.current?.getField('f_slot').invalidValue).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Show more times' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Show more times' })).toBeNull();
    });
    expect(requested).toEqual([null, 'page-2']);
    expect(offered(container).map((option) => option.textContent)).toEqual([
      '9:00 AM–10:00 AM UTC 1 hour',
      '3:00 PM–4:00 PM UTC 1 hour',
    ]);
    // The action the press removed leaves the keyboard on the listbox rather than on `<body>`.
    await waitFor(() => {
      expect(document.activeElement).toBe(container.querySelector('[role="listbox"]'));
    });
  });

  it('does not claim no availability when a held window is painted over an empty incomplete page', async () => {
    const held = slot('held', '2026-09-02', '2026-09-02T15:00:00.000Z', '2026-09-02T16:00:00.000Z');
    const handle: NonNullable<MountOptions['handle']> = { current: undefined };
    const container = mountSchedule({
      page: { items: [], nextCursor: null, domainComplete: false },
      initial: held,
      handle,
    });
    await waitFor(() => {
      expect(statusOf(container)).toBe('');
      expect(offered(container)).toHaveLength(1);
      expect(offered(container)[0]?.getAttribute('aria-selected')).toBe('true');
    });
    expect(container.querySelector('[data-schedule-status]')).toBeNull();
    expect(handle.current?.getState().verdict).toBe('SUBMIT');
    expect(handle.current?.getState().blockers).toEqual([]);
  });

  it('still states no availability for a complete empty domain with no offered held fallback', async () => {
    const held = slot('held', '2026-09-02', '2026-09-02T15:00:00.000Z', '2026-09-02T16:00:00.000Z');
    const container = mountSchedule({ page: pageOf(), initial: held });
    await waitFor(() => expect(statusOf(container)).toBe('No availability is offered'));
    expect(offered(container)).toHaveLength(0);
  });

  it('keeps a committed window on a host page that states a bounded incomplete domain', async () => {
    const held = slot('held', '2026-09-02', '2026-09-02T15:00:00.000Z', '2026-09-02T16:00:00.000Z');
    const handle: NonNullable<MountOptions['handle']> = { current: undefined };
    const container = mountSchedule({
      page: {
        items: [
          {
            labelKey: '',
            value: slot(
              'first',
              '2026-09-02',
              '2026-09-02T09:00:00.000Z',
              '2026-09-02T10:00:00.000Z',
            ),
          },
        ],
        nextCursor: null,
        domainComplete: false,
      },
      initial: held,
      handle,
    });
    await listbox(container);

    // The page states no further cursor yet does not exhaust the domain, so the held window is
    // still incomplete evidence and stays on offer.
    expect(offered(container)).toHaveLength(2);
    expect(offered(container)[1]?.getAttribute('aria-selected')).toBe('true');
    expect(handle.current?.getState().verdict).toBe('SUBMIT');
    expect(handle.current?.getState().blockers).toEqual([]);
    expect(handle.current?.getState().errors).toEqual([]);
    expect(handle.current?.getField('f_slot').invalidValue).toBeUndefined();
  });

  it('keeps a held window visible when the page that might state it fails', async () => {
    const held = slot('held', '2026-09-02', '2026-09-02T15:00:00.000Z', '2026-09-02T16:00:00.000Z');
    const loader: OptionLoader = async (request) => {
      if (request.cursor !== null) throw new Error('the next page is unavailable');
      return {
        items: [
          {
            labelKey: '',
            value: slot(
              'first',
              '2026-09-02',
              '2026-09-02T09:00:00.000Z',
              '2026-09-02T10:00:00.000Z',
            ),
          },
        ],
        nextCursor: 'page-2',
      };
    };
    const container = mountSchedule({ loader, initial: held });
    await listbox(container);
    expect(offered(container)).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Show more times' }));
    await waitFor(() => {
      expect(container.querySelector('[data-schedule-failed]')?.textContent).toContain(
        'the next page is unavailable',
      );
    });

    // A failed page is not evidence that the domain withdrew the record's window.
    expect(offered(container)).toHaveLength(2);
    expect(offered(container)[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('uses the newest availability answer when a later page repeats a window', async () => {
    const repeated = slot(
      'repeated',
      '2026-09-02',
      '2026-09-02T09:00:00.000Z',
      '2026-09-02T10:00:00.000Z',
    );
    const loader: OptionLoader = async (request) =>
      request.cursor === null
        ? { items: [{ labelKey: '', value: repeated }], nextCursor: 'page-2' }
        : {
            items: [
              {
                labelKey: '',
                value: repeated,
                available: false,
                unavailableMessageKey: 'm.taken',
                unavailableParams: { who: 'another party' },
              },
            ],
            nextCursor: null,
          };
    const user = userEvent.setup();
    const container = mountSchedule({ loader });
    await listbox(container);

    await user.click(screen.getByRole('button', { name: 'Show more times' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Show more times' })).toBeNull();
    });

    // Cursor drift can repeat a value. The page machine's newest answer is the booking rule,
    // so an older available copy must not remain as a second, selectable card.
    expect(offered(container)).toHaveLength(1);
    const option = offered(container)[0];
    if (option === undefined) throw new Error('the repeated window is not painted');
    expect(option.getAttribute('aria-disabled')).toBe('true');
    expect(option.textContent).toContain('Another party booked this window (another party)');
    await user.click(option);
    expect(committed(container)).toBeNull();
  });

  it('withdraws a committed window the answered domain no longer offers', async () => {
    const withdrawn = slot(
      'withdrawn',
      '2026-09-02',
      '2026-09-02T09:00:00.000Z',
      '2026-09-02T10:00:00.000Z',
    );
    const other = slot(
      'other',
      '2026-09-02',
      '2026-09-02T11:00:00.000Z',
      '2026-09-02T12:00:00.000Z',
    );
    const handle: NonNullable<MountOptions['handle']> = { current: undefined };
    const container = mountSchedule({ page: pageOf(other), initial: withdrawn, handle });

    // A domain that has answered whole without the committed window has taken it away; the
    // engine reports the held value as ineligible, so the picker must not re-offer it.
    await waitFor(() => {
      expect(offered(container).map((option) => option.textContent)).toEqual([
        '11:00 AM–12:00 PM UTC 1 hour',
      ]);
    });
    expect(committed(container)).toEqual(withdrawn);
    expect(handle.current?.getState().verdict).toBe('BLOCKED');
    expect(
      handle.current?.getState().blockers.some((blocker) => blocker.kind === 'invalidOption'),
    ).toBe(true);
    expect(
      handle.current
        ?.getState()
        .errors.some(
          (error) => error.kind === 'invalid-value' && error.code === 'OPTION_NO_LONGER_ELIGIBLE',
        ),
    ).toBe(true);
    expect(handle.current?.getField('f_slot').invalidValue).toEqual(withdrawn);
  });
});

describe('a window the host refuses', () => {
  const taken = slot('taken', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T10:00:00.000Z');
  const free = slot('free', '2026-09-02', '2026-09-02T11:00:00.000Z', '2026-09-02T12:00:00.000Z');

  it('states the reason and refuses both a pointer and a keyboard press', async () => {
    const container = mountSchedule({
      page: {
        items: [
          {
            labelKey: '',
            value: taken,
            available: false,
            unavailableMessageKey: 'm.taken',
            unavailableParams: { who: 'another party' },
          },
          { labelKey: '', value: free },
        ],
        nextCursor: null,
      },
    });
    const list = await listbox(container);
    const [refused, available] = offered(container);
    if (refused === undefined || available === undefined) {
      throw new Error('both windows must paint');
    }

    expect(refused.getAttribute('aria-disabled')).toBe('true');
    expect(refused.textContent).toContain('Another party booked this window (another party)');
    // A refused window stays pressable, and the press must reach no write.
    fireEvent.click(refused);
    expect(committed(container)).toBeNull();

    // The listbox opens on the refused entry, so Enter refuses it too.
    fireEvent.focus(list);
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(committed(container)).toBeNull();

    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'Enter' });
    await waitFor(() => expect(committed(container)).toEqual(free));
    // Committing the controlled value must not strand the keyboard on a removed listbox.
    expect(document.activeElement).toBe(container.querySelector('[role="listbox"]'));
  });

  it('ignores a secondary-button press on an available window', async () => {
    const container = mountSchedule({ page: pageOf(free) });
    await listbox(container);
    const option = offered(container)[0];
    if (option === undefined) throw new Error('the available window is not painted');

    fireEvent.click(option, { button: 2 });

    expect(committed(container)).toBeNull();
    expect(option.getAttribute('aria-selected')).toBe('false');
  });

  it('selects an available window on a click without a preceding mouse down', async () => {
    const container = mountSchedule({ page: pageOf(free) });
    await listbox(container);
    const option = offered(container)[0];
    if (option === undefined) throw new Error('the available window is not painted');

    // Assistive technology activates an option with a click, not with the pointer's down/up
    // sequence. The activation itself must commit the booking.
    fireEvent.click(option);

    expect(committed(container)).toEqual(free);
    expect(offered(container)[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('names the refusal with the host sentence when the page states no key', async () => {
    const container = mountSchedule({
      page: { items: [{ labelKey: '', value: taken, available: false }], nextCursor: null },
    });
    await listbox(container);
    expect(offered(container)[0]?.textContent).toContain(
      formCopy('en').unavailableOption('9:00 AM–10:00 AM UTC'),
    );
  });

  it('refuses an unavailable window in the native timeslot select', async () => {
    const container = mountSchedule({
      actions: { nativeTimeslot: true },
      page: {
        items: [
          {
            labelKey: '',
            value: taken,
            available: false,
            unavailableMessageKey: 'm.taken',
            unavailableParams: { who: 'another party' },
          },
          { labelKey: '', value: free },
        ],
        nextCursor: null,
      },
    });
    const select = container.querySelector<HTMLSelectElement>('[data-binding="f_slot"] select');
    if (select === null) throw new Error('the native timeslot select is not painted');
    await waitFor(() => expect(select.options).toHaveLength(3));

    const refused = select.options[1];
    expect(refused?.disabled).toBe(true);
    expect(refused?.getAttribute('aria-disabled')).toBe('true');
    expect(refused?.textContent).toContain('Another party booked this window (another party)');

    const user = userEvent.setup();
    await user.selectOptions(select, '1');
    expect(committed(container)).toEqual(free);
    // The native option is disabled for real users; the write guard also refuses a synthetic
    // change event rather than trusting every event target to honour that disabled state.
    fireEvent.change(select, { target: { value: '0' } });
    expect(committed(container)).toEqual(free);
  });
});

describe('the states of an availability answer', () => {
  const onlyWindow = slot(
    'only',
    '2026-09-02',
    '2026-09-02T09:00:00.000Z',
    '2026-09-02T10:00:00.000Z',
  );

  it('says a page is loading rather than claiming no availability', () => {
    const container = mountSchedule({
      loader: () => new Promise<OptionPage>(() => undefined),
    });

    expect(statusOf(container)).toBe('Loading availability…');
    expect(container.textContent).not.toContain('No availability is offered');
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });

  it('states neither loading nor an empty domain for an unresolved server render', () => {
    const schema = timeslotSchema();
    const html = renderToString(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: null }}
        access={[{ fieldId: 'f_slot', access: 'read_write' }]}
        optionSources={{ s_slot: async () => pageOf(onlyWindow) }}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <RenderedForm fields={schema.fields} translate={translate} locale="en" />
      </FormProvider>,
    );

    expect(html).not.toContain('Loading availability…');
    expect(html).not.toContain('No availability is offered');
    expect(html).not.toContain('No times on this day');
  });

  it('states a failed load with its detail and retries the page', async () => {
    let attempts = 0;
    const container = mountSchedule({
      loader: async () => {
        attempts += 1;
        throw new Error('availability service offline');
      },
    });
    await waitFor(() => {
      expect(container.querySelector('[data-schedule-failed]')?.textContent).toContain(
        'availability service offline',
      );
    });
    expect(container.textContent).not.toContain('No availability is offered');
    expect(container.textContent).not.toContain('No times on this day');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(attempts).toBe(2));
  });

  it('states an answered domain that offers nothing', async () => {
    const container = mountSchedule({ page: pageOf() });
    await waitFor(() => expect(statusOf(container)).toBe('No availability is offered'));
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });

  it('states a page of values the control cannot offer apart from an empty domain', async () => {
    const container = mountSchedule({
      page: { items: [{ labelKey: '', value: 'not-a-window' }], nextCursor: null },
    });
    await waitFor(() => expect(statusOf(container)).toBe('No times on this day'));
  });

  it('states a withheld dependency and requests nothing', async () => {
    const requested: (string | null)[] = [];
    const container = mountSchedule({
      schema: dependentSchema(),
      access: [
        { fieldId: 'f_kind', access: 'hidden' },
        { fieldId: 'f_slot', access: 'read_write' },
      ],
      loader: async (request) => {
        requested.push(request.cursor);
        return pageOf();
      },
    });

    await waitFor(() => {
      expect(statusOf(container)).toBe('Availability cannot be read in this session');
    });
    expect(container.textContent).not.toContain('No availability is offered');
    expect(requested).toEqual([]);
  });

  it('marks the listbox busy while the session submits', async () => {
    const schema = timeslotSchema();
    const form = (busy: boolean): ReactElement => (
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: null }}
        access={[{ fieldId: 'f_slot', access: 'read_write' }]}
        optionSources={{ s_slot: async () => pageOf(onlyWindow) }}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <LocaleContext.Provider value="en">
          <ScheduleField
            fieldId="f_slot"
            label="Visit slot"
            value={undefined}
            hasHostSource
            controlId="sched-control"
            describedBy={undefined}
            required={false}
            invalid={false}
            busy={busy}
            disabled={false}
            readOnly={false}
            translate={translate}
            onBlur={() => undefined}
            onChange={() => undefined}
          />
        </LocaleContext.Provider>
      </FormProvider>
    );
    const { container, rerender } = render(form(true));
    const list = await listbox(container);
    expect(list.getAttribute('aria-busy')).toBe('true');

    rerender(form(false));
    expect(container.querySelector('[role="listbox"]')?.getAttribute('aria-busy')).toBeNull();
  });
});

describe('a timeslot field with no availability source', () => {
  it('states the configuration refusal instead of painting an empty calendar', () => {
    const schema: CompiledSchema = {
      ...timeslotSchema(),
      fields: [
        {
          fieldId: 'f_slot',
          primitive: 'timeslot',
          control: 'timeslot',
          labelKey: 'l.slot',
        },
      ],
    };
    const container = mountSchedule({ schema });

    const refusal = container.querySelector('[data-schedule-unsourced]');
    expect(refusal?.textContent).toContain('This timeslot field has no availability source.');
    // An output is labelable, so the adapter's caption names the refusal instead of pointing at
    // an element the branch never renders.
    expect(refusal?.tagName).toBe('OUTPUT');
    expect(refusal?.getAttribute('id')).toBe(
      container.querySelector('label.ax-label')?.getAttribute('for'),
    );
    expect(container.querySelector('[data-slot-picker]')).toBeNull();
    expect(container.querySelector('[role="grid"]')).toBeNull();
  });

  it('states the same refusal when the host asks for a native timeslot', () => {
    const schema: CompiledSchema = {
      ...timeslotSchema(),
      fields: [
        {
          fieldId: 'f_slot',
          primitive: 'timeslot',
          control: 'timeslot',
          labelKey: 'l.slot',
        },
      ],
    };
    const container = mountSchedule({ schema, actions: { nativeTimeslot: true } });

    expect(container.querySelector('[data-schedule-unsourced]')?.textContent).toBe(
      'This timeslot field has no availability source.',
    );
    expect(container.querySelector('[data-binding="f_slot"] select')).toBeNull();
    expect(container.querySelector('[data-readonly="f_slot"]')).toBeNull();
  });
});

describe('a window read outside the picker', () => {
  const held = slot('held', '2026-09-02', '2026-09-01T23:00:00.000Z', '2026-09-02T01:00:00.000Z');
  const windowLabel = '1 September 2026, 11:00 PM–1:00 AM UTC';
  const copy = formCopy('en');
  const hostCopy: FormCopy = {
    ...copy,
    display: (value, primitive, itemPrimitive) =>
      primitive === 'timeslot' && isTimeslotValue(value) && value.slotId === 'held'
        ? 'Service-local window'
        : copy.display(value, primitive, itemPrimitive),
  };

  it('reads a read-only binding as a localized UTC window, never as its ISO instants', () => {
    const schema = timeslotSchema();
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: held }}
        access={[{ fieldId: 'f_slot', access: 'read_only' }]}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <FormCopyContext.Provider value={formCopy('en')}>
          <RenderedForm fields={schema.fields} translate={translate} locale="en" />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    const readout = container.querySelector('[data-readonly="f_slot"]');
    expect(readout?.textContent).toBe(windowLabel);
    expect(readout?.textContent).not.toContain('T23:00:00.000Z');
  });

  it('reads a summary field the way the read-only binding reads it', () => {
    const schema: CompiledSchema = {
      ...timeslotSchema(),
      layout: [
        {
          kind: 'section',
          titleKey: 'l.slot',
          columns: 1,
          children: [
            {
              kind: 'summary_card',
              titleKey: 'l.slot',
              readouts: [],
              fields: ['f_slot'],
            },
          ],
        },
      ],
    };
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: held }}
        access={[{ fieldId: 'f_slot', access: 'read_only' }]}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <FormCopyContext.Provider value={formCopy('en')}>
          <RenderedForm fields={schema.fields} translate={translate} locale="en" />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    const cells = [...container.querySelectorAll('[data-summary] dd')].map(
      (cell) => cell.textContent,
    );
    expect(cells).toEqual([windowLabel]);
  });

  it('labels an unlabelled native select option with the same UTC window', async () => {
    const container = mountSchedule({
      actions: { nativeTimeslot: true },
      page: pageOf(held),
    });
    const select = container.querySelector<HTMLSelectElement>('[data-binding="f_slot"] select');
    if (select === null) throw new Error('the native timeslot select is not painted');
    await waitFor(() => expect(select.options).toHaveLength(2));

    expect(select.options[1]?.textContent).toBe(windowLabel);
  });

  it('passes the timeslot primitive to the host display for a native option', async () => {
    const native = mountSchedule({
      actions: { nativeTimeslot: true },
      copy: hostCopy,
      page: pageOf(held),
    });
    const select = native.querySelector<HTMLSelectElement>('[data-binding="f_slot"] select');
    if (select === null) throw new Error('the native timeslot select is not painted');
    await waitFor(() => expect(select.options).toHaveLength(2));

    expect(select.options[1]?.textContent).toBe('Service-local window');
  });

  it('uses the host display before the UTC fallback for summary readouts', () => {
    const other = slot(
      'other',
      '2026-09-03',
      '2026-09-03T09:00:00.000Z',
      '2026-09-03T10:00:00.000Z',
    );
    const schema: CompiledSchema = {
      ...timeslotSchema(),
      layout: [
        {
          kind: 'section',
          titleKey: 'l.slot',
          columns: 1,
          children: [
            {
              kind: 'summary_card',
              titleKey: 'l.slot',
              readouts: [
                {
                  labelKey: 'l.slot',
                  value: { kind: 'literal', domain: 'timeslot', value: held },
                },
                {
                  labelKey: 'l.slot',
                  value: { kind: 'literal', domain: 'timeslot', value: other },
                },
              ],
              fields: [],
            },
          ],
        },
      ],
    };
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: null }}
        access={[{ fieldId: 'f_slot', access: 'read_only' }]}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <FormCopyContext.Provider value={hostCopy}>
          <RenderedForm fields={schema.fields} translate={translate} locale="en" />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    const cells = [...container.querySelectorAll('[data-summary] dd')].map(
      (cell) => cell.textContent,
    );
    expect(cells).toEqual(['Service-local window', '3 September 2026, 9:00 AM–10:00 AM UTC']);
  });

  it('reads summary readouts through the port the provider was given', () => {
    const other = slot(
      'other',
      '2026-09-03',
      '2026-09-03T09:00:00.000Z',
      '2026-09-03T10:00:00.000Z',
    );
    const schema: CompiledSchema = {
      ...timeslotSchema(),
      layout: [
        {
          kind: 'section',
          titleKey: 'l.slot',
          columns: 1,
          children: [
            {
              kind: 'summary_card',
              titleKey: 'l.slot',
              readouts: [
                {
                  labelKey: 'l.slot',
                  value: { kind: 'literal', domain: 'timeslot', value: held },
                },
                {
                  labelKey: 'l.slot',
                  value: { kind: 'literal', domain: 'timeslot', value: other },
                },
              ],
              fields: [],
            },
          ],
        },
      ],
    };
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: null }}
        access={[{ fieldId: 'f_slot', access: 'read_only' }]}
        valueDisplay={(value, primitive) =>
          primitive === 'timeslot' && isTimeslotValue(value) && value.slotId === 'held'
            ? 'Zone-aware window, 09:00 to 11:00 AEST'
            : undefined
        }
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <FormCopyContext.Provider value={formCopy('en')}>
          <RenderedForm fields={schema.fields} translate={translate} locale="en" />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    const cells = [...container.querySelectorAll('[data-summary] dd')].map(
      (cell) => cell.textContent,
    );
    // A host that states a zone-aware port needs no cloned copy context; a window it does not
    // word keeps the UTC fallback the instants spell.
    expect(cells).toEqual([
      'Zone-aware window, 09:00 to 11:00 AEST',
      '3 September 2026, 9:00 AM–10:00 AM UTC',
    ]);
  });

  it('retains an unloaded held booking in a paginated native timeslot select until the full domain resolves', async () => {
    const page1Slot = slot(
      'page1',
      '2026-09-03',
      '2026-09-03T09:00:00.000Z',
      '2026-09-03T10:00:00.000Z',
    );
    const page2Slot = slot(
      'held',
      '2026-09-02',
      '2026-09-02T14:00:00.000Z',
      '2026-09-02T15:00:00.000Z',
    );
    const loader: OptionLoader = async (request) => {
      if (request.cursor === null) {
        return {
          items: [{ value: page1Slot, labelKey: '' }],
          nextCursor: 'page_2',
        };
      }
      return {
        items: [{ value: page2Slot, labelKey: 'l.morning' }],
        nextCursor: null,
      };
    };

    const container = mountSchedule({
      actions: { nativeTimeslot: true },
      initial: page2Slot,
      loader,
    });
    const select = container.querySelector<HTMLSelectElement>('[data-binding="f_slot"] select');
    if (select === null) throw new Error('the native timeslot select is not painted');

    // Page 1 has loaded with `hasMore: true`; the held booking on page 2 remains selected in the select.
    await waitFor(() => expect(select.options).toHaveLength(3));
    expect(select.value).toBe('1');
    expect(select.options[select.selectedIndex]?.textContent).toBe(
      '2 September 2026, 2:00 PM–3:00 PM UTC',
    );

    // Loading page 2 folds the held booking into its loaded option without rendering a duplicate.
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').loadMoreOptions() }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: formCopy('en').loadMoreOptions() })).toBeNull();
    });
    expect(select.options).toHaveLength(3);
    expect(select.value).toBe('1');
    expect(select.options[select.selectedIndex]?.textContent).toBe('Morning visit');
  });

  it('deduplicates repeated items across pages in a native timeslot select keeping first position and latest availability', async () => {
    const slotA = slot(
      'slot_a',
      '2026-09-02',
      '2026-09-02T09:00:00.000Z',
      '2026-09-02T10:00:00.000Z',
    );
    const slotB = slot(
      'slot_b',
      '2026-09-02',
      '2026-09-02T11:00:00.000Z',
      '2026-09-02T12:00:00.000Z',
    );
    const loader: OptionLoader = async (request) => {
      if (request.cursor === null) {
        return {
          items: [
            { value: slotA, labelKey: 'l.a', available: true },
            { value: slotB, labelKey: 'l.morning', available: true },
          ],
          nextCursor: 'page_2',
        };
      }
      return {
        items: [
          {
            value: slotA,
            labelKey: 'l.a',
            available: false,
            unavailableMessageKey: 'm.taken',
          },
        ],
        nextCursor: null,
      };
    };

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const container = mountSchedule({
        actions: { nativeTimeslot: true },
        loader,
      });
      const select = container.querySelector<HTMLSelectElement>('[data-binding="f_slot"] select');
      if (select === null) throw new Error('the native timeslot select is not painted');

      await waitFor(() => expect(select.options).toHaveLength(3));
      fireEvent.click(screen.getByRole('button', { name: formCopy('en').loadMoreOptions() }));
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: formCopy('en').loadMoreOptions() })).toBeNull();
      });

      // Placeholder + 2 unique options (no duplicate option or React key warning).
      expect(select.options).toHaveLength(3);
      expect(select.options[1]?.textContent).toContain('First');
      expect(select.options[1]?.textContent).toContain('Another party booked this window');
      expect(select.options[1]?.disabled).toBe(true);
      expect(select.options[2]?.textContent).toBe('Morning visit');
      expect(select.options[2]?.disabled).toBe(false);
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('formats timeslot arrays in useValueDisplay and SummaryField as human-readable UTC labels without raw JSON', () => {
    const second = slot(
      'second',
      '2026-09-03',
      '2026-09-03T09:00:00.000Z',
      '2026-09-03T10:00:00.000Z',
    );
    const expectedList = `${windowLabel}, 3 September 2026, 9:00 AM–10:00 AM UTC`;

    function DisplayProbe(): ReactElement {
      const display = useValueDisplay();
      return (
        <>
          <output data-testid="typed-slots">{display([held, second], 'array', 'timeslot')}</output>
          <output data-testid="untyped-slots">{display([held, second])}</output>
          <output data-testid="record-rows">{display([held, second], 'array', 'record')}</output>
        </>
      );
    }

    const schema: CompiledSchema = {
      ...timeslotSchema(),
      fields: [
        {
          fieldId: 'f_slots',
          primitive: 'array',
          control: 'multiselect',
          labelKey: 'l.slot',
          optionSource: { kind: 'host', sourceId: 's_slot' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.slot',
          columns: 1,
          children: [
            {
              kind: 'summary_card',
              titleKey: 'l.slot',
              readouts: [
                {
                  labelKey: 'l.slot',
                  value: { kind: 'path', path: 'f_slots' },
                },
              ],
              fields: ['f_slots'],
            },
          ],
        },
      ],
    };

    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slots: [held, second] }}
        access={[{ fieldId: 'f_slots', access: 'read_only' }]}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <FormCopyContext.Provider value={formCopy('en')}>
          <RenderedForm fields={schema.fields} translate={translate} locale="en" />
          <DisplayProbe />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    expect(screen.getByTestId('typed-slots').textContent).toBe(expectedList);
    expect(screen.getByTestId('untyped-slots').textContent).toBe(expectedList);
    // Declared repeating records still summarize as row counts even when members look like a slot.
    expect(screen.getByTestId('record-rows').textContent).toBe('2 rows');

    const cells = [...container.querySelectorAll('[data-summary] dd')].map(
      (cell) => cell.textContent ?? '',
    );
    expect(cells).toEqual([expectedList, expectedList]);
    for (const cell of cells) {
      expect(cell).not.toContain('slotId');
      expect(cell).not.toContain('{');
    }
  });

  it('keeps human-readable UTC labels for timeslot arrays when formCopy(locale).display is passed to FormProvider.valueDisplay', () => {
    const second = slot(
      'second',
      '2026-09-03',
      '2026-09-03T09:00:00.000Z',
      '2026-09-03T10:00:00.000Z',
    );
    const expectedList = `${windowLabel}, 3 September 2026, 9:00 AM–10:00 AM UTC`;

    const schema: CompiledSchema = {
      ...timeslotSchema(),
      fields: [
        {
          fieldId: 'f_slots',
          primitive: 'array',
          control: 'multiselect',
          labelKey: 'l.slot',
          optionSource: { kind: 'host', sourceId: 's_slot' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.slot',
          columns: 1,
          children: [
            {
              kind: 'summary_card',
              titleKey: 'l.slot',
              readouts: [
                {
                  labelKey: 'l.slot',
                  value: { kind: 'path', path: 'f_slots' },
                },
              ],
              fields: ['f_slots'],
            },
          ],
        },
      ],
    };

    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_slots: [held, second] }}
        access={[{ fieldId: 'f_slots', access: 'read_only' }]}
        valueDisplay={formCopy('en').display}
        idPrefix="sched-copy"
        idFactory={seededIdFactory('sched-copy')}
      >
        <FormCopyContext.Provider value={formCopy('en')}>
          <RenderedForm fields={schema.fields} translate={translate} locale="en" />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    const cells = [...container.querySelectorAll('[data-summary] dd')].map(
      (cell) => cell.textContent ?? '',
    );
    expect(cells).toEqual([expectedList, expectedList]);
    for (const cell of cells) {
      expect(cell).not.toContain('2026-09-02T14:00:00.000Z');
      expect(cell).not.toContain('slotId');
    }
  });
});

describe('the calendar and the chosen window', () => {
  it('keeps the keyboard inside the day grid when a day is chosen', async () => {
    const container = mountSchedule({
      page: pageOf(
        slot('morning', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T10:00:00.000Z'),
        slot('later', '2026-09-02', '2026-09-02T11:00:00.000Z', '2026-09-02T12:00:00.000Z'),
      ),
    });
    await listbox(container);
    const day = container.querySelector<HTMLButtonElement>(
      '[data-slot-picker] .rdp-day_button:not([disabled])',
    );
    if (day === null) throw new Error('the calendar painted no day');
    day.focus();
    expect(document.activeElement).toBe(day);

    // Choosing a day remounts the grid, so the focused node is replaced: what matters is that
    // the keyboard lands back inside the grid rather than on the document, which is what a
    // removed focused element leaves behind.
    fireEvent.click(day);
    expect(document.activeElement).not.toBe(document.body);
    expect(container.querySelector('[data-slot-picker]')?.contains(document.activeElement)).toBe(
      true,
    );
  });

  it('follows the restored slot rather than a day chosen before the reset', async () => {
    const first = slot(
      'first',
      '2026-09-01',
      '2026-09-01T09:00:00.000Z',
      '2026-09-01T10:00:00.000Z',
    );
    const second = slot(
      'second',
      '2026-09-02',
      '2026-09-02T09:00:00.000Z',
      '2026-09-02T10:00:00.000Z',
    );
    const handle: NonNullable<MountOptions['handle']> = { current: undefined };
    const container = mountSchedule({ page: pageOf(first, second), initial: first, handle });
    await listbox(container);
    const secondDay = [
      ...container.querySelectorAll<HTMLButtonElement>('.rdp-day_button:not([disabled])'),
    ].find((button) => button.textContent === '2');
    if (secondDay === undefined) throw new Error('the second day is not offered');
    fireEvent.click(secondDay);
    expect(labelsOf(container)).toEqual(['9:00 AM–10:00 AM UTC']);
    expect(offered(container)[0]?.getAttribute('aria-selected')).toBe('false');

    act(() => {
      handle.current?.reset({ f_slot: first });
    });

    await waitFor(() => {
      expect(offered(container)[0]?.getAttribute('aria-selected')).toBe('true');
    });
    expect(container.querySelector('.ax-schedule-day-title')?.textContent).toContain('September 1');
  });

  it('keeps a direct host’s chosen day only until its controlled value changes', async () => {
    const first = slot(
      'first',
      '2026-09-01',
      '2026-09-01T09:00:00.000Z',
      '2026-09-01T10:00:00.000Z',
    );
    const second = slot(
      'second',
      '2026-09-02',
      '2026-09-02T09:00:00.000Z',
      '2026-09-02T10:00:00.000Z',
    );
    const schema = timeslotSchema();
    const form = (value: TimeslotValue): ReactElement => (
      <FormProvider
        compiled={schema}
        initialValues={{ f_slot: value }}
        access={[{ fieldId: 'f_slot', access: 'read_write' }]}
        optionSources={{ s_slot: async () => pageOf(first, second) }}
        idPrefix="sched"
        idFactory={seededIdFactory('sched')}
      >
        <LocaleContext.Provider value="en">
          <ScheduleField
            fieldId="f_slot"
            label="Visit slot"
            value={value}
            hasHostSource
            controlId="sched-control"
            describedBy={undefined}
            required={false}
            invalid={false}
            busy={false}
            disabled={false}
            readOnly={false}
            onBlur={() => undefined}
            onChange={() => undefined}
          />
        </LocaleContext.Provider>
      </FormProvider>
    );
    const { container, rerender } = render(form(first));
    await listbox(container);
    const secondDay = [
      ...container.querySelectorAll<HTMLButtonElement>('.rdp-day_button:not([disabled])'),
    ].find((button) => button.textContent === '2');
    if (secondDay === undefined) throw new Error('the second day is not offered');
    fireEvent.click(secondDay);
    expect(container.querySelector('.ax-schedule-day-title')?.textContent).toContain('September 2');

    rerender(form({ ...first }));

    expect(container.querySelector('.ax-schedule-day-title')?.textContent).toContain('September 2');
    expect(offered(container)[0]?.getAttribute('aria-selected')).toBe('false');

    rerender(form(second));
    expect(container.querySelector('.ax-schedule-day-title')?.textContent).toContain('September 2');
    expect(offered(container)[0]?.getAttribute('aria-selected')).toBe('true');

    // An undo can return the exact value that was current when the day was browsed. That old
    // navigation must not reappear over the slot the host has now restored.
    rerender(form(first));
    expect(container.querySelector('.ax-schedule-day-title')?.textContent).toContain('September 1');
    expect(offered(container)[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('marks the chosen window as the option the listbox names', async () => {
    const container = mountSchedule({
      page: pageOf(
        slot('morning', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T10:00:00.000Z'),
        slot('later', '2026-09-02', '2026-09-02T11:00:00.000Z', '2026-09-02T12:00:00.000Z'),
      ),
    });
    await listbox(container);
    const options = offered(container);
    const second = options[1];
    if (second === undefined) throw new Error('only one window was offered');

    fireEvent.click(second);

    // The controlled write can replace the option nodes; read the currently painted listbox.
    const currentOptions = offered(container);
    expect(
      currentOptions.find((option) => option.id === second.id)?.getAttribute('aria-selected'),
    ).toBe('true');
    expect(currentOptions[0]?.getAttribute('aria-selected')).toBe('false');
    // The listbox names the same option it paints as selected, so a screen reader moved onto the
    // listbox reads the window the press committed rather than the first one offered.
    expect(container.querySelector('[role="listbox"]')?.getAttribute('aria-activedescendant')).toBe(
      second.id,
    );
  });
});

describe('accessible naming while empty, loading, or failed, focus stability, and clearing', () => {
  const SLOT_A = slot('s1', '2026-09-02', '2026-09-02T09:00:00.000Z', '2026-09-02T10:00:00.000Z');
  const SLOT_B = slot('s2', '2026-09-03', '2026-09-03T11:00:00.000Z', '2026-09-03T12:00:00.000Z');

  it('names the empty-day panel via role=group while loading, empty, and failed, and transitions cleanly to listbox', async () => {
    let resolvePage: ((page: OptionPage) => void) | undefined;
    const container = mountSchedule({
      loader: () =>
        new Promise<OptionPage>((resolve) => {
          resolvePage = resolve;
        }),
    });

    const labelFor = container.querySelector('label.ax-label')?.getAttribute('for') ?? '';
    expect(labelFor).not.toBe('');
    const loadingGroup = screen.getByRole('group', { name: 'Visit slot' });
    expect(loadingGroup.id).toBe(labelFor);
    expect(loadingGroup.getAttribute('aria-busy')).toBe('true');

    await waitFor(() => {
      expect(resolvePage).toBeDefined();
    });
    await act(async () => {
      resolvePage?.(pageOf(SLOT_A, SLOT_B));
    });

    const list = await waitFor(() => screen.getByRole('listbox', { name: 'Visit slot' }));
    expect(list.id).toBe(labelFor);

    // Selecting a different day keeps DayPicker mounted (same button element stays in DOM and focused).
    const day3 = screen.getByRole('button', { name: /^3, / });
    day3.focus();
    fireEvent.click(day3);
    expect(day3.isConnected).toBe(true);
    expect(document.activeElement).toBe(day3);

    // Choose a slot, then clear it back to null.
    const option = within(container).getByRole('option');
    fireEvent.click(option);
    expect(committed(container)).toEqual(SLOT_B);

    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(committed(container)).toBeNull();
  });

  it('exposes the accessible name on the empty and failed day panels', async () => {
    const emptyContainer = mountSchedule({ page: pageOf() });
    await waitFor(() => expect(statusOf(emptyContainer)).toBe('No availability is offered'));
    const emptyGroup = screen.getByRole('group', { name: 'Visit slot' });
    expect(emptyGroup.id).toBe(emptyContainer.querySelector('label.ax-label')?.getAttribute('for'));
    cleanup();

    const failedContainer = mountSchedule({
      loader: async () => {
        throw new Error('service unreachable');
      },
    });
    await waitFor(() => {
      expect(failedContainer.querySelector('[data-schedule-failed]')).not.toBeNull();
    });
    const failedGroup = screen.getByRole('group', { name: 'Visit slot' });
    expect(failedGroup.id).toBe(
      failedContainer.querySelector('label.ax-label')?.getAttribute('for'),
    );
  });
});
