import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { ReportFacts, EvaluatedSuggestion, RuleResult, WireValue } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { AccessWindow } from '../access/window.js';
import type { ComputedValues } from '../reader.js';
import type { UndecidedBinding } from '../undecided.js';
import { Evaluation } from '../rule/runner.js';
import { assertArtifactReceipt } from '../receipt.js';
import { NO_FORM_STATE_OPTIONS } from './options.js';
import type { FormStateOptions } from './options.js';

/**
 * One form evaluation: the canonical report, the access answer it resolved and the record it
 * read.
 *
 * The snapshot is what `deriveFormState` consumes. It is obtained from one `Evaluation`, so
 * the report and the access answer cannot come from two different overlays, and the raw
 * record stays inside the derivation: a derived state never carries a withheld value.
 */
export interface FormSnapshot {
  readonly report: ReportFacts;
  readonly access: AccessWindow;
  /** The writer entries that own values after evaluation; an absent default has no entry. */
  readonly computed: ComputedValues;
  readonly input: EvaluationInput;
  /**
   * The expected row count each `rowsFrom` array declares, `MODEL-2.1.22`.
   *
   * The expression is evaluated once per record, on the same reader the rules used, after the
   * writers have produced their values. A field absent from this map declares no `rowsFrom`.
   */
  readonly rowCounts: ReadonlyMap<string, RowCountEvaluation>;
  /**
   * Each declared option's availability, keyed by the binding's runtime key (`fieldKey`).
   *
   * It is evaluated once per record, on the same reader the rules use, after the writers have
   * produced their values, `RULES-7.1.2`. A binding whose field declares no availability states
   * no entry, and a binding entry states only the options whose condition did not decide
   * `available`. Derivation reads this answer; it never evaluates a condition again.
   */
  readonly optionAvailability: ReadonlyMap<string, OptionAvailabilityBinding>;
  /**
   * The declared fields a layout `section` whose `visibleWhen` decided `FAIL` places,
   * `MODEL-3.1.9`.
   *
   * It is presentation's answer, not a data-visibility rule: the value still evaluates and its
   * submission policy still applies. Readiness reads it to leave an off-screen field's blockers
   * out of the verdict, exactly as it reads a hidden field's. A snapshot from an artifact with
   * no conditional section states the empty set.
   */
  readonly layoutHidden: ReadonlySet<string>;
  /**
   * Why each rule binding that came back `UNKNOWN` did, keyed by rule id, `RULES-2.1.1`.
   *
   * The report states `UNKNOWN` and nothing more, because that is the sealed contract: an
   * access-denied read stays `UNKNOWN` in it. Readiness needs the cause the report may not carry,
   * so the evaluation states it beside the report: a binding whose reads were only refused is
   * skipped, and one that also read an unfilled input stays an open question. A rule that decided
   * every row states no entry.
   */
  readonly undecided: ReadonlyMap<string, readonly UndecidedBinding[]>;
  /**
   * Rule results produced while a `defaultCompute` companion override was active (`RULES-2.1.8`).
   * Derived from the single `resolveWriter` sideband and kept off sealed `RuleResult`.
   */
  readonly overridden?: ReadonlySet<RuleResult> | undefined;
}

/** The evaluated expected count of one `rowsFrom` array. */
export type RowCountEvaluation =
  | { readonly kind: 'expected'; readonly expected: number }
  | { readonly kind: 'undetermined' }
  | {
      readonly kind: 'refused';
      readonly reason: 'integer' | 'negative' | 'ceiling';
      readonly value: number;
    };

/**
 * One declared option's availability, `RULES-7.1.1`.
 *
 * An option the map does not state is available: an absent `availableWhen` and a condition that
 * decided true are the same answer, so neither costs an entry. An undetermined option is never
 * treated as available, so the two negative answers are stated.
 */
export type OptionAvailabilityAnswer =
  | {
      readonly code: string | number;
      readonly kind: 'unavailable';
      /** The sentence the declaration states, when it states one; the host writes it otherwise. */
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      /**
       * Present as `true` when `unavailableParams` was omitted because an expression read a
       * `write_only` or otherwise withheld binding (`RULES-1.1.8`, `ACCESS-1.3.4`).
       */
      readonly paramsWithheld?: true;
      /**
       * The alternatives this option offers for the held code, `RULES-7.1.4`.
       *
       * Evaluated only when the record holds this code and the option is unavailable, so an
       * answer that survives the access filter is data a host applies rather than source text.
       */
      readonly suggestions?: readonly EvaluatedSuggestion[];
    }
  | {
      readonly code: string | number;
      readonly kind: 'undetermined';
      /** Why the condition decided neither way: a server handoff, or an unanswered read. */
      readonly cause: 'deferred' | 'unknown';
    };

/** One binding's declared availability, in declaration order, `RULES-7.1.2`. */
export interface OptionAvailabilityBinding {
  /** Every declared option whose condition did not decide `available`. */
  readonly options: readonly OptionAvailabilityAnswer[];
  /**
   * The answers above whose code the record holds, in declaration order.
   *
   * Readiness reads this list and no other: a code the record does not hold blocks nothing and
   * opens no question, while a held unavailable code is a decided failure and a held
   * undetermined one is an open question.
   *
   * A row whose list read decided nothing states every conditioned code here. The code the
   * binding would hold is the value the device could not read, so the one honest answer is that
   * every conditioned code is held: readiness then opens a question for each instead of
   * claiming the record holds a code the read never reached. A binding whose value delivery
   * withholds states nothing here, because the code it holds is the value `ACCESS-1.3.4`
   * refuses to name.
   */
  readonly held: readonly OptionAvailabilityAnswer[];
}

/**
 * Evaluates one record and keeps the snapshot its derived state reads, `[ENGINE-7.1.5]`.
 *
 * This is the evaluation half of `describeFormState`: one `Evaluation` produces the report,
 * its diagnostics and the exact access window the reader used, so a caller that later asks
 * a derived question asks it of the same answer the report states.
 *
 * `options.identity` reaches the evaluation as well as the derivation. An assigned array's rows
 * are named by the host's manifest, so an evaluation without it cannot address a row: it states
 * one row-less result where the derivation — handed the manifest — states one per row. That is
 * two answers to one question, and the report a caller reads would disagree with the fields
 * derived from it.
 */
export function evaluateForm(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): FormSnapshot {
  assertArtifactReceipt(compiled);
  const identity = options.identity;
  const evaluation = new Evaluation(
    compiled,
    input,
    env,
    identity === undefined ? {} : { assignedRowKeys: (fieldId: string) => identity.get(fieldId) },
  );
  const report = evaluation.runBody();
  return {
    report,
    access: evaluation.accessWindow(),
    computed: evaluation.computedValues(),
    input,
    rowCounts: evaluation.rowCounts(),
    optionAvailability: evaluation.optionAvailability(),
    undecided: evaluation.undecidedCauses(report),
    // Presentation is the authority for a section predicate; this evaluation owns the reader
    // that answers it, so readiness and the painted page cannot disagree about the same record.
    layoutHidden: evaluation.layoutHidden(),
    overridden: evaluation.overriddenResults(),
  };
}
