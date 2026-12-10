import { canonicalizeRestricted } from '../../canonical/jcs.js';
import { compareCodePoints } from '../../expr/strings.js';
import { ProvenanceLedger } from '../../lookup/pass.js';
import { inspectDeps } from '../../graph/index.js';
import type {
  CompiledRule,
  Diagnostic,
  EvaluationReport,
  FieldRef,
  GateReport,
  LookupProvenance,
  RuleKind,
  RuleResult,
  ScreenReport,
} from '../../model/types.js';
import type { ReportAccessEntry, ReportFacts } from '../../model/types.js';
import { prepareComputed } from '../rule/compute.js';
import { evaluateRuleOnce, evaluateVisibilityRules } from '../rule/execution.js';
import type { EvaluationState, RuleEvaluation } from '../rule/state.js';
import { freezeTree, reportStatus, sealReport } from '../seal.js';
import type { PreOverrideDefaultEvidence } from '../default-evidence.js';

/** A keyed record in code-point order, or `undefined` when it holds nothing. */
function sortedRecord<T>(entries: ReadonlyMap<string, T>): Readonly<Record<string, T>> | undefined {
  if (entries.size === 0) return undefined;
  const sorted: Record<string, T> = {};
  for (const key of [...entries.keys()].sort(compareCodePoints)) {
    const value = entries.get(key);
    if (value !== undefined) sorted[key] = value;
  }
  return sorted;
}

/**
 * The rank of one diagnostic: `(code, ruleId, fieldId, itemId)`, the identifiers its identity is
 * made of. Two diagnostics with a non-zero rank comparison cannot state the same fact, because
 * the canonical text begins with those same members.
 *
 * Ranking by the whole text instead let the *set* of optional members a diagnostic happens to
 * carry dominate its identity: a field-scope `DEFERRED_SERVER_CHECK` carries `fieldId`, which
 * sorts before a record-scope diagnostic's `messageKey`, so it preceded a record-scope
 * diagnostic with the same code and an earlier `ruleId`. Adding an optional member later would
 * reorder diagnostics that did not change. An absent member sorts before every present one
 * because an identifier starts with a letter, so `''` sorts first.
 */
function compareDiagnosticRank(left: Diagnostic, right: Diagnostic): number {
  return (
    compareCodePoints(left.code, right.code) ||
    compareCodePoints(left.ruleId ?? '', right.ruleId ?? '') ||
    compareCodePoints(left.fieldId ?? '', right.fieldId ?? '') ||
    compareCodePoints(left.itemId ?? '', right.itemId ?? '')
  );
}

/**
 * The canonical order: the rank above, with the diagnostic's own canonical text as the final
 * tiebreak.
 *
 * The text is read through `tokenOf` rather than carried on the entry, so a comparison the rank
 * already decides never canonicalises anything. Two diagnostics can share a token only by
 * stating the same code and the same rule, field and item, so a report whose diagnostics all
 * rank distinctly — the ordinary shape, one per rule or per row — pays no canonicalisation at
 * all.
 */
function compareDiagnostics(
  left: Diagnostic,
  right: Diagnostic,
  tokenOf: (diagnostic: Diagnostic) => string,
): number {
  return compareDiagnosticRank(left, right) || compareCodePoints(tokenOf(left), tokenOf(right));
}

/**
 * A canonical token per diagnostic object, computed at most once per assembly.
 *
 * The memo is per assembly rather than per process: a diagnostic is the engine's own value but
 * it is not frozen until the body that carries it is (`freezeTree`), and a token cached across
 * assemblies would outlive the value it describes. Within one assembly the same object can
 * arrive through several contributions when a session replays a cached rule, and then its text
 * is walked once. `WeakMap` keeps the memo from retaining a diagnostic a report dropped.
 */
function diagnosticTokens(): (diagnostic: Diagnostic) => string {
  const tokens = new WeakMap<Diagnostic, string>();
  return (diagnostic) => {
    let token = tokens.get(diagnostic);
    if (token === undefined) {
      token = canonicalizeRestricted(diagnostic);
      tokens.set(diagnostic, token);
    }
    return token;
  };
}

/** The access answer this evaluation resolved, in the report's canonical order. */
function accessProjection(
  state: EvaluationState,
  contributions: readonly RuleContribution[],
): readonly ReportAccessEntry[] {
  return state.accessWindow.reportEntries(contributions.flatMap((entry) => entry.considered));
}

