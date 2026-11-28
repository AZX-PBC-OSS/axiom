import { assertNever, isRecord, unreachableBranchOf } from '@azx-pbc/axiom-runtime';
import type {
  ArtifactBehaviour,
  CompiledRule,
  CompiledSchema,
  RuleKind,
} from '@azx-pbc/axiom-runtime';
import { branchCredit } from '../scenarios/branch.js';
import { observationOfExpected } from './observation.js';

/**
 * The publisher's one rule, and the evidence it is read against.
 *
 * A rule is ready to publish when evidence proves each branch of its firing table that a record can
 * reach: one case in which the rule fires and one in which it does not
 * (`spec/semantics/rules-v1.md` `RULES-3.1.2`). For the kinds whose outcome is their expression's
 * answer, an expression that folds to a constant boolean makes one branch unreachable, so that
 * branch is not required. This module owns that rule
 * once: `verifyPublishReadiness()` states it over evidence executed against the artifact, and
 * `declaredEvidenceOf()` states what the artifact's own unexecuted vectors declare, because a
 * compile that runs nothing can only report the evidence it was handed.
 *
 * Evidence arrives already judged: which rule each claim was about, whether it proved a firing
 * or a non-firing, and which claims failed outright. Nothing here evaluates a rule or reads a
 * document, so the same fold serves a compile that never runs anything and a verification that
 * ran everything.
 */

/** Why a rule, or the evidence behind it, does not support publishing. */
export type PublishGapKind =
  /** Nothing at all was read about the rule: no embedded vector and no scenario assertion. */
  | 'no_evidence'
  /** Evidence exists, but none of it proves the rule fires. */
  | 'no_firing'
  /** Evidence exists, but none of it proves the rule does not fire. */
  | 'no_non_firing'
  /** A vector's `expected` states nothing about the rule that carries it. */
  | 'unreadable_expectation'
  /** An embedded vector was executed and did not hold. */
  | 'failed_vector'
  /** A scenario assertion was executed and did not hold. */
  | 'failed_scenario'
  /** A supplied suite was refused before it could run. */
  | 'invalid_suite'
  /** The evidence was executed against a different artifact. */
  | 'stale_behavior'
  /** A table a vector or suite read could not answer at the version this artifact pins. */
  | 'stale_dataset'
  /**
   * The artifact was compiled for a device. Its server-tier rules are deferred stubs and its
   * embedded cases do not travel, so no evidence can be executed against it.
   */
  | 'client_artifact'
  /**
   * The run and its suites declare environment members that contradict each other, so one
   * report cannot state the environment it judged. Nothing executed.
   */
  | 'conflicting_environment';

/**
 * The gap kinds a compile can state from declarations alone.
 *
 * A compile executes nothing, so it cannot observe a failed case, a refused suite or a lookup
 * that did not resolve. Keeping the declared vocabulary narrower is what stops a compile from
 * reporting executed evidence it never ran.
 */
export type DeclaredGapKind =
  | 'no_evidence'
  | 'no_firing'
  | 'no_non_firing'
  | 'unreadable_expectation';

/**
 * The declaration member that carries the evidence for a rule a declaration compiles to.
 *
 * One such rule always has exactly one evidence member — the sibling of the declaration that
 * produced it — so a gap, a builder command and the artifact's `testCases` all name the same
 * place. `minItems`/`maxItems` state a decided fact rather than a rule and carry none.
 */
export type DeclarationEvidenceMember =
  | 'requiredTestCases'
  | 'visibleWhenTestCases'
  | 'minimumTestCases'
  | 'maximumTestCases'
  | 'minLengthTestCases'
  | 'maxLengthTestCases';

/**
 * The declaration a compiler-synthesised rule came from.
 *
 * A field declaration compiles to a rule that is part of the artifact and part of this gate
 * (`RULES-3.1.1`), but its id is the compiler's: the author wrote `minLength`, not
 * `r_f_note_min_length`. This origin is what lets a gap name the member the author can repair
 * instead of an id they cannot see. It is authoring metadata and never artifact data, so the
 * artifact a declaration with evidence compiles to stays byte-identical to the hand-written
 * rule's.
 */
export interface DeclaredRuleOrigin {
  readonly ruleId: string;
  /** The declaration's document path, `$.fields[1]`. */
  readonly path: string;
  /** The field the declaration belongs to, `f_note`. */
  readonly fieldId: string;
  /** The declaration member that compiles to the rule, `required`, `requiredWhen`, `minLength`. */
  readonly member: string;
  /** The sibling member that carries the rule's evidence, `requiredTestCases`, `minLengthTestCases`. */
  readonly evidenceMember: DeclarationEvidenceMember;
}

