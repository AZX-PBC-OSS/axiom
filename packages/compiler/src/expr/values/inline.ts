import type { ExprNode } from '@azx-pbc/axiom-runtime';
import { MAX_AST_NODES } from '../parse/budget.js';

/**
 * Capture-avoiding substitution of a pure computed field at its read site.
 *
 * A compute rule has one declared target and one expression. When that expression has no side
 * condition — no `if`, no dataset, no host fact — the rule is a definition, and a reader can
 * be analysed against the definition itself rather than against the field's declared type.
 * The substitution is bounded to three nested definitions and guards against cycles; a field
 * with more than one writer, a host fact, or a fourth definition is left as a read and the
 * caller can state why in a diagnostic detail.
 */

/** One field a definition writes, when that field has exactly one pure `compute` writer. */
interface PureComputedDefinition {
  readonly fieldId: string;
  /** Where the definition was written, as `$.rules[7].expr`. */
  readonly path: string;
  /** The rule id, so a detail can name both the path and the author's handle. */
  readonly ruleId: string;
  readonly expr: ExprNode;
}

/** What the document says about one computed field, whether it can be inlined or not. */
export type ComputedStatus =
  | { readonly kind: 'pure'; readonly definition: PureComputedDefinition }
  | {
      readonly kind: 'multiple';
      readonly fieldId: string;
      readonly paths: readonly string[];
    }
  | {
      readonly kind: 'impure';
      readonly fieldId: string;
      readonly path: string;
      readonly ruleId: string;
      readonly reason: string;
    }
  | {
      readonly kind: 'unparsed';
      readonly fieldId: string;
      readonly path: string;
      readonly ruleId: string;
      readonly reason: string;
    };

export interface ComputedFieldIndex {
  readonly definitions: ReadonlyMap<string, ComputedStatus>;
}

interface InlineUse {
  readonly fieldId: string;
  readonly path: string;
  readonly ruleId: string;
}

export interface InlineResult {
  readonly node: ExprNode;
  readonly uses: readonly InlineUse[];
  readonly notes: readonly string[];
  /**
   * The source offsets of `node`, when the caller supplied the parsed slot's offsets: a rebuilt
   * node keeps the offset of the node it replaced, and a substituted definition's nodes are
   * attributed to the read site that pulled them in. Without this the analysis tree would be
   * absent from the parser's identity map and every finding would collapse to offset `0`.
   */
  readonly offsets?: WeakMap<ExprNode, number>;
  /**
   * Every node in `node` that came from an inlined computed definition rather than from the
   * current expression slot. Downstream checks use this to skip warnings that already belong to
   * the definition's own rule slot.
   */
  readonly inlinedNodes?: WeakSet<ExprNode>;
}

const MAX_SUBSTITUTION_DEPTH = 3;

/** Calls whose operands name fields or members rather than evaluating a value. */
const NAME_SENSITIVE: ReadonlySet<string> = new Set(['digest', 'is_unique']);

/** Calls whose operand is a presence question, where replacing a path would change meaning. */
const PRESENCE_SENSITIVE: ReadonlySet<string> = new Set([
  'present',
  'absent',
  'empty',
  'is_relevant',
  'has_cap',
  'rule_ok',
  'no_blocking',
  'rule_ok_in',
  'no_blocking_in',
  'required_in',
]);

interface Walk {
  readonly index: ComputedFieldIndex;
  readonly stack: readonly string[];
  readonly depth: number;
  readonly uses: InlineUse[];
  readonly notes: Set<string>;
  readonly reserved: Set<string>;
  readonly counter: { value: number };
  readonly budget: { remaining: number };
  /** The offsets `substitute` reports for the rebuilt tree, when the slot has parsed offsets. */
  readonly offsets: WeakMap<ExprNode, number> | undefined;
  /** Nodes that came from an inlined computed definition rather than the current slot. */
  readonly inlinedNodes: WeakSet<ExprNode>;
}

/** Marks every node of an expanded computed definition as originating outside the current slot. */
function markInlined(node: ExprNode, into: WeakSet<ExprNode>): void {
  into.add(node);
  switch (node.kind) {
    case 'literal':
    case 'path':
      return;
    case 'list':
      for (const item of node.items) markInlined(item, into);
      return;
    case 'comprehension':
      markInlined(node.source, into);
      if (node.valueExpr !== undefined) markInlined(node.valueExpr, into);
      if (node.predicate !== undefined) markInlined(node.predicate, into);
      return;
    default:
      for (const arg of node.args) markInlined(arg, into);
  }
}

