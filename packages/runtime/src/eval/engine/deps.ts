import { compareCodePoints } from '../../expr/strings.js';
import { inspectDeps, ruleExpressions, declaredFieldReads } from '../../graph/index.js';
import type { RuleDependency } from '../../graph/index.js';
import { AxiomError } from '../../model/errors.js';
import { toContextRootKey } from '../../model/types.js';
import type { CompiledField, CompiledRule, ExprNode } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { noteClosureRuleScan } from '../state/measurement.js';

/**
 * The dependency closure a reactive pass recalculates, `[ENGINE-3.1.4]`.
 *
 * The static graph is derived once per compiled artifact from the one inspection the runtime
 * already performs — a rule's record reads, its context reads and the rules it names — and is
 * then closed per pass over the edges an expression language hides behind a call: a
 * `rule_ok` target, every block rule of a kind a `no_blocking` query folds, and the `visible`
 * rules an `is_relevant` read consults. No second DAG is stored: the artifact-level index is
 * keyed by artifact identity and the pass-level answer is a set of rule ids.
 */

/** One rule's static place in the reactive graph. */
interface EngineRuleDeps {
  readonly rule: CompiledRule;
  readonly dependency: RuleDependency;
  /** The fields whose committed value changes make this rule stale, ancestors included. */
  readonly watchedFields: readonly string[];
  /** The declared context roots whose change makes this rule stale. */
  readonly watchedContextRoots: readonly string[];
  /** The rules this rule names through `rule_ok`, which it folds. */
  readonly ruleOkTargets: readonly string[];
  /** The block rule kinds this rule folds through `no_blocking`. */
  readonly foldedKinds: readonly string[];
  /** Whether this rule asks `is_relevant`, which consults a `visible` rule's answer. */
  readonly consultsVisibility: boolean;
}

/** The artifact-derived graph a session closes over, `[ENGINE-3.1.4]`. */
export interface EngineGraph {
  readonly rules: readonly CompiledRule[];
  readonly ruleById: ReadonlyMap<string, CompiledRule>;
  readonly depsById: ReadonlyMap<string, EngineRuleDeps>;
  /** Rules that read one field, so a value change makes them stale. */
  readonly readers: ReadonlyMap<string, readonly CompiledRule[]>;
  /** Writers that own one field's value. */
  readonly writers: ReadonlyMap<string, readonly CompiledRule[]>;
  /** Rules that decide one field, including a target list no expression reads. */
  readonly deciders: ReadonlyMap<string, readonly CompiledRule[]>;
  /** Rules naming one rule through `rule_ok`, which must re-evaluate when it changes. */
  readonly ruleOkDependents: ReadonlyMap<string, readonly CompiledRule[]>;
  /**
   * The `item`-scoped rules over one array, keyed by the array field they address.
   *
   * An item rule answers once per row, so the array's row membership is an input to every one
   * of them — including a rule whose expression names no row member (`expr: 'true'`, `$i`).
   * That input is not a record read: a value write to one member does not move the row set,
   * and charging the rule for it would re-evaluate every row on every keystroke. The pass
   * states membership changes explicitly (`PassChanges.membership`) and this index is the seed.
   */
  readonly membershipRules: ReadonlyMap<string, readonly CompiledRule[]>;
  /** Rules folding a block rule of one kind through `no_blocking`, keyed by that kind. */
  readonly noBlockingByKind: ReadonlyMap<string, readonly CompiledRule[]>;
  /**
   * Every rule whose expressions ask `is_relevant`, in `rules` order.
   *
   * A changed `visible` rule re-enters all of them, so the edge is stated once per artifact
   * rather than re-discovered by scanning the rule list for every visibility answer the pass
   * reaches.
   */
  readonly visibilityConsulters: readonly CompiledRule[];
  /**
   * Every block rule of one kind, keyed by that kind, in `rules` order.
   *
   * This is the set a `no_blocking(<kind>)` fold reaches: the fold is an edge from the folding
   * rule to each block rule of the named kind, and the kind is a literal, so the artifact can
   * state the destination list once instead of scanning every rule for each folded kind.
   */
  readonly blockRulesByKind: ReadonlyMap<string, readonly CompiledRule[]>;
  readonly contextReaders: ReadonlyMap<string, readonly CompiledRule[]>;
  /** Every `visible` rule, in `ruleId` order, so a visibility change re-enters them all. */
  readonly visibleRules: readonly CompiledRule[];
  /** The container field above each declared field, outermost first. */
  readonly ancestors: ReadonlyMap<string, readonly string[]>;
  /** Every declared field below each field, at any depth. */
  readonly descendants: ReadonlyMap<string, readonly string[]>;
  /**
   * Fields whose option domain is another field's recorded array, `[MODEL-3.1.8]`.
   *
   * Their derived eligibility reads a field no rule expression names, so the pass cannot see the
   * edge in the rule closure: a change to the source must not let the reader's entry be reused
   * as "untouched".
   */
  readonly optionSourceReaders: ReadonlySet<string>;
  /** The one source field a `field` option domain reads, for each reader. */
  readonly optionSources: ReadonlyMap<string, string>;
  /**
   * Fields whose own declared expressions read other fields, keyed by the field carrying them.
   *
   * A `rowsFrom` count, an option's availability condition and its reason arguments are read by
   * no rule, so the rule closure cannot see the edge: a change to a field or context root one of
   * them names must re-derive the declaring field's entry rather than reuse an answer that moved.
   */
  readonly fieldExpressionReads: ReturnType<typeof declaredFieldReads>;
}

