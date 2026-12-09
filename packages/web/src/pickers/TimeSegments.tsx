import { Fragment, useRef } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { scheduleText, usesHour12 } from '../schedule/timeslot.js';

/** The controlled facts a time-of-day entry needs from its binding. */
export interface TimeSegmentsProps {
  /** The id the field's label points at; the first segment carries it. */
  readonly controlId?: string | undefined;
  /** `HH:MM` or `HH:MM:SS`; the canonical wire text. */
  readonly value: string | undefined;
  readonly onChange: (text: string) => void;
  /** Clears a committed time back to empty when the binding permits writes. */
  readonly onClear?: (() => void) | undefined;
  readonly seconds: boolean;
  readonly locale: string | undefined;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly label: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
  readonly required: boolean;
  readonly onBlur: () => void;
}

interface Parts {
  readonly hours: number;
  readonly minutes: number;
  readonly seconds: number;
}

function partsOf(value: string | undefined): Parts {
  const match = value === undefined ? null : /^(\d{2}):(\d{2})(?::(\d{2}))?$/u.exec(value);
  if (match === null) return { hours: 9, minutes: 0, seconds: 0 };
  return {
    hours: Number(match[1]),
    minutes: Number(match[2]),
    seconds: match[3] === undefined ? 0 : Number(match[3]),
  };
}

function textOf(parts: Parts, seconds: boolean): string {
  const hour = String(parts.hours).padStart(2, '0');
  const minute = String(parts.minutes).padStart(2, '0');
  return seconds
    ? `${hour}:${minute}:${String(parts.seconds).padStart(2, '0')}`
    : `${hour}:${minute}`;
}

/** Converts a 12-hour display value (`1..12`) back to 24-hour (`0..23`) keeping AM/PM. */
function toHour24(hour12Value: number, isPm: boolean): number {
  const base = hour12Value % 12;
  return isPm ? base + 12 : base;
}

type Segment = 'hours' | 'minutes' | 'seconds';

interface TypedState {
  readonly segment: Segment;
  readonly buffer: string;
}

/**
 * A time of day as spinbutton segments with pointer steppers and direct digit entry.
 *
 * Each segment is one spinbutton in the composite control: ArrowUp/ArrowDown increments with
 * wrapping, Home/End jump to the ends, digits type directly, and stepper buttons make each
 * segment reachable on touch and pointer devices. The canonical wire text is `HH:MM[:SS]`
 * whatever the host locale displays; a twelve-hour locale adds an AM/PM toggle while keeping the
 * stored value 24-hour.
 */