/** Count a node tree bounded by `limit`, so a hostile definition cannot expand forever. */
function nodeCount(node: ExprNode, limit: number): number {
  let count = 0;
  const stack: ExprNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    count += 1;
    if (count > limit) return count;
    switch (current.kind) {
      case 'literal':
      case 'path':
        break;
      case 'list':
        stack.push(...current.items);
        break;
      case 'comprehension':
        stack.push(current.source);
        if (current.valueExpr !== undefined) stack.push(current.valueExpr);
        if (current.predicate !== undefined) stack.push(current.predicate);
        break;
      default:
        stack.push(...current.args);
    }
  }
  return count;
}

/** Every name a tree can bind or read, so a fresh binder cannot collide with either. */
function namesIn(node: ExprNode, into: Set<string>): void {
  switch (node.kind) {
    case 'literal':
      return;
    case 'path': {
      for (const segment of node.path.split('.')) into.add(segment);
      return;
    }
    case 'list':
      for (const item of node.items) namesIn(item, into);
      return;
    case 'comprehension':
      into.add(node.binder.name);
      for (const name of ['$it', '$prev', '$next', '$i'] as const) into.add(name);
      namesIn(node.source, into);
      if (node.valueExpr !== undefined) namesIn(node.valueExpr, into);
      if (node.predicate !== undefined) namesIn(node.predicate, into);
      return;
    default:
      for (const arg of node.args) namesIn(arg, into);
  }
}

function freshName(base: string, reserved: Set<string>, counter: { value: number }): string {
  let name = `${base}_inl`;
  while (reserved.has(name)) {
    counter.value += 1;
    name = `${base}_inl${String(counter.value)}`;
  }
  reserved.add(name);
  return name;
}

/** Rename every bound name in an inserted definition, so the target scope cannot capture it. */
function renameBinders(node: ExprNode, bound: ReadonlyMap<string, string>, walk: Walk): ExprNode {
  switch (node.kind) {
    case 'literal':
      return node;
    case 'path': {
      const [head, ...rest] = node.path.split('.');
      if (head === undefined) return node;
      const replacement = bound.get(head);
      if (replacement === undefined) return node;
      return { kind: 'path', path: [replacement, ...rest].join('.') };
    }
    case 'list':
      return { kind: 'list', items: node.items.map((item) => renameBinders(item, bound, walk)) };
    case 'comprehension': {
      const fresh = freshName(node.binder.name, walk.reserved, walk.counter);
      const nested = new Map(bound);
      nested.set(node.binder.name, fresh);
      return {
        kind: 'comprehension',
        binder: { name: fresh },
        source: renameBinders(node.source, bound, walk),
        ...(node.valueExpr === undefined
          ? {}
          : { valueExpr: renameBinders(node.valueExpr, nested, walk) }),
        ...(node.predicate === undefined
          ? {}
          : { predicate: renameBinders(node.predicate, nested, walk) }),
      };
    }
    case 'compare':
      return {
        kind: 'compare',
        op: node.op,
        args: [renameBinders(node.args[0], bound, walk), renameBinders(node.args[1], bound, walk)],
      };
    case 'not':
      return { kind: 'not', args: [renameBinders(node.args[0], bound, walk)] };
    case 'if':
      return {
        kind: 'if',
        args: [
          renameBinders(node.args[0], bound, walk),
          renameBinders(node.args[1], bound, walk),
          renameBinders(node.args[2], bound, walk),
        ],
      };
    case 'coalesce':
      return {
        kind: 'coalesce',
        args: node.args.map((arg) => renameBinders(arg, bound, walk)),
      };
    case 'and':
      return { kind: 'and', args: node.args.map((arg) => renameBinders(arg, bound, walk)) };
    case 'or':
      return { kind: 'or', args: node.args.map((arg) => renameBinders(arg, bound, walk)) };
    case 'call':
      return {
        kind: 'call',
        op: node.op,
        args: node.args.map((arg) => renameBinders(arg, bound, walk)),
      };
  }
}

function noteFor(status: Exclude<ComputedStatus, { kind: 'pure' }>): string {
  switch (status.kind) {
    case 'multiple':
      return `\`${status.fieldId}\` is not inlined because more than one writer computes it (${status.paths.join(', ')})`;
    case 'impure':
      return `\`${status.fieldId}\` is not inlined because its writer at ${status.path} ${status.reason}`;
    case 'unparsed':
      return `\`${status.fieldId}\` is not inlined because its writer at ${status.path} could not be read: ${status.reason}`;
  }
}