/**
 * One rule's whole contribution to a report: its result, the access entries it considered, the
 * diagnostics it raised and the lookups it resolved.
 *
 * A report is a fold of these, and nothing else. Keeping the record explicit is what lets a
 * stateful session re-evaluate only the rules a change reaches and still state the same report
 * as a caller that evaluated every rule: the cached contributions of the untouched rules are
 * replayed beside the new ones, in the same canonical order.
 */
export interface RuleContribution {
  readonly ruleId: string;
  readonly evaluation: RuleEvaluation;
  readonly considered: readonly FieldRef[];
  readonly diagnostics: readonly Diagnostic[];
  readonly lookups: readonly LookupProvenance[];
}

/** The contribution one rule made to the evaluation in progress. */
function contributionOf(state: EvaluationState, rule: CompiledRule): RuleContribution {
  return {
    ruleId: rule.ruleId,
    evaluation: evaluateRuleOnce(state, rule),
    considered: state.reader.consideredFor(rule.ruleId),
    diagnostics: state.ruleDiagnostics.get(rule.ruleId) ?? [],
    lookups: state.provenance.forRule(rule.ruleId),
  };
}

/**
 * Evaluates the selected rules and returns one contribution per rule that ran.
 *
 * Two `visible` rules may ask `is_relevant` about each other. There is no consistent answer to
 * that pair, so the documented fail-open rule decides one of them; which one must not depend on
 * where the author wrote the declarations (`RULES-2.1.12`). Entering the visible rules first, in
 * `ruleId` code-point order, fixes the answer before any other rule can ask.
 *
 * A rule pulled in by `rule_ok` or `is_relevant` runs under its own identity, so the returned
 * list covers every rule the call actually evaluated, not only the ones it was handed.
 */
export function evaluateContributions(
  state: EvaluationState,
  rules: readonly CompiledRule[],
): readonly RuleContribution[] {
  evaluateVisibilityRules(state, rules);
  for (const rule of rules) evaluateRuleOnce(state, rule);
  return [...state.ruleOutcomes.keys()].map((rule) => contributionOf(state, rule));
}

/**
 * Assembles the canonical report from contributions, and nothing else.
 *
 * Every emitted list is in a canonical order, so a report states the same thing however its
 * contributions were produced or ordered: two documents that differ only in declaration order
 * decide identically and hash identically.
 */
