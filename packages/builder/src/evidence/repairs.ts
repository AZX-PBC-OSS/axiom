import type { DeclaredEvidence, DeclaredGap, ObservedOnly } from '@azx-pbc/axiom-compiler';
import type { CompiledRule, CompiledSchema, RuleKind, WireValue } from '@azx-pbc/axiom-runtime';
import { isRecord, unreachableBranchOf } from '@azx-pbc/axiom-runtime';
import { synthesisContext, synthesizeRuleBranches } from './cases.js';
import type { EvidenceBranch, SynthesisContext } from './cases.js';

/**
 * What a publish gap asks an author to write, in the form the suite or the rule states it.
 *
 * A compile executes nothing, so `declaredEvidence.gaps` names the branches a rule's own vectors
 * leave. Every rule reports `$.rules[i].testCases`, and no verdict assertion an author would
 * write satisfies a gate, so the report tells the author nothing they can act on. This module
 * turns each gap into the exact case or assertion that closes it, using the metaschema's own
 * members rather than a parallel shape.
 *
 * A case is only evidence if it holds, so the case is not written from the branch alone. The
 * search in `cases.ts` finds values under which the rule actually decides the branch, and the
 * `expected` is that decision read back from an evaluation of the artifact. A rule no embedded
 * case can prove — one that reads host context or a table, or whose branch no value reaches — is
 * stated as such and gets no case, rather than an invented expectation the verifier will refuse.
 * The cost is that this walk evaluates the form, so a host asks it for the gaps it is about to
 * display rather than for every rule on every keystroke.
 *
 * A gate's verdict assertion (`expect.gates`) earns `not_causal`: it proves what the form did, not
 * which item of the gate decided it. `notCausalRepairs` answers that with the item assertions the
 * gate can be credited through, naming the gate's own `itemId`s.
 */

/** One assertion a scenario suite states about a rule's branch. */
export interface EvidenceAssertion {
  readonly kind: 'rule';
  readonly ruleId: string;
  /**
   * The outcome or value the branch is expected to produce. `Outcome` is four strings that
   * `WireValue` already admits, so the union is `WireValue`.
   */
  readonly expected: WireValue;
}

/**
 * One embedded case that closes a gap: the values to submit and what the rule decides for them.
 *
 * The values are not a convenience. A case without the record it judges states nothing about the
 * rule, and an expectation chosen for the branch instead of read from the artifact can contradict
 * the rule — the defect that made a repair fail the very check it was meant to prove. Both
 * members are derived from one evaluation, so a host that writes this case verbatim writes one
 * that holds.
 */
export interface SuggestedCase {
  readonly caseId: string;
  /** The outcome or value the case is expected to produce; see `EvidenceAssertion.expected`. */
  readonly expected: WireValue;
  /** The record the case submits, keyed by top-level field id. */
  readonly values: Readonly<Record<string, WireValue>>;
}

/** One declared gap, with the exact evidence that closes it. */
export interface EvidenceRepair {
  readonly gap: DeclaredGap;
  readonly ruleId: string;
  readonly kind: RuleKind;
  /** The suite assertions that credit the missing branch, when one can be stated. */
  readonly assertions: readonly EvidenceAssertion[];
  /** The embedded cases that close the gap, when the expected value can be stated. */
  readonly testCases: readonly SuggestedCase[];
  /**
   * Why a branch the gap names cannot be written as an embedded case, when it cannot.
   *
   * Empty beside a complete repair. When set, `testCases` holds only the branches a case can
   * prove, and the sentence names the cause rather than offering a button that cannot succeed.
   */
  readonly unprovable?: readonly string[];
  /** What to write instead, naming the rule, the branch and the member. */
  readonly repair: string;
}

/** One passing gate-verdict assertion, which earns no branch, and the rule assertions that do. */
export interface NotCausalRepair {
  readonly ruleId: string;
  readonly target: 'gateStatus' | 'gateOutcome' | 'gateUndeterminedItem';
  readonly assertions: readonly EvidenceAssertion[];
  readonly repair: string;
}

/** The observed-only entries of a verification or a stored report. */
export interface VerifiedEvidence {
  readonly observedOnly: readonly ObservedOnly[];
}