function sameNode(left: ExprNode, right: ExprNode): boolean {
  return left === right;
}

/** Copy every parsed node's offset into the analysis map, so an unchanged node keeps its locus. */
function copyOffsets(
  node: ExprNode,
  from: WeakMap<ExprNode, number>,
  into: WeakMap<ExprNode, number>,
): void {
  const offset = from.get(node);
  if (offset !== undefined) into.set(node, offset);
  switch (node.kind) {
    case 'literal':
    case 'path':
      return;
    case 'list':
      for (const item of node.items) copyOffsets(item, from, into);
      return;
    case 'comprehension':
      copyOffsets(node.source, from, into);
      if (node.valueExpr !== undefined) copyOffsets(node.valueExpr, from, into);
      if (node.predicate !== undefined) copyOffsets(node.predicate, from, into);
      return;
    default:
      for (const arg of node.args) copyOffsets(arg, from, into);
  }
}

/** A rebuilt node keeps the offset of the node it replaced, so a diagnostic keeps its locus. */
function carryOffset(fresh: ExprNode, original: ExprNode, walk: Walk): ExprNode {
  if (walk.offsets === undefined) return fresh;
  const offset = walk.offsets.get(original);
  if (offset !== undefined) walk.offsets.set(fresh, offset);
  return fresh;
}

/**
 * Attribute a substituted definition to the path that pulled it in.
 *
 * The definition was parsed in another slot, so its nodes' offsets index that slot's source.
 * The read site is the position in this expression the author can act on, and it is the locus
 * `withInlineDetail` already names, so every node of the inserted tree reports there.
 */
function attributeOffsets(
  node: ExprNode,
  offset: number | undefined,
  offsets: WeakMap<ExprNode, number> | undefined,
): ExprNode {
  if (offset === undefined || offsets === undefined) return node;
  offsets.set(node, offset);
  switch (node.kind) {
    case 'literal':
    case 'path':
      return node;
    case 'list':
      for (const item of node.items) attributeOffsets(item, offset, offsets);
      return node;
    case 'comprehension':
      attributeOffsets(node.source, offset, offsets);
      if (node.valueExpr !== undefined) attributeOffsets(node.valueExpr, offset, offsets);
      if (node.predicate !== undefined) attributeOffsets(node.predicate, offset, offsets);
      return node;
    default:
      for (const arg of node.args) attributeOffsets(arg, offset, offsets);
      return node;
  }
}