export function assembleBody(
  state: EvaluationState,
  contributions: readonly RuleContribution[],
  unattributedDiagnostics: readonly Diagnostic[] = [],
): ReportFacts {
  const results: RuleResult[] = [];
  const gates = new Map<string, GateReport>();
  const screens = new Map<string, ScreenReport>();
  for (const contribution of contributions) {
    const evaluated = contribution.evaluation;
    // An item rule answers once per row, and a legal record can hold a million of them. A
    // spread here would call `push` with that many arguments and overflow the stack after
    // every rule had already run, turning a legal form into a bare `RangeError` instead of a
    // report. Append one at a time; the array is the only thing that grows.
    for (const result of evaluated.results) results.push(result);
    // Every declared gate and screen is keyed by its rule's `ruleId`. The compiler refuses a
    // document that declares one without designating it, so the section and the root scalar
    // always agree about which entry a caller that names none gets.
    if (evaluated.gate !== undefined) gates.set(evaluated.gate.gateId, evaluated.gate.report);
    if (evaluated.screen !== undefined) {
      screens.set(evaluated.screen.screenId, evaluated.screen.report);
    }
  }
  const keyedGates = sortedRecord(gates);
  const keyedScreens = sortedRecord(screens);
  // A rule's verdict is a fact about the record, not about where its author wrote it: two
  // documents that differ only in declaration order decide identically, so their reports must
  // hash identically. `RULES-1.1.4` already imposes this on a target list, and gate/screen
  // sections are keyed for the same reason.
  results.sort((left, right) => compareCodePoints(left.ruleId, right.ruleId));
  // Diagnostics are raised while rules run, so their insertion order follows production order,
  // and production order is topological: two unrelated declarations may swap it. A diagnostic's
  // identity is what it says, not when it was raised, so the report ranks them by
  // `(code, ruleId, fieldId, itemId)` and falls back to their canonical text only to break a
  // tie. `compareDiagnostics` is the one authority for that order.
  // A diagnostic raised outside any rule has no contribution to ride in, so it is appended from
  // the evaluation's own stream rather than dropped from the report that must carry it.
  const unattributed = [
    ...state.diagnostics.filter((diagnostic) => !state.diagnosticOwners.has(diagnostic)),
    ...unattributedDiagnostics,
  ];
  // A diagnostic's identity is the fact it states, not the rule that happened to record it
  // first: a refused read of a hidden container is one fact, and a session replaying per-rule
  // contributions could otherwise state it once per rule that observed it. The report is a set
  // of facts in canonical order, so the identical ones collapse to the first. Two diagnostics
  // can hold the same token only when their ranks are equal, so the token is read for an
  // adjacent pair only when that happens. Because the order is the rank and then the text, the
  // duplicates are adjacent once ranked, and one pass over the sorted list removes them all.
  const tokenOf = diagnosticTokens();
  const ranked = [...contributions.flatMap((entry) => entry.diagnostics), ...unattributed];
  ranked.sort((left, right) => compareDiagnostics(left, right, tokenOf));
  const orderedDiagnostics: Diagnostic[] = [];
  let previous: Diagnostic | undefined;
  for (const diagnostic of ranked) {
    if (
      previous !== undefined &&
      compareDiagnosticRank(previous, diagnostic) === 0 &&
      tokenOf(previous) === tokenOf(diagnostic)
    ) {
      continue;
    }
    orderedDiagnostics.push(diagnostic);
    previous = diagnostic;
  }
  const ledger = new ProvenanceLedger();
  for (const contribution of contributions) {
    for (const entry of contribution.lookups) ledger.record(entry, undefined);
  }
  // The artifact's designation is the one authority for the primary. Deriving it from the
  // section's key count reported no primary for a schema that declared two gates, and choosing
  // one by declaration order would make a presentation decision out of an accident of authoring.
  const primaryGateId = state.compiled.primaryGateId;
  const primaryScreenId = state.compiled.primaryScreenId;
  const composition = state.compiled.composition;
  const body = {
    schemaId: state.compiled.schemaId,
    schemaVersion: state.compiled.schemaVersion,
    exprVersion: state.compiled.exprVersion,
    behaviorHash: state.prepared.behaviorHash,
    status: reportStatus(results, orderedDiagnostics),
    accessVersion: state.accessWindow.version,
    access: accessProjection(state, contributions),
    rules: results,
    ...(keyedGates === undefined ? {} : { gates: keyedGates }),
    ...(keyedScreens === undefined ? {} : { screens: keyedScreens }),
    ...(primaryGateId === undefined ? {} : { primaryGateId }),
    ...(primaryScreenId === undefined ? {} : { primaryScreenId }),
    ...(composition === undefined ? {} : { composition }),
    diagnostics: orderedDiagnostics,
    lookups: ledger.all(),
  } satisfies ReportFacts;
  // A body is evidence the moment it is stated, so it is frozen like a sealed report. Freezing
  // walks the tree once and allocates nothing; the digest a seal adds is what a keystroke skips.
  return freezeTree(body);
}

/**
 * Assembles the canonical report and seals it once, `[ENGINE-7.1.2]`.
 *
 * A stateless evaluation returns a decision, so it states the digest. A session that derives a
 * form on every keystroke assembles the body instead and seals only when a caller asks for the
 * report, because canonicalising and hashing is the cost of proving a decision, not of
 * describing one.
 */
export function assembleReport(
  state: EvaluationState,
  contributions: readonly RuleContribution[],
  unattributedDiagnostics: readonly Diagnostic[] = [],
): EvaluationReport {
  return sealReport(assembleBody(state, contributions, unattributedDiagnostics));
}

/**
 * Evaluates and assembles one report, once per evaluation.
 *
 * Every writer produces its value before any ordinary rule reads one, in the one order the
 * derived graph states.
 */
export function runBody(state: EvaluationState): ReportFacts {
  const cached = state.body;
  if (cached !== undefined) return cached;
  prepareComputed(state, (rule) => evaluateRuleOnce(state, rule));
  const contributions = evaluateContributions(state, state.compiled.rules ?? []);
  const body = assembleBody(state, contributions);
  // The report carries a copy of this stream, so a diagnostic recorded after the seal would be
  // dropped while `reportStatus` had already folded the stream into the verdict. No path can
  // legitimately record one here — every writer and rule has run above, and the post-report
  // readers only project what the evaluation resolved — so freezing the stream makes a future
  // one fail instead of leaving a report that disagrees with itself.
  Object.freeze(state.diagnostics);
  state.body = body;
  return body;
}

