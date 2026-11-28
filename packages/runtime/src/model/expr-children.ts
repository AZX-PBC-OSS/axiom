import { assertNever } from './errors.js';
import type { ExprNode } from './types.js';

/**
 * The children of one expression node, in evaluation order.
 *
 * Every interpretation that walks the tree needs this list, and twelve files currently state it
 * for themselves: reads, dependencies, cost, printing, typing, evaluation, suggestions, publish
 * vectors. A node kind added to the union reaches only the walks someone remembered, which is how
 * a new form silently stops being counted, printed or typechecked.
 *
 * This is the one place the list is written. The switch is exhaustive over the union, so a new
 * kind fails to compile here — before it can be missed anywhere else. A walk that needs a
 * different order (printing, for one) says so where it walks rather than forking this list.
 */
export function childNodes(node: ExprNode): readonly ExprNode[] {
  switch (node.kind) {
    // A leaf states no child. Listed rather than defaulted, so the union cannot grow a leaf
    // without a decision here.
    case 'literal':
    case 'path':
      return [];
    case 'list':
      return node.items;
    case 'and':
    case 'or':
    case 'call':
    case 'coalesce':
      return node.args;
    case 'not':
      return node.args;
    case 'compare':
      return node.args;
    case 'if':
      return node.args;
    // The source is evaluated before the element, and the element before the predicate.
    case 'comprehension':
      return [
        node.source,
        ...(node.valueExpr === undefined ? [] : [node.valueExpr]),
        ...(node.predicate === undefined ? [] : [node.predicate]),
      ];
    default:
      return assertNever(node);
  }
}