function substitute(node: ExprNode, walk: Walk): ExprNode {
  switch (node.kind) {
    case 'literal':
      return node;
    case 'path': {
      const status = walk.index.definitions.get(node.path);
      if (status === undefined) return node;
      if (status.kind !== 'pure') {
        walk.notes.add(noteFor(status));
        return node;
      }
      if (walk.depth >= MAX_SUBSTITUTION_DEPTH) {
        walk.notes.add(
          `\`${status.definition.fieldId}\` is not inlined because the substitution depth of ${String(MAX_SUBSTITUTION_DEPTH)} would be exceeded`,
        );
        return node;
      }
      if (walk.stack.includes(status.definition.fieldId)) {
        walk.notes.add(
          `\`${status.definition.fieldId}\` is not inlined because the substitution would cycle through ${[...walk.stack, status.definition.fieldId].join(' -> ')}`,
        );
        return node;
      }
      const size = nodeCount(status.definition.expr, walk.budget.remaining);
      if (size > walk.budget.remaining) {
        walk.notes.add(
          `\`${status.definition.fieldId}\` is not inlined because its definition plus the expressions already inlined would exceed the ${String(MAX_AST_NODES)}-node substitution budget`,
        );
        return node;
      }
      walk.budget.remaining -= size;
      walk.uses.push({
        fieldId: status.definition.fieldId,
        path: status.definition.path,
        ruleId: status.definition.ruleId,
      });
      const renamed = renameBinders(status.definition.expr, new Map(), walk);
      const expanded = substitute(renamed, {
        ...walk,
        stack: [...walk.stack, status.definition.fieldId],
        depth: walk.depth + 1,
      });
      markInlined(expanded, walk.inlinedNodes);
      return attributeOffsets(expanded, walk.offsets?.get(node), walk.offsets);
    }
    case 'list': {
      const items = node.items.map((item) => substitute(item, walk));
      return items.every((item, index) => sameNode(item, node.items[index] ?? item))
        ? node
        : carryOffset({ kind: 'list', items }, node, walk);
    }
    case 'and':
    case 'or':
    case 'coalesce': {
      const args = node.args.map((arg) => substitute(arg, walk));
      return args.every((arg, index) => sameNode(arg, node.args[index] ?? arg))
        ? node
        : carryOffset({ kind: node.kind, args }, node, walk);
    }
    case 'not': {
      const arg = substitute(node.args[0], walk);
      return sameNode(arg, node.args[0])
        ? node
        : carryOffset({ kind: 'not', args: [arg] }, node, walk);
    }
    case 'compare': {
      const left = substitute(node.args[0], walk);
      const right = substitute(node.args[1], walk);
      return sameNode(left, node.args[0]) && sameNode(right, node.args[1])
        ? node
        : carryOffset({ kind: 'compare', op: node.op, args: [left, right] }, node, walk);
    }
    case 'if': {
      const args = [
        substitute(node.args[0], walk),
        substitute(node.args[1], walk),
        substitute(node.args[2], walk),
      ] as const;
      return args.every((arg, index) => sameNode(arg, node.args[index] ?? arg))
        ? node
        : carryOffset({ kind: 'if', args }, node, walk);
    }
    case 'call': {
      if (NAME_SENSITIVE.has(node.op)) return node;
      const args = node.args.map((arg, index) =>
        index === 0 && PRESENCE_SENSITIVE.has(node.op) ? arg : substitute(arg, walk),
      );
      return args.every((arg, index) => sameNode(arg, node.args[index] ?? arg))
        ? node
        : carryOffset({ kind: 'call', op: node.op, args }, node, walk);
    }
    case 'comprehension': {
      const source = substitute(node.source, walk);
      const valueExpr = node.valueExpr === undefined ? undefined : substitute(node.valueExpr, walk);
      const predicate = node.predicate === undefined ? undefined : substitute(node.predicate, walk);
      const changed =
        !sameNode(source, node.source) ||
        (valueExpr !== undefined && !sameNode(valueExpr, node.valueExpr ?? valueExpr)) ||
        (predicate !== undefined && !sameNode(predicate, node.predicate ?? predicate));
      if (!changed) return node;
      return carryOffset(
        {
          kind: 'comprehension',
          binder: node.binder,
          source,
          ...(valueExpr === undefined ? {} : { valueExpr }),
          ...(predicate === undefined ? {} : { predicate }),
        },
        node,
        walk,
      );
    }
  }
}

/**
 * Inline pure computed definitions in one expression, up to three levels deep.
 *
 * When the caller supplies the parsed slot's offsets, the result carries offsets for the
 * substituted tree: a rebuilt node keeps the offset of the node it replaced, so a refusal or a
 * warning keeps the author's locus instead of collapsing to `0`.
 */
export function inlineExpression(
  node: ExprNode,
  index: ComputedFieldIndex | undefined,
  offsets?: WeakMap<ExprNode, number>,
): InlineResult {
  if (index === undefined || index.definitions.size === 0) {
    return { node, uses: [], notes: [] };
  }
  const analysisOffsets = offsets === undefined ? undefined : new WeakMap<ExprNode, number>();
  if (offsets !== undefined && analysisOffsets !== undefined) {
    copyOffsets(node, offsets, analysisOffsets);
  }
  const reserved = new Set<string>();
  namesIn(node, reserved);
  for (const status of index.definitions.values()) {
    if (status.kind === 'pure') namesIn(status.definition.expr, reserved);
  }
  const uses: InlineUse[] = [];
  const notes = new Set<string>();
  const inlinedNodes = new WeakSet<ExprNode>();
  const baseSize = nodeCount(node, MAX_AST_NODES);
  const substituted = substitute(node, {
    index,
    stack: [],
    depth: 0,
    uses,
    notes,
    reserved,
    counter: { value: 0 },
    budget: { remaining: Math.max(0, MAX_AST_NODES - baseSize) },
    offsets: analysisOffsets,
    inlinedNodes,
  });
  return {
    node: substituted,
    uses,
    notes: [...notes],
    ...(analysisOffsets === undefined ? {} : { offsets: analysisOffsets }),
    ...(uses.length === 0 ? {} : { inlinedNodes }),
  };
}
