import { compareCodePoints } from '../expr/strings.js';
import type { CompiledField, CompiledRule, FieldRef, RuleKind, RuleScope } from '../model/types.js';
import type { CompiledSchema } from '../model/schema.js';
import { freezeTree } from '../eval/seal.js';
import { freezeArtifact } from './freeze.js';
import { ruleContextReads, ruleOkTargets, ruleReads } from './read-walk.js';

/**
 * The derived dependency graph of a compiled artifact.
 *
 * A report states the fields a rule read, the compiler refuses a computed cycle before it can
 * reach a device, and a reactive engine needs the recalculation order. This module is the second
 * half of that answer: the read walk says what one rule reads, and the inspection turns those
 * reads into an order, or states why no order exists.
 */

/** One rule's derived dependencies, in schema declaration order. */
export interface RuleDependency {
  readonly ruleId: string;
  readonly kind: RuleKind;
  readonly scope: RuleScope;
  readonly fieldId?: string;
  /** The targets a multi-target `visible` or `enabled` rule decides. */
  readonly fieldIds?: readonly string[];
  /** Every declared field the rule reads. */
  readonly reads: readonly FieldRef[];
  /** Every declared context root the rule reads, which the session closure keys on. */
  readonly contextReads: readonly string[];
  /** The rules a gate names. */
  readonly dependsOnRules: readonly string[];
}

/** One computed field's place in the recalculation order. */
export interface ComputedDependency {
  readonly fieldId: string;
  readonly ruleId: string;
  readonly scope: RuleScope;
  /** The computed fields this rule reads, which must be recalculated first. */
  readonly readsComputed: readonly string[];
}

/** The derived dependency graph a reactive engine and an auditor both read. */
export interface DependencyReport {
  readonly rules: readonly RuleDependency[];
  readonly computed: readonly ComputedDependency[];
}

/** A dependency the artifact cannot satisfy, which the compiler refuses. */
export interface DependencyProblem {
  readonly code: 'CYCLE_DETECTED' | 'DUPLICATE_WRITER';
  readonly fieldId: string;
  readonly ruleIds: readonly string[];
}

/** The inspection's verdict: a usable graph, or the reasons this artifact has none. */
export type DependencyInspection =
  | { readonly ok: true; readonly report: DependencyReport }
  | { readonly ok: false; readonly problems: readonly DependencyProblem[] };

/** How an inspection orders a writer that reads the field it writes. */
export interface DependencyInspectionOptions {
  /**
   * `'cycle'` is the default and refuses a self-read: a reactive engine cannot place a writer
   * after itself, so an artifact it would loop on has no recalculation order.
   *
   * `'base-value'` places the writer as if that read were the submission's own value, which
   * is what a one-shot evaluation delivers: the writer produces its result once, and a read
   * made while it runs sees the value already submitted. Only a cycle between two different
   * fields still has no order under this reading.
   */
  readonly selfReads?: 'cycle' | 'base-value' | undefined;
}

/**
 * The container writers that already own a member another rule writes.
 *
 * A writer owns the value of the declaration it names, and a container's value carries its
 * members, so a writer of a container and a writer of one of its members are two writers of
 * one value: the container's value would carry a member the member writer decides. The
 * compiler refuses the authored document; this refuses an artifact it did not emit, so a
 * hand-built artifact has no order that would let one silently win.
 */
function containerOverlaps(
  writers: ReadonlyMap<string, readonly string[]>,
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[],
): readonly DependencyProblem[] {
  const overlaps: {
    readonly container: string;
    readonly containerRuleIds: readonly string[];
    readonly memberRuleIds: readonly string[];
  }[] = [];
  const visit = (
    declarations: readonly CompiledField[],
    container: { readonly fieldId: string; readonly ruleIds: readonly string[] } | undefined,
  ): void => {
    for (const field of declarations) {
      const ruleIds = writers.get(field.fieldId);
      if (ruleIds !== undefined && container !== undefined) {
        overlaps.push({
          container: container.fieldId,
          containerRuleIds: container.ruleIds,
          memberRuleIds: ruleIds,
        });
      }
      visit(
        field.fields ?? [],
        ruleIds === undefined ? container : { fieldId: field.fieldId, ruleIds },
      );
    }
  };
  visit(fields, undefined);
  // The two writers are named in declaration order, so the pair is ordered by the rule list:
  // the compiler names the rule an author declared second.
  const order = (ruleId: string): number => rules.findIndex((rule) => rule.ruleId === ruleId);
  return overlaps.map(({ container, containerRuleIds, memberRuleIds }) => ({
    code: 'DUPLICATE_WRITER',
    fieldId: container,
    ruleIds: [...containerRuleIds, ...memberRuleIds].sort(
      (left, right) => order(left) - order(right),
    ),
  }));
}

