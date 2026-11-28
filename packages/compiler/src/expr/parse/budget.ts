import { assertNever } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from '../diagnostics.js';

/** AST node budget and depth bound. */
export const MAX_AST_NODES = 4000;
const MAX_AST_DEPTH = 32;

/** The child nodes of one node, so a walk over the tree needs no per-kind dispatch. */
function expressionChildren(node: ExprNode): readonly ExprNode[] {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return [];
    case 'list':
      return node.items;
    case 'comprehension':
      return [
        node.source,
        ...(node.valueExpr === undefined ? [] : [node.valueExpr]),
        ...(node.predicate === undefined ? [] : [node.predicate]),
      ];
    case 'call':
    case 'compare':
    case 'and':
    case 'or':
    case 'if':
    case 'coalesce':
    case 'not':
      return node.args;
    default:
      return assertNever(node);
  }
}

/**
 * Enforces the expression budget: at most `MAX_AST_NODES` nodes and
 * `MAX_AST_DEPTH` levels. The walk is iterative with an explicit stack, so measuring a
 * hostile tree cannot overflow the host stack before it is refused — which is the failure
 * the budget exists to prevent.
 */
export function checkExpressionBudget(node: ExprNode): void {
  const stack: { readonly node: ExprNode; readonly depth: number }[] = [{ node, depth: 1 }];
  let nodes = 0;
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) break;
    nodes += 1;
    if (nodes > MAX_AST_NODES) {
      throw new ExpressionCompileError(
        'COST_BUDGET_EXCEEDED',
        0,
        `the expression exceeds the ${String(MAX_AST_NODES)}-node AST budget`,
      );
    }
    if (frame.depth > MAX_AST_DEPTH) {
      throw new ExpressionCompileError(
        'COST_BUDGET_EXCEEDED',
        0,
        `the expression nests deeper than the ${String(MAX_AST_DEPTH)}-level budget; split it into named intermediate rules`,
      );
    }
    for (const child of expressionChildren(frame.node)) {
      stack.push({ node: child, depth: frame.depth + 1 });
    }
  }
}
