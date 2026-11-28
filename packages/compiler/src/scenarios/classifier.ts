import { andAll, gateItemsOf, isFiring } from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  FormScreenState,
  GateItemResult,
  Observation,
  RuleResult,
} from '@azx-pbc/axiom-runtime';
import { creditOf } from './credit.js';
import type { ScenarioAssertion } from './document.js';
import { factsOf, indexResults } from './evidence.js';
import type { ScenarioEvidence, SubmissionProjection } from './evidence.js';
import { judgeAssertion } from './expectations.js';
import type { ResolvedAssertion, UnassertedObservation } from './report.js';

export type { ScenarioEvidence, SubmissionProjection } from './evidence.js';

/**
 * One scenario's assertions, resolved against one evaluation.
 *
 * The classifier is the composition and nothing else: it judges each assertion, asks what a
 * passing one is worth, and reports the firings no assertion covered. Judgement, credit and the
 * facts they read each live in their own module, so a passing assertion cannot be credited for a
 * firing no judge compared.
 */

/** One scenario's assertion results, and the firings no assertion covered. */
export interface ScenarioClassification {
  readonly assertions: readonly ResolvedAssertion[];
  readonly unasserted: readonly UnassertedObservation[];
}

/** Judges one scenario's assertions and reports the firings that no assertion covered. */
export function classifyScenario(
  evidence: ScenarioEvidence,
  assertions: readonly ScenarioAssertion[],
  projection: SubmissionProjection,
): ScenarioClassification {
  const facts = factsOf(evidence, projection);
  const resolved: ResolvedAssertion[] = [];
  const assertedRules = new Set<string>();
  const assertedItems = new Set<string>();
  for (const assertion of assertions) {
    if (assertion.kind === 'rule') assertedRules.add(assertion.ruleId);
    if (assertion.kind === 'gateItem') {
      assertedItems.add(itemIdentity(assertion.ruleId, assertion.itemId));
    }
    const { target, verdict } = judgeAssertion(facts, assertion);
    if (!verdict.passed) {
      resolved.push({ target, passed: false, detail: verdict.detail });
      continue;
    }
    const credit = creditOf(facts, assertion);
    // A consequence assertion is an assertion about the rule that decided it: the suite stated
    // the rule's work as a field or row fact, so a hint that it "was never asserted" would tell a
    // publisher to write the case they already wrote.
    if (credit.coverageEligible && credit.subject.kind === 'rule') {
      assertedRules.add(credit.subject.ruleId);
    }
    resolved.push({ target, passed: true, credit });
  }
  return {
    assertions: resolved,
    unasserted: unassertedOf(evidence, assertedRules, assertedItems),
  };
}

/**
 * Explicit targets whose observation fired and that no assertion covered.
 *
 * A hint about what the suite could have proved: it never earns credit, because nothing was
 * asserted, but it tells a publisher which firings went unwitnessed. A rule the evaluation
 * produced no result for has no observation at all.
 */
function unassertedOf(
  evidence: ScenarioEvidence,
  assertedRules: ReadonlySet<string>,
  assertedItems: ReadonlySet<string>,
): readonly UnassertedObservation[] {
  const results = indexResults(evidence.snapshot.report.rules);
  const screens = new Map(
    evidence.state.screens.map((screen) => [screen.screenId, screen] as const),
  );
  const unasserted: UnassertedObservation[] = [];
  for (const rule of evidence.compiled.rules ?? []) {
    const observed = observationOfRule(rule, results.get(rule.ruleId) ?? [], screens);
    if (observed === undefined) continue;
    if (!assertedRules.has(rule.ruleId) && isFiring(rule.kind, observed)) {
      unasserted.push({
        target: { kind: 'rule', ruleId: rule.ruleId },
        credit: { coverageEligible: false, refusal: 'unasserted' },
      });
    }
    if (rule.kind !== 'gate') continue;
    for (const item of itemsOfGate(evidence, rule.ruleId)) {
      if (assertedItems.has(itemIdentity(rule.ruleId, item.itemId))) continue;
      if (isFiring('gate', { kind: 'outcome', outcome: item.status })) {
        unasserted.push({
          target: { kind: 'gateItem', ruleId: rule.ruleId, itemId: item.itemId },
          credit: { coverageEligible: false, refusal: 'unasserted' },
        });
      }
    }
  }
  return unasserted;
}

/** The observation a rule's own results state, or `undefined` when it produced none. */
function observationOfRule(
  rule: CompiledRule,
  results: readonly RuleResult[],
  screens: ReadonlyMap<string, FormScreenState>,
): Observation | undefined {
  if (rule.kind === 'screen') {
    const outcome = screens.get(rule.ruleId)?.outcome;
    return outcome === undefined ? undefined : { kind: 'screen', outcome };
  }
  if (results.length === 0) return undefined;
  return { kind: 'outcome', outcome: andAll(results.map((result) => result.status)) };
}

function itemsOfGate(evidence: ScenarioEvidence, gateId: string): readonly GateItemResult[] {
  return gateItemsOf(evidence.snapshot.report.gates?.[gateId]);
}

function itemIdentity(ruleId: string, itemId: string): string {
  return `${ruleId}/${itemId}`;
}
