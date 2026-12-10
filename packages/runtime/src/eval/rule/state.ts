import type { ProvenanceLedger } from '../../lookup/pass.js';
import type {
  CompiledRule,
  Diagnostic,
  EvaluationReport,
  GateReport,
  ReportFacts,
  RuleResult,
  ScreenReport,
} from '../../model/types.js';
import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { AccessWindow } from '../access/window.js';
import type { ComputedOverlay } from '../computed.js';
import type { PreOverrideDefaultEvidence } from '../default-evidence.js';
import type { ExpressionEvaluator } from '../expression.js';
import type { RecordReader } from '../reader.js';
import type { PreparedSchema } from './prepare.js';

/** What one artifact rule contributed to a report: one result per row, or one per rule. */
export interface RuleEvaluation {
  readonly results: readonly RuleResult[];
  readonly gate?: { readonly gateId: string; readonly report: GateReport };
  readonly screen?: { readonly screenId: string; readonly report: ScreenReport };
  /**
   * Sideband tracking the rule results produced while a `defaultCompute` companion override was
   * active (`RULES-2.1.8`). Stays off sealed `RuleResult` to preserve `reportHash` stability.
   */
  readonly overridden?: ReadonlySet<RuleResult>;
  /**
   * Pre-override evidence per overridden result, produced only when a caller opted in.
   * Strictly explanation-only: `assembleBody` and `sealReport` never read it, so a sealed report
   * and its hash cannot observe that the evidence was evaluated.
   */
  readonly preOverrideDefaults?: ReadonlyMap<RuleResult, PreOverrideDefaultEvidence>;
  /**
   * Whether evaluating this rule observed a host-redacted binding (`[ACCESS-3.1.2]`), distinct
   * from a server-tier compute deferral. Re-stated when a cached outcome is consumed by a rule
   * fold so `paramsWithheld` does not depend on rule declaration order.
   */
  readonly redacted?: true;
}

/**
 * One evaluation's mutable state.
 *
 * The state is the seam between the runner that owns an evaluation's lifetime and the
 * families that execute one rule: provenance, diagnostics, memoised outcomes and the rule
 * currently in force are one evaluation's, so they travel together and never outlive it.
 */
