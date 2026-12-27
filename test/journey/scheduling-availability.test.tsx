// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  seededIdFactory,
  useAsyncOptions,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { OptionLoader, OptionRequest } from '@azx-pbc/axiom-react';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  OptionItem,
  OptionPage,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { RenderedForm, formCopy, scheduleText } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * End-to-end scheduling journeys through the published doors: real compiled artifacts
 * mounted in `FormProvider`, rendered with `RenderedForm`, and wired to a host availability
 * loader via `useAsyncOptions`. Only the external host availability and booking API sits
 * behind a boundary double.
 *
 * Covers both coded slot options (`string` / `select`) and record-valued `timeslot`
 * schedules (respecting `[RULES-7.1.5]`), across all four live scheduling states. Every
 * `timeslot` case renders the shipped `ScheduleField`, so the journey is the picker a host gets.
 * 1. Dependency changes reload the host option source cleanly.
 * 2. Cursor paging extends offered slots without dropping earlier pages.
 * 3. Unavailable slots are presented as unavailable and block or refuse selection.
 * 4. Submit-time slot-taken conflicts trigger `reload()`, preserve every other form answer,
 *    and succeed once the respondent picks a still-available slot.
 */

const ID_PREFIX = 'sched-journey';

const OPEN_ACCESS: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const MESSAGES: Readonly<Record<string, { readonly en: string }>> = {
  'form.title': { en: 'Schedule a service visit' },
  'layout.booking': { en: 'Visit booking' },
  'field.contact_name': { en: 'Contact name' },
  'field.service_area': { en: 'Service area' },
  'field.preferred_date': { en: 'Preferred date' },
  'field.slot': { en: 'Visit slot' },
  'field.notes': { en: 'Access notes' },
  'option.area.north': { en: 'North zone' },
  'option.area.south': { en: 'South zone' },
  'slot.north.t0900': { en: 'North 09:00 to 11:00' },
  'slot.north.t1100': { en: 'North 11:00 to 13:00' },
  'slot.north.t1400': { en: 'North 14:00 to 16:00' },
  'slot.north.t1600': { en: 'North 16:00 to 18:00' },
  'slot.south.t1000': { en: 'South 10:00 to 12:00' },
  'slot.south.t1300': { en: 'South 13:00 to 15:00' },
  'slot.south.t1500': { en: 'South 15:00 to 17:00' },
  'slot.south_next.t0900': { en: 'South next-day 09:00 to 11:00' },
  'slot.reason.taken': { en: 'Already claimed by another booking' },
  'validate.contact_required': { en: 'Enter a contact name.' },
  'validate.area_required': { en: 'Choose a service area.' },
  'validate.date_required': { en: 'Choose a preferred date.' },
  'validate.slot_required': { en: 'Choose an available slot.' },
};

function translate(key: string): string {
  return MESSAGES[key]?.en ?? key;
}

