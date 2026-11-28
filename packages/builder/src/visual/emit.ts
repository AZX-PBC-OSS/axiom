import { printExpr } from '@azx-pbc/axiom-compiler';
import type { PrintResult } from '@azx-pbc/axiom-compiler';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';
import type { VisualExpr, VisualList } from './vocabulary.js';

/**
 * Visual to AST, exactly.
 *
 * The vocabulary is the tree's own shape, so emission builds the nodes the projection read and
 * nothing else: operand order, nesting and list order are carried through, and no rewrite — no
 * flattening, no De Morgan, no double-negation collapse, no "within N days" normalisation — has
 * anywhere to happen. `emitVisual` is the inverse of `toVisual` for every tree the projection
 * admits, which is what makes `emitVisual(toVisual(node))` deep-equal `node`.
 *
 * `visualSource` is the only place the builder turns a visual expression into text, and it does
 * so by applying the compiler's printer to the emitted tree. The builder ships no second
 * spelling of Expr v1: a caller that switches a rule to advanced mode receives the printer's
 * canonical source, verified by re-parsing its own output.
 */

/** A visual list is the AST list's own shape, so its items are the nodes it holds. */
function emitList(list: VisualList): ExprNode {
  return { kind: 'list', items: list.items };
}

/** Takes one node's already-emitted children without disturbing any preceding siblings. */
function takeEmitted(emitted: ExprNode[], count: number): ExprNode[] {
  return emitted.splice(emitted.length - count, count);
}

/** Rebuilds one node after its children have been emitted. */
function emitNode(visual: VisualExpr, emitted: ExprNode[]): ExprNode {
  switch (visual.kind) {
    case 'and':
      return { kind: 'and', args: takeEmitted(emitted, visual.args.length) };
    case 'or':
      return { kind: 'or', args: takeEmitted(emitted, visual.args.length) };
    case 'not': {
      const [operand] = takeEmitted(emitted, 1);
      if (operand === undefined) throw new Error('visual negation emission lost its operand');
      return { kind: 'not', args: [operand] };
    }
    case 'comparison':
      return {
        kind: 'compare',
        op: visual.op,
        args: [visual.left, visual.right],
      };
    case 'membership':
      return {
        kind: 'compare',
        op: 'in',
        args: [visual.left, emitList(visual.candidates)],
      };
    case 'text_match':
      return {
        kind: 'call',
        op: visual.op,
        args: [visual.subject, visual.text],
      };
    case 'check':
      return { kind: 'call', op: visual.check, args: [visual.path] };
    case 'format_check':
      return { kind: 'call', op: visual.check, args: [visual.value] };
    case 'unique_value':
      return { kind: 'call', op: 'is_unique', args: [visual.array] };
    case 'unique_member':
      return { kind: 'call', op: 'is_unique', args: [visual.array, visual.member] };
    case 'count':
      return {
        kind: 'compare',
        op: visual.op,
        args: [{ kind: 'call', op: 'len', args: [visual.path] }, visual.count],
      };
    case 'date_window':
      return {
        kind: 'compare',
        op: visual.op,
        args: [{ kind: 'call', op: visual.span, args: [visual.from, visual.to] }, visual.amount],
      };
    case 'capability':
      return {
        kind: 'call',
        op: 'has_cap',
        args: [{ kind: 'literal', domain: 'string', value: visual.cap }],
      };
    default:
      return assertNever(visual);
  }
}

/**
 * The AST one visual expression stands for.
 *
 * Every arm states the node the projection recognises, so a round trip is a rebuild of the same
 * tree rather than a translation between two shapes. The post-order walk is iterative: a
 * hand-built tree must reach the printer's budget refusal rather than overflowing the host stack
 * during the emission that precedes it.
 */
export function emitVisual(visual: VisualExpr): ExprNode {
  const stack: { readonly visual: VisualExpr; readonly expanded: boolean }[] = [
    { visual, expanded: false },
  ];
  const emitted: ExprNode[] = [];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) break;
    const current = frame.visual;
    if (
      !frame.expanded &&
      (current.kind === 'and' || current.kind === 'or' || current.kind === 'not')
    ) {
      stack.push({ visual: current, expanded: true });
      const children: readonly VisualExpr[] =
        current.kind === 'not' ? [current.operand] : current.args;
      for (let index = children.length - 1; index >= 0; index -= 1) {
        const child = children[index];
        if (child !== undefined) stack.push({ visual: child, expanded: false });
      }
      continue;
    }
    emitted.push(emitNode(current, emitted));
  }
  const result = emitted.pop();
  if (result === undefined || emitted.length !== 0) {
    throw new Error('visual emission did not produce exactly one tree');
  }
  return result;
}

/**
 * The canonical source of one visual expression, or the printer's refusal.
 *
 * The refusal is reachable from a visual a caller built by hand — a path segment that is an Expr
 * v1 reserved word has no source form, and neither has a tree past the expression budget — which
 * is why the store's visual door can refuse rather than write source nothing can read back.
 */
export function visualSource(visual: VisualExpr): PrintResult {
  return printExpr(emitVisual(visual));
}