export interface EvaluationState {
  readonly compiled: CompiledSchema;
  readonly env: EvaluationEnv;
  readonly prepared: PreparedSchema;
  readonly reader: RecordReader;
  /** The checked record and host facts this evaluation was opened with. */
  readonly input: EvaluationInput;
  /**
   * Whether a `visible` rule leaves one field on screen.
   *
   * The admission folds use it to skip a rule whose subject the respondent cannot correct
   * (`RULES-2.1.10`). It is the `visible`-rule half of relevance only: the access overlay is a
   * disclosure decision, and a row-level restriction must not erase a rule about the array that
   * holds it.
   */
  readonly isVisible: (fieldId: string) => boolean;
  /**
   * Whether one field is hidden *and* excluded from delivery, `MODEL-3.1.11`.
   *
   * A `visible` rule can hide a field whose effective `onHide` is `exclude`, which is the one
   * visibility answer delivery may not state. The predicate is the disclosure taint's own, so a
   * message payload and a read cannot disagree about whether a value may be quoted.
   */
  readonly isWithheld: (fieldId: string) => boolean;
  /** The one access answer this evaluation resolved, so the report and every read share it. */
  readonly accessWindow: AccessWindow;
  /**
   * Whether any field in this evaluation can be withheld from quoting — by `onHide: 'exclude'`,
   * redaction, a non-readable access level, or an ambiguous declaration id. When false, every
   * scoped quoting check is provably permitted and `withScopedQuote` skips resolver installation.
   */
  readonly quoteWithholdingActive: boolean;
  readonly evaluator: ExpressionEvaluator;
  readonly diagnostics: Diagnostic[];
  /**
   * Every lookup's provenance this evaluation resolved, deduplicated and canonically
   * ordered, with each entry attributed to the rule that made it.
   */
  readonly provenance: ProvenanceLedger;
  /** One rule's outcome for this evaluation, so `rule_ok` never evaluates it twice. */
  readonly ruleOutcomes: Map<CompiledRule, RuleEvaluation>;
  /** The rules currently being evaluated, so a `rule_ok` cycle fails closed. */
  readonly rulesInProgress: Set<CompiledRule>;
  report: EvaluationReport | undefined;
  /** The assembled body, cached for a derivation that never asks for the digest. */
  body: ReportFacts | undefined;
  /** The diagnostics recorded under the rule currently evaluating, for `explain()`. */
  currentDiagnostics: Diagnostic[] | undefined;
  readonly ruleDiagnostics: Map<string, readonly Diagnostic[]>;
  /** The rule a body is being evaluated for, so its provenance and diagnostics stay its own. */
  currentRule: CompiledRule | undefined;
  /**
   * The row a body is being evaluated for: results and diagnostics built
   * while it is set name that row, so no row's answer can be reported against another.
   */
  currentRowKey: string | number | undefined;
  /**
   * Whether an engine output may state `currentRowKey`.
   *
   * A natural key is the record's own data, so a key the access answer refuses to quote is one no
   * result, diagnostic or derived row entry may spell (`ACCESS-1.3.4`) while every one of them
   * still decides the row it names. It is bound with the key and never set alone.
   */
  currentRowStateable: boolean;
  /**
   * The diagnostics a `visible` rule recorded while it was evaluated to answer an
   * `is_relevant` question. They stay in the report — they are facts about
   * the record — but they belong to that rule's evaluation, not to the rule that asked, so the
   * sections a gate and a screen project from the diagnostics raised during their own body
   * leave them out. Counting them would let the
   * declaration order of two unrelated rules decide a gate's verdict.
   */
  readonly relevanceDiagnostics: Set<Diagnostic>;
  /**
   * The rule each diagnostic was recorded under, when one was in force. A rule pulled in by
   * `rule_ok` records its own causes (a missing table, a refused read) while the asking screen
   * is the rule in the report's loop, so a screen reads this to keep another rule's cause out of
   * the reasons it states. Without it the screen's reasons depended on whether that rule had
   * already been evaluated when the screen ran.
   */
  readonly diagnosticOwners: Map<Diagnostic, CompiledRule>;
  /**
   * The fields each gate rule's own reads were refused, so an accepted override can waive the
   * refusal it approved and nothing else.
   */
  readonly gateDenialsByRule: Map<string, readonly string[]>;
  /** Whether the rule being evaluated answers a relevance question rather than the report. */
  answeringRelevance: boolean;
  /**
   * The fields whose hidden state is being resolved, so a `visible` rule that reads the field
   * it hides meets this guard and leaves the field visible instead of recursing.
   */
  readonly visibilityInProgress: Set<string>;
  /** The computed values this evaluation resolved, written once in dependency order. */
  readonly computed: ComputedOverlay;
  /** Whether the writer pre-pass has run, so it runs once per evaluation. */
  computedPrepared: boolean;
  /**
   * Whether the values in this evaluation are still being produced. While they are, no
   * `visible` rule may be evaluated: a visibility rule can read a computed field, and asking
   * it before the writers have run would memoise its answer against a base value. A writer
   * therefore sees every field as visible, the same fail-open answer a rule that is `UNKNOWN`
   * gives `is_relevant`.
   */
  resolvingWriters: boolean;
  /** Whether the artifact's graph has no writer order, so every writer fails closed. */
  computedUnorderable: boolean;
  /**
   * Whether an overridden `defaultCompute` evaluates its own expression on an isolate and
   * reports what the default would have produced (`RULES-2.1.8`).
   *
   * Off unless a caller opted in, and never carried onto an isolate: the isolate *is* the
   * pre-override evaluation, and evaluating its evidence would recurse.
   */
  readonly includePreOverrideDefaults: boolean;
  /**
   * When set, restricts `evaluateItemRule` for this single rule to the exact matching row key
   * while preserving full-array binder indices (`$i`, `$prev`, `$next`). Never forwarded to
   * isolates or applied to nested `rule_ok` evaluations.
   */
  readonly targetRow?:
    | { readonly rule: CompiledRule; readonly rowKey: string | number }
    | undefined;
  /**
   * The completed writer overlay and visibility answers shared by every pre-override expression
   * in this evaluation. Built on first use; item evidence otherwise repeats whole-array writers.
   */
  preOverrideVisibility: EvaluationState | undefined;
  /**
   * Called once for each rule this evaluation actually computes, so a session's pass trace
   * counts evaluations rather than reporting a private counter no test can see.
   */
  readonly onRuleEvaluated?: ((ruleId: string) => void) | undefined;
  /**
   * A second evaluation of this one's inputs, access answer and writer overlay.
   *
   * Its reader, considered fields, refusals, provenance and diagnostics are its own, so work that
   * is not itself a decision about the record — an option's availability condition, a rule's
   * alternatives — is evaluated there and discarded with it instead of entering this report
   * (`RULES-7.1.2`). An evidence expression may also supply the completed visibility isolate's
   * disclosure predicate without giving up its own writer-point overlay.
   */
  readonly isolate: (
    computed?: ComputedOverlay,
    isWithheld?: (fieldId: string) => boolean,
  ) => EvaluationState;
}
