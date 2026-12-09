import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react';
import { format } from 'date-fns';
import { DayPicker } from 'react-day-picker';
import type { DayPickerLocale } from 'react-day-picker/locale';
import { tryParsePlainDate } from '@azx-pbc/axiom-runtime';
import { formatCivilDate, isCivilDateString } from '../format/date.js';
import { resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';
import { civilDate, civilKey, scheduleText } from '../schedule/timeslot.js';
import { pickerLocale, pickerMonthYear } from './day-picker-locale.js';

/** The controlled facts a date entry needs from its binding. */
export interface DatePickerProps {
  readonly controlId: string;
  readonly descriptionId: string | undefined;
  readonly errorId: string;
  readonly label: string;
  readonly value: string | undefined;
  readonly setValue: (value: string) => void;
  /** Clears a committed date back to empty when the input is cleared. */
  readonly onClear?: (() => void) | undefined;
  readonly required: boolean;
  readonly invalid: boolean;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly locale: string | undefined;
  readonly minimum: number | string | undefined;
  readonly maximum: number | string | undefined;
  readonly onBlur: () => void;
}

/**
 * The DayPicker table the calendar paints, from the picker-only table.
 *
 * Its `localize` is the same object the readout reads through `calendarLocale`; the labels are
 * the only addition. `zh` maps to `zhCN`, the only Chinese the shipped table promises.
 */
export function datePickerLocale(locale: string | undefined): DayPickerLocale {
  return pickerLocale(resolveLocale(locale).language);
}

/** The canonical text a complete ISO date spells, or `undefined` for anything else. */
function isoText(text: string): string | undefined {
  return tryParsePlainDate(text) === undefined ? undefined : text;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Text compared without casing or repeated whitespace, as a reader may retype it. */
function normalized(text: string): string {
  return text.replace(/\s+/gu, ' ').trim().toLowerCase();
}

/**
 * A typed or formatted date reduced to its numeric parts, so a separator or a leading zero does
 * not decide the match.
 *
 * Three groups is the only shape a date has, and the year keeps its own width: `3/9/2026` and
 * `03.09.2026` both read as `03/09/2026`, while a four-digit year stays four digits. Numeric
 * dates are otherwise the locale's own spelling, which the candidate walk below formats.
 */
function numericParts(text: string): string | undefined {
  // Punctuation may vary, but letters and extra leading or trailing separators are not a date.
  if (!/^[0-9]+(?:\s*[./-]\s*[0-9]+){2}$/u.test(text)) return undefined;
  const parts = text.split(/[^0-9]+/u).filter((part) => part !== '');
  if (parts.length !== 3) return undefined;
  return parts.map((part) => part.padStart(2, '0')).join('/');
}

/** The date-fns patterns a typed entry may match, so a reader can type what the field shows. */
const PARSE_PATTERNS = ['PP', 'PPP', 'P', 'd MMMM yyyy', 'd MMM yyyy'] as const;

/**
 * The ISO date a typed entry spells, in ISO (`YYYY-MM-DD`) or in the locale's own spelling.
 *
 * The display at rest is the locale's short-month form (`Sep 3, 2026`), so a reader who types what
 * they see must commit the same day, and a numeric entry follows the locale's month/day order
 * rather than a hard-coded guess: `03/09/2026` is March 9 under `en` and 3 September under `de`.
 * The candidate walk formats each day with the same date-fns table the readout and the calendar
 * use, and a numeric match compares the parts rather than the separators, so `03.09.2026` reads
 * the same as the spelling the locale prints.
 */
function parseText(text: string, locale: string | undefined): string | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const iso = isoText(trimmed);
  if (iso !== undefined) return iso;
  const yearMatch = /\b(\d{4})\b/u.exec(trimmed);
  if (yearMatch === null) return undefined;
  const year = Number(yearMatch[1]);
  const wanted = normalized(trimmed);
  const numericWanted = numericParts(trimmed);
  const table = datePickerLocale(locale);
  for (let month = 1; month <= 12; month += 1) {
    for (let day = 1; day <= 31; day += 1) {
      const key = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
      if (tryParsePlainDate(key) === undefined) continue;
      const date = civilDate(key);
      if (date === undefined) continue;
      for (const pattern of PARSE_PATTERNS) {
        const shown = format(date, pattern, { locale: table });
        if (normalized(shown) === wanted) return key;
        if (numericWanted !== undefined && numericParts(shown) === numericWanted) return key;
      }
    }
  }
  return undefined;
}

/**
 * A civil date as the host locale writes it.
 *
 * This is the same `formatCivilDate` the read-only value and the readout use, not date-fns's
 * `PP`. One date therefore has one spelling in the chrome, and the parser's candidate walk
 * already accepts that spelling for every shipped language (`PPP`, `d MMMM yyyy` or the
 * language's own numeric order), so a reader can retype what the field shows.
 */
function displayText(iso: string | undefined, language: Locale): string {
  if (iso === undefined) return '';
  return isCivilDateString(iso) ? formatCivilDate(iso, language) : iso;
}

/** The local calendar `Date` a compiled bound names, whether stated as a civil date or an ISO instant. */
function boundDate(bound: number | string | undefined): Date | undefined {
  if (typeof bound !== 'string') return undefined;
  const direct = civilDate(bound);
  if (direct !== undefined) return direct;
  if (!/^\d{4}-\d{2}-\d{2}T/u.test(bound)) return undefined;
  const instant = new Date(bound);
  if (Number.isNaN(instant.getTime())) return undefined;
  const key = `${String(instant.getFullYear()).padStart(4, '0')}-${pad2(instant.getMonth() + 1)}-${pad2(instant.getDate())}`;
  return civilDate(key);
}

/**
 * A date as a text field with a calendar popover.
 *
 * The text accepts `YYYY-MM-DD` and displays the host locale's spelling while the field is at
 * rest. The popover is a non-modal dialog: selecting a day closes it, Escape closes it and returns
 * focus to the input, and the compiled bounds disable days outside the declared range.
 */
export function DatePicker(props: DatePickerProps): ReactElement {
  const text = scheduleText(props.locale);
  const language = resolveLocale(props.locale).language;
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const input = useRef<HTMLInputElement | null>(null);
  const field = useRef<HTMLDivElement | null>(null);
  const shown = draft ?? displayText(props.value, language);
  const selected = props.value === undefined ? undefined : civilDate(props.value);
  const minimum = boundDate(props.minimum);
  const maximum = boundDate(props.maximum);
  // `DateLib.formatMonthYear` calls `Intl.DateTimeFormat` for the year-first locales, and Chinese
  // is the shipped one. The caption and the grid label are therefore built from the readout's
  // month table instead; the other eight already format through date-fns and need no override.
  const intlFreeCaption = language === 'zh';
  const pickerLabels = {
    labelPrevious: () => text.previousMonth,
    labelNext: () => text.nextMonth,
    ...(intlFreeCaption ? { labelGrid: (date: Date) => pickerMonthYear(date, language) } : {}),
  };
  const dateErrorId = `${props.controlId}-date-error`;
  const describedBy = [
    ...new Set(
      [
        props.descriptionId,
        props.invalid ? props.errorId : undefined,
        error === undefined ? undefined : dateErrorId,
      ].flatMap((ids) => (ids === undefined || ids === '' ? [] : ids.split(' '))),
    ),
  ].join(' ');
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent): void => {
      if (event.target instanceof Node && field.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    // Escape is caught at the document in the capture phase: a calendar grid may stop the key
    // on its way up, and the contract is that one Escape closes the dialog whatever has focus.
    // Focus returns to the input, never to the body a removed dialog would leave behind.
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      input.current?.focus();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  const close = (): void => {
    // Focus returns before the popover unmounts: removing the element that holds focus would
    // otherwise drop the reader back to the document body.
    input.current?.focus();
    setOpen(false);
  };
  const commit = (fromBlur: boolean): void => {
    if (draft === undefined) {
      // A calendar pick leaves no draft to commit, but leaving the entry still records the visit.
      if (fromBlur) props.onBlur();
      return;
    }
    const parsed = parseText(draft, props.locale);
    if (parsed === undefined) {
      if (draft.trim() !== '') {
        // The typed entry is kept so the reader can correct it; the store is unchanged and the
        // field says why instead of snapping back to the old value.
        setError(text.invalidDate);
        if (fromBlur) props.onBlur();
        return;
      }
      setError(undefined);
      setDraft(undefined);
      if (props.value !== undefined) props.onClear?.();
      if (fromBlur) props.onBlur();
      return;
    }
    setError(undefined);
    setDraft(undefined);
    props.setValue(parsed);
    if (fromBlur) props.onBlur();
  };
  const escape = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    close();
  };
  return (
    <div className="ax-date-field" ref={field}>
      <div className="ax-date-row">
        <input
          ref={input}
          id={props.controlId}
          className="ax-control ax-control--date"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="YYYY-MM-DD"
          aria-label={props.label}
          value={shown}
          aria-required={props.required}
          aria-invalid={props.invalid || error !== undefined}
          {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
          disabled={props.disabled}
          readOnly={props.readOnly}
          onFocus={() => {
            // A refused entry is kept on screen so it can be corrected; focusing an accepted
            // field starts from the value the record holds, in the locale's own spelling.
            if (error === undefined) setDraft(displayText(props.value, language));
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || props.disabled || props.readOnly) return;
            event.preventDefault();
            commit(false);
          }}
          onBlur={() => commit(true)}
        />
        {props.readOnly || props.disabled ? null : (
          <button
            type="button"
            className="ax-button ax-button--secondary ax-date-toggle"
            aria-label={text.chooseDate}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            ▦
          </button>
        )}
        {error === undefined ? null : (
          <p className="ax-error" role="alert" id={dateErrorId} data-date-invalid="">
            {error}
          </p>
        )}
      </div>
      {!open ? null : (
        <div
          className="ax-date-popover"
          role="dialog"
          aria-label={text.chooseDate}
          onKeyDown={escape}
        >
          <DayPicker
            key={selected === undefined ? 'today' : civilKey(selected)}
            mode="single"
            selected={selected}
            {...(selected === undefined
              ? minimum === undefined
                ? {}
                : { defaultMonth: minimum }
              : { defaultMonth: selected })}
            onSelect={(date) => {
              if (date === undefined) return;
              // A picked day is an answer: it clears a refusal, writes the date and returns focus
              // to the entry. The draft is dropped last, because returning focus seeds it from
              // the value the props still held; the last write is what makes the entry show the
              // date the record now holds rather than the one it opened on.
              setError(undefined);
              props.setValue(civilKey(date));
              close();
              setDraft(undefined);
            }}
            disabled={[
              ...(minimum === undefined ? [] : [{ before: minimum }]),
              ...(maximum === undefined ? [] : [{ after: maximum }]),
            ]}
            locale={datePickerLocale(props.locale)}
            {...(intlFreeCaption
              ? { formatters: { formatCaption: (month: Date) => pickerMonthYear(month, language) } }
              : {})}
            labels={pickerLabels}
          />
        </div>
      )}
    </div>
  );
}
