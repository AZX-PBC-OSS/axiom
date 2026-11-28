import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import {
  durationDomainOf,
  durationUnitName,
  isPrimitive,
  primitiveType,
  unifyDuration,
} from './types.js';

/** Date, instant, time and duration arithmetic, `MODEL-2.1.23` and `MODEL-2.1.24`. */
export type TemporalOperator =
  | 'add_days'
  | 'add_months'
  | 'add_minutes'
  | 'add_years'
  | 'days_between'
  | 'months_between'
  | 'minutes_between'
  | 'start_of_day'
  | 'civil_date'
  | 'duration_minutes'
  | 'duration_seconds'
  | 'year'
  | 'month'
  | 'day'
  | 'weekday'
  | 'parse_date'
  | 'parse_instant';

export function temporalType(
  ctx: CheckContext,
  op: TemporalOperator,
  operands: Operands,
): StaticType {
  switch (op) {
    case 'add_days':
    case 'add_months':
    case 'add_years':
      operands.requireType(0, (type) => isPrimitive(type, 'date'), 'a date');
      operands.requireType(1, (type) => isPrimitive(type, 'integer'), 'an integer');
      return primitiveType('date');
    case 'days_between':
    case 'months_between':
      operands.requireType(0, (type) => isPrimitive(type, 'date'), 'a date');
      operands.requireType(1, (type) => isPrimitive(type, 'date'), 'a date');
      return primitiveType('integer');
    case 'add_minutes': {
      // A clock time wraps inside its day; an instant advances into the next one. The first
      // operand chooses the family, and the second is an integer in both.
      const first = operands.typeAt(0);
      if (isPrimitive(first, 'time')) {
        operands.requireType(1, (type) => isPrimitive(type, 'integer'), 'an integer');
        return primitiveType('time');
      }
      operands.requireType(0, (type) => isPrimitive(type, 'instant'), 'an instant');
      operands.requireType(1, (type) => isPrimitive(type, 'integer'), 'an integer');
      return primitiveType('instant');
    }
    case 'minutes_between': {
      const first = operands.typeAt(0);
      if (isPrimitive(first, 'time')) {
        operands.requireType(1, (type) => isPrimitive(type, 'time'), 'a time');
        return primitiveType('integer');
      }
      if (isPrimitive(first, 'duration')) {
        operands.requireType(1, (type) => isPrimitive(type, 'duration'), 'a duration');
        const left = durationDomainOf(first);
        const right = durationDomainOf(operands.typeAt(1));
        if (left !== undefined && right !== undefined && unifyDuration(left, right) === undefined) {
          throw ctx.mismatch(
            operands.nodeAt(1),
            `\`minutes_between\` compares one duration unit, got ${durationUnitName(left)} and ${durationUnitName(right)}; v1 defines no unit conversion`,
          );
        }
        return primitiveType('integer');
      }
      operands.requireType(0, (type) => isPrimitive(type, 'instant'), 'an instant');
      operands.requireType(1, (type) => isPrimitive(type, 'instant'), 'an instant');
      return primitiveType('integer');
    }
    case 'year':
    case 'month':
    case 'day':
    case 'weekday':
      // A date component is stated over `date` only: an instant carries a UTC clock, and
      // deriving its civil date is the timezone rule the language deliberately does not
      // own. `year(civil_date(t))` is the explicit spelling.
      operands.requireType(0, (type) => isPrimitive(type, 'date'), 'a date');
      return primitiveType('integer');
    case 'parse_date':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      // `string -> date | null`: text outside the domain is the empty value, not an error
      // (`EXPR-6.1.12`), and `2026-02-30` is outside the domain.
      return primitiveType('date', undefined, true);
    case 'parse_instant':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('instant', undefined, true);
    case 'duration_minutes':
    case 'duration_seconds':
      operands.requireType(0, (type) => isPrimitive(type, 'duration'), `a duration for \`${op}\``);
      return primitiveType('integer');
    case 'start_of_day':
      // `start_of_day(d: date)` is the identity, so it is not a built-in: the date itself is
      // the answer, and a second spelling would suggest a boundary that does not exist.
      operands.requireType(0, (type) => isPrimitive(type, 'instant'), 'an instant');
      return primitiveType('instant');
    case 'civil_date':
      // The one explicit projection from an instant to a civil date. `civil_date(d: date)`
      // would be the identity and is not a built-in for the same reason `start_of_day(d)` is
      // not one.
      operands.requireType(0, (type) => isPrimitive(type, 'instant'), 'an instant');
      return primitiveType('date');
  }
}
