# Live scheduling availability

Live slot availability lives in your backend, outside the compiled schema artifact. Your schema declares the input fields that filter available slots (such as service area and preferred date) and connects the slot field to a host `optionSource` with `dependsOn`. At runtime, your app passes an `OptionLoader` to `FormProvider`, paginates slots by cursor, marks or omits taken slots, and recovers cleanly if another booking claims a slot before submission completes.

See also: [Host a form](./host-a-form.md) for mounting `FormProvider` and binding controls, and [Rules semantics](../../spec/semantics/rules-v1.md) for normative option availability rules.

## 1. Declare a dependent option source

Define the filter inputs as regular fields and list their `fieldId` values in `optionSource.dependsOn` on the slot field:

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

`useAsyncOptions` keys its cached pages by `sourceId`, each `dependsOn` field value, the row key (for array items), the session `context` roots, the session `recordDate`, and the access version. Whenever the user changes `f_service_area` or `f_preferred_date`, or the provider `context` changes, Axiom aborts any in-flight `CancellationSignal`, clears stale pages, and starts a fresh request at `cursor: null`; an equal context does not reload. If the active access overlay withholds any dependency field, `readable` is `false` and the loader is skipped.

A `timeslot` field uses the exact same `optionSource` configuration with `"primitive": "timeslot"` and `"control": "timeslot"`. The only difference is each `OptionItem`'s value shape: a scalar code for `string`, or a `TimeslotValue` object (`{ slotId, localDate, start, end }`) for `timeslot`.

## 2. Paginate by cursor and mark unavailable slots

