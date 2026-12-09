import { AxiomError } from '../../model/errors.js';
import { isSafeInteger } from '../../model/integer.js';
import type {
  CompiledField,
  CompiledRule,
  Diagnostic,
  EvaluationReport,
  ReportFacts,
  ExprNode,
  FieldRef,
  Outcome,
  RuleResult,
  WireValue,
} from '../../model/types.js';
import { effectiveTier } from '../../model/access.js';
import { rowKeyToken } from '../../model/wire.js';
import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import { isUndetermined, ROW_COUNT_CEILING } from '../../model/types.js';
import type { Evaluated } from '../expression.js';
import type { PresentationReads } from '../presentation-reads.js';
import type { ComputedValues } from '../reader.js';
import type { AccessWindow } from '../access/window.js';
import type { SnapshotAccess } from '../access/projection.js';
import {
  assembleBody,
  assembleReport,
  evaluateContributions,
  explanationOf,
  runBody,
  runReport,
} from '../report/assemble.js';
import type { EvaluationExplanation, RuleContribution } from '../report/assemble.js';
import { prepareComputed, prepareWriters } from './compute.js';
import { evaluateRuleOnce } from './execution.js';
import { createEvaluationState } from './create-state.js';
import type { EvaluationOptions } from './create-state.js';
import type { EvaluationState } from './state.js';
import { isFieldVisible } from './visibility.js';
import { declaresSectionVisibility, layoutHiddenFields } from '../layout-visibility.js';
import { evaluateOptionAvailability } from '../option-availability.js';
import type { OptionAvailabilityBinding, RowCountEvaluation } from '../state/snapshot.js';
import type { UndecidedBinding } from '../undecided.js';

/**
 * What a caller may hand one evaluation beyond its inputs, re-exported from where the state is
 * built so one module owns the shape.
 */
export type { EvaluationOptions } from './create-state.js';

/**
 * Refuses an artifact evaluated at a tier it did not travel to.
 *
 * A device artifact holds the compiler's deferred stub for every server-tier rule, so a host that
 * evaluates it while claiming the server tier would credit each stub's marker as a decision the
 * host never ran. The artifact states its target; a server host evaluates the server artifact
 * instead, whose rules travelled intact.
 *
 * Every door that can answer without constructing an `Evaluation` (the presentation channel
 * returns early for a layout-less artifact) calls this directly, so the pairing is refused before
 * any rule is read rather than only where a full evaluation happens to be built.
 */
export function assertTierPairing(
  compiled: Pick<CompiledSchema, 'target'>,
  env: Pick<EvaluationEnv, 'tier'>,
): void {
  if (compiled.target === 'client' && effectiveTier(env) === 'server') {
    throw new AxiomError(
      'CLIENT_ARTIFACT_AT_SERVER_TIER',
      'a client artifact cannot be evaluated at the server tier: its server-tier rules are ' +
        'deferred stubs, so a verdict would answer a check that never ran; ' +
        'evaluate the server artifact',
      '$.target',
    );
  }
}

/**
 * Whether any declared option states an availability condition.
 *
 * The walk depends only on the compiled artifact, so it is one answer per artifact rather than one
 * scan per pass, per evaluation isolate and per session.
 */
const CONDITIONED_AVAILABILITY: WeakMap<CompiledSchema, ReadonlySet<string>> = new WeakMap();

/**
 * The fields whose declared options state an availability condition.
 *
 * One answer per artifact, because the member list is immutable once parsed. A field inside an
 * array carries its own condition and names itself, so the walk covers members as well as the
 * fields the record holds once.
 */
export function conditionedAvailabilityFields(compiled: CompiledSchema): ReadonlySet<string> {
  const cached = CONDITIONED_AVAILABILITY.get(compiled);
  if (cached !== undefined) return cached;
  const found = new Set<string>();
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      if ((field.options ?? []).some((option) => option.availableWhen !== undefined)) {
        found.add(field.fieldId);
      }
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(compiled.fields);
  CONDITIONED_AVAILABILITY.set(compiled, found);
  return found;
}

