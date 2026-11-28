import type { CallNode, ExprNode } from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from '../diagnostics.js';
import type { CheckContext } from './context.js';
import type { StaticType } from './types.js';
import {
  isNumeric,
  isPrimitive,
  moneyDomainOf,
  moneySpellingName,
  primitiveType,
  quantityDomainOf,
  quantityName,
  durationDomainOf,
  durationUnitName,
  typeName,
  unify,
  unifyDuration,
  unifyMoney,
  unifyQuantity,
} from './types.js';

/** `+`, `-`, `*` and `/`: string concatenation, unary negation, numeric widening, division or measurement arithmetic. */
export function arithmeticType(
  ctx: CheckContext,
  op: '+' | '-' | '*' | '/' | '%' | '//',
  node: CallNode,
): StaticType {
  const types = node.args.map((arg) => ({ arg, type: ctx.check(arg) }));
  if (op === '/' || op === '%' || op === '//') return divisionType(ctx, op, node, types);
  if (op === '*' && types.some(({ type }) => measuredKind(type) !== undefined)) {
    return scalingType(ctx, node, types);
  }
  const quantity = types.find(({ type }) => isPrimitive(type, 'quantity'));
  if (quantity !== undefined) return quantityArithmetic(ctx, op, node, types);
  const duration = types.find(({ type }) => isPrimitive(type, 'duration'));
  if (duration !== undefined) return durationArithmetic(ctx, op, node, types);
  const money = types.find(({ type }) => isPrimitive(type, 'money'));
  if (money !== undefined) return moneyArithmetic(ctx, op, node, types);
  if (op === '+' && types.length >= 2 && types.every(({ type }) => isPrimitive(type, 'string'))) {
    return primitiveType('string');
  }
  if (op === '-' && types.length === 1) {
    const [only] = types;
    if (only === undefined || !isNumeric(only.type)) {
      throw ctx.mismatch(
        node,
        `unary \`-\` requires a numeric operand, got ${typeName(only?.type ?? primitiveType('null'))}`,
      );
    }
    return only.type;
  }
  let widened: StaticType | undefined;
  for (const { arg, type } of types) {
    if (!isNumeric(type)) {
      throw ctx.mismatch(arg, `\`${op}\` requires numeric operands, got ${typeName(type)}`);
    }
    widened = widened === undefined ? type : unify(widened, type);
  }
  return widened ?? primitiveType('integer');
}

/** The measured domain a type names, or `undefined` for a numeric or other value. */
function measuredKind(type: StaticType): 'money' | 'quantity' | 'duration' | undefined {
  if (isPrimitive(type, 'money')) return 'money';
  if (isPrimitive(type, 'quantity')) return 'quantity';
  if (isPrimitive(type, 'duration')) return 'duration';
  return undefined;
}

/** The one sentence a squared or unnamed unit is refused with. */
function unitRefusal(
  ctx: CheckContext,
  node: CallNode,
  op: '*' | '/',
  left: string,
  right: string,
): never {
  throw ctx.mismatch(
    node,
    op === '*'
      ? `\`*\` cannot name the unit of ${left} × ${right}; multiply by a unit-less number (a quantity's \`q.value\` is one), or divide two values of one unit to get a plain ratio`
      : `\`/\` cannot name the unit of ${left} ÷ ${right}; divide a measured value by a unit-less number to scale it (a quantity's \`q.value\` is one), or divide two values of one unit to get a plain ratio`,
  );
}

/**
 * `*` with one measured operand: a unit-less number scales the value and the unit travels with
 * the result. Two measured operands would name a squared unit, which the language has no way to
 * spell, so that pair is refused instead of silently producing a bare number.
 */
function scalingType(
  ctx: CheckContext,
  node: CallNode,
  types: readonly { readonly arg: ExprNode; readonly type: StaticType }[],
): StaticType {
  const measured = types.filter(({ type }) => measuredKind(type) !== undefined);
  const only = measured[0];
  if (measured.length !== 1 || only === undefined || types.length < 2) {
    const [left, right] = types;
    return unitRefusal(
      ctx,
      node,
      '*',
      measuredKind(left?.type ?? primitiveType('null')) ?? 'number',
      measuredKind(right?.type ?? primitiveType('null')) ?? 'number',
    );
  }
  const kind = measuredKind(only.type);
  for (const { arg, type } of types) {
    if (type === only.type) continue;
    if (!isNumeric(type)) {
      throw ctx.mismatch(
        arg,
        `\`*\` requires a unit-less number beside ${kind ?? 'a measured value'}, got ${typeName(type)}`,
      );
    }
  }
  return only.type;
}

/**
 * `/`: numeric division answers a `decimal`; two measured values of one unit answer the decimal
 * ratio; and a measured value divided by a unit-less number keeps its unit and rounding target
 * (`EXPR-11.1.14`). A bare number divided by a measured value names no unit and is refused.
 */
