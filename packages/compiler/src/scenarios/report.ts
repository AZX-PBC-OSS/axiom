import { assertNever } from '@azx-pbc/axiom-runtime';
import type { EvaluationExplanation, StaleLookupProvenance } from '@azx-pbc/axiom-runtime';
import type { ResolvedDatasetPin } from '@azx-pbc/axiom-runtime/lookup';
import type { CommittedEnvironment } from './environment.js';

/**
 * Why a passing assertion earns no coverage credit.
 *
 * Credit is evidence a publisher may act on, so every way an assertion can pass without
 * proving what a rule did is named rather than silently discounted: nothing asserted the
 * observation, the assertion is not about one rule, the rule could not be evaluated, a default
 * kept a stored value, more than one cause (or a cascade) hides the witness, an item-scoped
 * rule decided no row, the device never evaluated the rule at all, or the rule ran and decided
 * neither branch.
 */
export type CreditRefusal =
  | 'unasserted'
  | 'not_causal'
  | 'engine_error'
  | 'override'
  | 'ambiguous'
  | 'no_rows'
  | 'deferred'
  | 'undecided';

/** The rule a credited assertion is evidence about. */
export type CoverageSubject =
  | { readonly kind: 'rule'; readonly ruleId: string; readonly rowKey?: string | number }
  | { readonly kind: 'gateItem'; readonly ruleId: string; readonly itemId: string };

/**
 * Whether one assertion is evidence, and what it is evidence about.
 *
 * `fired` carries the runtime firing table's answer for the observation the assertion made, so
 * a consumer counting firing and non-firing branches reads one fact rather than re-deriving it
 * from the observation.
 */
export type AssertionCredit =
  | {
      readonly coverageEligible: true;
      readonly subject: CoverageSubject;
      readonly fired: boolean;
    }
  | { readonly coverageEligible: false; readonly refusal: CreditRefusal };

/** The per-row facts a scenario may state about one row. */
export type RowFact = 'required' | 'enabled' | 'fillable' | 'missingRequired';

/**
 * What one assertion names, without the value it expects.
 *
 * The report records identity, not a second copy of the suite: a target says which field, rule
 * or gate item was asserted, and the expectation itself stays in the document it was read from.
 * A row is named by the row key the evaluation addressed — the wire-typed key where the row was
 * addressed, the authored key text where it was not.
 */
export type AssertionTarget =
  | { readonly kind: 'rule'; readonly ruleId: string; readonly rowKey?: string | number }
  | { readonly kind: 'gateItem'; readonly ruleId: string; readonly itemId: string }
  | { readonly kind: 'ready' }
  | { readonly kind: 'fieldVisible'; readonly fieldId: string }
  | { readonly kind: 'fieldHidden'; readonly fieldId: string }
  | { readonly kind: 'fieldRequired'; readonly fieldId: string }
  | { readonly kind: 'fieldMissingRequired'; readonly fieldId: string }
  | { readonly kind: 'fieldDisabled'; readonly fieldId: string }
  | {
      readonly kind: 'rowFact';
      readonly fieldId: string;
      readonly rowKey: string | number;
      readonly fact: RowFact;
    }
  | { readonly kind: 'computed'; readonly fieldId: string }
  | { readonly kind: 'gateStatus'; readonly ruleId: string }
  | { readonly kind: 'gateOutcome'; readonly ruleId: string }
  | { readonly kind: 'gateUndeterminedItem'; readonly ruleId: string; readonly itemId: string }
  | { readonly kind: 'screenOutcome'; readonly ruleId: string }
  | { readonly kind: 'screenReason'; readonly ruleId: string; readonly code: string }
  | { readonly kind: 'exportIncludes'; readonly fieldId: string }
  | { readonly kind: 'exportExcludes'; readonly fieldId: string }
  | { readonly kind: 'exportValue'; readonly fieldId: string }
  | { readonly kind: 'exportRefused'; readonly code: string };

/**
 * One assertion's result.
 *
 * A failed assertion states what was observed instead and no credit: there is no evidence in a
 * claim the run contradicted. A passing one states what its evidence is worth.
 */
export type ResolvedAssertion =
  | { readonly target: AssertionTarget; readonly passed: true; readonly credit: AssertionCredit }
  | { readonly target: AssertionTarget; readonly passed: false; readonly detail: string };

/** An explicit target whose observation fired and that no assertion covered. */
export interface UnassertedObservation {
  readonly target: AssertionTarget;
  readonly credit: { readonly coverageEligible: false; readonly refusal: 'unasserted' };
}