function declaresOptionAvailability(compiled: CompiledSchema): boolean {
  return conditionedAvailabilityFields(compiled).size > 0;
}

/** One evaluation's lifetime: it builds the reader and evaluator, and owns their state. */
export class Evaluation {
  private readonly state: EvaluationState;

  constructor(
    compiled: CompiledSchema,
    input: EvaluationInput,
    env: EvaluationEnv,
    options: EvaluationOptions = {},
  ) {
    assertTierPairing(compiled, env);
    this.state = createEvaluationState(compiled, input, env, options);
  }

  /** The sealed report, evaluated once. */
  run(): EvaluationReport {
    return runReport(this.state);
  }

  /** Evaluates every rule and returns the report body, without canonicalising its digest. */
  runBody(): ReportFacts {
    return runBody(this.state);
  }

  /**
   * The expected row count each `rowsFrom` array declares, `MODEL-2.1.22`.
   *
   * Evaluated after the body, so a count may read a writer's produced value. A count that is
   * absent, `UNKNOWN`, `DEFERRED` or not an integer is undetermined; a negative value and one
   * above the admitted ceiling are named refusals rather than a silently empty list. The engine
   * derives the number and never creates a row.
   */
  rowCounts(): ReadonlyMap<string, RowCountEvaluation> {
    const counts = new Map<string, RowCountEvaluation>();
    for (const field of this.state.compiled.fields) {
      if (field.primitive !== 'array' || field.rowsFrom === undefined) continue;
      let evaluated;
      try {
        evaluated = this.state.evaluator.evaluate(field.rowsFrom);
      } catch {
        counts.set(field.fieldId, { kind: 'undetermined' });
        continue;
      }
      if (evaluated.kind === 'absent') {
        counts.set(field.fieldId, { kind: 'undetermined' });
        continue;
      }
      const value = evaluated.value;
      if (isUndetermined(value) || value === null || typeof value !== 'number') {
        counts.set(field.fieldId, { kind: 'undetermined' });
        continue;
      }
      if (!isSafeInteger(value)) {
        counts.set(field.fieldId, { kind: 'refused', reason: 'integer', value });
        continue;
      }
      if (value < 0) counts.set(field.fieldId, { kind: 'refused', reason: 'negative', value });
      else if (value > ROW_COUNT_CEILING)
        counts.set(field.fieldId, { kind: 'refused', reason: 'ceiling', value });
      else counts.set(field.fieldId, { kind: 'expected', expected: value });
    }
    return counts;
  }

  /**
   * Every declared option's availability, evaluated once per record, `RULES-7.1.1`.
   *
   * Evaluated after the report, so every computed writer has produced its value, and on a
   * dedicated evaluation of this one's access and writer overlay: a condition's reads and their
   * diagnostics are the availability answer's, and neither may enter the sealed report the
   * snapshot already assembled. An artifact whose options declare no condition costs nothing.
   *
   * `scope` names the declarations a session's change set could move, so a pass evaluates those
   * conditions and carries the rest over from the state it derived from.
   */
  optionAvailability(scope?: ReadonlySet<string>): ReadonlyMap<string, OptionAvailabilityBinding> {
    if (!declaresOptionAvailability(this.state.compiled)) return new Map();
    return evaluateOptionAvailability(this.state.isolate(), scope);
  }

  /**
   * Evaluates the selected rules and returns one contribution per rule that ran.
   *
   * This is the incremental seam a session uses: it produces the writers the selection reaches
   * in dependency order, enters the selected visibility rules first, then evaluates the
   * selection and every rule those evaluations pull in. Nothing is assembled and no existing
   * contribution is touched, so the caller decides what to cache.
   */
  evaluateRules(rules: readonly CompiledRule[]): readonly RuleContribution[] {
    const selected = new Set(rules);
    const order = this.state.prepared.computedOrder;
    if (order === undefined) this.state.computedUnorderable = true;
    else
      prepareWriters(
        this.state,
        order.filter((rule) => selected.has(rule)),
        (rule) => evaluateRuleOnce(this.state, rule),
      );
    return evaluateContributions(this.state, rules);
  }

