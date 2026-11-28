import type { ExprNode, Undetermined } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { valuesEqual } from './compare.js';
import { compareValues, foldUndetermined, isDecidedValue } from './operands.js';
import { valueOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';

/** The evaluator operations membership needs. */
export interface CollectionsContext {
  evaluate(node: ExprNode): Evaluated;
  typed(node: ExprNode, evaluated: EvaluatedValue): EvaluatedValue;
  /** Refuses a produced list before its members are evaluated, exactly as an aggregate does. */
  refuseElements(count: number): void;
}

/**
 * `x in xs`: membership under the equality rule, so a decimal member is not a string member
 * and an integer member is a decimal member. A list literal is evaluated member by member,
 * which keeps each member's declared domain; a list value carries the member domains its
 * producer attached, so a computed list compares each member under the declaration it was
 * read from. A member this device cannot read cannot be ruled out, so it propagates when no
 * member matched — exactly as a comparison against an absent operand answers `UNKNOWN`. A
 * decided match still wins, because membership is existential.
 */
export function evalMembership(
  context: CollectionsContext,
  leftNode: ExprNode,
  rightNode: ExprNode,
): Evaluated {
  const left = context.evaluate(leftNode);
  if (left.kind === 'absent') return valueOf(UNKNOWN);
  // `null` is the authored empty value, and membership of it is undecided rather than false:
  // answering false let `not (x in xs)` pass on a value the rule never examined.
  if (isDecidedValue(left) && left.value === null) return valueOf(UNKNOWN);
  if (isUndetermined(left.value) && left.value.undetermined === 'UNKNOWN') return left;
  // A `DEFERRED` left cannot match a member, but it still loses to a member this device
  // cannot read, so the members are scanned for `UNKNOWN` either way.
  const deferred = isUndetermined(left.value) ? left.value : undefined;
  const typedLeft = context.typed(leftNode, left);
  if (rightNode.kind === 'list') {
    // A hand-built literal can carry more members than the element allowance. The same literal
    // inside `sum` is refused before its first member is bound, so membership applies the same
    // cap rather than materialising the list to answer a question about one value.
    context.refuseElements(rightNode.items.length);
    let undetermined: Undetermined | undefined = deferred;
    for (const itemNode of rightNode.items) {
      const item = context.evaluate(itemNode);
      // An absent member is `UNKNOWN`, the same mapping the `list` node applies: the
      // device does not hold the reading, so it cannot say the value is not a member.
      if (item.kind === 'absent') {
        undetermined = foldUndetermined(undetermined, UNKNOWN);
        continue;
      }
      if (isUndetermined(item.value)) {
        undetermined = foldUndetermined(undetermined, item.value);
        continue;
      }
      if (deferred === undefined && valuesEqual(typedLeft, context.typed(itemNode, item), '')) {
        return valueOf(true, 'boolean');
      }
    }
    return valueOf(undetermined ?? false, 'boolean');
  }
  const right = context.evaluate(rightNode);
  if (right.kind === 'absent') return valueOf(UNKNOWN);
  // A null container is the empty value, not an engine error: nothing was searched, so the
  // answer is undecided, the same mapping an absent container takes.
  if (isDecidedValue(right) && right.value === null) return valueOf(UNKNOWN);
  if (isUndetermined(right.value)) {
    return right.value.undetermined === 'UNKNOWN' || deferred === undefined ? right : left;
  }
  if (deferred !== undefined) return left;
  return valueOf(compareValues('in', typedLeft, context.typed(rightNode, right), ''), 'boolean');
}