/** Fields naming another field's array as their option domain, at any depth. */
function optionSourcesOf(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const field of members) {
      if (field.optionSource?.kind === 'field') {
        sources.set(field.fieldId, field.optionSource.fieldId);
      }
      visit(field.fields ?? []);
    }
  };
  visit(fields);
  return sources;
}

const GRAPHS: WeakMap<CompiledSchema, EngineGraph> = new WeakMap();

/** Pushes a rule onto a map of lists, keeping issue order. */
function add<T>(index: Map<string, T[]>, key: string, value: T): void {
  const list = index.get(key);
  if (list === undefined) index.set(key, [value]);
  else list.push(value);
}

/** The context-root path without its optional `context.` prefix, so a root has one spelling. */
function rootPath(path: string): string {
  return toContextRootKey(path);
}

/** Reverses a rule-id list index, so a changed rule finds the rules that fold it. */
function invert(
  rules: readonly CompiledRule[],
  targetsOf: (rule: CompiledRule) => readonly string[],
): ReadonlyMap<string, readonly CompiledRule[]> {
  const inverted = new Map<string, CompiledRule[]>();
  for (const rule of rules) {
    for (const target of targetsOf(rule)) add(inverted, target, rule);
  }
  return inverted;
}

/** Every `no_blocking(<literal>)` kind one rule's expressions fold. */
function foldedKinds(rule: CompiledRule): readonly string[] {
  const kinds = new Set<string>();
  const visit = (node: ExprNode): void => {
    switch (node.kind) {
      case 'literal':
      case 'path':
        return;
      case 'list':
        for (const item of node.items) visit(item);
        return;
      case 'comprehension':
        visit(node.source);
        if (node.valueExpr !== undefined) visit(node.valueExpr);
        if (node.predicate !== undefined) visit(node.predicate);
        return;
      case 'call': {
        if (node.op === 'no_blocking') {
          const [target] = node.args;
          if (target?.kind === 'literal' && typeof target.value === 'string') {
            kinds.add(target.value);
          }
        }
        for (const arg of node.args) visit(arg);
        return;
      }
      default:
        for (const arg of node.args) visit(arg);
    }
  };
  for (const node of ruleExpressions(rule)) visit(node);
  return [...kinds];
}