/** The branches publishing still needs for one rule. */
function missingBranches(gap: DeclaredGap, rule: CompiledRule): readonly EvidenceBranch[] {
  if (gap.kind === 'unreadable_expectation') return [];
  if (gap.kind === 'no_firing') return ['firing'];
  if (gap.kind === 'no_non_firing') return ['non_firing'];
  const unreachable = unreachableBranchOf(rule);
  return unreachable === undefined
    ? ['firing', 'non_firing']
    : unreachable === 'firing'
      ? ['non_firing']
      : ['firing'];
}

/** One rule's term in a repair sentence. */
function branchText(kind: RuleKind, branch: EvidenceBranch): string {
  if (kind === 'gate')
    return branch === 'firing' ? 'a `FAIL` gate verdict' : 'a `PASS` gate verdict';
  return `a case where the \`${kind}\` rule ${branch === 'firing' ? 'fires' : 'does not fire'}`;
}

/** The case ID a branch writes, moved past any id the rule already embeds. */
function caseIdFor(rule: CompiledRule, branch: EvidenceBranch, used: ReadonlySet<string>): string {
  const base = `${rule.ruleId}_${branch}`;
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}_${String(suffix)}`)) suffix += 1;
  return `${base}_${String(suffix)}`;
}

/** The case IDs one rule already carries, whatever shape a hand-edited artifact gave them. */
function caseIdsOf(rule: CompiledRule): Set<string> {
  const ids = new Set<string>();
  for (const entry of rule.testCases ?? []) {
    if (!isRecord(entry)) continue;
    const caseId = entry['caseId'];
    if (typeof caseId === 'string') ids.add(caseId);
  }
  return ids;
}

/** One case as an author reads it: the record it submits and what it expects. */
function caseText(testCase: SuggestedCase): string {
  return `\`${JSON.stringify(testCase.values)}\` expecting \`${JSON.stringify(testCase.expected)}\``;
}

/** The sentence that asks for the cases a search proved. */
function casesText(
  rule: CompiledRule,
  branches: readonly EvidenceBranch[],
  testCases: readonly SuggestedCase[],
  path: string,
): string {
  const what = branches.map((branch) => branchText(rule.kind, branch)).join(' and ');
  const count = testCases.length === 1 ? 'case' : 'cases';
  return `add the ${count} at ${path} for \`${rule.ruleId}\` (${what}): ${testCases.map(caseText).join('; ')}`;
}

/** The sentence that names a rule no embedded case can prove. */
function unprovableText(reasons: readonly string[]): string {
  return `This check cannot be proved by a test: ${reasons.join('; ')}`;
}

/** What a suite can still write when an embedded case cannot be stated. */
function suiteHint(kind: RuleKind): string {
  if (kind === 'gate')
    return 'assert its branch with `expect.rules` in a scenario suite; an `expect.gates` status or outcome assertion earns no credit, and a `gateItems` assertion proves one item rather than the gate’s own branch';
  return 'assert the same branch with `expect.rules` in a scenario suite, where the scenario’s `given` can state what a case’s `values` cannot';
}

function ruleRepair(
  context: SynthesisContext,
  rule: CompiledRule,
  gap: DeclaredGap,
  branches: readonly EvidenceBranch[],
): EvidenceRepair {
  const assertions: EvidenceAssertion[] = [];
  const testCases: SuggestedCase[] = [];
  const proved: EvidenceBranch[] = [];
  const unprovable: string[] = [];

  if (gap.kind !== 'unreadable_expectation') {
    const used = caseIdsOf(rule);
    // The two base ids differ, so naming one branch's case cannot shift the other's name.
    const wanted = branches.map((branch) => ({ branch, caseId: caseIdFor(rule, branch, used) }));
    for (const search of synthesizeRuleBranches(context, rule, wanted)) {
      if (!search.ok) {
        unprovable.push(search.reason);
        continue;
      }
      proved.push(search.branch);
      testCases.push(search.testCase);
      // The suite assertion states the value the same evaluation produced, so a host that
      // writes either form of the evidence writes the branch the rule actually decides.
      assertions.push({ kind: 'rule', ruleId: rule.ruleId, expected: search.testCase.expected });
    }
  }

  const path = gap.path;
  if (gap.kind === 'unreadable_expectation') {
    return {
      gap,
      ruleId: rule.ruleId,
      kind: rule.kind,
      assertions,
      testCases,
      repair: `rewrite the \`expected\` of the vector at ${path} so it states what a \`${rule.kind}\` rule produces: ${branchText(rule.kind, 'firing')} or ${branchText(rule.kind, 'non_firing')}`,
    };
  }

  const reasons = [...new Set(unprovable)];
  const parts: string[] = [];
  if (testCases.length > 0) parts.push(casesText(rule, proved, testCases, path));
  if (reasons.length > 0) {
    parts.push(unprovableText(reasons));
    parts.push(suiteHint(rule.kind));
  } else if (testCases.length > 0) {
    parts.push(
      rule.kind === 'gate'
        ? 'or state the same branch with `expect.rules` in a scenario suite; an `expect.gates` status or outcome assertion earns no credit, and a `gateItems` assertion proves one item rather than the gate’s own branch'
        : 'or state the same branch with `expect.rules` in a scenario suite',
    );
  }
  return {
    gap,
    ruleId: rule.ruleId,
    kind: rule.kind,
    assertions,
    testCases,
    ...(reasons.length === 0 ? {} : { unprovable: reasons }),
    repair: parts.join('. '),
  };
}