  /**
   * Assembles the canonical report from contributions this session holds.
   *
   * A pass evaluates only the rules a change reaches; the untouched rules are replayed from
   * the session's cache, so the report states every rule exactly as a full evaluation would.
   */
  assemble(
    contributions: readonly RuleContribution[],
    unattributedDiagnostics: readonly Diagnostic[] = [],
  ): EvaluationReport {
    return assembleReport(this.state, contributions, unattributedDiagnostics);
  }

  /** Assembles the report body a derivation consumes, leaving the digest to `assemble`. */
  assembleBody(
    contributions: readonly RuleContribution[],
    unattributedDiagnostics: readonly Diagnostic[] = [],
  ): ReportFacts {
    return assembleBody(this.state, contributions, unattributedDiagnostics);
  }

  /** Every field any rule of this evaluation considered, in first-read order. */
  considered(): readonly FieldRef[] {
    return this.state.reader.considered();
  }

  /** The diagnostics this evaluation recorded outside any rule's own evaluation. */
  unattributedDiagnostics(): readonly Diagnostic[] {
    return this.state.diagnostics.filter(
      (diagnostic) => !this.state.diagnosticOwners.has(diagnostic),
    );
  }

  /**
   * The access answer this evaluation resolved: the projection its report
   * renders and the session writes it applied, so a projection of this snapshot reads one
   * answer instead of resolving the overlay a second time.
   */
  snapshotAccess(): SnapshotAccess {
    return this.state.reader.snapshotAccess();
  }

  /** The access window this evaluation resolved, so a derived state reads the same answer. */
  accessWindow(): AccessWindow {
    return this.state.accessWindow;
  }

  /**
   * Why each rule binding that came back `UNKNOWN` did, `RULES-2.1.1`.
   *
   * The report is the authority for which row identities may be stated. A cause for any other
   * row goes row-less, both to withhold that identity and to merge its facts into the row-less
   * result readiness classifies. Internal rule addressing keeps the raw key.
   */
  undecidedCauses(report: ReportFacts): ReadonlyMap<string, readonly UndecidedBinding[]> {
    const causes = this.state.reader.undecidedCauses();
    if (causes.size === 0) return causes;
    const statedByRule = new Map<string, Set<string>>();
    for (const result of report.rules) {
      if (result.rowKey === undefined) continue;
      const keys = statedByRule.get(result.ruleId) ?? new Set<string>();
      keys.add(rowKeyToken(result.rowKey));
      statedByRule.set(result.ruleId, keys);
    }
    return new Map(
      [...causes].map(([ruleId, bindings]) => {
        const stated = statedByRule.get(ruleId);
        return [
          ruleId,
          bindings.map((binding) => {
            if (binding.rowKey === undefined || stated?.has(rowKeyToken(binding.rowKey)) === true) {
              return binding;
            }
            return {
              refused: binding.refused,
              missingInput: binding.missingInput,
              handoff: binding.handoff,
              engineError: binding.engineError,
            };
          }),
        ];
      }),
    );
  }

  /** The writer entries that actually own values after the pass, including per-row entries. */
  computedValues(): ComputedValues {
    return this.state.computed;
  }

  /**
   * Rule results produced while a `defaultCompute` companion override was active (`RULES-2.1.8`).
   * Derived from the single `resolveWriter` sideband and never placed on sealed `RuleResult`.
   */
  overriddenResults(): ReadonlySet<RuleResult> {
    const overridden = new Set<RuleResult>();
    for (const outcome of this.state.ruleOutcomes.values()) {
      if (outcome.overridden === undefined) continue;
      for (const result of outcome.overridden) overridden.add(result);
    }
    return overridden;
  }

