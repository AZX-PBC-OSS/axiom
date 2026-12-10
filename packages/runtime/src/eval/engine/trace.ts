import { compareCodePoints } from '../../expr/strings.js';
import { inspectDeps } from '../../graph/index.js';
import type { RuleDependency } from '../../graph/index.js';
import type { CompiledSchema } from '../../model/schema.js';
import type {
  Diagnostic,
  EvaluationReport,
  FieldRef,
  LookupProvenance,
} from '../../model/types.js';
import type { RuleExplanation } from '../report/assemble.js';
import type { RuleContribution } from '../report/assemble.js';
import type { SessionRefusal } from './ops.js';
import type { FormFieldState } from '../state/field-state.js';
import { fieldKey } from '../access/projection.js';
import { freezeTree } from '../seal.js';
import { closureOf, NO_CHANGES } from './deps.js';
import type { EngineGraph } from './deps.js';
import type { EnginePatch } from './patches.js';
import { isBindingVisible, rowStateOf } from './snapshot.js';

/**
 * The counted facts one committed pass records, `[ENGINE-7.1.1]`.
 *
 * Counts are the contract: no duration or clock reading is normative. This is the seam that
 * makes "only the closure was evaluated" falsifiable — a private counter would let a pass claim
 * isolation it did not have.
 */
export interface LastPass {
  /** How many times each rule was evaluated in this pass, keyed by rule id. */
  readonly ruleEvaluations: Readonly<Record<string, number>>;
  /** The record fields the evaluated rules considered, in first-read order. */
  readonly consideredReads: readonly FieldRef[];
  /** The declared context roots the evaluated rules can read, in code-point order. */
  readonly consideredContextReads: readonly string[];
  readonly patches: readonly EnginePatch[];
  /** The binding keys whose derived facts changed in this pass. */
  readonly notified: readonly string[];
  /** The queued operations this pass refused or dropped before commit. */
  readonly dropped: readonly SessionRefusal[];
  readonly accessVersion: number;
}

/** The trace of a session that has not run a pass yet. */
export const EMPTY_PASS: LastPass = freezeTree({
  ruleEvaluations: {},
  consideredReads: [],
  consideredContextReads: [],
  patches: [],
  notified: [],
  dropped: [],
  accessVersion: 0,
});

/** The audit trail behind one binding's result, `[ENGINE-7.1.3]`. */
export interface EngineFieldExplanation {
  readonly fieldId: string;
  readonly bindingKey: string;
  readonly reportHash: string;
  readonly behaviorHash: string;
  /** The rules that decide the field, with the reads and lookups each resolved. */
  readonly rules: readonly RuleExplanation[];
  /** Every field those rules read, which is what a change to this field can reach. */
  readonly reads: readonly FieldRef[];
  readonly contextReads: readonly string[];
  readonly dependsOnRules: readonly string[];
  readonly lookups: readonly LookupProvenance[];
  readonly diagnostics: readonly Diagnostic[];
  /** The observable facts behind the binding, reported without a value it may not read. */
  readonly witness: {
    readonly visible: boolean;
    readonly enabled: boolean;
    readonly required: boolean;
    readonly fillable: boolean;
    readonly access: FormFieldState['access'];
  };
}

/** The rules that read or decide one field, in `ruleId` order. */
export function rulesFor(graph: EngineGraph, fieldId: string): readonly string[] {
  const ids = new Set<string>();
  for (const rule of graph.readers.get(fieldId) ?? []) ids.add(rule.ruleId);
  for (const rule of graph.deciders.get(fieldId) ?? []) ids.add(rule.ruleId);
  for (const rule of graph.writers.get(fieldId) ?? []) ids.add(rule.ruleId);
  return [...ids].sort(compareCodePoints);
}