/** Evaluates and assembles one report body, sealed once for a caller that wants the digest. */
export function runReport(state: EvaluationState): EvaluationReport {
  return (state.report ??= sealReport(runBody(state)));
}

/** One rule's audit trail: what it read, what it depended on and where it resolved a lookup. */
export interface RuleExplanation {
  readonly ruleId: string;
  readonly ruleHash: string;
  readonly kind: RuleKind;
  readonly scope: RuleResult['scope'];
  readonly status: RuleResult['status'];
  /** The declared target or array field of the rule, when declared (`RULES-1.1.10`). */
  readonly fieldId?: string;
  /** The row member an item-scoped rule writes or constrains, when declared (`RULES-1.1.11`). */
  readonly targetFieldId?: string;
  /** The companion override field of a `defaultCompute` rule, when declared (`RULES-2.1.8`). */
  readonly overrideFieldId?: string;
  /**
   * Present as `true` when this result came from a `defaultCompute` rule whose companion override
   * was active (`RULES-2.1.8`). Absent on sealed `RuleResult` to preserve `reportHash` stability.
   */
  readonly overridden?: true;
  /**
   * What this rule's `defaultCompute` would have produced before its companion override applied
   * (`RULES-2.1.8`). Present only when `explain` or `Engine.explainField` opts into
   * `includePreOverrideDefaults`, and only for an overridden `defaultCompute` rule; absent
   * everywhere else, including on the sealed report the explanation is built beside.
   */
  readonly preOverrideDefault?: PreOverrideDefaultEvidence;
  readonly rowKey?: string | number;
  readonly reads: readonly FieldRef[];
  readonly dependsOnRules: readonly string[];
  readonly lookups: readonly LookupProvenance[];
  readonly diagnostics: readonly Diagnostic[];
}

/** The audit trail of one stateless evaluation, `explain()`. */
export interface EvaluationExplanation {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly behaviorHash: string;
  readonly reportHash: string;
  readonly rules: readonly RuleExplanation[];
  readonly lookups: readonly LookupProvenance[];
}

/**
 * The audit trail of this evaluation's explain(): what each rule read and resolved.
 */
export function explanationOf(state: EvaluationState): EvaluationExplanation {
  const report = runReport(state);
  const dependencies = inspectDeps(state.compiled);
  // Indexed once: a report holds one result per rule per row, and a linear scan per result
  // turned an explanation of a large form into a quadratic walk.
  const dependencyById = dependencies.ok
    ? new Map(dependencies.report.rules.map((entry) => [entry.ruleId, entry]))
    : undefined;
  const overridden = new Set<RuleResult>();
  const preOverrideDefaults = new Map<RuleResult, PreOverrideDefaultEvidence>();
  for (const outcome of state.ruleOutcomes.values()) {
    if (outcome.overridden !== undefined) {
      for (const result of outcome.overridden) overridden.add(result);
    }
    if (outcome.preOverrideDefaults !== undefined) {
      for (const [result, evidence] of outcome.preOverrideDefaults) {
        preOverrideDefaults.set(result, evidence);
      }
    }
  }
  const rules: RuleExplanation[] = report.rules.map((result) => {
    const dependency = dependencyById?.get(result.ruleId);
    const rule = state.prepared.ruleById.get(result.ruleId);
    const preOverrideDefault = preOverrideDefaults.get(result);
    return {
      ruleId: result.ruleId,
      ruleHash: result.ruleHash,
      kind: result.kind,
      scope: result.scope,
      status: result.status,
      ...(rule?.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
      ...(rule?.targetFieldId === undefined ? {} : { targetFieldId: rule.targetFieldId }),
      ...(rule?.overrideFieldId === undefined ? {} : { overrideFieldId: rule.overrideFieldId }),
      ...(overridden.has(result) ? { overridden: true as const } : {}),
      ...(preOverrideDefault === undefined ? {} : { preOverrideDefault }),
      ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
      reads: result.fields ?? [],
      dependsOnRules: dependency?.dependsOnRules ?? [],
      lookups: state.provenance.forRule(result.ruleId),
      diagnostics: state.ruleDiagnostics.get(result.ruleId) ?? [],
    };
  });
  return {
    schemaId: report.schemaId,
    schemaVersion: report.schemaVersion,
    behaviorHash: report.behaviorHash,
    reportHash: report.reportHash,
    rules,
    lookups: report.lookups,
  };
}