function divisionType(
  ctx: CheckContext,
  op: '/' | '%' | '//',
  node: CallNode,
  types: readonly { readonly arg: ExprNode; readonly type: StaticType }[],
): StaticType {
  const [left, right] = types;
  if (left === undefined || right === undefined) {
    throw ctx.mismatch(node, 'this operator requires two operands');
  }
  if (op === '%' || op === '//') {
    for (const { arg, type } of types) {
      if (!isPrimitive(type, 'integer')) {
        throw ctx.mismatch(arg, `\`${op}\` requires integer operands, got ${typeName(type)}`);
      }
    }
    return primitiveType('integer');
  }
  const leftKind = measuredKind(left.type);
  const rightKind = measuredKind(right.type);
  if (leftKind !== undefined && rightKind !== undefined) {
    if (leftKind !== rightKind) {
      return unitRefusal(ctx, node, '/', leftKind, rightKind);
    }
    if (leftKind === 'money') {
      let shared = moneyDomainOf(left.type);
      const next = moneyDomainOf(right.type);
      if (shared === undefined || next === undefined) {
        throw ctx.mismatch(
          node,
          '`/` divides money by a unit-less number, so one operand must be money and the other unit-less',
        );
      }
      const united = unifyMoney(shared, next);
      if (united === undefined) {
        throw ctx.mismatch(
          node,
          `\`/\` compares one money spelling, got ${moneySpellingName(shared)} and ${moneySpellingName(next)}`,
        );
      }
      return primitiveType('decimal');
    }
    if (leftKind === 'quantity') {
      const shared = quantityDomainOf(left.type);
      const next = quantityDomainOf(right.type);
      if (shared === undefined || next === undefined) {
        throw ctx.mismatch(node, '`/` requires a quantity operand');
      }
      if (unifyQuantity(shared, next) === undefined) {
        throw ctx.mismatch(
          node,
          `\`/\` divides one quantity unit, got ${quantityName(shared)} and ${quantityName(next)}`,
        );
      }
      return primitiveType('decimal');
    }
    const shared = durationDomainOf(left.type);
    const next = durationDomainOf(right.type);
    if (shared === undefined || next === undefined) {
      throw ctx.mismatch(node, '`/` requires a duration operand');
    }
    if (unifyDuration(shared, next) === undefined) {
      throw ctx.mismatch(
        node,
        `\`/\` divides one duration unit, got ${durationUnitName(shared)} and ${durationUnitName(next)}`,
      );
    }
    return primitiveType('decimal');
  }
  if (leftKind !== undefined) {
    if (!isNumeric(right.type)) {
      throw ctx.mismatch(
        right.arg,
        `\`/\` requires a unit-less number beside ${leftKind}, got ${typeName(right.type)}`,
      );
    }
    return left.type;
  }
  if (rightKind !== undefined) {
    return unitRefusal(ctx, node, '/', 'number', rightKind);
  }
  for (const { arg, type } of types) {
    if (!isNumeric(type)) {
      throw ctx.mismatch(arg, `\`/\` requires numeric operands, got ${typeName(type)}`);
    }
  }
  return primitiveType('decimal');
}

/**
 * `+` and `-` over quantities: every operand is a quantity and their declared unit sets share
 * at least one unit (`MODEL-2.1.21`). A disjoint pair is a compile error naming both unit sets
 * and the fields that declared them; an overlapping or unpinned set is decided by the values at
 * runtime, where a different `unit` raises rather than converting. `*` and unary `-` are not
 * quantity forms.
 */
function quantityArithmetic(
  ctx: CheckContext,
  op: '+' | '-' | '*',
  node: CallNode,
  types: readonly { readonly arg: ExprNode; readonly type: StaticType }[],
): StaticType {
  if (op === '*' || (op === '-' && types.length === 1)) {
    throw ctx.mismatch(
      node,
      `\`${op}\` is not defined on quantity; add or subtract quantities with \`+\` and \`-\`, and read \`q.value\` when a decimal is needed`,
    );
  }
  const expected =
    types.find(({ type }) => isPrimitive(type, 'quantity'))?.type ?? primitiveType('quantity');
  for (const { arg, type } of types) {
    if (!isPrimitive(type, 'quantity')) {
      throw ctx.mismatch(
        arg,
        `\`${op}\` requires operands of one domain, got ${typeName(type)} and ${typeName(expected)}`,
      );
    }
  }
  const nameOf = (domain: {
    readonly fieldId?: string;
    readonly units: readonly string[] | undefined;
    readonly scale: number | undefined;
  }): string =>
    `${quantityName(domain)}${domain.fieldId === undefined ? '' : ` on field \`${domain.fieldId}\``}`;
  let shared = quantityDomainOf(types[0]?.type ?? primitiveType('null'));
  if (shared === undefined) throw ctx.mismatch(node, `\`${op}\` requires a quantity operand`);
  for (const { type } of types.slice(1)) {
    const next = quantityDomainOf(type);
    if (next === undefined) throw ctx.mismatch(node, `\`${op}\` requires a quantity operand`);
    const united = unifyQuantity(shared, next);
    if (united === undefined) {
      throw ctx.mismatch(
        node,
        `\`${op}\` joins one unit, got ${nameOf(shared)} and ${nameOf(next)}; v1 defines no unit conversion`,
      );
    }
    shared = {
      ...united,
      ...(shared.fieldId === next.fieldId && shared.fieldId !== undefined
        ? { fieldId: shared.fieldId }
        : {}),
    };
  }
  return primitiveType('quantity', undefined, false, shared);
}

