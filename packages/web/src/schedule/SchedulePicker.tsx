import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { format } from 'date-fns';
import { DayPicker } from 'react-day-picker';
import type { DayPickerLocale } from 'react-day-picker/locale';
import { canonicalizeRestricted, compareCodePoints, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { OptionItem, WireValue } from '@azx-pbc/axiom-runtime';
import {
  useAsyncOptions,
  useFormValueDisplay,
  useTimeslotClockProjector,
} from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  RenderTranslate,
  TimeslotClockProjector,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import { isShippedFormDisplay, projectorOfFormCopy, projectorOfFormDisplay } from '../copy/core.js';
import type { FormCopy } from '../copy/core.js';
import { useFormCopy } from '../copy/context.js';
import { unavailableOptionReason } from '../display.js';
import { resolveLocale } from '../format/locale.js';
import { useLocale } from '../host.js';
import { OptionsMore } from '../options-more.js';
import { pickerLocale, pickerMonthYear } from '../pickers/day-picker-locale.js';
import {
  civilDate,
  civilKey,
  durationLabel,
  projectTimeslotSlot,
  projectedRangeLabel,
  scheduleText,
  slotOf,
  utcRangeLabel,
} from './timeslot.js';
import type { ScheduleText, TimeslotSlot } from './timeslot.js';

/** The controlled facts a default control hands a schedule picker. */
export interface SchedulePickerProps {
  readonly fieldId: string;
  readonly label: string;
  readonly value: WireValue | undefined;
  readonly hasHostSource: boolean;
  readonly controlId: string;
  readonly describedBy: string | undefined;
  readonly required: boolean;
  readonly invalid: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  /**
   * The host's message translator, so a page's `labelKey` paints its words. A host that renders
   * this picker directly and states none keeps the record's own display label and the shipped UTC
   * window; the key itself is never painted.
   */
  readonly translate?: RenderTranslate | undefined;
  readonly rowKey?: string | number | undefined;
  /** Per-control page size forwarded to `useAsyncOptions`, overriding the provider default. */
  readonly pageSize?: number | undefined;
  /**
   * Per-control display-clock projector, overriding `FormProvider`'s `projectTimeslot` when
   * supplied. Returning `undefined` for a slot falls back to the explicit `UTC` label.
   */
  readonly projectTimeslot?: TimeslotClockProjector | undefined;
  readonly onBlur: () => void;
  readonly onChange: (value: WireValue) => void;
  /** The binding's writer, retired by reset even when the restored value is unchanged. */
  readonly sessionWriter?: ((value: WireValue) => void) | undefined;
}

/**
 * The DayPicker table the calendar paints, from the same picker-only table as `DatePicker`.
 *
 * `zh` maps to `zhCN`: Hans is the only Chinese the shipped table promises.
 */
export function schedulePickerLocale(locale: string | undefined): DayPickerLocale {
  return pickerLocale(resolveLocale(locale).language);
}

/** One slot after applying the active clock projector (or keeping its canonical UTC clock). */
interface ResolvedSlot {
  readonly slot: TimeslotSlot;
  readonly projected: boolean;
  readonly zoneLabel: string | undefined;
}

function resolveSlot(
  slot: TimeslotSlot,
  projector: TimeslotClockProjector | undefined,
): ResolvedSlot {
  const projected = projectTimeslotSlot(slot, projector);
  if (projected === undefined) {
    return { slot, projected: false, zoneLabel: undefined };
  }
  return { slot: projected.slot, projected: true, zoneLabel: projected.zoneLabel };
}

/** One offered window, already worded, with the host's answer when it may not be booked. */
interface SlotChoice {
  readonly slot: TimeslotSlot;
  /** The card's own visible line: the artifact's label, the host's, projected clock, or UTC window. */
  readonly label: string;
  /** The host's translated sentence for a window its page marks unavailable. */
  readonly reason?: string;
}

/** The label sources a window's words are drawn from; `locale` words the clock fallback. */
interface SlotLabels {
  readonly translate: RenderTranslate | undefined;
  readonly formDisplay: ValueDisplay | undefined;
  readonly copy: FormCopy;
  readonly locale: string | undefined;
  readonly projector: TimeslotClockProjector | undefined;
}

/**
 * The host's own label for a window, the projected clock range, or the shipped UTC window.
 *
 * A custom provider `valueDisplay` or custom `FormCopy.display` wins first; shipped catalogues
 * defer to the picker's day-scoped range label so each card under a day heading paints the clock
 * range (with optional `zoneLabel` when projected, or `UTC` when unprojected) instead of repeating
 * the full date. A committed window the page no longer offers is worded here too, so a host
 * formatter or projector cannot stop applying to the booking the record still holds.
 */
function fallbackLabel(resolved: ResolvedSlot, labels: SlotLabels): string {
  const customFormDisplay =
    labels.formDisplay !== undefined && !isShippedFormDisplay(labels.formDisplay)
      ? labels.formDisplay(resolved.slot.value, 'timeslot')
      : undefined;
  if (customFormDisplay !== undefined) return customFormDisplay;
  const customCopyDisplay = !isShippedFormDisplay(labels.copy.display)
    ? labels.copy.display(resolved.slot.value, 'timeslot')
    : undefined;
  if (customCopyDisplay !== undefined) return customCopyDisplay;
  return resolved.projected
    ? projectedRangeLabel(resolved.slot, resolved.zoneLabel, labels.locale)
    : utcRangeLabel(resolved.slot, labels.locale);
}

/**
 * A window's words, in the settled order.
 *
 * The artifact's translated `labelKey` wins when the source states one; otherwise a custom host
 * `valueDisplay` or `FormCopy.display`; otherwise the projected clock range when a projector
 * answered; otherwise the UTC window the instants decide, marked `UTC` rather than presented as
 * service time. A record the host neither keyed nor formatted is never painted as its two wire
 * instants.
 */
function slotLabel(item: OptionItem, resolved: ResolvedSlot, labels: SlotLabels): string {
  const { translate } = labels;
  if (item.labelKey !== '' && translate !== undefined) return translate(item.labelKey);
  return fallbackLabel(resolved, labels);
}

/** The domain's offered items and, when it may still hold it, the committed window. */
function choicesOf(
  items: readonly OptionItem[],
  held: ResolvedSlot | undefined,
  keepHeld: boolean,
  labels: SlotLabels,
): readonly SlotChoice[] {
  const painted = items.flatMap((item): readonly SlotChoice[] => {
    const raw = slotOf(item.value);
    if (raw === undefined) return [];
    const resolved = resolveSlot(raw, labels.projector);
    const label = slotLabel(item, resolved, labels);
    const reason = unavailableOptionReason(item, label, labels.translate, labels.copy);
    return [{ slot: resolved.slot, label, ...(reason === undefined ? {} : { reason }) }];
  });
  // A page is a window on the host's domain, not the whole of it. The committed window stays on
  // offer while the domain may still hold it on a page it has not painted, so the picker never
  // looks as if the booking were somewhere else and never falls back to another day under the
  // reader. Once the domain has answered whole and no longer offers it, the window is withdrawn
  // rather than painted as a bookable answer the host just took away.
  const keepHeldWindow = held !== undefined && keepHeld;
  const heldIsPainted =
    held === undefined ||
    painted.some((choice) => sameWireValue(choice.slot.value, held.slot.value));
  const choices =
    held === undefined || heldIsPainted || !keepHeldWindow
      ? painted
      : [...painted, { slot: held.slot, label: fallbackLabel(held, labels) }];
  return [...choices].sort(
    (left, right) =>
      left.slot.startEpochMs - right.slot.startEpochMs ||
      compareCodePoints(left.slot.value.slotId, right.slot.value.slotId),
  );
}

/** The status line one phase of the availability answer states, when it states one. */
function statusSentence(
  pages: AsyncOptionList,
  choices: readonly SlotChoice[],
  text: ScheduleText,
): string | undefined {
  if (!pages.readable) return text.withheld;
  // A failed page is painted as its alert with a retry action; a second sentence beside it would
  // either repeat the failure or claim an answer the page never gave.
  if (pages.error !== undefined) return undefined;
  // A page that has not resolved is not an empty domain: no sentence may say it offers nothing.
  // Before the first client effect there is no request in flight either, so an unresolved server
  // render stays quiet rather than claiming the loader has started.
  if (!pages.resolved) return pages.loading ? text.loading : undefined;
  if (pages.items.length === 0) {
    // A page the host filtered to nothing that states another page is unfinished, not empty. A
    // held window painted while the pages are incomplete evidence is an offered answer, so the
    // no-availability sentence must not contradict it.
    return pages.hasMore || choices.length > 0 ? undefined : text.noAvailability;
  }
  // A page of values that are not windows offers no bookable time, which is a different answer
  // from a domain that has no availability at all.
  return choices.length === 0 ? text.noTimes : undefined;
}

/** The calendar plus the offered windows for the chosen day. */
function ScheduleView({
  pages,
  label,
  value,
  controlId,
  describedBy,
  required,
  invalid,
  busy,
  onRetry,
  onChange,
  onBlur,
  disabled,
  readOnly,
  chosenDate,
  onChooseDate,
  translate,
  projectTimeslot,
  onFocusWithinChange,
}: {
  readonly pages: AsyncOptionList;
  readonly label: string;
  readonly value: WireValue | undefined;
  readonly controlId: string;
  readonly describedBy: string | undefined;
  readonly required: boolean;
  readonly invalid: boolean;
  readonly busy: boolean;
  readonly onRetry: () => void;
  readonly onChange: (value: WireValue) => void;
  readonly onBlur: () => void;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly chosenDate: string | undefined;
  readonly onChooseDate: (date: string) => void;
  readonly translate: RenderTranslate | undefined;
  readonly projectTimeslot: TimeslotClockProjector | undefined;
  readonly onFocusWithinChange?: (focused: boolean) => void;
}): ReactElement {
  const locale = useLocale();
  const language = resolveLocale(locale).language;
  const copy = useFormCopy();
  const formDisplay = useFormValueDisplay();
  const providerProjector = useTimeslotClockProjector();
  const effectiveProjector =
    projectTimeslot ??
    providerProjector ??
    projectorOfFormDisplay(formDisplay) ??
    projectorOfFormCopy(copy);
  const labels: SlotLabels = {
    translate,
    formDisplay,
    copy,
    locale,
    projector: effectiveProjector,
  };
  const text = scheduleText(locale);
  const rawSelected = slotOf(value ?? null);
  const selectedResolved =
    rawSelected === undefined ? undefined : resolveSlot(rawSelected, effectiveProjector);
  const selected = selectedResolved?.slot;
  // The committed window is on offer while the domain is incomplete evidence (not resolved, a
  // failed page, further pages, or a host-declared bounded subset) or while this basis already
  // offered it. Only a complete domain that omitted it has withdrawn the window.
  const keepHeld =
    selected === undefined ||
    !pages.domainComplete ||
    pages.offered.some((item) => sameWireValue(item.value, selected.value));
  // The page machine keeps one answer per value, with a repeated value's newest page winning.
  // Painting the concatenated pages instead could leave an older available card selectable next
  // to the card that now refuses the same booking.
  const choices = choicesOf(pages.offered, selectedResolved, keepHeld, labels);
  const offeredDates = new Set(choices.map((choice) => choice.slot.localDate));
  const firstDate = choices[0]?.slot.localDate;
  const chosenIsOffered = chosenDate !== undefined && offeredDates.has(chosenDate);
  const selectedDate = chosenIsOffered
    ? chosenDate
    : selected !== undefined && offeredDates.has(selected.localDate)
      ? selected.localDate
      : firstDate;
  const dayChoices =
    selectedDate === undefined
      ? []
      : choices.filter((choice) => choice.slot.localDate === selectedDate);
  const [movedTo, setMovedTo] = useState(() => {
    // A controlled write can remount the navigation session. The selected window, not the first
    // card, is then the listbox's active descendant.
    const selectedIndex = dayChoices.findIndex(
      (choice) => selected !== undefined && sameWireValue(choice.slot.value, selected.value),
    );
    return Math.max(0, selectedIndex);
  });
  const active = dayChoices.length === 0 ? -1 : Math.min(movedTo, dayChoices.length - 1);
  const status = statusSentence(pages, choices, text);

  const choose = (choice: SlotChoice): void => {
    if (disabled || readOnly || choice.reason !== undefined) return;
    onChange(choice.slot.value);
    onBlur();
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (dayChoices.length === 0 || disabled || readOnly) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      setMovedTo(Math.min(active + 1, dayChoices.length - 1));
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      setMovedTo(Math.max(active - 1, 0));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setMovedTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setMovedTo(dayChoices.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      const choice = dayChoices[active];
      if (choice === undefined) return;
      event.preventDefault();
      choose(choice);
    }
  };

  const isDisabled = (date: Date): boolean => !offeredDates.has(civilKey(date));
  const selectedMonth = selectedDate === undefined ? undefined : civilDate(selectedDate);
  const [browsed, setBrowsed] = useState<
    { readonly anchor: string | undefined; readonly month: Date } | undefined
  >(undefined);
  const activeMonth =
    browsed !== undefined && browsed.anchor === selectedDate ? browsed.month : selectedMonth;
  const calendar = schedulePickerLocale(locale);
  // As in `DatePicker`: the Chinese caption and grid label must not reach
  // `DateLib.formatMonthYear`, which formats the year-first locales with `Intl.DateTimeFormat`.
  const intlFreeCaption = language === 'zh';
  return (
    <div
      className="ax-schedule"
      data-slot-picker=""
      onFocus={() => onFocusWithinChange?.(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFocusWithinChange?.(false);
      }}
    >
      <div className="ax-schedule-calendar">
        <DayPicker
          mode="single"
          selected={selectedMonth}
          {...(activeMonth === undefined ? {} : { month: activeMonth })}
          onMonthChange={(nextMonth) => setBrowsed({ anchor: selectedDate, month: nextMonth })}
          onSelect={(date) => {
            if (date !== undefined) {
              const key = civilKey(date);
              setBrowsed({ anchor: key, month: date });
              onChooseDate(key);
              onBlur();
            }
          }}
          disabled={isDisabled}
          locale={calendar}
          {...(intlFreeCaption
            ? { formatters: { formatCaption: (date: Date) => pickerMonthYear(date, language) } }
            : {})}
          labels={{
            labelPrevious: () => text.previousMonth,
            labelNext: () => text.nextMonth,
            labelDayButton: (date, modifiers) => {
              // The visible text of a day button is its number, and `label-content-name-mismatch`
              // (WCAG 2.5.3) compares whole tokens: a name of "September 2nd, 2026" tokenises
              // `2nd`, so the painted `2` is not in it. Naming the number first makes the visible
              // text a token of the name a voice user reads.
              const base = format(date, 'PPP', { locale: calendar });
              const named = `${String(date.getDate())}, ${base}`;
              return modifiers['disabled'] === true ? `${named}, ${text.unavailable}` : named;
            },
            ...(intlFreeCaption
              ? { labelGrid: (date: Date) => pickerMonthYear(date, language) }
              : {}),
          }}
        />
      </div>
      <div
        className="ax-schedule-day"
        data-schedule-day=""
        {...(dayChoices.length === 0
          ? {
              id: controlId,
              role: 'group',
              'aria-label': label,
              ...(describedBy === undefined ? {} : { 'aria-describedby': describedBy }),
              ...(busy || (pages.readable && pages.loading) ? { 'aria-busy': true } : {}),
              tabIndex: -1,
            }
          : {})}
      >
        {/* A day heading states the day the windows below belong to. With no window offered there
            is no day to name, and the status line is the only sentence: a title claiming "no
            availability" beside "cannot be read" would state two different answers. */}
        {selectedDate === undefined ? null : (
          <p className="ax-schedule-day-title">
            {selectedMonth === undefined
              ? selectedDate
              : format(selectedMonth, 'PPPP', { locale: calendar })}
          </p>
        )}
        {pages.error === undefined || !pages.readable ? null : (
          <div className="ax-schedule-error" role="alert" data-schedule-failed="">
            <p>{text.failed(pages.error.message)}</p>
            <button type="button" className="ax-button ax-button--secondary" onClick={onRetry}>
              {text.retry}
            </button>
          </div>
        )}
        {status === undefined ? null : (
          <p className="ax-hint" role="status" data-schedule-status="">
            {status}
          </p>
        )}
        {dayChoices.length === 0 ? null : (
          <div
            id={controlId}
            className="ax-schedule-slots"
            role="listbox"
            tabIndex={disabled ? -1 : 0}
            aria-label={label}
            aria-describedby={describedBy}
            aria-required={required}
            aria-invalid={invalid}
            aria-busy={busy ? true : undefined}
            aria-activedescendant={active < 0 ? undefined : `${controlId}-slot-${String(active)}`}
            onKeyDown={key}
            onBlur={onBlur}
          >
            {dayChoices.map((choice, index) => {
              const id = `${controlId}-slot-${String(index)}`;
              const chosen =
                selected !== undefined && sameWireValue(choice.slot.value, selected.value);
              return (
                <div
                  key={id}
                  id={id}
                  role="option"
                  aria-selected={chosen}
                  {...(choice.reason === undefined
                    ? {}
                    : { 'aria-disabled': true, 'data-option-state': 'unavailable' })}
                  className="ax-schedule-slot"
                  data-active={index === active ? '' : undefined}
                  data-selected={chosen ? '' : undefined}
                  onClick={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    setMovedTo(index);
                    choose(choice);
                  }}
                >
                  <span className="ax-schedule-slot-time">{choice.label}</span>{' '}
                  {/* The space is the word boundary a voice user reads: without it the label and
                      the length are one token in the accessible name. It sits between flex items,
                      so it paints nothing. */}
                  <span className="ax-schedule-slot-duration">
                    {durationLabel(choice.slot.durationMinutes, locale)}
                  </span>
                  {choice.reason === undefined ? null : (
                    <>
                      {' '}
                      <span className="ax-schedule-slot-reason" data-option-reason="">
                        {choice.reason}
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {selected !== undefined && !disabled && !readOnly ? (
          <div className="ax-actions">
            <button
              type="button"
              className="ax-button ax-button--secondary ax-schedule-clear"
              onClick={() => {
                onChange(null);
                onBlur();
              }}
            >
              {text.clearSelection}
            </button>
          </div>
        ) : null}
        <OptionsMore pages={pages} controlId={controlId} label={text.more} />
      </div>
    </div>
  );
}

/**
 * A timeslot field whose artifact declares no availability source.
 *
 * The refusal is an `<output>` because the adapter's label points at this binding's id: an
 * output is labelable, so the visible caption names the notice and no `for` dangles. Its status
 * role announces the sentence when it paints, and the field is left unmistakably unusable rather
 * than painting a permanently empty calendar.
 */
function UnsourcedSchedule({ controlId }: { readonly controlId: string }): ReactElement {
  const locale = useLocale();
  return (
    <output id={controlId} className="ax-error" data-schedule-unsourced="">
      {scheduleText(locale).noSource}
    </output>
  );
}

/**
 * A real scheduler for a `timeslot` field.
 *
 * The value is still the artifact's `{ slotId, localDate, start, end }`; this is presentation.
 * A host that prefers the native select asks for `HostActions.nativeTimeslot`; a sourced field
 * then paints that select instead, while an unsourced field keeps this configuration refusal.
 */
export function SchedulePicker(
  props: SchedulePickerControlProps & {
    readonly chosenDate: string | undefined;
    readonly onChooseDate: (date: string) => void;
  },
): ReactElement {
  if (!props.hasHostSource) {
    return <UnsourcedSchedule controlId={props.controlId} />;
  }
  return <HostSchedule {...props} />;
}

type ScheduleNavigationProps =
  | {
      readonly chosenDate: string | undefined;
      readonly onChooseDate: (date: string) => void;
    }
  | { readonly chosenDate?: undefined; readonly onChooseDate?: undefined };

/** The host-loaded schedule: pages, loading, error and retry around the same view. */
function HostSchedule(props: SchedulePickerControlProps & ScheduleNavigationProps): ReactElement {
  const pages = useAsyncOptions(props.fieldId, props.rowKey, props.pageSize);
  const focusWithinRef = useRef(false);
  // A changed controlled value starts a new navigation session below the page owner, so an A → B
  // → A update cannot revive navigation from the first A and a selection does not reload options.
  // Equivalent immutable repaints keep the same canonical key.
  const basis = canonicalizeRestricted(props.value ?? null);
  return <ScheduleSession key={basis} {...props} pages={pages} focusWithinRef={focusWithinRef} />;
}

/**
 * The props a schedule control receives from the adapter.
 *
 * The chosen day is not one of them: the loaded picker owns it so a parent repaint keeps the day
 * the reader opened, and the alias is the published spelling a host renders the picker with.
 */
export type SchedulePickerControlProps = SchedulePickerProps;

/** A day chosen in one binding session. */
interface ScheduleDayChoice {
  readonly date: string;
  readonly writer: SchedulePickerControlProps['sessionWriter'];
}

function ScheduleSession(
  props: SchedulePickerControlProps &
    ScheduleNavigationProps & {
      readonly pages: AsyncOptionList;
      readonly focusWithinRef: { current: boolean };
    },
): ReactElement {
  const [choice, setChoice] = useState<ScheduleDayChoice | undefined>(undefined);
  const writer = props.sessionWriter;
  // In the adapter, reset retires the writer even when it restores the same slot. That rebases
  // navigation without remounting the control or discarding the reader's focus.
  const chosenDate =
    props.onChooseDate !== undefined
      ? props.chosenDate
      : choice !== undefined && choice.writer === writer
        ? choice.date
        : undefined;
  const focusWithinRef = props.focusWithinRef;
  useEffect(() => {
    // A value change can replace the focused listbox. Restore it only when focus was inside this
    // picker; an external update must not pull focus away from another control.
    if (focusWithinRef.current) document.getElementById(props.controlId)?.focus();
  }, [focusWithinRef, props.controlId]);
  return (
    <ScheduleView
      pages={props.pages}
      label={props.label}
      value={props.value}
      controlId={props.controlId}
      describedBy={props.describedBy}
      required={props.required}
      invalid={props.invalid}
      busy={props.busy}
      onRetry={props.pages.reload}
      onChange={props.onChange}
      onBlur={props.onBlur}
      disabled={props.disabled}
      readOnly={props.readOnly}
      chosenDate={chosenDate}
      onChooseDate={(date) => {
        if (props.onChooseDate !== undefined) {
          props.onChooseDate(date);
          return;
        }
        setChoice({ date, writer });
      }}
      translate={props.translate}
      projectTimeslot={props.projectTimeslot}
      onFocusWithinChange={(focused) => {
        focusWithinRef.current = focused;
      }}
    />
  );
}

/** The adapter's stateful scheduling entry. */
export function ScheduleField(props: SchedulePickerControlProps): ReactElement {
  if (!props.hasHostSource) {
    return <UnsourcedSchedule controlId={props.controlId} />;
  }
  return <HostSchedule {...props} />;
}