/**
 * The field a writer owns, which is the node its place in the recalculation order is keyed
 * by. A field-scope writer owns the field it names; an item-scope writer owns the row member
 * `targetFieldId` in every row of its array, so two writers of two members of one array are
 * two writers rather than a duplicate.
 */
function writerFieldId(rule: CompiledRule): string | undefined {
  if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') return undefined;
  if (rule.fieldId === undefined) return undefined;
  if (rule.scope !== 'item') return rule.fieldId;
  return rule.targetFieldId ?? rule.fieldId;
}

/**
 * The inspection of one artifact, per self-read reading.
 *
 * Deriving the reads and the computed order is input-independent, and `explain()` and the
 * evaluator ask for it on every call, so one artifact is inspected once. The artifact is
 * frozen before the first derivation and the report with it: a cache keyed by object
 * identity is sound only while the object cannot change under it.
 */
interface InspectionCache {
  cycle?: DependencyInspection;
  baseValue?: DependencyInspection;
}

const INSPECTIONS: WeakMap<CompiledSchema, InspectionCache> = new WeakMap();

/**
 * Derives every rule's reads and rule dependencies, and orders the computed fields so a
 * writer is recalculated after everything it reads.
 *
 * An artifact whose computed fields form a cycle, or whose field has two writers, has no
 * recalculation order at all, so the inspection refuses it rather than choosing one: a
 * reactive engine built on an arbitrary order would report a value that depends on where
 * it started.
 */