/** Whether one rule's expressions ask `is_relevant`, which consults a `visible` rule. */
function consultsVisibility(rule: CompiledRule): boolean {
  let found = false;
  const visit = (node: ExprNode): void => {
    if (found) return;
    switch (node.kind) {
      case 'literal':
      case 'path':
        return;
      case 'list':
        for (const item of node.items) visit(item);
        return;
      case 'comprehension':
        visit(node.source);
        if (node.valueExpr !== undefined) visit(node.valueExpr);
        if (node.predicate !== undefined) visit(node.predicate);
        return;
      case 'call':
        if (node.op === 'is_relevant') found = true;
        for (const arg of node.args) visit(arg);
        return;
      default:
        for (const arg of node.args) visit(arg);
    }
  };
  for (const node of ruleExpressions(rule)) visit(node);
  return found;
}

/** The declared fields one field's value contains, and the containers above it. */
function fieldTree(fields: readonly CompiledField[]): {
  ancestors: Map<string, string[]>;
  descendants: Map<string, string[]>;
} {
  const ancestors = new Map<string, string[]>();
  const descendants = new Map<string, string[]>();
  const visit = (members: readonly CompiledField[], above: readonly string[]): void => {
    for (const field of members) {
      ancestors.set(field.fieldId, [...above]);
      const below: string[] = [];
      const collect = (children: readonly CompiledField[]): void => {
        for (const child of children) {
          below.push(child.fieldId);
          collect(child.fields ?? []);
        }
      };
      collect(field.fields ?? []);
      descendants.set(field.fieldId, below);
      visit(field.fields ?? [], [...above, field.fieldId]);
    }
  };
  visit(fields, []);
  return { ancestors, descendants };
}

/** The field a writer owns, which is the node its place in the closure is keyed by. */
function writtenFieldOf(rule: CompiledRule): string | undefined {
  if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') return undefined;
  if (rule.fieldId === undefined) return undefined;
  return rule.scope === 'item' ? (rule.targetFieldId ?? rule.fieldId) : rule.fieldId;
}

/** The fields a rule decides: its target list, or the field it names. */
function decidedFieldsOf(rule: CompiledRule): readonly string[] {
  const written = writtenFieldOf(rule);
  if (written !== undefined) return [written];
  if (rule.fieldIds !== undefined) return rule.fieldIds;
  return rule.fieldId === undefined ? [] : [rule.fieldId];
}

/**
 * Derives the reactive graph of one compiled artifact, `[ENGINE-3.1.4]`.
 *
 * The graph is keyed by artifact identity, which is sound because a compiled artifact is frozen
 * before its first derivation (the inspection that feeds it freezes it), so a session that
 * opens later reads the same edges and two sessions over one artifact share them.
 */
