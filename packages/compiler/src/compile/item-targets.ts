import type { ExprNode, RuleKind } from '@azx-pbc/axiom-runtime';
import { ruleTargets } from '@azx-pbc/axiom-runtime';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';
import type { CompiledRuleEntry } from './rules.js';

/**
 * The self-reference refusal a writer, `required` or `enabled` rule receives,
 * `spec/semantics/rules-v1.md` `RULES-5.1.3`.
 *
 * A writer that reads the member it writes has no first value, a `required` rule satisfied
 * exactly when its target is present can never fail, and an `enabled` rule reading its target
 * self-locks the control. One code covers all three, and the detail states which repair the
 * kind needs. A `validate` rule is exempt: reading the value it judges is its function.
 *
 * The clause names the read shapes it refuses: the target "directly, through a bare `$it`,
 * `$prev` or `$next`, or through another computed value". A member read on `$prev`/`$next` is
 * the *sibling* row's value, so it names no part of this row and cannot be a read of this
 * row's target. A member written by another writer is followed to the reads that produce it,
 * because a writer that reaches its target through another computed member has the same
 * first-value problem.
 */

/** The binders an item-scoped rule reads its own row through. */
const ROW_BINDERS: ReadonlySet<string> = new Set(['$it', '$prev', '$next']);

/** The rule kinds `RULES-5.1.3` refuses when their read set reaches their own target. */
type SelfReadingKind = 'compute' | 'defaultCompute' | 'required' | 'enabled';

/** The repair the writer and control kinds need, `RULES-5.1.3`. */
const SELF_READ_REPAIR = {
  compute: { verb: 'written', repair: 'derive the value from other fields' },
  defaultCompute: { verb: 'written', repair: 'derive the value from other fields' },
  enabled: {
    verb: 'enabled',
    repair: 'this can self-lock the control, so base the condition on other fields',
  },
} as const satisfies Record<
  Exclude<SelfReadingKind, 'required'>,
  { readonly verb: string; readonly repair: string }
>;

function isSelfReadingKind(kind: RuleKind): kind is SelfReadingKind {
  return (
    kind === 'compute' || kind === 'defaultCompute' || kind === 'required' || kind === 'enabled'
  );
}

/** The row members one item rule's expressions read, with the path that read each. */
interface RowReads {
  /** The paths that read every row member: a bare `$it`, `$prev` or `$next`. */
  readonly wholeRow: readonly string[];
  /** Each direct member the row binders read, with the first path that read it. */
  readonly members: ReadonlyMap<string, string>;
}

/** Reports every path one expression slot reads through the enclosing item row's binders. */
function visitPaths(node: ExprNode, into: (path: string) => void, itemRowInScope = true): void {
  switch (node.kind) {
    case 'path':
      if (itemRowInScope) into(node.path);
      return;
    case 'literal':
      return;
    case 'list':
      for (const item of node.items) visitPaths(item, into, itemRowInScope);
      return;
    case 'comprehension':
      visitPaths(node.source, into, itemRowInScope);
      // A comprehension rebinds `$it`, `$prev` and `$next` to its own elements. Only its
      // source still reads through the enclosing item rule's row.
      if (node.valueExpr !== undefined) visitPaths(node.valueExpr, into, false);
      if (node.predicate !== undefined) visitPaths(node.predicate, into, false);
      return;
    default:
      for (const arg of node.args) visitPaths(arg, into, itemRowInScope);
  }
}

/** Reports every path one expression reads, including those under a comprehension's binders. */
function visitEveryPath(node: ExprNode, into: (path: string) => void): void {
  switch (node.kind) {
    case 'path':
      into(node.path);
      return;
    case 'literal':
      return;
    case 'list':
      for (const item of node.items) visitEveryPath(item, into);
      return;
    case 'comprehension':
      visitEveryPath(node.source, into);
      // A comprehension rebinds `$it`, `$prev` and `$next`, but a path with another head
      // inside its body is still a read of the enclosing slot's declarations.
      if (node.valueExpr !== undefined) visitEveryPath(node.valueExpr, into);
      if (node.predicate !== undefined) visitEveryPath(node.predicate, into);
      return;
    default:
      for (const arg of node.args) visitEveryPath(arg, into);
  }
}

/** One step of a condition's read chain: the path read and the computed rules it followed. */
interface ConditionRead {
  readonly read: string;
  /** The computed rules followed to reach the read, oldest first. */
  readonly trail: readonly string[];
}

