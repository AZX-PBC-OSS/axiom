import type { DiagnosticCode, WireValue } from '../model/types.js';
import type { FormStateOptions } from './state/options.js';

/**
 * What an overridden `defaultCompute` would have produced had its companion override been
 * inactive, `spec/semantics/rules-v1.md` `RULES-2.1.8`.
 *
 * The evidence belongs to the explanation channel alone: a sealed report states the value the
 * field holds, and this states the default the override displaced. It is a leaf module because
 * the writer resolution, the rule-result folds and the report assembly all name these types,
 * and an evidence shape that imported any of them would close a cycle around the very pass it
 * describes.
 */

/** The facts every pre-override `defaultCompute` evidence entry states. */
export interface PreOverrideDefaultBase {
  readonly ruleId: string;
  /** The field the writer owns: the target member for an item rule, the field otherwise. */
  readonly targetFieldId: string;
  /** The companion field whose value made the override active (`RULES-2.1.8`). */
  readonly overrideFieldId: string;
  /**
   * The row this evidence is about, present only where an engine output may state it.
   *
   * A natural key is the record's own data, so a key quoting refuses is one no evidence entry
   * spells even though the row is still explained (`[ACCESS-1.3.4]`).
   */
  readonly rowKey?: string | number;
  readonly overridden: true;
}

/**
 * The default one overridden writer would have produced, as far as the report may state it.
 *
 * The arms are the three answers an audit reader needs: the value the default would have
 * written, the reason no value exists, or `withheld` because producing the value required a
 * binding this device may not state. `withheld` outranks both an undetermined result and an
 * error: a value derived from a value the report may not quote is itself one it may not quote,
 * and the cause of the refusal is not a fact the evidence may trade for the disclosure.
 */
export type PreOverrideDefaultEvidence = PreOverrideDefaultBase &
  (
    | {
        readonly outcome: 'value';
        readonly value: WireValue;
        /** Lowercase SHA-256 hex digest of RFC 8785 canonical JSON of `value`. */
        readonly canonicalDigest: string;
      }
    | {
        readonly outcome: 'undetermined';
        readonly status: 'UNKNOWN';
        readonly reason: 'absent';
      }
    | {
        readonly outcome: 'undetermined';
        readonly status: 'UNKNOWN' | 'DEFERRED';
        readonly reason: 'sentinel';
      }
    | {
        readonly outcome: 'undetermined';
        readonly status: 'UNKNOWN';
        readonly reason: 'error';
        readonly code: DiagnosticCode;
      }
    | {
        readonly outcome: 'withheld';
      }
  );

/**
 * The opt-in for evaluating one field's overridden `defaultCompute` rules on demand, rather than
 * for the whole-record `explain()` call.
 *
 * Kept apart from {@link ExplainOptions} so a door that explains one field states only the one
 * choice it makes: the derivation options a whole-record explanation accepts name facts a
 * session has already resolved.
 */
export interface ExplainFieldOptions {
  /**
   * Evaluate the field's overridden `defaultCompute` rules on an isolate and report what each
   * default would have produced. Defaults to `false`, which performs no extra work.
   */
  readonly includePreOverrideDefaults?: boolean | undefined;
}

/**
 * What a caller may hand `explain()`.
 *
 * It is the same derivation seam `evaluate()` and every other door take, so a host can hand one
 * options object to all of them. `explain()` derives no form state, so the only derivation
 * member it reads is `identity`, which names an assigned array's rows for the report it explains.
 * The pre-override opt-in is explanation-only; a sealed report never states it.
 */
export interface ExplainOptions extends FormStateOptions, ExplainFieldOptions {}
