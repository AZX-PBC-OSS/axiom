import { useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { format } from 'date-fns';
import { DayPicker } from 'react-day-picker';
import type { DayPickerLocale } from 'react-day-picker/locale';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { useAsyncOptions } from '@azx-pbc/axiom-react';
import { resolveLocale } from '../format/locale.js';
import { useLocale } from '../host.js';
import { pickerLocale, pickerMonthYear } from '../pickers/day-picker-locale.js';
import {
  civilDate,
  civilKey,
  durationLabel,
  rangeLabel,
  scheduleText,
  slotOf,
  timeLabel,
} from './timeslot.js';
import type { TimeslotSlot } from './timeslot.js';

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
  readonly rowKey?: string | number;
  readonly onBlur: () => void;
  readonly onChange: (value: WireValue) => void;
}

/**
 * The DayPicker table the calendar paints, from the same picker-only table as `DatePicker`.
 *
 * `zh` maps to `zhCN`: Hans is the only Chinese the shipped table promises.
 */
export function schedulePickerLocale(locale: string | undefined): DayPickerLocale {
  return pickerLocale(resolveLocale(locale).language);
}

/** One offered window as a slot, when a declared option carries a complete timeslot value. */
function declaredSlots(
  options: readonly { readonly code: string | number }[],
): readonly TimeslotSlot[] {
  const slots: TimeslotSlot[] = [];
  for (const option of options) {
    if (typeof option.code !== 'string') continue;
    try {
      const parsed: unknown = JSON.parse(option.code);
      const slot = slotOf(parsed);
      if (slot !== undefined) slots.push(slot);
    } catch {
      // A declared option code that is not a serialised timeslot offers no window; the calendar
      // states the day as unavailable rather than inventing a time the artifact never named.
    }
  }
  return slots;
}