/** The audit trail of one binding, folded from the contributions the session retained. */
export function explainFieldOf(
  graph: EngineGraph,
  contributions: ReadonlyMap<string, RuleContribution>,
  report: EvaluationReport,
  field: FormFieldState,
  rowKey: string | number | undefined,
): EngineFieldExplanation {
  const ids = rulesFor(graph, field.fieldId);
  const rules: RuleExplanation[] = [];
  for (const ruleId of ids) {
    const contribution = contributions.get(ruleId);
    const deps = graph.depsById.get(ruleId);
    if (contribution === undefined || deps === undefined) continue;
    const { results } = contribution.evaluation;
    const [first] = results;
    if (first === undefined) continue;
    // The result this binding's explanation is about: the row's own when a row was named,
    // otherwise a field-scoped rule's row-less result. Strict equality keeps `1` and `'1'` apart,
    // exactly as the record does. An item rule has no field-wide result to select, even where
    // `[ACCESS-1.3.4]` collapses its per-row keys to `undefined`: choosing one of those results
    // would borrow an arbitrary row's status, override and evidence. A requested row no result
    // names likewise states `UNKNOWN`, never another row's answer.
    const rule = deps.rule;
    const selected =
      rowKey === undefined && rule.scope === 'item'
        ? undefined
        : results.find((result) => result.rowKey === rowKey);
    const evaluation = contribution.evaluation;
    const overridden = selected !== undefined && evaluation.overridden?.has(selected) === true;
    const preOverrideDefault =
      selected === undefined ? undefined : evaluation.preOverrideDefaults?.get(selected);
    rules.push({
      ruleId,
      ruleHash: first.ruleHash,
      kind: first.kind,
      scope: first.scope,
      status: selected?.status ?? 'UNKNOWN',
      ...(rule.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
      ...(rule.targetFieldId === undefined ? {} : { targetFieldId: rule.targetFieldId }),
      ...(rule.overrideFieldId === undefined ? {} : { overrideFieldId: rule.overrideFieldId }),
      ...(rowKey === undefined ? {} : { rowKey }),
      ...(overridden ? { overridden: true as const } : {}),
      ...(preOverrideDefault === undefined ? {} : { preOverrideDefault }),
      reads: deps.watchedFields.map((fieldId) => ({ fieldId })),
      dependsOnRules: deps.dependency.dependsOnRules,
      lookups: contribution.lookups,
      diagnostics: contribution.diagnostics,
    });
  }
  const reads = new Map<string, FieldRef>();
  const contextReads = new Set<string>();
  const dependsOnRules = new Set<string>();
  for (const ruleId of ids) {
    const deps = graph.depsById.get(ruleId);
    if (deps === undefined) continue;
    for (const fieldId of deps.watchedFields) reads.set(fieldId, { fieldId });
    for (const root of deps.watchedContextRoots) contextReads.add(root);
    for (const target of deps.ruleOkTargets) dependsOnRules.add(target);
  }
  const row = rowKey === undefined ? undefined : rowStateOf(field, rowKey);
  return {
    fieldId: field.fieldId,
    bindingKey: fieldKey(
      rowKey === undefined ? { fieldId: field.fieldId } : { fieldId: field.fieldId, rowKey },
    ),
    reportHash: report.reportHash,
    behaviorHash: report.behaviorHash,
    rules,
    reads: [...reads.values()].sort((left, right) =>
      compareCodePoints(left.fieldId, right.fieldId),
    ),
    contextReads: [...contextReads].sort(compareCodePoints),
    dependsOnRules: [...dependsOnRules].sort(compareCodePoints),
    lookups: rules.flatMap((rule) => rule.lookups),
    diagnostics: rules.flatMap((rule) => rule.diagnostics),
    witness: {
      visible: isBindingVisible(field, row),
      enabled: row?.enabled ?? field.enabled,
      required: row?.required ?? field.required,
      fillable: row?.fillable ?? field.fillable,
      access: row?.access ?? field.access,
    },
  };
}

/** The closure one field's change reaches, `[ENGINE-7.1.3]`. */
export interface EngineFieldDeps {
  readonly fieldId: string;
  /** The rules a change to this field re-evaluates, transitively. */
  readonly rules: readonly string[];
  readonly reads: readonly FieldRef[];
  readonly contextReads: readonly string[];
  readonly dependsOnRules: readonly string[];
  /** The artifact's derived rule dependencies for the rules in this closure. */
  readonly ruleDeps: readonly RuleDependency[];
}

/**
 * The derived closure one field's change reaches, `[ENGINE-3.1.4]`, `[ENGINE-7.1.3]`.
 *
 * The answer is the pass's own closure, so a caller tracing a field sees exactly the rules the
 * next commit would evaluate — context reads, `rule_ok` targets and folded rule kinds
 * included — rather than a second graph that could drift from it.
 */
export function inspectFieldDepsOf(
  compiled: CompiledSchema,
  graph: EngineGraph,
  fieldId: string,
): EngineFieldDeps {
  const closure = closureOf(graph, {
    ...NO_CHANGES,
    fields: new Set([fieldId]),
  });
  const ids = [...closure].sort(compareCodePoints);
  const reads = new Set<string>();
  const contextReads = new Set<string>();
  const dependsOnRules = new Set<string>();
  const ruleDeps: RuleDependency[] = [];
  const inspection = inspectDeps(compiled);
  const byId = inspection.ok
    ? new Map(inspection.report.rules.map((entry) => [entry.ruleId, entry] as const))
    : undefined;
  for (const ruleId of ids) {
    const deps = graph.depsById.get(ruleId);
    if (deps === undefined) continue;
    for (const fieldId of deps.watchedFields) reads.add(fieldId);
    for (const root of deps.watchedContextRoots) contextReads.add(root);
    for (const target of deps.ruleOkTargets) dependsOnRules.add(target);
    const dependency = byId?.get(ruleId);
    if (dependency !== undefined) ruleDeps.push(dependency);
  }
  return {
    fieldId,
    rules: ids,
    reads: [...reads].map((id) => ({ fieldId: id })),
    contextReads: [...contextReads].sort(compareCodePoints),
    dependsOnRules: [...dependsOnRules].sort(compareCodePoints),
    ruleDeps,
  };
}