/**
 * The first read of `target` reachable from a `required` condition, following the non-item
 * computed fields it names.
 *
 * A condition that reads `f_total`, where `f_total` is computed from `f_target`, still depends
 * on the field it makes required; `RULES-5.1.3` refuses the transitive read, so the chain is
 * followed the same way the item scope follows its computed members.
 */
function conditionReadOf(
  compilation: Compilation,
  entry: CompiledRuleEntry,
  target: string,
  writers: ReadonlyMap<string, CompiledRuleEntry>,
): ConditionRead | undefined {
  const queue: { readonly entry: CompiledRuleEntry; readonly trail: readonly string[] }[] = [
    { entry, trail: [] },
  ];
  const seen = new Set<CompiledRuleEntry>();
  while (queue.length > 0) {
    const hop = queue.shift();
    if (hop === undefined) break;
    if (seen.has(hop.entry)) continue;
    seen.add(hop.entry);
    for (const slot of hop.entry.slots) {
      if (!slot.path.endsWith('.expr')) continue;
      let direct: string | undefined;
      visitEveryPath(slot.node, (path) => {
        if (direct !== undefined) return;
        if (path === target) {
          direct = path;
          return;
        }
        const fieldId = compilation.declaredFieldPaths.get(path)?.fieldId;
        const writer = fieldId === undefined ? undefined : writers.get(fieldId);
        if (writer !== undefined && !seen.has(writer)) {
          queue.push({ entry: writer, trail: [...hop.trail, writer.rule.ruleId] });
        }
      });
      if (direct !== undefined) return { read: direct, trail: hop.trail };
    }
  }
  return undefined;
}

/** The row members an item rule's expression slots read through its own row binders. */
function rowReads(slots: CompiledRuleEntry['slots']): RowReads {
  const wholeRow: string[] = [];
  const members = new Map<string, string>();
  const classify = (path: string): void => {
    const [head, member] = path.split('.');
    if (head === undefined || !ROW_BINDERS.has(head)) return;
    if (member === undefined) {
      wholeRow.push(path);
      return;
    }
    // Only `$it` names this rule's own row. `$prev`/`$next` name the sibling row, so a member
    // read on them is that row's value and never this row's target.
    if (head !== '$it') return;
    if (!members.has(member)) members.set(member, path);
  };
  for (const slot of slots) visitPaths(slot.node, classify);
  return { wholeRow, members };
}

/** The key an `item` writer is found by: the array and the row member it writes. */
function writerKey(arrayFieldId: string, targetFieldId: string): string {
  return `${arrayFieldId}\u0000${targetFieldId}`;
}

/** One step of a read chain: the path read and, where a rule writes it, that rule. */
interface ReadHop {
  readonly path: string;
  readonly member: string;
  /** The chain of rules already followed to reach this read, oldest first. */
  readonly trail: readonly string[];
}

/** The read chain, rendered for the refusal a self-reading rule receives. */
function describeChain(hop: ReadHop, writerId: string, writerPath: string): string {
  const followed =
    hop.trail.length === 0
      ? ''
      : ` through ${hop.trail.map((id) => `rule \`${id}\``).join(', then ')}`;
  return `\`${hop.path}\`${followed}, which rule \`${writerId}\` writes from \`${writerPath}\``;
}

/** Refuses a `required` rule whose condition reads the field it makes required. */
function refuseRequiredSelfRead(
  compilation: Compilation,
  entry: CompiledRuleEntry,
  targetFieldId: string,
  read: string,
): void {
  refuse(
    compilation,
    'CYCLE_DETECTED',
    `$.rules[${String(entry.index)}].expr`,
    `rule \`${entry.rule.ruleId}\` requires \`${targetFieldId}\` under a condition that reads ${read}; a \`required\` rule's \`expr\` is the condition under which the field is required, and the engine decides presence itself, so a condition reading the field can never make it required; write \`true\` for an unconditional requirement, or a condition over sibling fields`,
  );
}

/** Refuses one rule whose read set reaches its own target. */
function refuseSelfRead(
  compilation: Compilation,
  entry: CompiledRuleEntry,
  kind: SelfReadingKind,
  targetFieldId: string,
  read: string,
): void {
  if (kind === 'required') {
    refuseRequiredSelfRead(compilation, entry, targetFieldId, read);
    return;
  }
  const rule = entry.rule;
  const repair = SELF_READ_REPAIR[kind];
  refuse(
    compilation,
    'CYCLE_DETECTED',
    `$.rules[${String(entry.index)}].expr`,
    `rule \`${rule.ruleId}\` reads its ${repair.verb} target \`${targetFieldId}\` through ${read}; a rule that reads what it writes or constrains has no value to start from — ${repair.repair}`,
  );
}

