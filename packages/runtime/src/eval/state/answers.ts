import type { EvaluatedSuggestion, WireValue } from '../../model/types.js';

/**
 * The evaluated answers a form snapshot carries beside the report.
 *
 * The evaluator produces these on the same reader the rules used, and the snapshot publishes them
 * for derivation to read rather than re-evaluate. They live apart from `snapshot.ts` because the
 * rule runner and the option-availability pass both read them while the snapshot constructs the
 * runner: a type-only edge back to the snapshot would still close a module cycle.
 */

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
