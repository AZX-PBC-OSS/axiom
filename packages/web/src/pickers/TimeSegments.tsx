import type { KeyboardEvent, ReactElement } from 'react';
import { scheduleText, usesHour12 } from '../schedule/timeslot.js';

/** The controlled facts a time-of-day entry needs from its binding. */
export interface TimeSegmentsProps {
  /** The id the field's label points at; the first segment carries it. */
  readonly controlId?: string;
  /** `HH:MM` or `HH:MM:SS`; the canonical wire text. */
  readonly value: string | undefined;
  readonly onChange: (text: string) => void;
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

type Segment = 'hours' | 'minutes' | 'seconds';

/**
 * A time of day as three spinbutton segments.
 *
 * Each segment is one tab stop in the composite control: ArrowUp/ArrowDown increments with
 * wrapping, Home/End jump to the ends, and the canonical wire text is `HH:MM[:SS]` whatever the
 * host locale displays. A twelve-hour locale adds an AM/PM toggle; the value stays 24-hour.
 */
export function TimeSegments(props: TimeSegmentsProps): ReactElement {
  const text = scheduleText(props.locale);
  const hour12 = usesHour12(props.locale);
  const parts = partsOf(props.value);
  const write = (next: Parts): void => {
    props.onChange(textOf(next, props.seconds));
    props.onBlur();
  };
  const step = (segment: Segment, delta: 1 | -1): void => {
    if (props.disabled || props.readOnly) return;
    const current = parts[segment];
    const limit = segment === 'hours' ? 24 : 60;
    const next = (current + delta + limit) % limit;
    write({ ...parts, [segment]: next });
  };
  const key =
    (segment: Segment) =>
    (event: KeyboardEvent<HTMLDivElement>): void => {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        step(segment, 1);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        step(segment, -1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        write({ ...parts, [segment]: 0 });
      } else if (event.key === 'End') {
        event.preventDefault();
        write({ ...parts, [segment]: segment === 'hours' ? 23 : 59 });
      }
    };
  const shownHour = hour12 ? (parts.hours % 12 === 0 ? 12 : parts.hours % 12) : parts.hours;
  const segments: readonly {
    readonly id: Segment;
    readonly label: string;
    readonly value: number;
    readonly max: number;
    readonly shown: number;
  }[] = [
    { id: 'hours', label: text.hours, value: parts.hours, max: hour12 ? 12 : 23, shown: shownHour },
    { id: 'minutes', label: text.minutes, value: parts.minutes, max: 59, shown: parts.minutes },
    ...(props.seconds
      ? [
          {
            id: 'seconds' as const,
            label: text.seconds,
            value: parts.seconds,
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
    >
      {segments.map((segment, index) => (
        <div
          key={segment.id}
          {...(index !== 0 || props.controlId === undefined ? {} : { id: props.controlId })}
          className="ax-time-segments"
          data-segment={segment.id}
          role="spinbutton"
          tabIndex={props.disabled ? -1 : 0}
          aria-label={segment.label}
          aria-required={props.required}
          aria-invalid={props.invalid}
          aria-describedby={props.describedBy}
          aria-valuemin={0}
          aria-valuemax={segment.max}
          aria-valuenow={segment.id === 'hours' && hour12 ? shownHour : segment.value}
          aria-valuetext={String(segment.shown).padStart(2, '0')}
          aria-readonly={props.readOnly}
          aria-disabled={props.disabled}
          onKeyDown={key(segment.id)}
        >
          {String(segment.shown).padStart(2, '0')}
          {index === 0 && segments.length > 1 ? <span aria-hidden="true">:</span> : null}
        </div>
      ))}
      {hour12 ? (
        <button
          type="button"
          className="ax-button ax-button--secondary ax-time-period"
          aria-pressed={parts.hours >= 12}
          disabled={props.disabled || props.readOnly}
          onClick={() => {
            const next = parts.hours >= 12 ? parts.hours - 12 : parts.hours + 12;
            write({ ...parts, hours: next });
          }}
        >
          {parts.hours >= 12 ? text.pm : text.am}
        </button>
      ) : null}
    </div>
  );
}