/**
 * The member that carries one rule's evidence: the declaration's sibling when a declaration
 * produced the rule, else the caller's own fallback.
 *
 * A gap about a generated rule must send the author to the member they can edit
 * (`$.fields[1].minLengthTestCases`), never to an artifact slot the compiler filled.
 */
export function evidencePathOf(
  origins: readonly DeclaredRuleOrigin[],
  ruleId: string,
  fallback: string,
): string {
  const origin = declaredOriginOf(origins, ruleId);
  return origin === undefined ? fallback : `${origin.path}.${origin.evidenceMember}`;
}

/**
 * The declaration one compiler-synthesised rule came from.
 *
 * One rule is produced by one declaration. A later entry wins over an earlier one for the same id,
 * so a caller that restates a rule states the origin it means.
 */
function declaredOriginOf(
  origins: readonly DeclaredRuleOrigin[],
  ruleId: string,
): DeclaredRuleOrigin | undefined {
  for (let index = origins.length - 1; index >= 0; index -= 1) {
    const origin = origins[index];
    if (origin !== undefined && origin.ruleId === ruleId) return origin;
  }
  return undefined;
}

/** One reason a schema is not ready to publish. */
export interface PublishGap {
  readonly kind: PublishGapKind;
  /** The rule the gap is about; absent from a gap about the evidence's identity. */
  readonly ruleId?: string;
  /**
   * Where to look. A gap about a hand-written rule names its vector member,
   * `$.rules[n].testCases`; a gap about a rule a declaration compiled names the declaration's
   * evidence member, `$.fields[n].minLengthTestCases`, because that is the member the author
   * wrote. A gap a verification reports about an executed suite names its place in that run,
   * `$.suites[n].scenarios[m]`, because the suite is the caller's document rather than this one.
   */
  readonly path: string;
  readonly detail: string;
}

/** One reason a compile's declared vectors do not prove every reachable branch. */
export type DeclaredGap = PublishGap & { readonly kind: DeclaredGapKind };

/**
 * Whether the artifact carries the evidence publishing requires.
 *
 * Readiness is a verdict about the artifact, not a reason to refuse one: a schema may be
 * compiled and evaluated in a preview while it is still missing a case, and the operator who
 * publishes it is the one who must be told. Only `verifyPublishReadiness()` derives it, from
 * evidence a run executed; `axiom-cli test` reports it.
 */
export type PublishReadiness =
  | { readonly ready: true }
  | { readonly ready: false; readonly gaps: readonly PublishGap[] };

/**
 * What one artifact's declared vectors leave unproven, which is never a publish verdict.
 *
 * A compile executes nothing, so it cannot report that a rule is ready: a vector that passes on
 * paper has not run, and a suite that would cover the rule was never supplied. This names the
 * branches the embedded vectors leave, so an author reads the same `kind`/`path`/`detail` a
 * verification would report — and there is no `ready` member to mistake for one. The `kind`
 * discriminant says what this is, so the value cannot be handed to a consumer that states a
 * verdict; its gap vocabulary is the declared one, so it cannot name a case nobody ran.
 */
export interface DeclaredEvidence {
  readonly kind: 'declared';
  /** The branches the declared vectors leave unproven, one reason per rule at most per branch. */
  readonly gaps: readonly DeclaredGap[];
}

/**
 * The branches of a rule's firing table a record can reach, and so the branches publishing needs.
 *
 * Where an expression folds to one constant answer, the branch it cannot take is not something a
 * case can state (`unreachableBranchOf`).
 */
interface RequiredBranches {
  readonly firing: boolean;
  readonly nonFiring: boolean;
}

/** The branches one rule's expression admits, in the order a gap names them. */
function requiredBranchesOf(rule: CompiledRule): RequiredBranches {
  const unreachable = unreachableBranchOf(rule);
  return { firing: unreachable !== 'firing', nonFiring: unreachable !== 'non_firing' };
}

/** The outcome that counts as one rule kind firing, in the words a gap can quote. */
function firingOutcomeText(kind: RuleKind): string {
  switch (kind) {
    case 'validate':
    case 'gate':
      return `a ${kind} rule fires FAIL`;
    case 'visible':
    case 'required':
    case 'enabled':
      return `${kind === 'enabled' ? 'an' : 'a'} ${kind} rule fires PASS`;
    case 'screen':
      return 'a screen rule fires SCREEN_FAIL or SCREEN_REFER';
    case 'compute':
    case 'defaultCompute':
      return `a ${kind} rule fires on the value it produces`;
    default:
      return assertNever(kind);
  }
}

