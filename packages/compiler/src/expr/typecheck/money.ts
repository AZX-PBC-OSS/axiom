import type { CallNode } from '@azx-pbc/axiom-runtime';
import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { MoneyDomain, StaticType } from './types.js';
import { isNumeric, isPrimitive, primitiveType } from './types.js';

/** The money built-ins: minor units, construction and accessors. */
export type MoneyOperator = 'money_minor' | 'money_from_minor' | 'money_currency' | 'money_scale';

/**
 * The spelling `money_from_minor` builds, from whichever of the currency and scale arguments
 * are literals.
 *
 * The two arguments are the only way to construct money from an amount, so a literal slot is
 * a declaration the caller wrote; a non-literal one states no spelling and the runtime
 * decides from the value it is handed.
 */
function constructedDomain(node: CallNode): MoneyDomain {
  const currency = node.args[1];
  const scale = node.args[2];
  return {
    currency:
      currency?.kind === 'literal' &&
      typeof currency.value === 'string' &&
      /^[A-Z]{3}$/.test(currency.value)
        ? currency.value
        : undefined,
    scale:
      scale?.kind === 'literal' &&
      typeof scale.value === 'number' &&
      Number.isInteger(scale.value) &&
      scale.value >= 0 &&
      scale.value <= 6
        ? scale.value
        : undefined,
  };
}

export function moneyType(
  ctx: CheckContext,
  op: MoneyOperator,
  node: CallNode,
  operands: Operands,
): StaticType {
  switch (op) {
    case 'money_minor':
      operands.requireType(0, (type) => isPrimitive(type, 'money'), 'a money value');
      return primitiveType('decimal');
    case 'money_from_minor':
      operands.requireType(0, isNumeric, 'a decimal or an integer');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a currency code');
      operands.requireCurrency(1);
      operands.requireType(2, (type) => isPrimitive(type, 'integer'), 'an integer scale');
      operands.requireScale(2, 6);
      operands.requireMode(3);
      return primitiveType('money', constructedDomain(node));
    case 'money_currency':
      operands.requireType(0, (type) => isPrimitive(type, 'money'), 'a money value');
      return primitiveType('string');
    case 'money_scale':
      operands.requireType(0, (type) => isPrimitive(type, 'money'), 'a money value');
      return primitiveType('integer');
  }
}