/** `+` and `-` over durations: one declared unit, no conversion (`MODEL-2.1.24`). */
function durationArithmetic(
  ctx: CheckContext,
  op: '+' | '-' | '*',
  node: CallNode,
  types: readonly { readonly arg: ExprNode; readonly type: StaticType }[],
): StaticType {
  if (op === '*' || (op === '-' && types.length === 1)) {
    throw ctx.mismatch(
      node,
      `\`${op}\` is not defined on duration; add or subtract durations with \`+\` and \`-\`, or convert with duration_minutes`,
    );
  }
  const expected =
    types.find(({ type }) => isPrimitive(type, 'duration'))?.type ?? primitiveType('duration');
  for (const { arg, type } of types) {
    if (!isPrimitive(type, 'duration')) {
      throw ctx.mismatch(
        arg,
        `\`${op}\` requires operands of one domain, got ${typeName(type)} and ${typeName(expected)}`,
      );
    }
  }
  const nameOf = (domain: {
    readonly fieldId?: string;
    readonly unit: string | undefined;
  }): string =>
    `${durationUnitName(domain)}${domain.fieldId === undefined ? '' : ` on field \`${domain.fieldId}\``}`;
  let shared = durationDomainOf(types[0]?.type ?? primitiveType('null'));
  if (shared === undefined) throw ctx.mismatch(node, `\`${op}\` requires a duration operand`);
  for (const { type } of types.slice(1)) {
    const next = durationDomainOf(type);
    if (next === undefined) throw ctx.mismatch(node, `\`${op}\` requires a duration operand`);
    const united = unifyDuration(shared, next);
    if (united === undefined) {
      throw ctx.mismatch(
        node,
        `\`${op}\` joins one duration unit, got ${nameOf(shared)} and ${nameOf(next)}; v1 defines no unit conversion`,
      );
    }
    shared = {
      ...united,
      ...(shared.fieldId === next.fieldId && shared.fieldId !== undefined
        ? { fieldId: shared.fieldId }
        : {}),
    };
  }
  return primitiveType('duration', undefined, false, undefined, shared);
}

/**
 * `+` and `-` over money: every operand is money and they share one spelling, the way `<=`
 * compares one domain. A `*` with a money operand is the scaling form and is decided one
 * function earlier, and unary `-` is not a money form an author can write (`EXPR-12.1.4`).
 *
 * A mismatch is the compiler's answer, and the refusal names both spellings. An `unknown`
 * slot unifies with anything and makes the result `unknown`, so the runtime is then the one
 * that refuses a value whose currency or scale differs from its neighbour's (`EXPR-12.1.3`).
 */
function moneyArithmetic(
  ctx: CheckContext,
  op: '+' | '-' | '*',
  node: CallNode,
  types: readonly { readonly arg: ExprNode; readonly type: StaticType }[],
): StaticType {
  if (op === '-' && types.length === 1) {
    throw new ExpressionCompileError(
      'MONEY_ARITHMETIC',
      ctx.offsetOf(node),
      `\`${op}\` is not defined on money; add or subtract money with \`+\` and \`-\`, or convert with money_minor and money_from_minor`,
    );
  }
  // A money operand pins the operator's domain, so a non-money neighbour is a mismatch that
  // names both types (`EXPR-6.1.1`): the offending operand is decimal, and the expected one is
  // the spelling it would have to share. Naming only the decimal operand left the author to
  // guess what the operator wanted.
  const expected =
    types.find(({ type }) => isPrimitive(type, 'money'))?.type ?? primitiveType('money');
  for (const { arg, type } of types) {
    if (!isPrimitive(type, 'money')) {
      throw ctx.mismatch(
        arg,
        `\`${op}\` requires operands of one domain, got ${typeName(type)} and ${typeName(expected)}`,
      );
    }
  }
  let shared = moneyDomainOf(types[0]?.type ?? primitiveType('null'));
  if (shared === undefined) throw ctx.mismatch(node, `\`${op}\` requires a money operand`);
  for (const { type } of types.slice(1)) {
    const next = moneyDomainOf(type);
    if (next === undefined) throw ctx.mismatch(node, `\`${op}\` requires a money operand`);
    const united = unifyMoney(shared, next);
    if (united === undefined) {
      throw ctx.mismatch(
        node,
        `\`${op}\` compares one money spelling, got ${moneySpellingName(shared)} and ${moneySpellingName(next)}`,
      );
    }
    shared = united;
  }
  return primitiveType('money', shared);
}
