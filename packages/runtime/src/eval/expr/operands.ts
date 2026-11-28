import { AxiomError } from '../../model/errors.js';
import type {
  ComparisonOperator,
  ExprOperator,
  LiteralDomain,
  Outcome,
  Undetermined,
} from '../../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../../model/types.js';
import { isWireArray } from '../../model/values.js';
import type { RuntimeValue } from '../../expr/builtins.js';
import { compareOrdered, valuesEqual } from './compare.js';
import { valueOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';

/**
 * The fixed result domain of a built-in whose result type does not depend on its
 * operands. A type-parameterised built-in (`min`,
 * `max`, `least`, `greatest`, `lookup`, `decide`) has no such entry, so its result stays
 * undomained until an operand declares what it is; spelling never supplies the answer.
 */
const RESULT_DOMAINS: Partial<Record<ExprOperator, LiteralDomain>> = {
  to_decimal: 'decimal',
  parse_integer: 'integer',
  parse_decimal: 'decimal',
  round: 'decimal',
  round_up: 'decimal',
  round_down: 'decimal',
  round_even: 'decimal',
  '%': 'integer',
  '//': 'integer',
  money_minor: 'decimal',
  len: 'integer',
  count_where: 'integer',
  days_between: 'integer',
  months_between: 'integer',
  minutes_between: 'integer',
  money_scale: 'integer',
  index_of: 'integer',
  ceil: 'integer',
  floor: 'integer',
  year: 'integer',
  month: 'integer',
  day: 'integer',
  weekday: 'integer',
  lower: 'string',
  upper: 'string',
  trim: 'string',
  to_string: 'string',
  money_currency: 'string',
  digest: 'string',
  replace: 'string',
  substring: 'string',
  join: 'string',
  concat: 'string',
  starts_with: 'boolean',
  ends_with: 'boolean',
  contains: 'boolean',
  ascii_match: 'boolean',
  is_email: 'boolean',
  is_phone: 'boolean',
  is_url: 'boolean',
  matches: 'boolean',
  in: 'boolean',
  is_unique: 'boolean',
  all: 'boolean',
  any: 'boolean',
  present: 'boolean',
  absent: 'boolean',
  empty: 'boolean',
  is_relevant: 'boolean',
  in_set: 'boolean',
  has_cap: 'boolean',
  rule_ok: 'boolean',
  no_blocking: 'boolean',
  money_from_minor: 'money',
  add_days: 'date',
  add_months: 'date',
  add_years: 'date',
  add_minutes: 'instant',
  start_of_day: 'instant',
  civil_date: 'date',
  parse_date: 'date',
  parse_instant: 'instant',
};

/** The fixed result domain of one built-in, or `undefined` when it depends on its operands. */
export function resultDomain(op: ExprOperator): LiteralDomain | undefined {
  return RESULT_DOMAINS[op];
}

/**
 * Folds one undetermined member into the membership's pending answer: `UNKNOWN` wins over
 * `DEFERRED`, so a member this device genuinely cannot decide is never
 * reported as a value computed elsewhere.
 */
export function foldUndetermined(
  pending: Undetermined | undefined,
  next: Undetermined,
): Undetermined {
  return pending === undefined || next === UNKNOWN ? next : pending;
}

/**
 * The undetermined operand that decides a strict operation: `UNKNOWN`
 * wins over `DEFERRED`, and an absent read is `UNKNOWN` — a missing local reading is
 * never reported as a value computed elsewhere. The winning operand is returned as it
 * was evaluated, so the domain the artifact pinned for it travels with it.
 */
export function undeterminedOperand(operands: readonly Evaluated[]): Evaluated | undefined {
  let deferred: EvaluatedValue | undefined;
  for (const operand of operands) {
    if (operand.kind === 'absent') return valueOf(UNKNOWN);
    if (!isUndetermined(operand.value)) continue;
    if (operand.value.undetermined === 'UNKNOWN') return operand;
    deferred ??= operand;
  }
  return deferred;
}

/** A resolved, decided operand: the fold above has already taken every other state. */
export function isDecidedValue(operand: Evaluated): operand is EvaluatedValue {
  return operand.kind === 'value' && !isUndetermined(operand.value);
}

/** Whether `op` orders two operands: ordering has no `null` case. */
export function isOrderingOperator(op: ComparisonOperator): boolean {
  return op === '<' || op === '<=' || op === '>' || op === '>=';
}

/** One comparison's boolean answer under the equality and ordering rules. */
export function compareValues(
  op: ComparisonOperator,
  left: EvaluatedValue,
  right: EvaluatedValue,
  path: string,
): boolean {
  switch (op) {
    case '==':
      return valuesEqual(left, right, path);
    case '!=':
      return !valuesEqual(left, right, path);
    case 'in': {
      // `in` is infix-only. A list value keeps the member domains its producer attached, so
      // each member is compared with the domain declaration it was read under; an open list
      // attaches none and its members are no domain's value. The equality rule still holds
      // across `integer`/`decimal`, which is why a member is compared with `valuesEqual`
      // rather than wire equality. A list literal is answered by `evalMembership`.
      if (!isWireArray(right.value)) {
        throw new AxiomError('ENGINE_ERROR', 'in requires a list as its right operand', path);
      }
      return right.value.some((element, index) =>
        valuesEqual(left, valueOf(element, right.elementDomains?.[index]), path),
      );
    }
    case '<':
    case '<=':
    case '>':
    case '>=': {
      const order = compareOrdered(left, right, path);
      if (order === undefined) {
        throw new AxiomError('ENGINE_ERROR', `operands of ${op} are not comparable`, path);
      }
      switch (op) {
        case '<':
          return order < 0;
        case '<=':
          return order <= 0;
        case '>':
          return order > 0;
        case '>=':
          return order >= 0;
      }
    }
  }
}

/** The boolean a decided outcome stands for, or the sentinel itself. */
export function outcomeToValue(outcome: Outcome): RuntimeValue {
  switch (outcome) {
    case 'PASS':
      return true;
    case 'FAIL':
      return false;
    case 'UNKNOWN':
      return UNKNOWN;
    case 'DEFERRED':
      return DEFERRED;
  }
}