/** A calendar plus a proportional day column of offered windows. */
function ScheduleView({
  slots,
  label,
  value,
  controlId,
  describedBy,
  required,
  invalid,
  loading,
  error,
  onRetry,
  onChange,
  onBlur,
  disabled,
  readOnly,
  chosenDate,
  onChooseDate,
}: {
  readonly slots: readonly TimeslotSlot[];
  readonly label: string;
  readonly value: WireValue | undefined;
  readonly controlId: string;
  readonly describedBy: string | undefined;
  readonly required: boolean;
  readonly invalid: boolean;
  readonly loading: boolean;
  readonly error: Error | undefined;
  readonly onRetry: () => void;
  readonly onChange: (value: WireValue) => void;
  readonly onBlur: () => void;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly chosenDate: string | undefined;
  readonly onChooseDate: (date: string) => void;
}): ReactElement {
  const locale = useLocale();
  const language = resolveLocale(locale).language;
  const text = scheduleText(locale);
  const selectedValue = slotOf(value ?? null);
  const offeredDates = new Set(slots.map((slot) => slot.localDate));
  const firstDate = slots[0]?.localDate;
  const selectedDate =
    chosenDate !== undefined && offeredDates.has(chosenDate)
      ? chosenDate
      : selectedValue !== undefined && offeredDates.has(selectedValue.localDate)
        ? selectedValue.localDate
        : firstDate;
  const daySlots =
    selectedDate === undefined ? [] : slots.filter((slot) => slot.localDate === selectedDate);
  const axisStart = daySlots.reduce((low, slot) => Math.min(low, slot.startMinutes), 24 * 60);
  const axisEnd = daySlots.reduce((high, slot) => Math.max(high, slot.endMinutes), 0);
  const span = Math.max(axisEnd - axisStart, 60);
  const [activeIndex, setActiveIndex] = useState(0);
  const active = daySlots.length === 0 ? -1 : Math.min(activeIndex, daySlots.length - 1);
  const selectedSlotId = selectedValue === undefined ? '' : selectedValue.value.slotId;

  const choose = (slot: TimeslotSlot): void => {
    if (disabled || readOnly) return;
    onChange(slot.value);
    onBlur();
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (daySlots.length === 0 || disabled || readOnly) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, daySlots.length - 1));
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(daySlots.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      const slot = daySlots[active];
      if (slot !== undefined) {
        event.preventDefault();
        choose(slot);
      }
    }
  };

  const isDisabled = (date: Date): boolean => !offeredDates.has(civilKey(date));
  const month = selectedDate === undefined ? undefined : civilDate(selectedDate);
  const calendar = schedulePickerLocale(locale);
  // As in `DatePicker`: the Chinese caption and grid label must not reach
  // `DateLib.formatMonthYear`, which formats the year-first locales with `Intl.DateTimeFormat`.
  const intlFreeCaption = language === 'zh';
  return (
    <div className="ax-schedule" data-slot-picker="">
      <div className="ax-schedule-calendar">
        <DayPicker
          key={selectedDate ?? 'none'}
          mode="single"
          selected={month}
          {...(month === undefined ? {} : { defaultMonth: month })}
          onSelect={(date) => {
            if (date !== undefined) {
              onChooseDate(civilKey(date));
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
      <div className="ax-schedule-day" data-schedule-day="">
        <p className="ax-schedule-day-title" role="status">
          {selectedDate === undefined
            ? text.noAvailability
            : month === undefined
              ? selectedDate
              : format(month, 'PPPP', { locale: calendar })}
        </p>
        {error === undefined ? null : (
          <div className="ax-schedule-error" role="alert">
            <p>{text.failed(error.message)}</p>
            <button type="button" className="ax-button ax-button--secondary" onClick={onRetry}>
              {text.retry}
            </button>
          </div>
        )}
        {loading ? (
          <div className="ax-schedule-skeleton" aria-busy="true" data-skeleton="">
            <span className="ax-visually-hidden axiom-visually-hidden">{text.loading}</span>
          </div>
        ) : daySlots.length === 0 ? (
          <p className="ax-hint" data-slot-empty="">
            {text.noTimes}
          </p>
        ) : (
          <div
            id={controlId}
            className="ax-schedule-slots"
            role="listbox"
            tabIndex={0}
            aria-label={label}
            aria-describedby={describedBy}
            aria-required={required}
            aria-invalid={invalid}
            aria-activedescendant={active < 0 ? undefined : `${controlId}-slot-${String(active)}`}
            onKeyDown={key}
            onBlur={onBlur}
          >
            {axisStart < 24 * 60 ? (
              <span className="ax-schedule-axis ax-schedule-axis--start" aria-hidden="true">
                {timeLabel(axisStart, locale)}
              </span>
            ) : null}
            {axisEnd > 0 ? (
              <span className="ax-schedule-axis ax-schedule-axis--end" aria-hidden="true">
                {timeLabel(axisEnd, locale)}
              </span>
            ) : null}
            {daySlots.map((slot, index) => {
              const top = ((slot.startMinutes - axisStart) / span) * 100;
              const height = ((slot.endMinutes - slot.startMinutes) / span) * 100;
              const id = `${controlId}-slot-${String(index)}`;
              const chosen = selectedSlotId !== '' && slot.value.slotId === selectedSlotId;
              return (
                <div
                  key={id}
                  id={id}
                  role="option"
                  aria-selected={chosen}
                  className="ax-schedule-slot"
                  data-active={index === active ? '' : undefined}
                  data-selected={chosen ? '' : undefined}
                  style={{ top: `${String(top)}%`, height: `${String(height)}%` }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setActiveIndex(index);
                    choose(slot);
                  }}
                >
                  <span className="ax-schedule-slot-time">{rangeLabel(slot, locale)}</span>
                  <span className="ax-schedule-slot-duration">
                    {durationLabel(slot.endMinutes - slot.startMinutes)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** The host-loaded schedule: pages, loading, error and retry around the same view. */
function HostSchedule(
  props: SchedulePickerControlProps & {
    readonly chosenDate: string | undefined;
    readonly onChooseDate: (date: string) => void;
  },
): ReactElement {
  const pages = useAsyncOptions(props.fieldId, props.rowKey);
  const slots = pages.items.flatMap((item) => {
    const slot = slotOf(item.value);
    return slot === undefined ? [] : [slot];
  });
  return (
    <ScheduleView
      slots={slots}
      label={props.label}
      value={props.value}
      controlId={props.controlId}
      describedBy={props.describedBy}
      required={props.required}
      invalid={props.invalid}
      loading={pages.loading}
      error={pages.error}
      onRetry={pages.reload}
      onChange={props.onChange}
      onBlur={props.onBlur}
      disabled={props.disabled}
      readOnly={props.readOnly}
      chosenDate={props.chosenDate}
      onChooseDate={props.onChooseDate}
    />
  );
}

/**
 * A real scheduler for a `timeslot` field.
 *
 * The value is still the artifact's `{ slotId, localDate, start, end }`; this is presentation.
 * A host that prefers the native select asks for `HostActions.nativeTimeslot` and this component
 * is never painted.
 */
export function SchedulePicker(
  props: SchedulePickerControlProps & {
    readonly chosenDate: string | undefined;
    readonly onChooseDate: (date: string) => void;
  },
): ReactElement {
  if (props.hasHostSource) return <HostSchedule {...props} />;
  return (
    <ScheduleView
      slots={declaredSlots(props.declaredOptions ?? [])}
      label={props.label}
      value={props.value}
      controlId={props.controlId}
      describedBy={props.describedBy}
      required={props.required}
      invalid={props.invalid}
      loading={false}
      error={undefined}
      onRetry={() => undefined}
      onChange={props.onChange}
      onBlur={props.onBlur}
      disabled={props.disabled}
      readOnly={props.readOnly}
      chosenDate={props.chosenDate}
      onChooseDate={props.onChooseDate}
    />
  );
}

/** The props a caller passes before this component owns the selected-day state. */
export interface SchedulePickerControlProps extends SchedulePickerProps {
  readonly declaredOptions?: readonly { readonly code: string | number }[];
}

/** A stateful wrapper, so the chosen day survives a parent repaint. */
export function ScheduleField(props: SchedulePickerControlProps): ReactElement {
  const [chosenDate, setChosenDate] = useState<string | undefined>(undefined);
  return <SchedulePicker {...props} chosenDate={chosenDate} onChooseDate={setChosenDate} />;
}