export function inspectDeps(
  compiled: CompiledSchema,
  options: DependencyInspectionOptions = {},
): DependencyInspection {
  const baseValue = options.selfReads === 'base-value';
  const cache = INSPECTIONS.get(compiled);
  const cached = cache?.[baseValue ? 'baseValue' : 'cycle'];
  if (cached !== undefined) return cached;

  freezeArtifact(compiled);

  const rules = compiled.rules ?? [];
  const ruleById = new Map(rules.map((rule) => [rule.ruleId, rule]));
  const ruleReports: RuleDependency[] = [];
  const writers = new Map<string, string[]>();
  const computedReads = new Map<string, readonly string[]>();
  const computedRuleIds = new Map<string, string>();
  const problems: DependencyProblem[] = [];

  for (const rule of rules) {
    const reads = ruleReads(compiled, rule).map((ref): FieldRef => ({ fieldId: ref.fieldId }));
    const contextReads = ruleContextReads(compiled, rule);
    const uniqueReads: FieldRef[] = [];
    const seenReads = new Set<string>();
    for (const ref of reads) {
      if (seenReads.has(ref.fieldId)) continue;
      seenReads.add(ref.fieldId);
      uniqueReads.push(ref);
    }
    const dependsOnRules = ruleOkTargets(rule);
    ruleReports.push({
      ruleId: rule.ruleId,
      kind: rule.kind,
      scope: rule.scope,
      ...(rule.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
      ...(rule.fieldIds === undefined ? {} : { fieldIds: rule.fieldIds }),
      reads: uniqueReads,
      contextReads,
      dependsOnRules,
    });
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    const computedFieldId = writerFieldId(rule);
    if (computedFieldId === undefined) continue;
    const existing = writers.get(computedFieldId);
    if (existing === undefined) writers.set(computedFieldId, [rule.ruleId]);
    else existing.push(rule.ruleId);
    computedRuleIds.set(computedFieldId, rule.ruleId);
    computedReads.set(computedFieldId, [...seenReads]);
  }

  for (const [fieldId, ruleIds] of writers) {
    if (ruleIds.length > 1) problems.push({ code: 'DUPLICATE_WRITER', fieldId, ruleIds });
  }
  problems.push(...containerOverlaps(writers, compiled.fields, rules));
  if (problems.length > 0) {
    return remember(compiled, baseValue, freezeTree({ ok: false, problems }));
  }

  const order = computedOrder(computedRuleIds, computedReads, baseValue);
  if (order.cycle.length > 0) {
    return remember(
      compiled,
      baseValue,
      freezeTree({
        ok: false,
        problems: [
          {
            code: 'CYCLE_DETECTED',
            fieldId: order.cycle[0] ?? '',
            ruleIds: order.cycle.map((fieldId) => computedRuleIds.get(fieldId) ?? fieldId),
          },
        ],
      }),
    );
  }

  return remember(
    compiled,
    baseValue,
    freezeTree({
      ok: true,
      report: {
        rules: ruleReports,
        computed: order.order.map(
          (fieldId): ComputedDependency => ({
            fieldId,
            ruleId: computedRuleIds.get(fieldId) ?? fieldId,
            scope: ruleById.get(computedRuleIds.get(fieldId) ?? '')?.scope ?? 'field',
            readsComputed: (computedReads.get(fieldId) ?? []).filter(
              (read) => read !== fieldId && computedRuleIds.has(read),
            ),
          }),
        ),
      },
    }),
  );
}

/** Caches one inspection under the reading that produced it and returns it. */
function remember(
  compiled: CompiledSchema,
  baseValue: boolean,
  inspection: DependencyInspection,
): DependencyInspection {
  const cache = INSPECTIONS.get(compiled) ?? {};
  if (baseValue) cache.baseValue = inspection;
  else cache.cycle = inspection;
  INSPECTIONS.set(compiled, cache);
  return inspection;
}

/**
 * Kahn's algorithm over the computed fields, always taking the code-point-smallest
 * available field next so one artifact has one order on every target. A field still
 * carrying an unmet dependency when nothing is left to place is part of a cycle.
 *
 * The ready set is a binary heap, so a field is placed once and each dependency edge is
 * relaxed once: the walk is O(V + E) edges with a log-factor for the deterministic pick,
 * not the quadratic rescan of every field per placement the first version performed.
 *
 * A computed field reading its own field is a dependency on itself and has no placement
 * unless the caller reads `'base-value'`, where that read is the submitted value rather than
 * the writer's result. An item writer's target is the row member, not the array it iterates,
 * so a read of that member is the same self-dependency and follows the same option.
 */
function computedOrder(
  ruleIds: ReadonlyMap<string, string>,
  reads: ReadonlyMap<string, readonly string[]>,
  selfReadsAsBaseValue: boolean,
): { readonly order: readonly string[]; readonly cycle: readonly string[] } {
  const fields = [...ruleIds.keys()].sort(compareCodePoints);
  /** Each writer's unmet dependencies. */
  const waiting = new Map<string, number>();
  /** Each dependency's dependents, so placing it relaxes only the edges it owns. */
  const dependents = new Map<string, string[]>();
  for (const fieldId of fields) {
    let count = 0;
    for (const read of reads.get(fieldId) ?? []) {
      if (!ruleIds.has(read)) continue;
      if (read === fieldId && selfReadsAsBaseValue) continue;
      count += 1;
      const list = dependents.get(read);
      if (list === undefined) dependents.set(read, [fieldId]);
      else list.push(fieldId);
    }
    waiting.set(fieldId, count);
  }

  const ready: string[] = [];
  for (const fieldId of fields) {
    if (waiting.get(fieldId) === 0) heapPush(ready, fieldId);
  }
  const order: string[] = [];
  while (ready.length > 0) {
    const next = heapPop(ready);
    if (next === undefined) break;
    order.push(next);
    for (const dependent of dependents.get(next) ?? []) {
      const remaining = (waiting.get(dependent) ?? 0) - 1;
      waiting.set(dependent, remaining);
      if (remaining === 0) heapPush(ready, dependent);
    }
  }
  if (order.length === fields.length) return { order, cycle: [] };
  const placed = new Set(order);
  return {
    order,
    cycle: fields.filter((fieldId) => !placed.has(fieldId)).sort(compareCodePoints),
  };
}

/** Pushes one identifier onto a code-point-ordered minimum heap. */
function heapPush(heap: string[], value: string): void {
  let index = heap.length;
  heap.push(value);
  while (index > 0) {
    const parent = (index - 1) >> 1;
    const parentValue = heap[parent];
    if (parentValue === undefined || compareCodePoints(parentValue, value) <= 0) break;
    heap[index] = parentValue;
    index = parent;
  }
  heap[index] = value;
}

/** Pops the code-point-smallest identifier, sifting the last entry down into place. */
function heapPop(heap: string[]): string | undefined {
  const [first] = heap;
  const last = heap.pop();
  if (first === undefined || last === undefined || heap.length === 0) return first;
  let index = 0;
  for (;;) {
    const left = index * 2 + 1;
    const right = left + 1;
    let smallest = index;
    let smallestValue = last;
    const leftValue = heap[left];
    if (leftValue !== undefined && compareCodePoints(leftValue, smallestValue) < 0) {
      smallest = left;
      smallestValue = leftValue;
    }
    const rightValue = heap[right];
    if (rightValue !== undefined && compareCodePoints(rightValue, smallestValue) < 0) {
      smallest = right;
      smallestValue = rightValue;
    }
    if (smallest === index) break;
    heap[index] = smallestValue;
    index = smallest;
  }
  heap[index] = last;
  return first;
}
