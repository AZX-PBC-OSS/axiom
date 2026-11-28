import type { CallNode } from '@azx-pbc/axiom-runtime';
import { withArticle } from '../../article.js';
import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import { ORDERABLE, isPrimitive, typeName } from './types.js';

/** The list operators that copy, order or deduplicate a list. */
export type SequenceOperator = 'sort' | 'slice' | 'distinct' | 'reverse';

/**
 * `sort`, `slice`, `distinct` and `reverse`, `EXPR-10.2.14` to `EXPR-10.2.17`.
 *
 * Each returns the operand's own `list<T>`: an element keeps the domain its declaration pins,
 * so a later comparison, aggregate or membership reads the same type the author declared. The
 * element domain a fold needs is therefore never widened or dropped by a copy.
 */
export function sequenceType(
  ctx: CheckContext,
  op: SequenceOperator,
  node: CallNode,
  operands: Operands,
): StaticType {
  switch (op) {
    case 'sort': {
      const list = operands.requireList(0);
      const element = list.element;
      if (element === undefined) {
        // An open list states no element type, so the order to sort by is not stated either.
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`sort\` requires a list with a declared element type, got ${typeName(list)}`,
        );
      }
      if (element.kind !== 'primitive' || !ORDERABLE.has(element.primitive)) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`sort\` requires orderable elements — integers, decimals, text, dates, instants, times, money or quantities — got ${typeName(element)}`,
        );
      }
      return list;
    }
    case 'distinct': {
      const list = operands.requireList(0);
      const element = list.element;
      if (element === undefined) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`distinct\` compares the elements themselves, and ${typeName(list)} declares no element type`,
        );
      }
      if (element.kind !== 'primitive') {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`distinct\` compares the elements themselves, and ${withArticle(typeName(element))} has no domain to compare in; project a primitive value, such as \`distinct(map(r in xs: r.code))\``,
        );
      }
      return list;
    }
    case 'reverse':
      return operands.requireList(0);
    case 'slice': {
      const list = operands.requireList(0);
      operands.requireType(1, (type) => isPrimitive(type, 'integer'), 'an integer start');
      operands.requireType(2, (type) => isPrimitive(type, 'integer'), 'an integer count');
      // A negative window has no reading the clamp rule covers, exactly as `substring` states
      // it: the repair is to start at zero and take the absolute count.
      const start = operands.nodeAt(1);
      if (start.kind === 'literal' && typeof start.value === 'number' && start.value < 0) {
        throw ctx.mismatch(start, '`slice` requires a non-negative start');
      }
      const count = operands.nodeAt(2);
      if (count.kind === 'literal' && typeof count.value === 'number' && count.value < 0) {
        throw ctx.mismatch(count, '`slice` requires a non-negative count');
      }
      return list;
    }
  }
}