  /** The fields a gate rule's own reads were refused, in read order. */
  gateDenials(ruleId: string): readonly string[] {
    return this.state.gateDenialsByRule.get(ruleId) ?? [];
  }

  /**
   * The declared fields a hidden layout section places, `MODEL-3.1.9`.
   *
   * The section predicates are evaluated through this evaluation's presentation channel, so a
   * read they make stays out of the report and an undecided condition leaves the section
   * visible. Readiness consumes the answer as it consumes a hidden field's.
   */
  layoutHidden(): ReadonlySet<string> {
    if (!declaresSectionVisibility(this.state.compiled)) return new Set<string>();
    // A dedicated evaluation for the presentation channel, as `evaluatePresentation` uses: the
    // reads a section predicate makes must not enter the report this evaluation already
    // assembled, and its diagnostics must not join this one's.
    const presentation = new Evaluation(this.state.compiled, this.state.input, this.state.env);
    return layoutHiddenFields(this.state.compiled, presentation.presentation());
  }

  /** The audit trail of this evaluation's explain(): what each rule read and resolved. */
  explanation(): EvaluationExplanation {
    return explanationOf(this.state);
  }

  /**
   * The presentation-only projection of this evaluation, `MODEL-3.1.11`.
   *
   * It prepares the computed overlay so a chrome read sees the same value a rule would, then
   * answers field visibility, access and expression values from this evaluation's own reader.
   * A caller uses a dedicated `Evaluation` for it: the reads this projection makes are recorded
   * here and discarded with the evaluation, never appended to a report.
   */
  presentation(): PresentationReads {
    prepareComputed(this.state, (rule) => evaluateRuleOnce(this.state, rule));
    const state = this.state;
    // One chrome expression spends its own node allowance, so a long layout never charges the
    // rules that ran before it.
    const evaluate = (node: ExprNode): Evaluated => {
      const previous = state.evaluator.beginRule();
      try {
        return state.evaluator.evaluate(node);
      } finally {
        state.evaluator.endRule(previous);
      }
    };
    return {
      fieldVisible: (fieldId: string): boolean => isFieldVisible(state, fieldId),
      fieldHidden: (fieldId: string): boolean => {
        const path = state.reader.declarationPathOf(fieldId);
        return (
          state.reader
            .walked(path)
            ?.declared.some((id) => state.reader.accessFor({ fieldId: id }) === 'hidden') ?? true
        );
      },
      outcomeOf: (node: ExprNode): Outcome => {
        const withheldMark = state.reader.taintMark();
        try {
          const evaluated = evaluate(node);
          // A visible rule does not stop an expression reading a withheld value, but chrome is
          // output just like a report payload: a value *delivery* withholds must not decide what
          // is shown. A `write_only` value this session wrote is delivered, so it still decides
          // (`[ACCESS-1.3.1]`) — the value it decides about is never stated either way.
          if (state.reader.deliveryTaintedSince(withheldMark).length > 0) return 'UNKNOWN';
          return state.evaluator.statusOf(evaluated);
        } catch (error) {
          // Chrome fails visible: an undecided or failed predicate never hides the form.
          if (!(error instanceof AxiomError)) throw error;
          return 'UNKNOWN';
        }
      },
      valueOf: (node: ExprNode): WireValue | undefined => {
        const withheldMark = state.reader.taintMark();
        try {
          const evaluated = evaluate(node);
          if (evaluated.kind === 'absent' || isUndetermined(evaluated.value)) return undefined;
          if (state.reader.taintedSince(withheldMark).length > 0) return undefined;
          return evaluated.value;
        } catch (error) {
          // A readout that cannot be evaluated renders as absent rather than as a default; the
          // channel is isolated, so there is no report to carry the engine error to.
          if (!(error instanceof AxiomError)) throw error;
          return undefined;
        }
      },
    };
  }
}