Register your loader in `FormProvider`'s `optionSources` map under the matching `sourceId`. Each `OptionRequest` provides `dependsOn`, `context` (the session's frozen canonical context roots keyed without the `context.` prefix, or one shared frozen empty record when none are supplied), `cursor` (`null` for the first page, or the previous `nextCursor`), `pageSize`, and `signal`. Read `request.context` directly for a context-dependent lookup. Use `request.signal` as the cancellation channel and `request.signal.abortSignal` when the platform provides a real `AbortSignal`; the top-level `abortSignal` field is a deprecated alias of `request.signal.abortSignal` kept for one release. The loader must clamp its upstream limit so a page carries at most `request.pageSize` items: a page carrying more items is refused at the boundary and never trimmed.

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
  readonly eventZone: string;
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
      // Clamp the upstream limit to the requested page size: a page carrying more items is
      // refused at the boundary and never trimmed.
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
      return { items, nextCursor: page.nextCursor, meta: { eventZone: page.eventZone } };
    } finally {
      release();
    }
  };
}
```

When using `RenderedForm`, coded slot options support cursor pagination and unavailable markers automatically:

- **Cursor pagination:** While `nextCursor` is a non-null string, `hasMore` is `true` and `RenderedForm` displays a "Load more options" button wired to `loadMore`. Clicking it fetches the next page and appends items without losing earlier pages. When the final page returns `nextCursor: null`, the button disappears and focus moves back to the control.
- **Domain completeness:** `hasMore` says whether the current query has more pages; `pages.domainComplete` says whether the pages loaded so far exhaust the binding's option domain. An unfiltered request (no active search) that reaches `nextCursor: null` proves the domain complete, including an empty final page. A loader that intentionally returns a bounded, windowed or top-N subset states `domainComplete: false` on its `nextCursor: null` page so the subset is never mistaken for the whole domain, and a loader whose filtered response carries the whole domain may state `domainComplete: true`. While the domain is incomplete, a reopened selection whose value lives on a page you have not loaded yet stays eligible: Axiom reports no `invalidOption` blocker and no `invalidValue` error for it, while the loaded pages still answer availability (`[RULES-7.1.5]`). The omission refuses only once the domain completes.
- **Per-response metadata:** A page may state `meta` alongside `items` and `nextCursor` (the loader above reports the `eventZone` it answered for). `meta` is an `OptionPageMeta`, a record of canonical wire values that the page boundary deep-copies and freezes; non-wire metadata is refused. `useAsyncOptions` exposes it as `list.meta`. Across `loadMore()` within the same basis and query, metadata is sticky: omitting `meta` on an appended page preserves the prior page's metadata, returning a non-empty `meta` replaces it whole, and returning an explicit `{}` clears it to `undefined`. Whenever the pages clear (a dependency change, a context change or revocation, a search reset, a reload, or the last consumer unmounting), `list.meta` clears to `undefined`.
- **Unavailable coded slots:** When any loaded coded item sets `available: false`, Axiom records it in `unavailableOptions` and `RenderedForm` displays a focusable choice list (`role="listbox"`) where unavailable slots have `aria-disabled="true"` and show the translated `unavailableMessageKey` (or default unavailable text). Holding an unavailable coded slot adds an `unavailableOption` entry to `FormBlocker`, setting the form verdict to `BLOCKED` so `handleSubmit` blocks submission.

How a window is worded: the shipped `timeslot` control labels each offered window with the item's translated `labelKey` when it states one. Otherwise the `valueDisplay` prop on `FormProvider` (or `<PreviewFormProvider>`) answers, then `FormCopy.display`, and last the localized UTC window marked `UTC`. A host that holds a service clock therefore states its zone-aware label once on the provider and the built-in picker paints it, with no cloned `FormCopyContext`. A custom control that words its own labels should follow the same order.

## 3. Coded slots versus `timeslot` fields (`RULES-7.1.5`)

Specification rule `[RULES-7.1.5]` distinguishes scalar coded options from structured `timeslot` records:

- `UnavailableOption.code` is typed as `string | number`. Scalar domains (`string`, `integer`, `boolean`, `duration`, and scalar arrays) map directly to codes, so returning `available: false` populates `unavailableOptions` and creates an `unavailableOption` blocker if that code is selected.
- A `timeslot` value is a structured `TimeslotValue` record with no scalar code representation. Setting `available: false` on a `timeslot` `OptionItem` therefore does not populate `unavailableOptions` or emit an `unavailableOption` blocker.
- In `@azx-pbc/axiom-web`, the default `ScheduleField` calendar renders a cursor-paging action, marks `available: false` windows `aria-disabled="true"` with their translated reason, and refuses their pointer and keyboard activation. This UI refusal does not change the missing `unavailableOption` blocker described above.

Use these two patterns to keep `timeslot` booking strict and accessible under `[RULES-7.1.5]`:

1. **Omit taken windows when reloading:** Structural option validation (`invalidOption`) checks offered items using deep wire-value equality, which supports `TimeslotValue` records. When a refreshed availability response omits a window that another booking claimed and the response completes the domain (an unfiltered final page, or a single-page reload), Axiom marks the currently selected `timeslot` as `invalidOption` and sets the form verdict to `BLOCKED` until the user selects a valid offered window. A selection absent from a reloaded first page with a continuation stays eligible until the reloaded domain completes, and a loader that returns a bounded subset states `domainComplete: false` on its `nextCursor: null` page so the subset never refuses a held window.
2. **Customize the presentation only when your host needs it:** The shipped `ScheduleField` already pages and refuses unavailable windows. A custom `timeslot` component passed through `RenderedForm`'s `components` prop can change that presentation while reading the same pages through `useAsyncOptions`. `@azx-pbc/axiom-web` exports formatting helpers for a custom control: `slotOf(value)` validates a wire `TimeslotValue` and extracts its service-local date and UTC start/end minutes, `isTimeslotValue(value)` is the guard `slotOf` starts from and the one to ask before treating an offered option as a window at all (a civil date no calendar states, a non-canonical instant, an empty or reversed range, an undeclared member or a non-plain record is refused, so an untrusted availability response cannot offer a slot the session would then reject), `rangeLabel(slot, locale)` formats that UTC clock range (for example, `9:00–11:00 AM` or `09:00–11:00`) using built-in copy without calling `Intl`, and `formatCivilDate` / `isCivilDateString` / `resolveLocale` format a validated civil date. The range helper does not add a timezone marker, so a custom control must either rebase those instants onto a service clock it owns or mark them as UTC while deriving the date label from the same UTC `start` instant (`parsed.value.start.slice(0, 10)`), never pairing the service-local `parsed.localDate` with UTC clock digits across midnight.

```tsx
import type { ReactElement } from 'react';
import { useAsyncOptions, useFormatMessage, useFormValueDisplay } from '@azx-pbc/axiom-react';
import { sameWireValue } from '@azx-pbc/axiom-runtime';
import type { OptionItem } from '@azx-pbc/axiom-runtime';
import {
  formatCivilDate,
  isCivilDateString,
  rangeLabel,
  resolveLocale,
  slotOf,
  useFormCopy,
} from '@azx-pbc/axiom-web';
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
  const formValueDisplay = useFormValueDisplay();
  const copy = useFormCopy();
  const language = resolveLocale(locale).language;
  const held = slotOf(value ?? null);
  const heldIsOffered =
    held !== undefined && pages.offered.some((item) => sameWireValue(item.value, held.value));
  const displayedItems: readonly OptionItem[] =
    held !== undefined && !heldIsOffered && !pages.domainComplete
      ? [...pages.offered, { value: held.value, labelKey: '' }]
      : pages.offered;

  return (
    <div>
      <div
        id={controlId}
        role="listbox"
        aria-label="Visit slot"
        aria-required={required}
        aria-busy={pages.loading}
      >
        {displayedItems.map((item) => {
          const parsed = slotOf(item.value);
          if (parsed === undefined) return null;
          const isUnavailable = item.available === false;
          const selected = value !== undefined && sameWireValue(item.value, value);
          const reason =
            item.unavailableMessageKey === undefined ? '' : translate(item.unavailableMessageKey);
          const utcStartDate = parsed.value.start.slice(0, 10);
          const utcRange = `${rangeLabel(parsed, locale)} UTC`;
          const utcFallback = isCivilDateString(utcStartDate)
            ? `${formatCivilDate(utcStartDate, language)}, ${utcRange}`
            : utcRange;
          const label =
            item.labelKey !== ''
              ? translate(item.labelKey)
              : (formValueDisplay?.(parsed.value, 'timeslot') ??
                copy.display(parsed.value, 'timeslot') ??
                utcFallback);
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
              <span>{label}</span>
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

## 4. Label windows on a service clock

When no `projectTimeslot` projector is supplied, both shipped renderers fall back to an explicit UTC label: each window's digits are the instants' own UTC clock readings, and the label ends with a `UTC` marker. Axiom never guesses a host zone and never reads a timezone database, so this fallback is identical on Node, in a browser, and on Hermes.

If your service publishes every window at one constant UTC offset, pass `createFixedOffsetTimeslotProjector(offsetMinutes, zoneLabel?)` from `@azx-pbc/axiom-react` as the `projectTimeslot` projector. It shifts each slot's `start` and `end` instants by `offsetMinutes` with pure integer arithmetic (no `Date`, no `Intl`, and no timezone database), reports the shifted start's civil date as `localDate`, and reports each shifted time of day as `startMinutes` and `endMinutes`. Day rollover is exact in both directions across month, year, and leap-day boundaries, and a window that crosses midnight may report `endMinutes` below `startMinutes`. The factory validates `offsetMinutes` as a safe integer from `-840` through `840` (UTC-14:00 through UTC+14:00) and throws `RangeError` otherwise. `zoneLabel` is trimmed, and omitted when blank.

```tsx
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { createFixedOffsetTimeslotProjector, FormProvider } from '@azx-pbc/axiom-react';

/** Every window this service publishes sits at a constant UTC+05:30 offset, no DST. */
const fixedOffsetProjector = createFixedOffsetTimeslotProjector(330, 'UTC+05:30');

export function SlotBookingPage(props: {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
}): ReactElement {
  return (
    <FormProvider
      compiled={props.compiled}
      initialValues={props.initialValues}
      projectTimeslot={fixedOffsetProjector}
    >
      <p>Pick a window. Labels read the projected service clock.</p>
    </FormProvider>
  );
}
```

Daylight saving is a zone property no fixed offset can express. When your service zone observes DST, or you want windows shown in the device's IANA zone, supply your own `TimeslotClockProjector` that reads the timezone database your platform owns. The fixed-offset helper is for clocks that genuinely never shift.

Web and Native read the same `projectTimeslot` prop through the projector context in `@azx-pbc/axiom-react`, so one projector serves both renderers, and the shared `validateTimeslotClockProjection` and `formatTimeslotClockMinutes` helpers format the projection identically on both.

## 5. Handle submit-time conflicts without losing user input

Availability can change between loading slots and submitting the form. Axiom evaluates rules deterministically against the state currently loaded, while your booking API arbitrates the atomic reservation when the request arrives.

The same conflict recovery pattern works for both coded slot fields and `timeslot` schedules:

1. Submit the writable form values through `handleSubmit` from `useForm`.
2. If your booking API returns a conflict (such as HTTP 409) because another user claimed the slot, show a `role="alert"` message and call `reload()` on `useAsyncOptions` for the slot field.
3. Do not call `reset()`. Leaving the session intact preserves all other user answers (contact info, service area, date, and notes).
4. Because `useAsyncOptions` shares one pagination state per field binding inside `FormProvider`, calling `reload()` from your submit bar automatically updates the slot control inside `RenderedForm`.
5. The reloaded page marks the taken coded slot `available: false` (adding an `unavailableOption` blocker), or, when the reloaded domain is complete, omits the taken `timeslot` window (adding an `invalidOption` blocker). A paginated reload whose first page does not complete the domain keeps a taken window eligible until the final page loads. In the blocking cases, the form verdict transitions to `BLOCKED`.
6. Once the user selects another available slot (either from page one or after clicking `loadMore`), the verdict returns to `SUBMIT`, and resubmitting completes with every previous answer intact.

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

## 6. Production checklist

Verify these behaviors before shipping a scheduling flow:

| Area                          | What to verify                                                                                                                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependent host reload         | Changing service area or preferred date aborts any in-flight `CancellationSignal`, drops stale pages, and calls the loader at `cursor: null` with the updated `dependsOn` values.                                                                                               |
| Cursor pagination             | Calling `loadMore` passes `nextCursor`, appends new items without dropping earlier pages, and hides the load-more button when `nextCursor` is `null`.                                                                                                                           |
| Domain completeness           | A reopened selection whose value sits on a later page stays eligible before paging (`pages.domainComplete` is `false`); after the final unfiltered page loads, an omitted selection blocks via `invalidOption`. A bounded subset states `domainComplete: false`.                |
| Unavailable slot handling     | Coded slots block submission via `unavailableOption`. Default `timeslot` controls refuse unavailable windows; omitting one on a complete reload blocks via `invalidOption`.                                                                                                     |
| Submit-time conflict recovery | A concurrent booking returns a conflict status (such as HTTP 409), renders a `role="alert"` message, calls `reload()` without resetting other form answers, blocks on an unavailable marker or a complete-domain omission until a new slot is chosen, and succeeds on resubmit. |

## Next steps

- [Host a form](./host-a-form.md): Mount `FormProvider`, configure `useAsyncOptions`, and override control slots.
- [Host a workflow](./host-a-workflow.md): Build multi-stage bookings, reviews, and searchable catalogs.
- [Backend evaluation, form rules, and agent loops](./backend-and-guards.md): Re-validate final submissions on the server with `evaluateSubmission`.
- [Custom components](./custom-components.md): Build design-system controls over the headless hooks.