export function engineGraph(compiled: CompiledSchema): EngineGraph {
  const cached = GRAPHS.get(compiled);
  if (cached !== undefined) return cached;
  const inspection = inspectDeps(compiled);
  if (!inspection.ok) {
    // An artifact whose computed fields form a cycle, or whose field has two writers, has no
    // recalculation order: a session over it cannot answer a write, and answering from the
    // state its opening pass produced would report a value no evaluation of the new record
    // states. It is refused at the boundary rather than run with an empty closure.
    throw new AxiomError(
      'ENGINE_ERROR',
      `the artifact has no recalculation order: ${inspection.problems
        .map(
          (problem) => `${problem.code} at ${problem.fieldId} from ${problem.ruleIds.join(', ')}`,
        )
        .join('; ')}`,
      '$.rules',
    );
  }
  const rules = compiled.rules ?? [];
  const ruleById = new Map(rules.map((rule) => [rule.ruleId, rule]));
  const { ancestors, descendants } = fieldTree(compiled.fields);
  const readers = new Map<string, CompiledRule[]>();
  const writers = new Map<string, CompiledRule[]>();
  const deciders = new Map<string, CompiledRule[]>();
  const membershipRules = new Map<string, CompiledRule[]>();
  const contextReaders = new Map<string, CompiledRule[]>();
  const depsById = new Map<string, EngineRuleDeps>();
  const optionSources = optionSourcesOf(compiled.fields);
  const dependencyById = new Map(
    inspection.report.rules.map((entry) => [entry.ruleId, entry] as const),
  );
  for (const rule of rules) {
    const dependency = dependencyById.get(rule.ruleId);
    if (dependency === undefined) continue;
    // A computed default reads its override field, which is not one of its expression slots:
    // `RULES-2.1.8` decides whether the default applies by reading it, so a change to that
    // field makes the writer stale even though the report's `fields` list does not name it.
    const override =
      rule.kind === 'defaultCompute' && rule.overrideFieldId !== undefined
        ? [rule.overrideFieldId]
        : [];
    const watchedFields = [...dependency.reads.map((ref) => ref.fieldId), ...override];
    const deps: EngineRuleDeps = {
      rule,
      dependency,
      watchedFields,
      watchedContextRoots: dependency.contextReads.map(rootPath),
      ruleOkTargets: dependency.dependsOnRules,
      foldedKinds: foldedKinds(rule),
      consultsVisibility: consultsVisibility(rule),
    };
    depsById.set(rule.ruleId, deps);
    for (const fieldId of watchedFields) add(readers, fieldId, rule);
    for (const fieldId of decidedFieldsOf(rule)) add(deciders, fieldId, rule);
    // Every item rule over one array, whatever its expression reads: its answer is one per
    // row, so the row set itself is a dependency of the rule.
    if (rule.scope === 'item' && rule.fieldId !== undefined) {
      add(membershipRules, rule.fieldId, rule);
    }
    const written = writtenFieldOf(rule);
    if (written !== undefined) add(writers, written, rule);
    for (const root of dependency.contextReads) add(contextReaders, rootPath(root), rule);
  }
  const graph: EngineGraph = {
    rules,
    ruleById,
    depsById,
    readers,
    writers,
    deciders,
    membershipRules,
    ruleOkDependents: invert(rules, (rule) => depsById.get(rule.ruleId)?.ruleOkTargets ?? []),
    noBlockingByKind: invert(rules, (rule) => depsById.get(rule.ruleId)?.foldedKinds ?? []),
    visibilityConsulters: rules.filter(
      (rule) => depsById.get(rule.ruleId)?.consultsVisibility === true,
    ),
    blockRulesByKind: invert(rules, (rule) =>
      (rule.severity ?? 'block') === 'block' ? [rule.kind] : [],
    ),
    contextReaders,
    visibleRules: rules
      .filter((rule) => rule.kind === 'visible')
      .sort((left, right) => compareCodePoints(left.ruleId, right.ruleId)),
    ancestors,
    descendants,
    optionSourceReaders: new Set(optionSources.keys()),
    optionSources,
    fieldExpressionReads: declaredFieldReads(compiled),
  };
  GRAPHS.set(compiled, graph);
  return graph;
}

/** What one commit changed, as the closure reads it. */
export interface PassChanges {
  /** The fields whose committed value or row membership changed. */
  readonly fields: ReadonlySet<string>;
  /**
   * The arrays whose row set may have changed: a row added, removed, reordered or re-keyed, or
   * the whole list replaced. An item rule's answer is one result per row, so these reach it
   * even when its expression names no row member (`RULES-1.1.10`).
   *
   * This is deliberately separate from `fields`. `fields` also carries the ancestors of a
   * changed member, and seeding item rules from it would re-evaluate every row whenever one
   * member is typed into; membership is stated only by the operations that can move a row.
   */
  readonly membership: ReadonlySet<string>;
  /** The declared context roots whose value changed. */
  readonly contextRoots: ReadonlySet<string>;
  /** Whether the access answer or the environment changed, which invalidates every result. */
  readonly everything: boolean;
}