function compileOrThrow(document: unknown): CompiledSchema {
  const result = compile(JSON.stringify(document), { target: 'client' });
  if (!result.ok) {
    throw new Error(
      `scheduling document failed to compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

const CODED_SLOT_SCHEMA = compileOrThrow({
  schemaId: 's_coded_scheduling_booking',
  schemaVersion: 1,
  exprVersion: 1,
  titleKey: 'form.title',
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_contact_name',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.contact_name',
      required: true,
      requiredMessageKey: 'validate.contact_required',
    },
    {
      fieldId: 'f_service_area',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.service_area',
      required: true,
      requiredMessageKey: 'validate.area_required',
      options: [
        { code: 'north', labelKey: 'option.area.north' },
        { code: 'south', labelKey: 'option.area.south' },
      ],
    },
    {
      fieldId: 'f_preferred_date',
      primitive: 'date',
      control: 'date',
      labelKey: 'field.preferred_date',
      required: true,
      requiredMessageKey: 'validate.date_required',
    },
    {
      fieldId: 'f_slot',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.slot',
      required: true,
      requiredMessageKey: 'validate.slot_required',
      optionSource: {
        kind: 'host',
        sourceId: 's_coded_slots',
        dependsOn: ['f_service_area', 'f_preferred_date'],
      },
    },
    {
      fieldId: 'f_notes',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'field.notes',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.booking',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_contact_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_service_area', colSpan: 1 },
        { kind: 'field', fieldId: 'f_preferred_date', colSpan: 1 },
        { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
        { kind: 'field', fieldId: 'f_notes', colSpan: 1 },
      ],
    },
  ],
  messages: MESSAGES,
});

const TIMESLOT_SCHEMA = compileOrThrow({
  schemaId: 's_timeslot_scheduling_booking',
  schemaVersion: 1,
  exprVersion: 1,
  titleKey: 'form.title',
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_contact_name',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.contact_name',
      required: true,
      requiredMessageKey: 'validate.contact_required',
    },
    {
      fieldId: 'f_service_area',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.service_area',
      required: true,
      requiredMessageKey: 'validate.area_required',
      options: [
        { code: 'north', labelKey: 'option.area.north' },
        { code: 'south', labelKey: 'option.area.south' },
      ],
    },
    {
      fieldId: 'f_preferred_date',
      primitive: 'date',
      control: 'date',
      labelKey: 'field.preferred_date',
      required: true,
      requiredMessageKey: 'validate.date_required',
    },
    {
      fieldId: 'f_slot',
      primitive: 'timeslot',
      control: 'timeslot',
      labelKey: 'field.slot',
      required: true,
      requiredMessageKey: 'validate.slot_required',
      optionSource: {
        kind: 'host',
        sourceId: 's_visit_windows',
        dependsOn: ['f_service_area', 'f_preferred_date'],
      },
    },
    {
      fieldId: 'f_notes',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'field.notes',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.booking',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_contact_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_service_area', colSpan: 1 },
        { kind: 'field', fieldId: 'f_preferred_date', colSpan: 1 },
        { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
        { kind: 'field', fieldId: 'f_notes', colSpan: 1 },
      ],
    },
  ],
  messages: MESSAGES,
});

type BookingResponse =
  | { readonly ok: true; readonly bookingId: string }
  | { readonly ok: false; readonly kind: 'slot_taken'; readonly slotId: string };

interface LoggedRequest {
  readonly area: WireValue | undefined;
  readonly date: WireValue | undefined;
  readonly cursor: string | null;
}

interface CodedSlotEntry {
  readonly code: string;
  readonly labelKey: string;
}

const CODED_PAGES: Readonly<
  Record<
    string,
    readonly {
      readonly cursor: string | null;
      readonly items: readonly CodedSlotEntry[];
      readonly nextCursor: string | null;
    }[]
  >
> = {
  'north|2026-06-15': [
    {
      cursor: null,
      items: [
        { code: 'slot_n_0900', labelKey: 'slot.north.t0900' },
        { code: 'slot_n_1100', labelKey: 'slot.north.t1100' },
      ],
      nextCursor: 'north-p2',
    },
    {
      cursor: 'north-p2',
      items: [
        { code: 'slot_n_1400', labelKey: 'slot.north.t1400' },
        { code: 'slot_n_1600', labelKey: 'slot.north.t1600' },
      ],
      nextCursor: null,
    },
  ],
  'south|2026-06-15': [
    {
      cursor: null,
      items: [
        { code: 'slot_s_1000', labelKey: 'slot.south.t1000' },
        { code: 'slot_s_1300', labelKey: 'slot.south.t1300' },
      ],
      nextCursor: 'south-p2',
    },
    {
      cursor: 'south-p2',
      items: [{ code: 'slot_s_1500', labelKey: 'slot.south.t1500' }],
      nextCursor: null,
    },
  ],
  'south|2026-06-16': [
    {
      cursor: null,
      items: [{ code: 'slot_s_next_0900', labelKey: 'slot.south_next.t0900' }],
      nextCursor: null,
    },
  ],
};

/** External host booking and availability double for coded slot options. */
function createCodedBackend(): {
  readonly requests: LoggedRequest[];
  readonly accepted: Readonly<Record<string, unknown>>[];
  readonly claimConcurrently: (slotCode: string) => void;
  readonly loadOptions: OptionLoader;
  readonly submitBooking: (values: Readonly<Record<string, unknown>>) => Promise<BookingResponse>;
} {
  const taken = new Set<string>(['slot_n_1100', 'slot_s_1300']);
  const requests: LoggedRequest[] = [];
  const accepted: Readonly<Record<string, unknown>>[] = [];

  const loadOptions: OptionLoader = async (request: OptionRequest): Promise<OptionPage> => {
    const area = request.dependsOn['f_service_area'];
    const date = request.dependsOn['f_preferred_date'];
    requests.push({ area, date, cursor: request.cursor });
    if (typeof area !== 'string' || typeof date !== 'string') {
      return { items: [], nextCursor: null };
    }
    const pages = CODED_PAGES[`${area}|${date}`] ?? [];
    const page = pages.find((entry) => entry.cursor === request.cursor);
    if (page === undefined) return { items: [], nextCursor: null };
    const items: OptionItem[] = page.items.map((slot) =>
      taken.has(slot.code)
        ? {
            value: slot.code,
            labelKey: slot.labelKey,
            available: false,
            unavailableMessageKey: 'slot.reason.taken',
          }
        : { value: slot.code, labelKey: slot.labelKey },
    );
    return { items, nextCursor: page.nextCursor };
  };

  const submitBooking = async (
    values: Readonly<Record<string, unknown>>,
  ): Promise<BookingResponse> => {
    const chosen = values['f_slot'];
    if (typeof chosen !== 'string') {
      return { ok: false, kind: 'slot_taken', slotId: '' };
    }
    if (taken.has(chosen)) {
      return { ok: false, kind: 'slot_taken', slotId: chosen };
    }
    taken.add(chosen);
    accepted.push(values);
    return { ok: true, bookingId: `bk_${String(accepted.length)}` };
  };

  return {
    requests,
    accepted,
    claimConcurrently: (slotCode: string) => {
      taken.add(slotCode);
    },
    loadOptions,
    submitBooking,
  };
}

function makeTimeslot(slotId: string, localDate: string, startHour: number): TimeslotValue {
  const pad = (hour: number): string => String(hour).padStart(2, '0');
  return {
    slotId,
    localDate,
    start: `${localDate}T${pad(startHour)}:00:00.000Z`,
    end: `${localDate}T${pad(startHour + 2)}:00:00.000Z`,
  };
}

/**
 * A window stated by its instants, for the ones a service day places around UTC midnight.
 *
 * `localDate` is the service day the host offers the window on, which is not the UTC date of
 * either instant once the service keeps a non-zero offset.
 */
function windowOf(slotId: string, localDate: string, start: string, end: string): TimeslotValue {
  return { slotId, localDate, start, end };
}

/**
 * The north day's first window, offered on the 15th with a UTC range that starts on the 14th.
 *
 * A host whose clock is not UTC states windows this way, and the picker must not read those UTC
 * digits as the service's wall time.
 */
const OVERNIGHT_WINDOW = windowOf(
  'win_n_0900',
  '2026-06-15',
  '2026-06-14T23:00:00.000Z',
  '2026-06-15T01:00:00.000Z',
);

/** The north day's last window: its UTC range ends exactly at midnight. */
const MIDNIGHT_ENDING_WINDOW = windowOf(
  'win_n_1500',
  '2026-06-15',
  '2026-06-15T22:00:00.000Z',
  '2026-06-16T00:00:00.000Z',
);

const TIMESLOT_PAGES: Readonly<
  Record<
    string,
    readonly {
      readonly cursor: string | null;
      readonly slots: readonly TimeslotValue[];
      readonly nextCursor: string | null;
    }[]
  >
> = {
  'north|2026-06-15': [
    {
      cursor: null,
      slots: [
        OVERNIGHT_WINDOW,
        makeTimeslot('win_n_1100', '2026-06-15', 1),
        makeTimeslot('win_n_1300', '2026-06-15', 3),
      ],
      nextCursor: 'win-north-p2',
    },
    {
      cursor: 'win-north-p2',
      // A window ending exactly at midnight is ordinary availability, not a malformed range.
      slots: [MIDNIGHT_ENDING_WINDOW],
      nextCursor: null,
    },
  ],
  'south|2026-06-15': [
    {
      cursor: null,
      slots: [
        makeTimeslot('win_s_1000', '2026-06-15', 9),
        makeTimeslot('win_s_1300', '2026-06-15', 13),
      ],
      nextCursor: 'win-south-p2',
    },
    {
      cursor: 'win-south-p2',
      slots: [makeTimeslot('win_s_1500', '2026-06-15', 15)],
      nextCursor: null,
    },
  ],
};

function readTimeslotId(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  return typeof value['slotId'] === 'string' ? value['slotId'] : undefined;
}

/**
 * External host booking and availability double for record-valued `timeslot` windows.
 *
 * One window is already booked, so it is answered with `available: false` and the sentence that
 * says why: the shipped picker paints that sentence and refuses the press. Concurrently taken
 * windows are omitted on reload, so the runtime's structural eligibility check (`invalidOption`)
 * flags a previously held window even though `[RULES-7.1.5]` states no scalar `unavailableOption`
 * code for record-valued items.
 */
function createTimeslotBackend(): {
  readonly requests: LoggedRequest[];
  readonly accepted: Readonly<Record<string, unknown>>[];
  readonly claimConcurrently: (slotId: string) => void;
  readonly loadOptions: OptionLoader;
  readonly submitBooking: (values: Readonly<Record<string, unknown>>) => Promise<BookingResponse>;
} {
  const unavailableDisplayed = new Set<string>(['win_n_1100', 'win_s_1300']);
  const claimedConcurrently = new Set<string>();
  const requests: LoggedRequest[] = [];
  const accepted: Readonly<Record<string, unknown>>[] = [];

  const loadOptions: OptionLoader = async (request: OptionRequest): Promise<OptionPage> => {
    const area = request.dependsOn['f_service_area'];
    const date = request.dependsOn['f_preferred_date'];
    requests.push({ area, date, cursor: request.cursor });
    if (typeof area !== 'string' || typeof date !== 'string') {
      return { items: [], nextCursor: null };
    }
    const pages = TIMESLOT_PAGES[`${area}|${date}`] ?? [];
    const page = pages.find((entry) => entry.cursor === request.cursor);
    if (page === undefined) return { items: [], nextCursor: null };
    const items: OptionItem[] = page.slots
      .filter((slot) => !claimedConcurrently.has(slot.slotId))
      .map((slot) =>
        unavailableDisplayed.has(slot.slotId)
          ? {
              value: slot,
              labelKey: '',
              available: false,
              unavailableMessageKey: 'slot.reason.taken',
            }
          : { value: slot, labelKey: '' },
      );
    return { items, nextCursor: page.nextCursor };
  };

  const submitBooking = async (
    values: Readonly<Record<string, unknown>>,
  ): Promise<BookingResponse> => {
    const slotId = readTimeslotId(values['f_slot']);
    if (slotId === undefined) {
      return { ok: false, kind: 'slot_taken', slotId: '' };
    }
    if (unavailableDisplayed.has(slotId) || claimedConcurrently.has(slotId)) {
      return { ok: false, kind: 'slot_taken', slotId };
    }
    claimedConcurrently.add(slotId);
    accepted.push(values);
    return { ok: true, bookingId: `ts_${String(accepted.length)}` };
  };

  return {
    requests,
    accepted,
    claimConcurrently: (slotId: string) => {
      claimedConcurrently.add(slotId);
    },
    loadOptions,
    submitBooking,
  };
}

/**
 * The windows the shipped picker paints for the service day it has open.
 *
 * The listbox is queried for each reading rather than captured once: a reload empties the
 * domain, which unmounts the listbox, so a node held from before the change would answer with
 * the windows a reader no longer sees.
 */
function offeredWindows(): readonly HTMLElement[] {
  const listbox = screen.getByRole('listbox', { name: 'Visit slot' });
  return within(listbox).getAllByRole('option');
}

function offeredText(): readonly string[] {
  return offeredWindows().map((option) => option.textContent ?? '');
}

/**
 * Host chrome around `RenderedForm`: reads `useForm`, `useFormState`, and `useAsyncOptions`
 * for the slot field so a submit-time conflict can display an alert and call `reload()`
 * without resetting any other field in the session.
 */
function SchedulingHostBar({
  onSubmitBooking,
}: {
  readonly onSubmitBooking: (values: Readonly<Record<string, unknown>>) => Promise<BookingResponse>;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const slotOptions = useAsyncOptions('f_slot');
  const [conflict, setConflict] = useState<string | undefined>(undefined);
  const [confirmation, setConfirmation] = useState<string | undefined>(undefined);

  const handleBookingSubmit = (): void => {
    void form.handleSubmit(async (values) => {
      const response = await onSubmitBooking(values);
      if (!response.ok) {
        setConfirmation(undefined);
        setConflict(
          `Slot ${response.slotId} was just taken by another booking. Availability has been refreshed; pick another slot.`,
        );
        slotOptions.reload();
        return;
      }
      setConflict(undefined);
      setConfirmation(`Confirmed booking ${response.bookingId}`);
    });
  };

  return (
    <div>
      <output data-testid="verdict">{summary.verdict}</output>
      <output data-testid="blocker-kinds">
        {summary.blockers.map((blocker) => blocker.kind).join(',')}
      </output>
      {conflict === undefined ? null : (
        <p role="alert" data-testid="slot-conflict">
          {conflict}
        </p>
      )}
      {confirmation === undefined ? null : (
        <p role="status" data-testid="booking-confirmed">
          {confirmation}
        </p>
      )}
      <button type="button" onClick={handleBookingSubmit} disabled={summary.isSubmitting}>
        Book visit
      </button>
    </div>
  );
}

function enter(element: HTMLElement, text: string): void {
  fireEvent.change(element, { target: { value: text } });
  fireEvent.blur(element);
}

function mountCodedForm(
  backend: ReturnType<typeof createCodedBackend>,
  initialValues: Readonly<Record<string, WireValue>> = {
    f_service_area: 'north',
    f_preferred_date: '2026-06-15',
  },
): void {
  render(
    <FormProvider
      compiled={CODED_SLOT_SCHEMA}
      initialValues={initialValues}
      overlay={OPEN_ACCESS}
      optionSources={{ s_coded_slots: backend.loadOptions }}
      idPrefix={ID_PREFIX}
      idFactory={seededIdFactory(ID_PREFIX)}
      showErrors="submit"
      env={{ recordDate: '2026-06-01' }}
    >
      <RenderedForm fields={CODED_SLOT_SCHEMA.fields} translate={translate} locale="en" />
      <SchedulingHostBar onSubmitBooking={backend.submitBooking} />
    </FormProvider>,
  );
}

/** The two host capabilities a timeslot journey needs: the domain, and where a booking goes. */
interface TimeslotHost {
  readonly loadOptions: OptionLoader;
  readonly submitBooking: (values: Readonly<Record<string, unknown>>) => Promise<BookingResponse>;
}

/**
 * Mounts the timeslot journey through the shipped schedule control.
 *
 * No `components` override: `RenderedForm` paints the `timeslot` field with the `ScheduleField`
 * it ships, so the journey exercises the picker a host gets rather than a test's own listbox.
 */
function mountTimeslotForm(
  host: TimeslotHost,
  initialValues: Readonly<Record<string, WireValue>> = {
    f_service_area: 'north',
    f_preferred_date: '2026-06-15',
  },
): void {
  render(
    <FormProvider
      compiled={TIMESLOT_SCHEMA}
      initialValues={initialValues}
      overlay={OPEN_ACCESS}
      optionSources={{ s_visit_windows: host.loadOptions }}
      idPrefix={ID_PREFIX}
      idFactory={seededIdFactory(ID_PREFIX)}
      showErrors="submit"
      env={{ recordDate: '2026-06-01' }}
    >
      <RenderedForm fields={TIMESLOT_SCHEMA.fields} translate={translate} locale="en" />
      <SchedulingHostBar onSubmitBooking={host.submitBooking} />
    </FormProvider>,
  );
}

describe('live scheduling availability with coded slots', () => {
  const loadMoreLabel = formCopy('en').loadMoreOptions();

  it('reloads the dependent host source cleanly when service area or date changes', async () => {
    const backend = createCodedBackend();
    mountCodedForm(backend);

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'North 09:00 to 11:00' })).toBeTruthy();
    });
    expect(backend.requests).toEqual([{ area: 'north', date: '2026-06-15', cursor: null }]);

    fireEvent.change(screen.getByLabelText(/^Service area/), { target: { value: 'south' } });
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'South 10:00 to 12:00' })).toBeTruthy();
    });
    expect(screen.queryByRole('option', { name: 'North 09:00 to 11:00' })).toBeNull();
    expect(backend.requests).toEqual([
      { area: 'north', date: '2026-06-15', cursor: null },
      { area: 'south', date: '2026-06-15', cursor: null },
    ]);

    enter(screen.getByLabelText(/^Preferred date/), '2026-06-16');
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'South next-day 09:00 to 11:00' })).toBeTruthy();
    });
    expect(backend.requests).toEqual([
      { area: 'north', date: '2026-06-15', cursor: null },
      { area: 'south', date: '2026-06-15', cursor: null },
      { area: 'south', date: '2026-06-16', cursor: null },
    ]);
  });

  it('extends offered slots via cursor paging without dropping page 1', async () => {
    const backend = createCodedBackend();
    mountCodedForm(backend);

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'North 09:00 to 11:00' })).toBeTruthy();
    });
    expect(screen.queryByRole('option', { name: 'North 14:00 to 16:00' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: loadMoreLabel }));

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'North 14:00 to 16:00' })).toBeTruthy();
    });
    expect(screen.getByRole('option', { name: 'North 09:00 to 11:00' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'North 16:00 to 18:00' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: loadMoreLabel })).toBeNull();
    expect(backend.requests).toEqual([
      { area: 'north', date: '2026-06-15', cursor: null },
      { area: 'north', date: '2026-06-15', cursor: 'north-p2' },
    ]);
  });

  it('presents an unavailable slot with its reason and blocks submission when selected', async () => {
    const backend = createCodedBackend();
    mountCodedForm(backend);

    const unavailable = await screen.findByRole('option', {
      name: /North 11:00 to 13:00 Already claimed by another booking/,
    });
    expect(unavailable.getAttribute('aria-disabled')).toBe('true');
    expect(unavailable.getAttribute('data-option-state')).toBe('unavailable');

    enter(screen.getByLabelText(/^Contact name/), 'Sam Rivera');
    fireEvent.click(unavailable);

    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    expect(screen.getByTestId('blocker-kinds').textContent).toBe('unavailableOption');

    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    expect(backend.accepted).toHaveLength(0);

    fireEvent.click(screen.getByRole('option', { name: 'North 09:00 to 11:00' }));
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    expect(screen.getByTestId('blocker-kinds').textContent).toBe('');
  });

  it('recovers from a submit-time slot conflict via reload() while preserving every other answer', async () => {
    const backend = createCodedBackend();
    mountCodedForm(backend);

    await screen.findByRole('option', { name: 'North 09:00 to 11:00' });

    enter(screen.getByLabelText(/^Contact name/), 'Jordan Lee');
    enter(screen.getByLabelText(/^Access notes/), 'Side gate code 4421');
    fireEvent.change(screen.getByLabelText(/^Service area/), { target: { value: 'south' } });

    const southTen = await screen.findByRole('option', { name: 'South 10:00 to 12:00' });
    fireEvent.click(southTen);
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');

    // Another respondent claims the chosen slot before this submission reaches the host API.
    backend.claimConcurrently('slot_s_1000');

    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));

    await waitFor(() => {
      expect(screen.getByTestId('slot-conflict').textContent).toContain('slot_s_1000');
    });

    // Reload refreshed availability: the previously chosen slot is now marked unavailable
    // and blocks submission, while every other answer stays in place.
    const takenAfterReload = await screen.findByRole('option', {
      name: /South 10:00 to 12:00 Already claimed by another booking/,
    });
    expect(takenAfterReload.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    expect(screen.getByTestId('blocker-kinds').textContent).toBe('unavailableOption');

    const contactInput = screen.getByLabelText(/^Contact name/);
    const notesInput = screen.getByLabelText(/^Access notes/);
    const areaSelect = screen.getByLabelText(/^Service area/);
    if (
      !(contactInput instanceof HTMLInputElement) ||
      !(notesInput instanceof HTMLTextAreaElement) ||
      !(areaSelect instanceof HTMLSelectElement)
    ) {
      throw new Error('expected contact input, notes textarea, and service area select');
    }
    expect(contactInput.value).toBe('Jordan Lee');
    expect(notesInput.value).toBe('Side gate code 4421');
    expect(areaSelect.value).toBe('south');

    // Page forward to pick a still-available slot, then resubmit without re-entering anything else.
    fireEvent.click(screen.getByRole('button', { name: loadMoreLabel }));
    const southFifteen = await screen.findByRole('option', { name: 'South 15:00 to 17:00' });
    fireEvent.click(southFifteen);
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');

    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));

    await waitFor(() => {
      expect(screen.getByTestId('booking-confirmed').textContent).toBe('Confirmed booking bk_1');
    });
    expect(screen.queryByTestId('slot-conflict')).toBeNull();
    expect(backend.accepted).toEqual([
      {
        f_contact_name: 'Jordan Lee',
        f_service_area: 'south',
        f_preferred_date: '2026-06-15',
        f_slot: 'slot_s_1500',
        f_notes: 'Side gate code 4421',
      },
    ]);
  });
});

describe('live scheduling availability with record-valued timeslots', () => {
  const moreLabel = scheduleText('en').more;

  it('paints the service day’s windows honestly and refuses the one already booked', async () => {
    const backend = createTimeslotBackend();
    mountTimeslotForm(backend, {
      f_contact_name: 'Alex Chen',
      f_service_area: 'north',
      f_preferred_date: '2026-06-15',
    });

    await screen.findByRole('listbox', { name: 'Visit slot' });
    await waitFor(() => {
      expect(offeredWindows()).toHaveLength(3);
    });

    // The heading is the service day the host offered the windows on, and the first window's UTC
    // range starts on the day before it. The card states the window's UTC clock because this
    // host supplies no label of its own, so the digits are never presented as service time.
    expect(screen.getByText(/June 15/)).toBeTruthy();
    expect(offeredText()).toEqual([
      '11:00 PM–1:00 AM UTC 2 hours',
      '1:00 AM–3:00 AM UTC 2 hours Already claimed by another booking',
      '3:00 AM–5:00 AM UTC 2 hours',
    ]);

    const booked = within(screen.getByRole('listbox', { name: 'Visit slot' })).getByRole('option', {
      name: /Already claimed by another booking/,
    });
    expect(booked.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(booked);
    expect(booked.getAttribute('aria-selected')).toBe('false');
    // A record-valued item the host marks unavailable states no scalar `unavailableOption` code,
    // so the picker is what refuses the press and the field stays unanswered.
    expect(screen.getByTestId('blocker-kinds').textContent).not.toContain('unavailableOption');
    expect(screen.getByTestId('blocker-kinds').textContent).toContain('required');

    // A dependency change asks the source again for the new area and paints its windows.
    fireEvent.change(screen.getByLabelText(/^Service area/), { target: { value: 'south' } });
    await waitFor(() => {
      expect(offeredText()).toEqual([
        '9:00 AM–11:00 AM UTC 2 hours',
        '1:00 PM–3:00 PM UTC 2 hours Already claimed by another booking',
      ]);
    });
    expect(backend.requests).toEqual([
      { area: 'north', date: '2026-06-15', cursor: null },
      { area: 'south', date: '2026-06-15', cursor: null },
    ]);

    const morning = offeredWindows()[0];
    if (morning === undefined) throw new Error('expected the morning window');
    fireEvent.click(morning);
    // Committing the controlled value replaces the navigation session and its option nodes.
    expect(
      screen.getByRole('option', { name: /9:00 AM–11:00 AM UTC/ }).getAttribute('aria-selected'),
    ).toBe('true');
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
  });

  it('keeps the window a record holds while its page is unanswered, then answers it from the domain', async () => {
    const backend = createTimeslotBackend();
    mountTimeslotForm(backend, {
      f_contact_name: 'Alex Chen',
      f_service_area: 'north',
      f_preferred_date: '2026-06-15',
      f_slot: MIDNIGHT_ENDING_WINDOW,
    });

    await screen.findByRole('listbox', { name: 'Visit slot' });
    await waitFor(() => {
      expect(offeredWindows()).toHaveLength(4);
    });
    // The window ends exactly at UTC midnight: a reading that discarded a window at `24:00`
    // would have dropped it as malformed instead of offering it.
    expect(offeredText()).toEqual([
      '11:00 PM–1:00 AM UTC 2 hours',
      '1:00 AM–3:00 AM UTC 2 hours Already claimed by another booking',
      '3:00 AM–5:00 AM UTC 2 hours',
      '10:00 PM–12:00 AM UTC 2 hours',
    ]);
    const committed = offeredWindows()[3];
    expect(committed?.getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: moreLabel }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: moreLabel })).toBeNull();
    });
    // The page that states the window has arrived, so the picker paints the domain's own copy
    // once rather than beside the one it was keeping on the record's behalf.
    expect(offeredText()).toHaveLength(4);
    expect(offeredWindows()[3]?.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    expect(backend.requests).toEqual([
      { area: 'north', date: '2026-06-15', cursor: null },
      { area: 'north', date: '2026-06-15', cursor: 'win-north-p2' },
    ]);
  });

  it('recovers from a submit-time conflict by reloading and paging to a still-available window', async () => {
    const backend = createTimeslotBackend();
    mountTimeslotForm(backend, {
      f_contact_name: 'Alex Chen',
      f_service_area: 'north',
      f_preferred_date: '2026-06-15',
      f_slot: OVERNIGHT_WINDOW,
      f_notes: 'Ring buzzer 3',
    });

    await screen.findByRole('listbox', { name: 'Visit slot' });
    await waitFor(() => {
      expect(offeredWindows()).toHaveLength(3);
    });
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');

    // Another booking takes the held window before this submission reaches the host.
    backend.claimConcurrently('win_n_0900');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    await waitFor(() => {
      expect(screen.getByTestId('slot-conflict').textContent).toContain('win_n_0900');
    });

    // Page one of the reloaded domain omits the taken window, but an unfinished page sequence
    // states no refusal: the held window stays eligible until page two completes the unfiltered
    // domain.
    await waitFor(() => {
      expect(backend.requests).toHaveLength(2);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: moreLabel })).toBeTruthy();
    });
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    expect(screen.getByTestId('blocker-kinds').textContent).toBe('');

    const contactInput = screen.getByLabelText(/^Contact name/);
    const notesInput = screen.getByLabelText(/^Access notes/);
    const areaSelect = screen.getByLabelText(/^Service area/);
    if (
      !(contactInput instanceof HTMLInputElement) ||
      !(notesInput instanceof HTMLTextAreaElement) ||
      !(areaSelect instanceof HTMLSelectElement)
    ) {
      throw new Error('expected contact input, notes textarea, and service area select');
    }
    expect(contactInput.value).toBe('Alex Chen');
    expect(notesInput.value).toBe('Ring buzzer 3');
    expect(areaSelect.value).toBe('north');

    fireEvent.click(screen.getByRole('button', { name: moreLabel }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: moreLabel })).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByTestId('blocker-kinds').textContent).toBe('invalidOption');
    });
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    // The answered domain no longer offers the taken window, so the picker withdraws the copy it
    // was keeping for the record and offers only what the host states.
    expect(offeredText()).toEqual([
      '1:00 AM–3:00 AM UTC 2 hours Already claimed by another booking',
      '3:00 AM–5:00 AM UTC 2 hours',
      '10:00 PM–12:00 AM UTC 2 hours',
    ]);

    const evening = offeredWindows()[2];
    if (evening === undefined) throw new Error('expected the evening window');
    fireEvent.click(evening);
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');

    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    await waitFor(() => {
      expect(screen.getByTestId('booking-confirmed').textContent).toBe('Confirmed booking ts_1');
    });
    expect(screen.queryByTestId('slot-conflict')).toBeNull();
    expect(backend.accepted).toEqual([
      {
        f_contact_name: 'Alex Chen',
        f_service_area: 'north',
        f_preferred_date: '2026-06-15',
        f_slot: MIDNIGHT_ENDING_WINDOW,
        f_notes: 'Ring buzzer 3',
      },
    ]);
  });

  it('holds a window the source has since booked without claiming an unavailable-option blocker', async () => {
    const held = makeTimeslot('win_n_0900', '2026-06-15', 9);
    const other = makeTimeslot('win_n_1100', '2026-06-15', 11);
    const loadOptions: OptionLoader = async (): Promise<OptionPage> => ({
      items: [
        { value: held, labelKey: '', available: false, unavailableMessageKey: 'slot.reason.taken' },
        { value: other, labelKey: '' },
      ],
      nextCursor: null,
    });
    // This case reads the record's own readiness and its refusals; nothing is submitted.
    const submitBooking = async (): Promise<BookingResponse> => ({
      ok: true,
      bookingId: 'ts_booked_1',
    });

    mountTimeslotForm(
      { loadOptions, submitBooking },
      {
        f_contact_name: 'Morgan Patel',
        f_service_area: 'north',
        f_preferred_date: '2026-06-15',
        f_slot: held,
      },
    );

    await screen.findByRole('listbox', { name: 'Visit slot' });
    await waitFor(() => {
      expect(offeredWindows()).toHaveLength(2);
    });
    const booked = offeredWindows()[0];
    if (booked === undefined) throw new Error('expected the booked window');
    expect(booked.getAttribute('aria-selected')).toBe('true');
    expect(booked.getAttribute('aria-disabled')).toBe('true');
    expect(booked.textContent).toContain('Already claimed by another booking');

    // A record-valued item has no scalar `unavailableOption` code, so holding one the host has
    // since booked states no blocker: the host settles the race when the record is submitted.
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    expect(screen.getByTestId('blocker-kinds').textContent).toBe('');

    // A press on the booked window reaches no write, and the record keeps what it held.
    fireEvent.click(booked);
    expect(offeredWindows()[0]?.getAttribute('aria-selected')).toBe('true');
  });
});