/** One declared gap turned into the evidence that closes it, or `undefined` when it names no rule. */
function repairOf(gap: DeclaredGap, context: SynthesisContext): EvidenceRepair | undefined {
  if (gap.ruleId === undefined) return undefined;
  const rule = context.rulesById.get(gap.ruleId);
  if (rule === undefined) return undefined;
  return ruleRepair(context, rule, gap, missingBranches(gap, rule));
}

/**
 * Every declared gap with the exact evidence that closes it.
 *
 * A gap that names no rule of the artifact is left out: it is not a branch an author can add.
 * Each returned case has been executed against `schema` and held; a branch no such case reaches
 * is reported in `unprovable` and carries no `testCases`, so a host that offers a button only
 * when `testCases` is non-empty never offers one that cannot succeed.
 */
export function declaredEvidenceRepairs(
  evidence: DeclaredEvidence,
  schema: CompiledSchema,
): readonly EvidenceRepair[] {
  // One walk, one context: the schema-wide facts every repair in this answer reads are derived
  // once rather than once per missing branch of every rule.
  const context = synthesisContext(schema);
  return evidence.gaps.flatMap((gap) => {
    const repair = repairOf(gap, context);
    return repair === undefined ? [] : [repair];
  });
}

/**
 * The rule assertion a gate-verdict assertion cannot give.
 *
 * A `gateStatus` or `gateOutcome` assertion passed without proving a branch, which the run reports
 * as `not_causal` in `observedOnly`. A `gateItems` assertion credits one item but the publish fold
 * deliberately does not count it as the gate's own branch — a gate can report `PASS` while one item
 * is undecided. The only assertion that proves the gate rule is an explicit `expect.rules` entry,
 * so that is what this names, with both branches a publisher needs.
 */
export function notCausalRepairs(
  evidence: VerifiedEvidence,
  schema: CompiledSchema,
): readonly NotCausalRepair[] {
  return evidence.observedOnly.flatMap((entry) => {
    if (entry.refusal !== 'not_causal') return [];
    const { target } = entry;
    if (
      target.kind !== 'gateStatus' &&
      target.kind !== 'gateOutcome' &&
      target.kind !== 'gateUndeterminedItem'
    ) {
      return [];
    }
    const rule = (schema.rules ?? []).find((declared) => declared.ruleId === target.ruleId);
    if (rule === undefined || rule.kind !== 'gate') return [];
    const assertions: EvidenceAssertion[] = [
      { kind: 'rule', ruleId: rule.ruleId, expected: 'FAIL' },
      { kind: 'rule', ruleId: rule.ruleId, expected: 'PASS' },
    ];
    return [
      {
        ruleId: rule.ruleId,
        target: target.kind,
        assertions,
        repair: `assert \`expect.rules\` for \`${rule.ruleId}\` with one \`FAIL\` and one \`PASS\` outcome; \`expect.gates\` reports the gate's verdict, which no one item owns, and a \`gateItems\` assertion proves one item rather than the gate's own branch`,
      },
    ];
  });
}
