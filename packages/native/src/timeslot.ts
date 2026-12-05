import { INSTANT_PATTERN, isRecord, tryParsePlainDate } from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';

/** Whether a value has the members of a timeslot, including one whose window is unreadable. */
export function isTimeslotRecord(value: unknown): value is TimeslotValue {
  if (!isRecord(value)) return false;
  return (
    typeof value['slotId'] === 'string' &&
    value['slotId'] !== '' &&
    typeof value['localDate'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

/** Whether an untyped value is one complete, ordered timeslot. */
export function isValidTimeslotRecord(value: unknown): value is TimeslotValue {
  if (!isTimeslotRecord(value)) return false;
  const { localDate, start, end } = value;
  return (
    tryParsePlainDate(localDate) !== undefined &&
    INSTANT_PATTERN.test(start) &&
    INSTANT_PATTERN.test(end) &&
    tryParsePlainDate(start.slice(0, 10)) !== undefined &&
    tryParsePlainDate(end.slice(0, 10)) !== undefined &&
    start < end
  );
}