/** The evidence a rule needs, in the words a gap uses to ask for it. */
function requirementText(required: RequiredBranches, kind: RuleKind): string {
  const firing = `(${firingOutcomeText(kind)})`;
  if (required.firing && required.nonFiring) {
    return `requires one firing and one non-firing case to publish ${firing}`;
  }
  return required.firing
    ? `requires one firing case to publish ${firing}`
    : `requires one non-firing case to publish ${firing}`;
}

/**
 * What one rule's evidence proved.
 *
 * `attempts` counts the claims that were read about the rule, so a rule nobody asserted is told
 * apart from one whose claims all proved nothing: the first needs a case written, the second has
 * cases that are not evidence.
 */
export interface RuleCoverage {
  readonly ruleId: string;
  readonly kind: RuleKind;
  readonly attempts: number;
  readonly firing: boolean;
  readonly nonFiring: boolean;
}

/** The judged evidence one verdict is derived from. */
export interface PublishEvidence {
  /** The artifact the evidence was executed against, `artifactBehaviour(compiled)`. */
  readonly behaviorHash: string;
  /** One entry per rule of the artifact the evidence was about. */
  readonly coverage: readonly RuleCoverage[];
  /** Claims that failed outright, each already carrying its own location and kind. */
  readonly failures: readonly PublishGap[];
}

/**
 * Derives the verdict from evidence, or names every reason it is not ready.
 *
 * The causes are stated before the consequences: evidence bound to another artifact first, then
 * the claims that failed outright, then the coverage each rule still lacks. Evidence from another
 * artifact grants nothing — every claim in it was judged against rules this artifact may no longer
 * have, so its failures are discarded with its coverage and the mismatch is stated once. A rule
 * with no evidence entry at all is a gap in its own right: the evidence producer failed to state
 * a rule the artifact carries, which a publisher must not read as coverage.
 *
 * `behaviour` is the artifact's identity the caller already derived, because the evidence was
 * produced against the same artifact: deriving it here again would re-hash every rule for a
 * caller that had to state it to produce the evidence in the first place.
 */
export function readinessGaps(
  schema: CompiledSchema,
  evidence: PublishEvidence,
  behaviour: ArtifactBehaviour,
  origins: readonly DeclaredRuleOrigin[] = [],
): PublishReadiness {
  const gaps: PublishGap[] = [];
  const behaviorHash = behaviour.behaviorHash;
  const stale = evidence.behaviorHash !== behaviorHash;
  if (stale) {
    gaps.push({
      kind: 'stale_behavior',
      path: '$',
      detail: `the evidence was executed against behaviour ${evidence.behaviorHash}, not this artifact's ${behaviorHash}`,
    });
  } else {
    gaps.push(...evidence.failures);
  }
  const coverage = new Map(stale ? [] : evidence.coverage.map((entry) => [entry.ruleId, entry]));
  (schema.rules ?? []).forEach((rule, index) => {
    const origin = declaredOriginOf(origins, rule.ruleId);
    const path = evidencePathOf(origins, rule.ruleId, `$.rules[${String(index)}].testCases`);
    const required = requiredBranchesOf(rule);
    const entry = coverage.get(rule.ruleId);
    if (entry === undefined || entry.attempts === 0) {
      gaps.push({
        kind: 'no_evidence',
        ruleId: rule.ruleId,
        path,
        detail: `${declarationSubject(rule, origin)} has no embedded vector and no scenario assertion; ${requirementText(required, rule.kind)}${declarationRepair(origin)}`,
      });
      return;
    }
    if (required.firing && !entry.firing) {
      gaps.push({
        kind: 'no_firing',
        ruleId: rule.ruleId,
        path,
        detail: `${declarationSubject(rule, origin)} has no case where a \`${rule.kind}\` rule fires; requires at least one${declarationRepair(origin)}`,
      });
    }
    if (required.nonFiring && !entry.nonFiring) {
      gaps.push({
        kind: 'no_non_firing',
        ruleId: rule.ruleId,
        path,
        detail: `${declarationSubject(rule, origin)} has no case where a \`${rule.kind}\` rule does not fire; requires at least one${declarationRepair(origin)}`,
      });
    }
  });
  return gaps.length === 0 ? { ready: true } : { ready: false, gaps };
}

/**
 * The subject of a gap: the rule id, or the declaration that produced it.
 *
 * A generated rule's id is not something the author wrote, so a gap that named only the id would
 * send them looking for a rule that is not in their document. Naming the field and the member is
 * the difference between "go add a test case" and "go find `r_f_note_min_length`".
 */