export function TimeSegments(props: TimeSegmentsProps): ReactElement {
  const text = scheduleText(props.locale);
  const hour12 = usesHour12(props.locale);
  const parts = partsOf(props.value);
  const typedRef = useRef<TypedState | null>(null);
  const firstSegmentRef = useRef<HTMLDivElement | null>(null);
  const writable = !props.disabled && !props.readOnly;
  const write = (next: Parts): void => {
    props.onChange(textOf(next, props.seconds));
    props.onBlur();
  };
  const step = (segment: Segment, delta: 1 | -1): void => {
    if (!writable) return;
    typedRef.current = null;
    const current = parts[segment];
    const limit = segment === 'hours' ? 24 : 60;
    const next = (current + delta + limit) % limit;
    write({ ...parts, [segment]: next });
  };
  const typeDigit = (segment: Segment, digit: string): void => {
    const prior = typedRef.current?.segment === segment ? typedRef.current.buffer : '';
    const combined = prior.length === 1 ? `${prior}${digit}` : digit;
    const parsed = Number(combined);
    if (segment === 'hours' && hour12) {
      const isPm = parts.hours >= 12;
      if (combined.length === 2 && parsed >= 1 && parsed <= 12) {
        typedRef.current = null;
        write({ ...parts, hours: toHour24(parsed, isPm) });
        return;
      }
      const single = Number(digit);
      if (digit === '0') {
        typedRef.current = { segment, buffer: '0' };
        return;
      }
      if (digit === '1') {
        typedRef.current = { segment, buffer: '1' };
        write({ ...parts, hours: toHour24(1, isPm) });
        return;
      }
      typedRef.current = null;
      write({ ...parts, hours: toHour24(single, isPm) });
      return;
    }
    const max = segment === 'hours' ? 23 : 59;
    const prefixCeiling = segment === 'hours' ? 2 : 5;
    if (combined.length === 2 && parsed <= max) {
      typedRef.current = null;
      write({ ...parts, [segment]: parsed });
      return;
    }
    const single = Number(digit);
    typedRef.current = single <= prefixCeiling ? { segment, buffer: digit } : null;
    write({ ...parts, [segment]: single });
  };
  const key =
    (segment: Segment) =>
    (event: KeyboardEvent<HTMLDivElement>): void => {
      if (!writable) return;
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        step(segment, 1);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        step(segment, -1);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        typedRef.current = null;
        const next = segment === 'hours' && hour12 ? toHour24(1, parts.hours >= 12) : 0;
        write({ ...parts, [segment]: next });
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        typedRef.current = null;
        const next = segment === 'hours' ? (hour12 ? toHour24(12, parts.hours >= 12) : 23) : 59;
        write({ ...parts, [segment]: next });
        return;
      }
      if (/^[0-9]$/u.test(event.key)) {
        event.preventDefault();
        typeDigit(segment, event.key);
        return;
      }
      if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        props.value !== undefined &&
        props.onClear !== undefined
      ) {
        event.preventDefault();
        typedRef.current = null;
        props.onClear();
        props.onBlur();
      }
    };
  const shownHour = hour12 ? (parts.hours % 12 === 0 ? 12 : parts.hours % 12) : parts.hours;
  const segments: readonly {
    readonly id: Segment;
    readonly label: string;
    readonly min: number;
    readonly max: number;
    readonly shown: number;
  }[] = [
    {
      id: 'hours',
      label: text.hours,
      min: hour12 ? 1 : 0,
      max: hour12 ? 12 : 23,
      shown: shownHour,
    },
    { id: 'minutes', label: text.minutes, min: 0, max: 59, shown: parts.minutes },
    ...(props.seconds
      ? [
          {
            id: 'seconds' as const,
            label: text.seconds,
            min: 0,
            max: 59,
            shown: parts.seconds,
          },
        ]
      : []),
  ];
  return (
    <div
      className="ax-time"
      role="group"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        typedRef.current = null;
        props.onBlur();
      }}
    >
      {segments.map((segment, index) => (
        <Fragment key={segment.id}>
          <div className="ax-time-segment">
            {writable ? (
              <button
                type="button"
                className="ax-time-step"
                aria-label={text.increaseSegment(segment.label)}
                onClick={() => step(segment.id, 1)}
              >
                <span aria-hidden="true">▲</span>
              </button>
            ) : null}
            <div
              {...(index === 0 ? { ref: firstSegmentRef } : {})}
              {...(index !== 0 || props.controlId === undefined ? {} : { id: props.controlId })}
              className="ax-time-segments"
              data-segment={segment.id}
              role="spinbutton"
              tabIndex={props.disabled ? -1 : 0}
              aria-label={segment.label}
              aria-required={props.required}
              aria-invalid={props.invalid}
              aria-describedby={props.describedBy}
              aria-valuemin={segment.min}
              aria-valuemax={segment.max}
              aria-valuenow={segment.shown}
              aria-valuetext={String(segment.shown).padStart(2, '0')}
              aria-readonly={props.readOnly}
              aria-disabled={props.disabled}
              onKeyDown={key(segment.id)}
              onBlur={() => {
                typedRef.current = null;
              }}
            >
              {String(segment.shown).padStart(2, '0')}
            </div>
            {writable ? (
              <button
                type="button"
                className="ax-time-step"
                aria-label={text.decreaseSegment(segment.label)}
                onClick={() => step(segment.id, -1)}
              >
                <span aria-hidden="true">▼</span>
              </button>
            ) : null}
          </div>
          {index < segments.length - 1 ? (
            <span className="ax-time-separator" aria-hidden="true">
              :
            </span>
          ) : null}
        </Fragment>
      ))}
      {hour12 ? (
        <button
          type="button"
          className="ax-button ax-button--secondary ax-time-period"
          aria-pressed={parts.hours >= 12}
          disabled={!writable}
          onClick={() => {
            typedRef.current = null;
            const next = parts.hours >= 12 ? parts.hours - 12 : parts.hours + 12;
            write({ ...parts, hours: next });
          }}
        >
          {parts.hours >= 12 ? text.pm : text.am}
        </button>
      ) : null}
      {writable && props.value !== undefined && props.onClear !== undefined ? (
        <button
          type="button"
          className="ax-button ax-button--secondary ax-time-clear"
          onClick={() => {
            typedRef.current = null;
            // Move focus before the clear button unmounts so keyboard users stay inside the group.
            firstSegmentRef.current?.focus();
            props.onClear?.();
            props.onBlur();
          }}
        >
          {text.clearTime}
        </button>
      ) : null}
    </div>
  );
}
