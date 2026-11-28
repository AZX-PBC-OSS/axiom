import { DATASET_BUILTINS } from '@azx-pbc/axiom-runtime';
import type { BuiltinOperator, CallNode, ExprNode } from '@azx-pbc/axiom-runtime';
import type { CheckContext } from './context.js';
import type { StaticType } from './types.js';
import { isPrimitive, typeName } from './types.js';

const ROUNDING_MODES: readonly string[] = [
  'up',
  'down',
  'ceiling',
  'floor',
  'half_up',
  'half_even',
];

/** The operands of one call, typed once, with the requirement checks the signatures share. */
export interface Operands {
  typeAt(index: number): StaticType;
  nodeAt(index: number): ExprNode;
  requireType(index: number, predicate: (type: StaticType) => boolean, expected: string): void;
  requireMode(index: number): void;
  requireScale(index: number, maximum: number): void;
  requireCurrency(index: number): void;
  requirePath(index: number): void;
  /** A literal operand, refused with the caller's own sentence when it is not one. */
  requireLiteral(index: number, expected: string): void;
  requireList(index: number): StaticType & { readonly kind: 'list' };
}

/**
 * Types the operands a built-in's signature reads.
 *
 * The places a built-in's first argument is not a value keep their own reader and are left
 * untyped here: a dataset built-in's table name, `is_unique`'s member path, `digest`'s coverage
 * list and the key list of `lookup` and `decide_keys` (checked column by column by `keyTypes`).
 */
export function operandsOf(ctx: CheckContext, op: BuiltinOperator, node: CallNode): Operands {
  const types = node.args.map((arg, index) =>
    DATASET_BUILTINS.has(op) && index === 0
      ? undefined
      : op === 'is_unique' && index === 1
        ? undefined
        : op === 'digest' && index === 0
          ? undefined
          : op === 'member' && index === 1
            ? undefined
            : // A lookup's or decision table's key list is one value per key column, so its
              // members are deliberately not one type; `keyTypes` checks them column by column
              //
              (op === 'lookup' || op === 'decide_keys') && index === 1
              ? undefined
              : ctx.check(arg),
  );
  const typeAt = (index: number): StaticType => {
    const type = types[index];
    if (type === undefined) throw ctx.mismatch(node, `\`${op}\` is missing an operand`);
    return type;
  };
  const nodeAt = (index: number): ExprNode => {
    const arg = node.args[index];
    if (arg === undefined) throw ctx.mismatch(node, `\`${op}\` is missing an operand`);
    return arg;
  };
  const requireType = (
    index: number,
    predicate: (type: StaticType) => boolean,
    expected: string,
  ): void => {
    const type = typeAt(index);
    if (!predicate(type)) {
      throw ctx.mismatch(nodeAt(index), `\`${op}\` requires ${expected}, got ${typeName(type)}`);
    }
  };
  const requireMode = (index: number): void => {
    requireType(index, (type) => isPrimitive(type, 'string'), 'a rounding mode');
    const arg = nodeAt(index);
    if (
      arg.kind === 'literal' &&
      typeof arg.value === 'string' &&
      !ROUNDING_MODES.includes(arg.value)
    ) {
      throw ctx.mismatch(
        arg,
        `\`${op}\` rounding mode must be one of ${ROUNDING_MODES.join(', ')}`,
      );
    }
  };
  /** A literal scale outside its declared range is provably invalid before evaluation. */
  const requireScale = (index: number, maximum: number): void => {
    const arg = nodeAt(index);
    if (arg.kind !== 'literal' || typeof arg.value !== 'number') return;
    if (arg.value < 0 || arg.value > maximum) {
      throw ctx.mismatch(
        arg,
        `\`${op}\` scale must be an integer from 0 to ${String(maximum)}, found ${String(arg.value)}`,
      );
    }
  };
  /** A literal currency code must already be three upper-case ASCII letters. */
  const requireCurrency = (index: number): void => {
    const arg = nodeAt(index);
    if (arg.kind !== 'literal' || typeof arg.value !== 'string') return;
    if (!/^[A-Z]{3}$/.test(arg.value)) {
      throw ctx.mismatch(arg, `\`${op}\` currency must be three upper-case ASCII letters`);
    }
  };
  const requirePath = (index: number): void => {
    if (nodeAt(index).kind !== 'path') {
      throw ctx.mismatch(nodeAt(index), `\`${op}\` requires a path operand`);
    }
  };
  const requireLiteral = (index: number, expected: string): void => {
    if (nodeAt(index).kind !== 'literal') throw ctx.mismatch(nodeAt(index), expected);
  };
  const requireList = (index: number): StaticType & { readonly kind: 'list' } => {
    const type = typeAt(index);
    if (type.kind !== 'list') {
      throw ctx.mismatch(nodeAt(index), `\`${op}\` requires a list, got ${typeName(type)}`);
    }
    return type;
  };
  return {
    typeAt,
    nodeAt,
    requireType,
    requireMode,
    requireScale,
    requireCurrency,
    requirePath,
    requireLiteral,
    requireList,
  };
}