/** One scenario's assertions, judged against one evaluation. */
export interface ScenarioResult {
  readonly scenarioId: string;
  /** `passed` when every assertion held; a failing assertion is why it did not. */
  readonly status: 'passed' | 'failed';
  /**
   * The environment this scenario actually evaluated under, after its own `given` overrode the
   * suite baseline. Any member a `given` declared is what the evaluation read, so a report never
   * labels a decision with a tier, record date or capability set the run did not use.
   */
  readonly environment: CommittedEnvironment;
  /** The digest of the report the scenario produced, sealed from the same evaluation. */
  readonly reportHash: string;
  readonly assertions: readonly ResolvedAssertion[];
  /**
   * Explicit targets that fired but were not asserted, kept apart from the assertions because
   * they are a hint about what the suite could prove, never evidence of what it did.
   */
  readonly unasserted: readonly UnassertedObservation[];
  /**
   * The tables this scenario's evaluation reached and could not resolve at the version the
   * artifact pins, canonically ordered. Absent when every lookup answered.
   *
   * A scenario judged under a stale table is a case whose data did not resolve, so its evidence
   * is not bound to the pin the report names: a publisher reads the stale case by name rather
   * than a branch gap that says nothing about why the branch is missing.
   */
  readonly stale?: readonly StaleLookupProvenance[];
  /** `explain()` of the same record, present only when the scenario failed. */
  readonly explanation?: EvaluationExplanation;
}

/**
 * What an assertion names, in one line.
 *
 * One renderer for the target union, so a run's failure lines, a publish gap and a coverage hint
 * all name the same fact the same way.
 */
export function describeTarget(target: AssertionTarget): string {
  switch (target.kind) {
    case 'rule':
      return target.rowKey === undefined
        ? `rule \`${target.ruleId}\``
        : `rule \`${target.ruleId}\` at row ${String(target.rowKey)}`;
    case 'gateItem':
      return `gate item \`${target.ruleId}.${target.itemId}\``;
    case 'ready':
      return 'the form is ready';
    case 'fieldVisible':
      return `\`${target.fieldId}\` is visible`;
    case 'fieldHidden':
      return `\`${target.fieldId}\` is hidden`;
    case 'fieldRequired':
      return `\`${target.fieldId}\` is required`;
    case 'fieldMissingRequired':
      return `\`${target.fieldId}\` is missing a required value`;
    case 'fieldDisabled':
      return `\`${target.fieldId}\` is disabled`;
    case 'rowFact':
      return `row ${String(target.rowKey)} of \`${target.fieldId}\` is ${target.fact}`;
    case 'computed':
      return `computed \`${target.fieldId}\``;
    case 'gateStatus':
      return `gate \`${target.ruleId}\` status`;
    case 'gateOutcome':
      return `gate \`${target.ruleId}\` outcome`;
    case 'gateUndeterminedItem':
      return `gate item \`${target.ruleId}.${target.itemId}\` is undetermined`;
    case 'screenOutcome':
      return `screen \`${target.ruleId}\` outcome`;
    case 'screenReason':
      return `screen \`${target.ruleId}\` reason \`${target.code}\``;
    case 'exportIncludes':
      return `the submission includes \`${target.fieldId}\``;
    case 'exportExcludes':
      return `the submission excludes \`${target.fieldId}\``;
    case 'exportValue':
      return `submitted \`${target.fieldId}\``;
    case 'exportRefused':
      return `the submission is refused as \`${target.code}\``;
    default:
      return assertNever(target);
  }
}

/**
 * The refusal codes the scenario-suite layer states.
 *
 * `CSV_BOUNDS` is the one a JSON suite cannot produce: a flat matrix that exceeds an input
 * cap. It travels the same diagnostic shape because the CLI prints one line per reason and
 * a caller narrows on the code rather than on the text.
 *
 * A capture states no code of its own: a capture that cannot be written is refused by the
 * same parser and reference checks a hand-written suite passes through, so one document shape
 * has one refusal rather than a second authority in the capture.
 */
export type ScenarioDiagnosticCode = 'SCENARIOS_INVALID' | 'CSV_BOUNDS';

/** One refusal, with the document or artifact location that caused it. */
export interface ScenarioDiagnostic {
  readonly code: ScenarioDiagnosticCode;
  readonly path: string;
  readonly detail: string;
}

/**
 * One suite's verdict.
 *
 * A suite that names a rule, field, gate item or table the artifact does not declare is
 * refused before anything runs, so an `invalid` report carries the reasons and no results. A
 * run binds its per-assertion results to the artifact's behaviour hash and to the table
 * versions it resolved them against.
 *
 * An executed report states the baseline environment the run started from, normalized, and every
 * `ScenarioResult` states the environment that scenario actually judged under. A `given` may
 * override a baseline member, so the two can differ by design; neither is a claim about the
 * other, and a reader that needs the environment of a decision reads the scenario's.
 */
export type ScenarioSuiteReport =
  | { readonly status: 'invalid'; readonly diagnostics: readonly ScenarioDiagnostic[] }
  | {
      readonly status: 'passed' | 'failed';
      readonly behaviorHash: string;
      readonly datasetHashes: readonly ResolvedDatasetPin[];
      /** The baseline environment every scenario started from, normalized. */
      readonly environment: CommittedEnvironment;
      readonly scenarios: readonly ScenarioResult[];
    };