/** An empty change set: nothing the last pass computed is stale. */
export const NO_CHANGES: PassChanges = {
  fields: new Set(),
  membership: new Set(),
  contextRoots: new Set(),
  everything: false,
};

/** One field and every container above it, whose own value contains the change. */
function withAncestors(graph: EngineGraph, fields: Set<string>, fieldId: string): void {
  fields.add(fieldId);
  for (const ancestor of graph.ancestors.get(fieldId) ?? []) fields.add(ancestor);
}

/**
 * The rules one change reaches, `[ENGINE-3.1.3]`, `[ENGINE-3.1.4]`.
 *
 * The closure is a fixpoint: a re-evaluated writer may change the value another rule reads, a
 * changed rule's `rule_ok` dependents fold it, a rule asking `no_blocking(kind)` folds every
 * block rule of that kind, and a visibility answer reaches every rule that asks `is_relevant`.
 * An access-version or environment-identity change invalidates every retained result.
 */
export function closureOf(graph: EngineGraph, changes: PassChanges): ReadonlySet<string> {
  if (changes.everything) return new Set(graph.rules.map((rule) => rule.ruleId));
  const result = new Set<string>();
  const pending: CompiledRule[] = [];
  const changedFields = new Set(changes.fields);
  const fields = new Set<string>();
  for (const fieldId of changedFields) {
    withAncestors(graph, fields, fieldId);
    // A record container's value *contains* its descendants, so replacing it replaces every
    // value below it: the rules reading those members are stale even though their own field was
    // not the one written.
    for (const descendant of graph.descendants.get(fieldId) ?? []) fields.add(descendant);
  }
  const seed = (fieldId: string): void => {
    for (const rule of graph.readers.get(fieldId) ?? []) pending.push(rule);
    for (const rule of graph.writers.get(fieldId) ?? []) pending.push(rule);
  };
  for (const fieldId of fields) seed(fieldId);
  // A row set that may have moved re-evaluates every item rule over that array, whichever
  // members its expression names. `fields` cannot carry this: it also holds the ancestors of
  // an ordinary member write, and an item rule re-run for every keystroke is the budget this
  // pass exists to keep.
  for (const arrayFieldId of changes.membership) {
    for (const rule of graph.membershipRules.get(arrayFieldId) ?? []) pending.push(rule);
  }
  for (const root of changes.contextRoots) {
    for (const rule of graph.contextReaders.get(root) ?? []) pending.push(rule);
  }
  while (pending.length > 0) {
    const rule = pending.pop();
    if (rule === undefined || result.has(rule.ruleId)) continue;
    result.add(rule.ruleId);
    const deps = graph.depsById.get(rule.ruleId);
    // A writer produces a value another rule may read, so its target is a changed field for
    // the rest of the closure. The target's own ancestors contain it, and its descendants read
    // through it.
    const written = writtenFieldOf(rule);
    if (written !== undefined && !fields.has(written)) {
      withAncestors(graph, fields, written);
      for (const descendant of graph.descendants.get(written) ?? []) seed(descendant);
      seed(written);
    }
    for (const dependent of graph.ruleOkDependents.get(rule.ruleId) ?? []) pending.push(dependent);
    if ((rule.severity ?? 'block') === 'block') {
      for (const dependent of graph.noBlockingByKind.get(rule.kind) ?? []) pending.push(dependent);
    }
    if (rule.kind === 'visible') {
      for (const asking of graph.visibilityConsulters) {
        noteClosureRuleScan();
        pending.push(asking);
      }
    }
    if (deps?.consultsVisibility === true) {
      for (const visible of graph.visibleRules) pending.push(visible);
    }
    for (const folded of deps?.foldedKinds ?? []) {
      for (const candidate of graph.blockRulesByKind.get(folded) ?? []) {
        noteClosureRuleScan();
        pending.push(candidate);
      }
    }
  }
  return result;
}
