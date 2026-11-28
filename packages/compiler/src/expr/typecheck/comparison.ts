import { toMoneyValue } from '@azx-pbc/axiom-runtime';
import type { CallNode, CompareNode, ExprNode } from '@azx-pbc/axiom-runtime';
import { withArticle } from '../../article.js';
import { ExpressionCompileError } from '../diagnostics.js';
import { spellSource } from '../print/spell.js';
import { NOT_OPERAND_REFUSAL } from './compound.js';
import type { CheckContext } from './context.js';
import type { StaticType } from './types.js';
import {
  ORDERABLE,
  isNumeric,
  isPrimitive,
  moneyDomainOf,
  primitiveType,
  typeName,
  unify,
} from './types.js';

/**
 * `between(x, low, high)`: all three operands in one orderable domain, the same rule `<`
 * applies — `integer` with `decimal`, money only within one currency and scale. A pair that
 * cannot unify is a compile error naming both domains, so a range over two spellings never
 * reaches evaluation.
 */
export function betweenType(ctx: CheckContext, node: CallNode): StaticType {
  const [valueNode, lowNode, highNode] = node.args;
  if (valueNode === undefined || lowNode === undefined || highNode === undefined) {
    throw ctx.mismatch(node, '`between` requires three operands');
  }
  const value = ctx.check(valueNode);
  const low = ctx.check(lowNode);
  const high = ctx.check(highNode);
  const orderable = (type: StaticType): boolean =>
    type.kind === 'primitive' && ORDERABLE.has(type.primitive);
  if (!orderable(value) || !orderable(low) || !orderable(high)) {
    throw ctx.mismatch(
      node,
      `\`between\` requires orderable operands, got ${typeName(value)}, ${typeName(low)} and ${typeName(high)}`,
    );
  }
  requireOneDomain(ctx, node, value, low);
  requireOneDomain(ctx, node, value, high);
  return primitiveType('boolean');
}

/** One pair of a range must unify, or the refusal names both domains. */
function requireOneDomain(
  ctx: CheckContext,
  node: CallNode,
  left: StaticType,
  right: StaticType,
): void {
  if (unify(left, right) === undefined) {
    throw ctx.mismatch(
      node,
      `\`between\` compares one domain, got ${typeName(left)} and ${typeName(right)}`,
    );
  }
}

/** A comparison: equality, membership or ordering, each with its own operand rule. */
export function compareType(ctx: CheckContext, node: CompareNode): StaticType {
  const [leftNode, rightNode] = node.args;
  if (leftNode === undefined || rightNode === undefined) {
    throw ctx.mismatch(node, 'a comparison requires two operands');
  }
  const left = comparisonOperand(ctx, node, leftNode);
  const right = comparisonOperand(ctx, node, rightNode);
  if (node.op === '==' || node.op === '!=') {
    // equality takes one domain, or `integer` with `decimal`, or `null`
    // on either side. A pair that cannot unify is a comparison that can never hold, so
    // refusing it here is the compile-time answer asks for; answering
    // `false` for ever would hide the author's mistake.
    if (unify(left, right) === undefined) {
      const scale = moneyScaleRepair(node, leftNode, rightNode, left, right);
      throw ctx.mismatch(
        node,
        `\`${node.op}\` compares one domain, got ${typeName(left)} and ${typeName(right)}${scale ?? ''}`,
      );
    }
    return primitiveType('boolean');
  }
  if (node.op === 'in') {
    // `in` over text is Python's substring test, in Python's operand order: `"a" in s`. The
    // checker is the first pass that knows the right operand's domain, so this is where the
    // node becomes the canonical call; the printer then emits `contains(s, "a")` and a document
    // never holds the source-only spelling. The rewrite is in place because the parent already
    // holds this node, and a second tree shape would have to be threaded through every walk.
    if (isPrimitive(right, 'string')) {
      if (!isPrimitive(left, 'string')) {
        throw ctx.mismatch(
          leftNode,
          `\`in\` over a string requires a string operand, got ${typeName(left)}`,
        );
      }
      Object.assign(node, { kind: 'call', op: 'contains', args: [rightNode, leftNode] });
      return primitiveType('boolean');
    }
    if (right.kind !== 'list') {
      throw ctx.mismatch(rightNode, `\`in\` requires a list, got ${typeName(right)}`);
    }
    if (right.element !== undefined && unify(left, right.element) === undefined) {
      throw ctx.mismatch(
        leftNode,
        `\`in\` compares ${typeName(left)} against ${withArticle(typeName(right))}`,
      );
    }
    return primitiveType('boolean');
  }
  // Ordering is total only inside one orderable domain; integer and decimal compare
  // numerically. Money compares under `unify`, so an unpinned spelling beside a pinned one
  // is admitted and the runtime decides whether the values agree (`EXPR-12.1.3`).
  const orderable = (type: StaticType): boolean =>
    type.kind === 'primitive' && ORDERABLE.has(type.primitive);
  if (!orderable(left) || !orderable(right)) {
    throw ctx.mismatch(
      node,
      `\`${node.op}\` requires orderable operands, got ${typeName(left)} and ${typeName(right)}`,
    );
  }
  if (isNumeric(left) && isNumeric(right)) return primitiveType('boolean');
  if (unify(left, right) === undefined) {
    // A money amount and a bare number are two domains with no order between them: the
    // refusal names both and the two forms that do compare (`EXPR-12.1.3`, `EXPR-7.2.12`).
    const money = isPrimitive(left, 'money') || isPrimitive(right, 'money');
    const quantity = isPrimitive(left, 'quantity') || isPrimitive(right, 'quantity');
    const duration = isPrimitive(left, 'duration') || isPrimitive(right, 'duration');
    const repair = money
      ? '; compare money with money of one currency and scale, such as `money "0.00" "AUD"`, or compare `money_minor(x) > 0`'
      : quantity
        ? '; compare quantities in one unit, because v1 defines no unit conversion'
        : duration
          ? '; compare durations in one unit, because v1 defines no unit conversion between minutes, hours and seconds'
          : '; compare two values of one domain, or convert the text first with `parse_integer(...)`, `parse_decimal(...)` or `parse_date(...)`';
    throw ctx.mismatch(
      node,
      `\`${node.op}\` compares one domain, got ${typeName(left)} and ${typeName(right)}${repair}`,
    );
  }
  return primitiveType('boolean');
}

