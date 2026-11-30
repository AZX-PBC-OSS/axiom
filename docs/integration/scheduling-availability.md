# Live scheduling availability

Live slot availability belongs to the host, not the compiled artifact. The document declares the
inputs that scope a lookup (such as a service area and a preferred date) and points the slot field
at a host `optionSource` with `dependsOn`. At runtime the host supplies an `OptionLoader` on
`FormProvider`, pages through results by cursor, marks or omits unavailable slots, and handles
submit-time conflicts when another booking claims a slot between selection and submission.

Read with [Host a form](./host-a-form.md) (mounting `FormProvider` and binding controls) and
[Rules semantics](../../spec/semantics/rules-v1.md) (normative option availability rules).

## 1. Declare a dependent host source

Declare the scoping inputs as ordinary fields and list their `fieldId` values in
`optionSource.dependsOn` on the slot field.

```json
{
  "fields": [
    {
      "fieldId": "f_contact_name",
      "primitive": "string",
      "control": "text",
      "labelKey": "field.contact_name",
      "required": true
    },
    {
      "fieldId": "f_service_area",
      "primitive": "string",
      "control": "select",
      "labelKey": "field.service_area",
      "required": true,
      "options": [
        { "code": "north", "labelKey": "option.area.north" },
        { "code": "south", "labelKey": "option.area.south" }
      ]
    },
    {
      "fieldId": "f_preferred_date",
      "primitive": "date",
      "control": "date",
      "labelKey": "field.preferred_date",
      "required": true
    },
    {
      "fieldId": "f_slot",
      "primitive": "string",
      "control": "select",
      "labelKey": "field.slot",
      "required": true,
      "optionSource": {
        "kind": "host",
        "sourceId": "s_visit_slots",
        "dependsOn": ["f_service_area", "f_preferred_date"]
      }
    },
    {
      "fieldId": "f_notes",
      "primitive": "string",
      "control": "textarea",
      "labelKey": "field.notes"
    }
  ]
}
```

`useAsyncOptions` keys each page list by `sourceId`, every declared `dependsOn` value, the row key
when the field sits inside an array, the session `recordDate`, and the access version. When a
respondent changes `f_service_area` or `f_preferred_date`, the page machine cancels any in-flight
`CancellationSignal`, drops stale pages, and starts one fresh lookup at `cursor: null`. If an
access overlay withholds any dependency, `readable` is false and the loader is never called.

A `timeslot` schedule field declares the exact same `optionSource` shape with
`"primitive": "timeslot"` and `"control": "timeslot"`. The difference is the wire value each
`OptionItem` carries: a scalar code for `string`, or a `TimeslotValue` record
(`{ slotId, localDate, start, end }`) for `timeslot`.

## 2. Page availability by cursor and mark unavailable slots

