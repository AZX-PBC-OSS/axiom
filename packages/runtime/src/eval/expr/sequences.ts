import { AxiomError } from '../../model/errors.js';
import type { ExprNode, LiteralDomain, Undetermined } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { isSafeInteger, isWireArray } from '../../model/values.js';
import {
  distinctElements,
  reverseElements,
  sliceElements,
  sortElements,
} from '../../expr/sequences.js';
import type { SequenceAlgebra, SequenceElement } from '../../expr/sequences.js';
import { compareOrdered, valuesEqual } from './compare.js';
import { elementDomainsFor } from './domains.js';
import { foldUndetermined, isDecidedValue, undeterminedOperand } from './operands.js';
import { valueOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';
/** The operators this family answers. */
export type SequenceOperator = 'sort' | 'slice' | 'distinct' | 'reverse';

/** The evaluator operations the list operators need. */
export interface SequenceContext {
  evaluate(node: ExprNode): Evaluated;
  typed(node: ExprNode, evaluated: EvaluatedValue): EvaluatedValue;
  refuseElements(count: number): void;
  declarationPathOf(path: string): string | undefined;
  declaredElementDomainOf(path: string): LiteralDomain | undefined;
  /** The declared members of the rows a declared record array binds, with their domains. */
  recordItemMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined;
}

/** The language's own order and equality, over the element domains the list carries. */
const LANGUAGE_ALGEBRA: SequenceAlgebra = {
  compare: (left, right, path) =>
    compareOrdered(valueOf(left.value, left.domain), valueOf(right.value, right.domain), path),
  equal: (left, right, path) =>
    valuesEqual(valueOf(left.value, left.domain), valueOf(right.value, right.domain), path),
};

/**
 * `sort(xs)`, `slice(xs, start, count)`, `distinct(xs)` and `reverse(xs)`.
 *
 * The operand is read once, and its element domains travel with each element: a declared
 * array's `items` declaration or the domains a producer attached, exactly as an aggregate
 * reads them. That is what makes `sort(f_amounts)` order decimals numerically rather than as
 * text, and what the result carries forward so a later `min`, `in` or `==` reads the same
 * declaration. An element this device cannot decide makes the whole answer that sentinel — a
 * list that lost one member is not a sorted, deduplicated or reversed form of the input.
 */
export function sequenceCall(
  context: SequenceContext,
  op: SequenceOperator,
  args: readonly ExprNode[],
): Evaluated {
  const [operandNode, ...rest] = args;
  if (operandNode === undefined) {
    throw new AxiomError('ENGINE_ERROR', `${op} requires a list operand`);
  }
  const operand = context.evaluate(operandNode);
  if (operand.kind === 'absent') return valueOf(UNKNOWN);
  if (operand.value === UNKNOWN) return operand;
  if (isUndetermined(operand.value)) {
    // A deferred list cannot hide an unknown index. It has no elements to fold, so no later
    // element can change the answer once the indices have been read.
    const indices = evaluateIndices(context, rest);
    const indexUndetermined = indices?.undetermined;
    if (indexUndetermined?.kind === 'value' && indexUndetermined.value === UNKNOWN) {
      return indexUndetermined;
    }
    return operand;
  }
  // `null` is the empty value, not an empty list: nothing was read, so the answer is undecided
  // rather than a list that happens not to exist.
  if (operand.value === null) return valueOf(UNKNOWN);
  if (!isWireArray(operand.value)) {
    throw new AxiomError('ENGINE_ERROR', `${op} requires a list`, operandPath(operandNode));
  }
  context.refuseElements(operand.value.length);
  const typedList = context.typed(operandNode, operand);
  const origin =
    operandNode.kind === 'path' ? context.declarationPathOf(operandNode.path) : undefined;
  const declared = origin === undefined ? undefined : context.declaredElementDomainOf(origin);
  // The result states the operand's declared element domain, so an empty copy (a `slice` with a
  // zero count, a `filter` that kept nothing, a `reverse` of an empty list) still folds as the
  // operand's domain. A produced operand carries the same fact on its own value.
  const elementDomain = declared ?? typedList.elementDomain;
  const elementDomains = elementDomainsFor(operand.value, typedList.elementDomains, declared);
  // A declared array of records binds closed rows: the member domains live in the array's
  // declaration, exactly as `sequenceOf` reads them for an aggregate operand.
  const declaredRecordMembers =
    origin === undefined ? undefined : context.recordItemMembersOf(origin);
  const declaredClosedMembers =
    declaredRecordMembers === undefined ? undefined : Object.keys(declaredRecordMembers);
  let undetermined: Undetermined | undefined;
  const elements: SequenceElement[] = [];
  const memberDomains = typedList.elementMemberDomains;
  const closedMembers = typedList.elementClosedMembers;
  const withheldRows = typedList.withheldRows;
  const undeterminedRows = typedList.undeterminedRows;
  for (const [index, value] of operand.value.entries()) {
    if (isUndetermined(value)) {
      undetermined = foldUndetermined(undetermined, value);
      continue;
    }
    // Every element carries the whole declaration it was read under: its own domain, a
    // record's member domains and closed members, and the access sidebands naming the members
    // withheld or unproduced. A copy that kept only `value` + `domain` made a sliced row's
    // projection undecided and read a withheld member as an absence.
    const memberDomain = memberDomains?.[index] ?? declaredRecordMembers;
    const closed = closedMembers?.[index] ?? declaredClosedMembers;
    const withheld = withheldRows?.[index];
    const unproduced = undeterminedRows?.[index];
    elements.push({
      value,
      domain: elementDomains?.[index],
      ...(memberDomain === undefined ? {} : { memberDomains: memberDomain }),
      ...(closed === undefined ? {} : { closedMembers: closed }),
      ...(withheld === undefined ? {} : { withheldMembers: withheld }),
      ...(unproduced === undefined ? {} : { undeterminedMembers: unproduced }),
    });
  }
  if (undetermined === UNKNOWN) return valueOf(undetermined);
  const indices = evaluateIndices(context, rest);
  const indexUndetermined = indices?.undetermined;
  if (indexUndetermined?.kind === 'value' && indexUndetermined.value === UNKNOWN) {
    return indexUndetermined;
  }
  if (undetermined !== undefined) return valueOf(undetermined);
  if (indexUndetermined !== undefined) return indexUndetermined;

  switch (op) {
    case 'sort': {
      const ordered = sortElements(elements, LANGUAGE_ALGEBRA, operandPath(operandNode));
      return listResult(ordered, elementDomain);
    }
    case 'distinct': {
      const kept = distinctElements(elements, LANGUAGE_ALGEBRA, operandPath(operandNode));
      return listResult(kept, elementDomain);
    }
    case 'reverse':
      return listResult(reverseElements(elements), elementDomain);
    case 'slice': {
      const start = integerArgument(rest[0], indices?.evaluated[0], 'slice', 2);
      const count = integerArgument(rest[1], indices?.evaluated[1], 'slice', 3);
      return listResult(
        sliceElements(elements, start, count, operandPath(operandNode)),
        elementDomain,
      );
    }
  }
}

/**
 * A list result carrying each kept element's own declaration, in result order.
 *
 * The sidebands are re-emitted aligned with the kept elements, not with the operand: `sort`
 * and `distinct` reorder and drop elements, and a withheld member or a member domain that did
 * not travel with its element would attach to the wrong row.
 */
function listResult(
  elements: readonly SequenceElement[],
  elementDomain: LiteralDomain | undefined,
): Evaluated {
  const withheldRows = elements.map((element) => element.withheldMembers);
  const memberDomains = elements.map((element) => element.memberDomains);
  const closedMembers = elements.map((element) => element.closedMembers);
  const undeterminedRows = elements.map((element) => element.undeterminedMembers);
  return {
    kind: 'value',
    value: elements.map((element) => element.value),
    domain: undefined,
    elementDomains: elements.map((element) => element.domain),
    ...(elementDomain === undefined ? {} : { elementDomain }),
    ...(withheldRows.some((entry) => entry !== undefined)
      ? { withheldRows: withheldRows.map((entry) => entry ?? []) }
      : {}),
    ...(memberDomains.some((entry) => entry !== undefined)
      ? { elementMemberDomains: memberDomains }
      : {}),
    ...(closedMembers.some((entry) => entry !== undefined)
      ? { elementClosedMembers: closedMembers }
      : {}),
    ...(undeterminedRows.some((entry) => entry !== undefined)
      ? { undeterminedRows: undeterminedRows.map((entry) => entry ?? []) }
      : {}),
  };
}

/** The path a refusal names: the operand's own read where it has one. */
function operandPath(node: ExprNode): string {
  return node.kind === 'path' ? node.path : '';
}

/** The index operands and their strict fold, including the empty-value rule. */
interface EvaluatedIndices {
  readonly evaluated: readonly Evaluated[];
  readonly undetermined: Evaluated | undefined;
}

function evaluateIndices(
  context: SequenceContext,
  nodes: readonly ExprNode[],
): EvaluatedIndices | undefined {
  if (nodes.length === 0) return undefined;
  const evaluated = nodes.map((node) => context.evaluate(node));
  const undetermined = undeterminedOperand(evaluated);
  if (undetermined?.kind === 'value' && undetermined.value === UNKNOWN) {
    return { evaluated, undetermined };
  }
  if (evaluated.some((entry) => entry.kind === 'value' && entry.value === null)) {
    return { evaluated, undetermined: valueOf(UNKNOWN) };
  }
  return { evaluated, undetermined };
}

/** A decided integer operand, or the refusal that says which position it is. */
function integerArgument(
  node: ExprNode | undefined,
  evaluated: Evaluated | undefined,
  op: string,
  position: number,
): number {
  if (node === undefined || evaluated === undefined) {
    throw new AxiomError('ENGINE_ERROR', `${op} requires ${String(position)} operands`);
  }
  if (
    !isDecidedValue(evaluated) ||
    typeof evaluated.value !== 'number' ||
    !isSafeInteger(evaluated.value)
  ) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${op} argument ${String(position)} requires an integer`,
      operandPath(node),
    );
  }
  return evaluated.value;
}