/**
 * One comparison operand, with the repair a loose `not` needs.
 *
 * `not` binds tighter than comparison, so `not f_a == 2` is `(not f_a) == 2` and the type
 * diagnosis — `not` needs a boolean — is right while the author's reading was
 * `not (f_a == 2)`. The parent knows the comparison the `not` sits in, so it appends that
 * reading; the sentence still begins with the type fact, and only the direct operand shape gets
 * the hint.
 */
function comparisonOperand(ctx: CheckContext, node: CompareNode, operand: ExprNode): StaticType {
  if (operand.kind !== 'not') return ctx.check(operand);
  try {
    return ctx.check(operand);
  } catch (error) {
    if (
      error instanceof ExpressionCompileError &&
      error.diagnostic.code === 'TYPE_MISMATCH' &&
      error.diagnostic.detail.startsWith(NOT_OPERAND_REFUSAL)
    ) {
      const [inner] = operand.args;
      if (inner !== undefined) {
        const other = node.args[0] === operand ? node.args[1] : node.args[0];
        if (other !== undefined) {
          const innerSource = spellSource(inner);
          const otherSource = spellSource(other);
          if (innerSource !== undefined && otherSource !== undefined) {
            throw ctx.mismatch(
              inner,
              `${error.diagnostic.detail}; wrap the comparison: \`not (${innerSource} ${node.op} ${otherSource})\``,
            );
          }
        }
      }
    }
    throw error;
  }
}

/**
 * The repair for a money literal whose scale is the only thing that disagrees.
 *
 * Money carries its scale in the value, so `money "3500" "AUD"` is 3500 AUD and not 35.00; the
 * comparison against a `money<AUD, 2>` field then fails even when the author meant the amount to
 * be 35.00. When the two sides agree on currency and the literal is scale 0, the sentence names
 * the scaled spelling the author probably meant and the minor-unit comparison that states the
 * value without a literal. Any other disagreement keeps the plain message: naming a re-spelling
 * would be a guess.
 */
function moneyScaleRepair(
  node: CompareNode,
  leftNode: ExprNode,
  rightNode: ExprNode,
  left: StaticType,
  right: StaticType,
): string | undefined {
  const leftDomain = moneyDomainOf(left);
  const rightDomain = moneyDomainOf(right);
  if (leftDomain === undefined || rightDomain === undefined) return undefined;
  const leftLiteral = moneyLiteral(leftNode);
  const rightLiteral = moneyLiteral(rightNode);
  // Zero or two literals names no declared scale to offer, and two literals is a different
  // mistake: the author pinned two spellings, not a field and a habit.
  if ((leftLiteral === undefined) === (rightLiteral === undefined)) return undefined;
  const literal = leftLiteral ?? rightLiteral;
  if (literal === undefined) return undefined;
  const otherNode = leftLiteral === undefined ? leftNode : rightNode;
  const otherDomain = leftLiteral === undefined ? leftDomain : rightDomain;
  const scale = otherDomain.scale;
  const currency = otherDomain.currency;
  if (literal.scale !== 0 || scale === undefined || scale <= 0) return undefined;
  if (currency === undefined || literal.currency !== currency) return undefined;
  const otherSource = spellSource(otherNode);
  if (otherSource === undefined) return undefined;
  const text = moneyTextAtScale(literal.minor, scale);
  return `; the literal carries scale 0; write \`money "${text}" "${currency}"\` for scale ${String(scale)}, or compare \`money_minor(${otherSource}) ${node.op} ${literal.minor}\``;
}

interface MoneyLiteral {
  readonly minor: string;
  readonly currency: string;
  readonly scale: number;
}

/** The money value a literal node states, or `undefined` when the node is not one. */
function moneyLiteral(node: ExprNode): MoneyLiteral | undefined {
  if (node.kind !== 'literal' || node.domain !== 'money') return undefined;
  try {
    const money = toMoneyValue(node.value);
    return { minor: money.minor, currency: money.currency, scale: money.scale };
  } catch {
    return undefined;
  }
}

/**
 * The decimal text of a minor amount read at `scale`: `"3500"` at scale 2 is `"35.00"`.
 *
 * This is the author's amount with the point restored, not the same money value re-scaled: the
 * literal `money "3500" "AUD"` states 3500 AUD, and the repair names the 35.00 the author was
 * reaching for. The digits are padded so a small amount keeps its leading zero.
 */
function moneyTextAtScale(minor: string, scale: number): string {
  const negative = minor.startsWith('-');
  const digits = negative ? minor.slice(1) : minor;
  const padded = digits.padStart(scale + 1, '0');
  const whole = padded.slice(0, padded.length - scale);
  const fraction = padded.slice(padded.length - scale);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}