/**
 * Refuses a writer, `required` or `enabled` rule whose transitive read set contains its own
 * target, `RULES-5.1.3`.
 *
 * Reads are followed through the other computed fields: one rule's target is another's read,
 * so a cycle can be two rules long or longer, and naming the chain tells an author which
 * declaration to change.
 */
export function crossCheckItemTargets(
  compilation: Compilation,
  entries: readonly CompiledRuleEntry[],
): void {
  // A `required` rule's `expr` is the condition under which the field is required, at every
  // scope: the engine decides presence itself (`eval/state/field-state.ts`). A condition that
  // reads its own target therefore never makes the field required, and `true` is the spelling
  // of an unconditional requirement. An `enabled` rule that reads its target is the self-lock
  // `RULES-2.1.6` names. The item scope is handled below through its row binders; here the
  // read chain follows the document's non-item computed fields.
  const fieldWriters = new Map<string, CompiledRuleEntry>();
  for (const entry of entries) {
    const rule = entry.rule;
    if (rule.scope === 'item') continue;
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    if (rule.fieldId === undefined) continue;
    fieldWriters.set(rule.fieldId, entry);
  }
  for (const entry of entries) {
    const rule = entry.rule;
    if (rule.kind !== 'required' && rule.kind !== 'enabled') continue;
    if (rule.scope === 'item') continue;
    for (const target of ruleTargets(rule)) {
      const chain = conditionReadOf(compilation, entry, target, fieldWriters);
      if (chain === undefined) continue;
      const followed =
        chain.trail.length === 0
          ? ''
          : ` through ${chain.trail.map((id) => `rule \`${id}\``).join(', then ')}`;
      if (rule.kind === 'required') {
        refuseRequiredSelfRead(compilation, entry, target, `\`${chain.read}\`${followed}`);
        continue;
      }
      refuseSelfRead(compilation, entry, 'enabled', target, `\`${chain.read}\`${followed}`);
    }
  }

  // Only a computed member has a writer to follow: a `required`, `enabled` or `validate`
  // member is supplied rather than produced, so a read of it ends the chain.
  const writers = new Map<string, CompiledRuleEntry>();
  for (const entry of entries) {
    const rule = entry.rule;
    if (rule.scope !== 'item') continue;
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    if (rule.fieldId === undefined || rule.targetFieldId === undefined) continue;
    writers.set(writerKey(rule.fieldId, rule.targetFieldId), entry);
  }

  for (const entry of entries) {
    const rule = entry.rule;
    if (rule.scope !== 'item' || rule.fieldId === undefined) continue;
    if (!isSelfReadingKind(rule.kind) || rule.targetFieldId === undefined) continue;
    const target = rule.targetFieldId;
    const own = rowReads(entry.slots);
    const direct = own.members.get(target);
    if (direct !== undefined) {
      refuseSelfRead(compilation, entry, rule.kind, target, `\`${direct}\``);
      continue;
    }
    if (own.wholeRow[0] !== undefined) {
      refuseSelfRead(compilation, entry, rule.kind, target, `\`${own.wholeRow[0]}\``);
      continue;
    }
    // Follow computed members breadth first, so the chain named is the shortest one that
    // reaches the target and a member is followed once.
    const queue: ReadHop[] = [...own.members].map(([member, path]) => ({
      path,
      member,
      trail: [],
    }));
    const seen = new Set<string>();
    let refused = false;
    while (queue.length > 0 && !refused) {
      const hop = queue.shift();
      if (hop === undefined) break;
      if (seen.has(hop.member)) continue;
      seen.add(hop.member);
      const writer = writers.get(writerKey(rule.fieldId, hop.member));
      if (writer === undefined) continue;
      const produced = rowReads(writer.slots);
      const writerReadsTarget = produced.members.get(target) ?? produced.wholeRow[0];
      if (writerReadsTarget !== undefined) {
        refuseSelfRead(
          compilation,
          entry,
          rule.kind,
          target,
          describeChain(hop, writer.rule.ruleId, writerReadsTarget),
        );
        refused = true;
        break;
      }
      for (const [member, path] of produced.members) {
        if (seen.has(member)) continue;
        queue.push({ path, member, trail: [...hop.trail, writer.rule.ruleId] });
      }
    }
  }
}