function declarationSubject(rule: CompiledRule, origin: DeclaredRuleOrigin | undefined): string {
  if (origin === undefined) return `\`${rule.ruleId}\``;
  return `field \`${origin.fieldId}\` declares \`${origin.member}\`, which compiles to rule \`${rule.ruleId}\`, and that rule`;
}

/** The member to write, appended to a declaration gap so the repair is one sentence. */
function declarationRepair(origin: DeclaredRuleOrigin | undefined): string {
  return origin === undefined
    ? ''
    : ` — write it in \`${origin.evidenceMember}\` beside \`${origin.member}\``;
}

/**
 * The artifact's own vectors, read as declared evidence.
 *
 * This is the evidence `declaredEvidenceOf` folds for a compile: which branches each rule's
 * embedded vectors declare, and which vectors state nothing about the rule that carries them or
 * only that it deferred. Nothing is executed — the vectors are read as claims, which is exactly
 * what a compile that never runs a rule can honestly report.
 */
export function embeddedEvidence(
  schema: CompiledSchema,
  behaviour: ArtifactBehaviour,
  origins: readonly DeclaredRuleOrigin[] = [],
): PublishEvidence {
  const coverage: RuleCoverage[] = [];
  const failures: PublishGap[] = [];
  (schema.rules ?? []).forEach((rule, index) => {
    const path = evidencePathOf(origins, rule.ruleId, `$.rules[${String(index)}].testCases`);
    const testCases = rule.testCases ?? [];
    let firing = false;
    let nonFiring = false;
    let unreadable = 0;
    let firstUnreadable: string | undefined;
    for (const testCase of testCases) {
      const decoded = observationOfExpected(
        rule.kind,
        isRecord(testCase) ? testCase['expected'] : undefined,
      );
      if (!decoded.ok) {
        // A vector that states nothing about its rule is named rather than counted as a case
        // where the rule does not fire: the author wrote evidence that proves nothing. One rule
        // states one reason however many of its vectors are unreadable, as the executed run does.
        unreadable += 1;
        firstUnreadable ??= decoded.detail;
        continue;
      }
      const branch = branchCredit(rule.kind, decoded.observation);
      if (branch.coverageEligible) {
        if (branch.fired) firing = true;
        else nonFiring = true;
      }
    }
    if (firstUnreadable !== undefined) {
      failures.push({
        kind: 'unreadable_expectation',
        ruleId: rule.ruleId,
        path,
        detail:
          unreadable === 1
            ? firstUnreadable
            : `${String(unreadable)} cases did not hold; the first is ${firstUnreadable}`,
      });
    }
    coverage.push({
      ruleId: rule.ruleId,
      kind: rule.kind,
      attempts: testCases.length,
      firing,
      nonFiring,
    });
  });
  return { behaviorHash: behaviour.behaviorHash, coverage, failures };
}

/**
 * What a compiled artifact's own vectors leave unproven, which is not a publish verdict.
 *
 * The same fold that derives readiness over executed evidence runs here over declarations alone,
 * and only its gaps are reported: the `ready` branch is a statement about evidence that ran, and
 * a compile has none to state. `behaviour` is derived once by the compile and read by both folds.
 */
export function declaredEvidenceOf(
  schema: CompiledSchema,
  behaviour: ArtifactBehaviour,
  origins: readonly DeclaredRuleOrigin[] = [],
): DeclaredEvidence {
  const verdict = readinessGaps(
    schema,
    embeddedEvidence(schema, behaviour, origins),
    behaviour,
    origins,
  );
  return {
    kind: 'declared',
    gaps: verdict.ready ? [] : verdict.gaps.map(declaredGapOf),
  };
}

/**
 * One gap a compile's declared fold can state.
 *
 * The fold returns the verification vocabulary, but a compile executes nothing, so the executed
 * members are unreachable here. Naming them explicitly fails the build if that ever stops being
 * true rather than letting a compile report evidence it never ran.
 */
function declaredGapOf(gap: PublishGap): DeclaredGap {
  switch (gap.kind) {
    case 'no_evidence':
    case 'no_firing':
    case 'no_non_firing':
    case 'unreadable_expectation':
      return { ...gap, kind: gap.kind };
    case 'failed_vector':
    case 'failed_scenario':
    case 'invalid_suite':
    case 'stale_behavior':
    case 'stale_dataset':
    case 'client_artifact':
    case 'conflicting_environment':
      throw new Error(`declared evidence cannot state the ${gap.kind} gap an executed run reports`);
    default:
      return assertNever(gap.kind);
  }
}