Register the loader on `FormProvider` through `optionSources`, keyed by the `sourceId` the
artifact declares. Each `OptionRequest` carries `dependsOn`, `cursor` (`null` on page one, or the
previous page's `nextCursor`), `pageSize`, and `signal`.

```typescript
import type { OptionLoader, OptionRequest } from '@azx-pbc/axiom-react';
import type { OptionItem, OptionPage } from '@azx-pbc/axiom-runtime';

interface RemoteSlot {
  readonly code: string;
  readonly labelKey: string;
  readonly available: boolean;
}

interface RemoteAvailabilityPage {
  readonly slots: readonly RemoteSlot[];
  readonly nextCursor: string | null;
}

declare function fetchAvailability(params: {
  readonly serviceArea: string;
  readonly preferredDate: string;
  readonly cursor: string | null;
  readonly pageSize: number;
  readonly abortSignal: AbortSignal;
}): Promise<RemoteAvailabilityPage>;

/**
 * Bridges `OptionRequest` onto a host availability API with cursor paging and per-slot
 * availability answers.
 */
export function createSlotLoader(): OptionLoader {
  return async (request: OptionRequest): Promise<OptionPage> => {
    const serviceArea = request.dependsOn['f_service_area'];
    const preferredDate = request.dependsOn['f_preferred_date'];
    if (typeof serviceArea !== 'string' || typeof preferredDate !== 'string') {
      return { items: [], nextCursor: null };
    }

    const controller = new AbortController();
    const release = request.signal.onAbort(() => controller.abort());
    try {
      const page = await fetchAvailability({
        serviceArea,
        preferredDate,
        cursor: request.cursor,
        pageSize: request.pageSize,
        abortSignal: controller.signal,
      });
      const items: OptionItem[] = page.slots.map((slot) =>
        slot.available
          ? { value: slot.code, labelKey: slot.labelKey }
          : {
              value: slot.code,
              labelKey: slot.labelKey,
              available: false,
              unavailableMessageKey: 'slot.reason.taken',
            },
      );
      return { items, nextCursor: page.nextCursor };
    } finally {
      release();
    }
  };
}
```

With `RenderedForm`, coded slot options handle cursor paging and unavailable entries out of the
box:

- **Cursor paging:** While `nextCursor` is a non-null string, `hasMore` is true and `RenderedForm`
  paints a "Load more options" action backed by `loadMore`. Pressing it fetches the next cursor and
  appends the new items without dropping earlier pages. When the final page returns
  `nextCursor: null`, the action disappears and focus returns to the control.
- **Unavailable coded slots:** When any loaded coded item states `available: false`, the runtime
  records it in `unavailableOptions` and `RenderedForm` paints a focusable choice list
  (`role="listbox"`) where each unavailable slot carries `aria-disabled="true"` and the translated
  `unavailableMessageKey` (or the host's default unavailable copy). Selecting or holding an
  unavailable coded slot emits an `unavailableOption` entry in `FormBlocker`, moving the form
  verdict to `BLOCKED` so `handleSubmit` refuses to submit.

## 3. Coded slots versus `timeslot` schedules (`RULES-7.1.5`)

Normative `[RULES-7.1.5]` draws a deliberate line between scalar coded options and record-valued
`timeslot` items:

- `UnavailableOption.code` is `string | number`. Scalar domains (`string`, `integer`, `boolean`,
  `duration`, and scalar arrays) map onto a code, so `available: false` on a host page populates
  `unavailableOptions` and emits an `unavailableOption` blocker when that code is held.
- A `timeslot` value is a record (`TimeslotValue`), which has no scalar `UnavailableOption.code`
  spelling. Setting `available: false` on a `timeslot` `OptionItem` therefore emits neither an
  `unavailableOptions` entry nor an `unavailableOption` blocker.
- In `@azx-pbc/axiom-web`, the default `ScheduleField` calendar paints every offered `TimeslotValue`
  from `items` without rendering its own cursor-paging button or per-slot disabled state.

Two host patterns keep `timeslot` scheduling strict and accessible under `[RULES-7.1.5]`:

1. **Omit taken windows on reload:** Structural option eligibility (`invalidOption`) compares
   offered items with wire-value equality, which works for `TimeslotValue` records. When a reloaded
   availability page omits a window that was taken concurrently, the runtime marks the held
   `timeslot` ineligible (`invalidOption`) and moves the form verdict to `BLOCKED` until the
   respondent chooses an offered window.
2. **Compose cursor paging and unavailable slots with `useAsyncOptions`:** When a `timeslot` view
   needs visible disabled windows (`item.available === false`) or a cursor-paging button, supply a
   custom `timeslot` control via `RenderedForm`'s `components` prop using `ControlComponentProps`
   and `useAsyncOptions`. `@azx-pbc/axiom-web` exports two helpers for formatting timeslot items:
   `slotOf(value)` validates a wire `TimeslotValue` and extracts its local date and start/end
   minutes, and `rangeLabel(slot, locale)` formats the time window (such as `9:00–11:00 AM` or
   `09:00–11:00`) using the built-in schedule copy without calling `Intl`.

```tsx
import type { ReactElement } from 'react';
import { useAsyncOptions, useFormatMessage } from '@azx-pbc/axiom-react';
import { sameWireValue } from '@azx-pbc/axiom-runtime';
import { rangeLabel, slotOf } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';

/**
 * Custom `timeslot` control for `RenderedForm` (`components={{ timeslot }}`).
 *
 * Reads `useAsyncOptions` directly so unavailable `timeslot` items (`available: false`) stay
 * visible with their reason and cannot be newly selected, and cursor paging stays reachable.
 */
export function PagedTimeslotControl({
  controlId,
  field,
  value,
  setValue,
  required,
  disabled,
  readOnly,
  locale,
}: ControlComponentProps): ReactElement {
  const pages = useAsyncOptions(field.fieldId, field.rowKey);
  const translate = useFormatMessage(locale);

  return (
    <div>
      <div
        id={controlId}
        role="listbox"
        aria-label="Visit slot"
        aria-required={required}
        aria-busy={pages.loading}
      >
        {pages.items.map((item) => {
          const parsed = slotOf(item.value);
          if (parsed === undefined) return null;
          const isUnavailable = item.available === false;
          const selected = value !== undefined && sameWireValue(item.value, value);
          const reason =
            item.unavailableMessageKey === undefined ? '' : translate(item.unavailableMessageKey);
          return (
            <button
              key={parsed.value.slotId}
              type="button"
              role="option"
              aria-selected={selected}
              aria-disabled={isUnavailable || disabled || readOnly}
              onClick={() => {
                if (isUnavailable || disabled || readOnly) return;
                setValue(item.value);
              }}
            >
              <span>{`${parsed.localDate} ${rangeLabel(parsed, locale)}`}</span>
              {isUnavailable && reason !== '' ? <span>{` (${reason})`}</span> : null}
            </button>
          );
        })}
      </div>
      {pages.hasMore ? (
        <button type="button" onClick={pages.loadMore} disabled={pages.loading}>
          Load more windows
        </button>
      ) : null}
    </div>
  );
}
```

## 4. Recover from a submit-time conflict without losing answers

Availability changes between the moment a page loads and the moment a respondent submits. Axiom
evaluates rules deterministically against the state it holds; the host booking API arbitrates the
atomic claim on submit.

The same conflict recovery loop works for both coded slot options and `timeslot` schedules:

1. Submit the writable projection through `handleSubmit` from `useForm`.
2. When the booking API rejects the request because another booking took the chosen slot (for
   example HTTP 409), surface a conflict alert (`role="alert"`) and call `reload` on
   `useAsyncOptions` for the slot field.
3. Do not call `reset`. Every other field in the session (contact details, service area, preferred
   date, notes) remains intact.
4. Because `useAsyncOptions` shares one page-machine entry per binding inside `FormProvider`,
   calling `reload` from the host submit bar reloads the options rendered inside `RenderedForm`.
5. The refreshed availability page marks the taken coded slot `available: false` (producing an
   `unavailableOption` blocker) or omits the taken `timeslot` window (producing an `invalidOption`
   blocker). Both move the verdict to `BLOCKED`.
6. The respondent picks a still-available slot (from page one or after calling `loadMore`), the
   verdict returns to `SUBMIT`, and resubmitting succeeds with every original answer preserved.

```tsx
import { useState } from 'react';
import type { ReactElement } from 'react';
import {
  FormProvider,
  seededIdFactory,
  useAsyncOptions,
  useForm,
  useFormatMessage,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import type { AccessOverlay, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';

type BookingResult =
  | { readonly ok: true; readonly bookingId: string }
  | { readonly ok: false; readonly kind: 'slot_taken'; readonly slotId: string };

declare function postBooking(values: Readonly<Record<string, unknown>>): Promise<BookingResult>;

const ACCESS: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

export function SchedulingPage(props: {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly loadSlots: OptionLoader;
}): ReactElement {
  return (
    <FormProvider
      compiled={props.compiled}
      initialValues={props.initialValues}
      overlay={ACCESS}
      optionSources={{ s_visit_slots: props.loadSlots }}
      idPrefix="scheduling"
      idFactory={seededIdFactory('scheduling')}
      showErrors="submit"
    >
      <SchedulingBody compiled={props.compiled} />
    </FormProvider>
  );
}

function SchedulingBody(props: { readonly compiled: CompiledSchema }): ReactElement {
  const translate = useFormatMessage('en');
  return (
    <>
      <RenderedForm fields={props.compiled.fields} translate={translate} locale="en" />
      <BookingSubmitBar />
    </>
  );
}

function BookingSubmitBar(): ReactElement {
  const form = useForm();
  const summary = useFormState();
  // Shares the same OptionPages entry as the slot control inside RenderedForm.
  const slotOptions = useAsyncOptions('f_slot');
  const [conflict, setConflict] = useState<string | undefined>(undefined);
  const [bookingId, setBookingId] = useState<string | undefined>(undefined);

  const submit = (): void => {
    void form.handleSubmit(async (values) => {
      const result = await postBooking(values);
      if (!result.ok) {
        setBookingId(undefined);
        setConflict(
          `Slot ${result.slotId} was taken before your booking finished. Pick another available slot.`,
        );
        // Refreshes availability in place without resetting any other field in the form.
        slotOptions.reload();
        return;
      }
      setConflict(undefined);
      setBookingId(result.bookingId);
    });
  };

  return (
    <div>
      {conflict === undefined ? null : <p role="alert">{conflict}</p>}
      {bookingId === undefined ? null : <p role="status">{`Confirmed booking ${bookingId}`}</p>}
      <button type="button" onClick={submit} disabled={summary.isSubmitting}>
        Book visit
      </button>
    </div>
  );
}
```

## 5. Production checklist

Verify each of these behaviours before shipping a scheduling flow:

| Area                          | What to verify                                                                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependent host reload         | Changing service area or preferred date cancels any in-flight `CancellationSignal`, drops stale pages, and queries the loader at `cursor: null` with updated `dependsOn` values.                                                                                    |
| Cursor paging                 | Triggering `loadMore` requests `nextCursor`, appends subsequent pages without dropping earlier items, and hides the load-more action once `nextCursor` is `null`.                                                                                                   |
| Unavailable slot handling     | Coded unavailable slots paint `aria-disabled="true"` with their reason and block submission via `unavailableOption`. Custom `timeslot` controls refuse selection of `available: false` items and omit taken windows on reload so `invalidOption` blocks submission. |
| Submit-time conflict recovery | A concurrent booking returns a conflict status (such as HTTP 409), surfaces a `role="alert"` message, calls `reload()` without resetting other form answers, blocks until a fresh slot is chosen, and succeeds on resubmit.                                         |

## Where to go next

- [Host a form](./host-a-form.md) — mounting `FormProvider`, `useAsyncOptions`, and custom control
  slots.
- [Host a workflow](./host-a-workflow.md) — staging multi-step bookings, reviews, and searchable
  catalogs.
- [Backend evaluation, form rules, and agent loops](./backend-and-guards.md) — validating final
  submissions on the server with `evaluateSubmission`.
- [Custom components](./custom-components.md) — building design-system controls over the headless
  hooks.
