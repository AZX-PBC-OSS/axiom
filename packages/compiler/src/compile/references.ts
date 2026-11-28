import type { ExprNode } from '@azx-pbc/axiom-runtime';

/** Every `rule_ok` target a compiled expression names. */
export function ruleReferences(node: ExprNode, into: Set<string> = new Set()): ReadonlySet<string> {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return into;
    case 'list':
      for (const item of node.items) ruleReferences(item, into);
      return into;
    case 'comprehension':
      ruleReferences(node.source, into);
      if (node.valueExpr !== undefined) ruleReferences(node.valueExpr, into);
      if (node.predicate !== undefined) ruleReferences(node.predicate, into);
      return into;
    case 'call':
      if (node.op === 'rule_ok') {
        const [target] = node.args;
        if (target?.kind === 'literal' && typeof target.value === 'string') into.add(target.value);
      }
      for (const arg of node.args) ruleReferences(arg, into);
      return into;
    default:
      for (const arg of node.args) ruleReferences(arg, into);
      return into;
  }
}

/** The kind each `no_blocking` call names, with the slot's own path. */
export function noBlockingKinds(node: ExprNode, into: ExprNode[] = []): readonly ExprNode[] {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return into;
    case 'list':
      for (const item of node.items) noBlockingKinds(item, into);
      return into;
    case 'comprehension':
      noBlockingKinds(node.source, into);
      if (node.valueExpr !== undefined) noBlockingKinds(node.valueExpr, into);
      if (node.predicate !== undefined) noBlockingKinds(node.predicate, into);
      return into;
    case 'call':
      if (node.op === 'no_blocking') into.push(node);
      for (const arg of node.args) noBlockingKinds(arg, into);
      return into;
    default:
      for (const arg of node.args) noBlockingKinds(arg, into);
      return into;
  }
}

/** Every step-fold call a compiled expression makes, with the call node it is. */
export function stepFoldCalls(node: ExprNode, into: ExprNode[] = []): readonly ExprNode[] {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return into;
    case 'list':
      for (const item of node.items) stepFoldCalls(item, into);
      return into;
    case 'comprehension':
      stepFoldCalls(node.source, into);
      if (node.valueExpr !== undefined) stepFoldCalls(node.valueExpr, into);
      if (node.predicate !== undefined) stepFoldCalls(node.predicate, into);
      return into;
    case 'call':
      if (node.op === 'rule_ok_in' || node.op === 'no_blocking_in' || node.op === 'required_in') {
        into.push(node);
      }
      for (const arg of node.args) stepFoldCalls(arg, into);
      return into;
    default:
      for (const arg of node.args) stepFoldCalls(arg, into);
      return into;
  }
}

/** Every rule-reference built-in a compiled expression uses, with the slot that used it. */
export function ruleReferenceUses(
  node: ExprNode,
  into: { readonly op: string }[] = [],
): readonly { readonly op: string }[] {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return into;
    case 'list':
      for (const item of node.items) ruleReferenceUses(item, into);
      return into;
    case 'comprehension':
      ruleReferenceUses(node.source, into);
      if (node.valueExpr !== undefined) ruleReferenceUses(node.valueExpr, into);
      if (node.predicate !== undefined) ruleReferenceUses(node.predicate, into);
      return into;
    case 'call':
      if (
        node.op === 'rule_ok' ||
        node.op === 'no_blocking' ||
        node.op === 'rule_ok_in' ||
        node.op === 'no_blocking_in' ||
        node.op === 'required_in'
      ) {
        into.push({ op: node.op });
      }
      for (const arg of node.args) ruleReferenceUses(arg, into);
      return into;
    default:
      for (const arg of node.args) ruleReferenceUses(arg, into);
      return into;
  }
}
