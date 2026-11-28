import { AxiomError } from '../../model/errors.js';
import type { ExprNode } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { compareValues, undeterminedOperand } from './operands.js';
import { valueOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';

/** The evaluator operations an inclusive range test needs. */
export interface BetweenContext {
  evaluate(node: ExprNode): Evaluated;
  typed(node: ExprNode, evaluated: EvaluatedValue): EvaluatedValue;
}

/**
 * `between(x, low, high)`: `low <= x <= high`, inclusive at both ends (`EXPR-6.1.14`).
 *
 * `x` is evaluated once and the two bounds after it, in source order, so an operand that
 * raises decides nothing and an undecided operand propagates exactly as the comparison chain
 * `x >= low and x <= high` would: `UNKNOWN` beats `DEFERRED`, and `null` lifts to `UNKNOWN`
 * rather than reading as `false` (`EXPR-5.1.12`).
 */
export function betweenCall(context: BetweenContext, args: readonly ExprNode[]): Evaluated {
  const [valueNode, lowNode, highNode] = args;
  if (
    args.length !== 3 ||
    valueNode === undefined ||
    lowNode === undefined ||
    highNode === undefined
  ) {
    throw new AxiomError('ENGINE_ERROR', 'between takes three operands');
  }
  const value = context.evaluate(valueNode);
  const low = context.evaluate(lowNode);
  const high = context.evaluate(highNode);
  const undetermined = undeterminedOperand([value, low, high]);
  if (undetermined !== undefined) return undetermined;
  for (const operand of [value, low, high]) {
    if (operand.kind === 'absent') return valueOf(UNKNOWN);
    if (operand.value === null) return valueOf(UNKNOWN);
    if (isUndetermined(operand.value)) return operand;
  }
  const typed = {
    value: context.typed(valueNode, value as EvaluatedValue),
    low: context.typed(lowNode, low as EvaluatedValue),
    high: context.typed(highNode, high as EvaluatedValue),
  };
  // The same ordering the `<` chain applies: a date, a string, money of one spelling, or the
  // integer/decimal pair. A pair the comparator cannot order raises rather than answering false.
  const atLeastLow = compareValues('<=', typed.low, typed.value, '');
  const atMostHigh = compareValues('<=', typed.value, typed.high, '');
  return valueOf(atLeastLow && atMostHigh, 'boolean');
}
