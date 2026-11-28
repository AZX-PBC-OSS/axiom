import type { CallNode } from '@azx-pbc/axiom-runtime';
import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import { isNumeric, isPrimitive, primitiveType, typeName } from './types.js';

/** Decimal conversion, rounding and power built-ins. */
export type NumericOperator =
  | 'to_decimal'
  | 'round'
  | 'round_up'
  | 'round_down'
  | 'round_even'
  | 'pow'
  | 'abs'
  | 'ceil'
  | 'floor';

export function numericType(
  ctx: CheckContext,
  op: NumericOperator,
  node: CallNode,
  operands: Operands,
): StaticType {
  switch (op) {
    case 'to_decimal':
      operands.requireType(0, isNumeric, 'a decimal or integer');
      return primitiveType('decimal');
    case 'round':
    case 'round_up':
    case 'round_down':
    case 'round_even': {
      const operand = operands.typeAt(0);
      if (
        isPrimitive(operand, 'money') ||
        isPrimitive(operand, 'quantity') ||
        isPrimitive(operand, 'duration')
      ) {
        const reading = isPrimitive(operand, 'money')
          ? '`money_minor(m)`'
          : isPrimitive(operand, 'quantity')
            ? '`q.value`'
            : '`duration_minutes(d)` or `duration_seconds(d)`';
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a decimal, got ${typeName(operand)}; read the number with ${reading}, round it, then convert back (\`money_from_minor\` for money)`,
        );
      }
      operands.requireType(0, isNumeric, 'a decimal');
      operands.requireType(1, (type) => isPrimitive(type, 'integer'), 'an integer places');
      operands.requireScale(1, 34);
      return primitiveType('decimal');
    }
    case 'pow': {
      const base = operands.typeAt(0);
      if (
        !isNumeric(base) &&
        (isPrimitive(base, 'money') ||
          isPrimitive(base, 'quantity') ||
          isPrimitive(base, 'duration'))
      ) {
        const alternative = isPrimitive(base, 'money')
          ? 'read `money_minor(m)`'
          : isPrimitive(base, 'quantity')
            ? 'read `q.value`'
            : 'convert with `duration_minutes` or `duration_seconds`';
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`pow\` cannot name the unit of ${typeName(base)} raised to a power; ${alternative}, then apply \`round\` to the unit-less result`,
        );
      }
      operands.requireType(0, isNumeric, 'an integer or decimal base');
      const exponent = operands.typeAt(1);
      const exponentNode = operands.nodeAt(1);
      const negativeLiteral =
        exponentNode.kind === 'literal' &&
        exponentNode.domain === 'integer' &&
        typeof exponentNode.value === 'number' &&
        exponentNode.value < 0;
      if (ctx.isPowerOperator(node)) {
        // `**` and `^` are the integer-exponent spelling. The canonical `pow(a, b)` call is
        // the same node after a rewrite, so the checker keeps the authored rule here.
        if (!isPrimitive(exponent, 'integer')) {
          throw ctx.mismatch(
            operands.nodeAt(1),
            `\`**\` requires an integer exponent, got ${typeName(exponent)}; write \`pow(a, b)\` for a power, or \`round(a / b, places)\` for a negative one`,
          );
        }
        if (negativeLiteral) {
          throw ctx.mismatch(
            exponentNode,
            '`**` requires a non-negative exponent; a negative power is a division, so write `round(a / b, places)`',
          );
        }
        return base;
      }
      if (!isNumeric(exponent)) {
        throw ctx.mismatch(
          operands.nodeAt(1),
          `\`pow\` requires a numeric exponent, got ${typeName(exponent)}`,
        );
      }
      return isPrimitive(base, 'integer') && isPrimitive(exponent, 'integer') && !negativeLiteral
        ? base
        : primitiveType('decimal');
    }
    case 'abs': {
      // The result is the operand's own type: money keeps its currency and scale, and an
      // integer stays an integer (`EXPR-11.1.11`).
      const type = operands.typeAt(0);
      if (
        !(
          isPrimitive(type, 'integer') ||
          isPrimitive(type, 'decimal') ||
          isPrimitive(type, 'money')
        )
      ) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`abs\` requires an integer, decimal or money operand, got ${typeName(type)}`,
        );
      }
      return type;
    }
    case 'ceil':
    case 'floor':
      // Stated over a decimal only: an integer is already its own ceiling, and widening it to
      // `integer` here would hide the operand the author wrote. `to_decimal(n)` is the repair.
      operands.requireType(0, (type) => isPrimitive(type, 'decimal'), 'a decimal');
      return primitiveType('integer');
  }
}
