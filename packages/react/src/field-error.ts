import type { OPTION_NO_LONGER_ELIGIBLE } from '@azx-pbc/axiom-runtime';
import type {
  FieldAccess,
  FieldRef,
  ScreenOutcome,
  ScreenReason,
  Severity,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/** A failure a `validate` rule reported, or the same rule left to a server that has not run. */
export interface RuleFieldError {
  readonly kind: 'validate' | 'deferred';
  /** Whether this failure stops a submission on this device. */
  readonly blocking: boolean;
  readonly severity: Severity;
  readonly status: 'FAIL' | 'UNKNOWN' | 'DEFERRED';
  readonly messageKey: string;
  readonly ruleId: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
}

/**
 * A required binding the record does not hold a value for.
 *
 * Only the runtime's decided `missing` is this error. `undetermined` — a server-tier answer
 * this device cannot settle, or a value it withholds on the server's behalf (`redacted`) — is
 * not a failure the user can fix, so it is reported by the form's `ready`/`hasDeferredChecks`
 * and never as a blocking field error.
 *
 * The identity is the same one the runtime's `required` blocker names: a control can show
 * which binding, and a summary can link the row's own control, without a second key list.
 */
export interface RequiredFieldError {
  readonly kind: 'required';
  readonly blocking: true;
  readonly status: 'FAIL';
  readonly missing: 'missing';
  readonly fieldId: string;
  readonly rowKey?: string | number;
  /**
   * The row's own name, when its key is one the reader can see.
   *
   * A natural or value key is authored text; a key the host minted addresses the row and names
   * nothing, so it is omitted rather than printed into a sentence.
   */
  readonly rowName?: string;
  /**
   * The sentence the artifact's `required` rule declared, when it declared one. Absent by
   * design otherwise: the host writes the sentence for a value the artifact names no message.
   */
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
}

/**
 * An array whose entry count is outside its declared `minItems`/`maxItems`, `MODEL-2.1.17`.
 *
 * It is a decided blocking fact with no artifact message: the host writes the sentence, naming
 * the array and the count in the host's own words. `count` and `limit` are stated so the host
 * can interpolate both without re-reading the record.
 */
export interface CardinalityFieldError {
  readonly kind: 'cardinality';
  readonly blocking: true;
  readonly status: 'FAIL';
  readonly bound: 'minItems' | 'maxItems';
  readonly count: number;
  readonly limit: number;
}

/**
 * A value the record holds that the field's option domain refuses.
 *
 * The code is the runtime's vocabulary for it, `OPTION_NO_LONGER_ELIGIBLE` ([DATA-5.1.3]): the
 * selected value is still in the record and the field states which one the domain refuses, so a
 * host can name it, clear it, or leave it for the user to change. It covers a declared domain
 * and a loaded one alike — the question is the same: does the domain offer this value?
 */
export interface InvalidValueFieldError {
  readonly kind: 'invalid-value';
  readonly code: typeof OPTION_NO_LONGER_ELIGIBLE;
  readonly blocking: true;
  readonly status: 'FAIL';
}

/**
 * The control shows no value because the resolved access withholds it.
 *
 * It states a `masked`, `hidden` or `write_only` value — the withholdings the access answer
 * decides. A `redacted` value is withheld by the server, not by access, and is not this error
 * even on a binding whose access withholds a write: the user still cannot read the value, but
 * the reason is the server's redaction and the host needs no "not editable" claim.
 *
 * This is UI consistency, never enforcement (`[ACCESS-7.1.1]`): it never blocks a submission,
 * and the server rejects a write to a withheld field independently.
 */
export interface AccessFieldError {
  readonly kind: 'access';
  readonly blocking: false;
  readonly access: FieldAccess;
}

/**
 * One item of a gate that decided this submission may not proceed.
 *
 * A gate item appears in the form-level `blockers` and in the `blockers` argument of
 * `onInvalid`, never in a binding `errors` list: it names no binding a control could paint.
 */
export interface GateFieldError {
  readonly kind: 'gate';
  readonly blocking: true;
  readonly messageKey: string;
  readonly gateId: string;
  readonly itemId: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
  /** The fields the failed gate item read (or that its folded `rule_ok` rule read), when any. */
  readonly fields?: readonly FieldRef[];
}

/**
 * A block-severity screen that did not pass.
 *
 * The screen names the sentence its rule declared and every reason the report states, so a host
 * renders the author's words instead of inventing a form-level apology. `messageKey` is the
 * declared key, or the screen's own rule id when the artifact declared none: a host translates
 * one member either way, and a missing catalogue entry then shows the rule id rather than an
 * empty sentence. A reason carries its own key and params (`RULES-2.1.3`), authored and engine
 * causes alike, so each is translated on its own rather than folded into the screen's sentence.
 */
export interface ScreenFieldError {
  readonly kind: 'screen';
  readonly blocking: true;
  readonly screenId: string;
  /** The declared sentence, or `screenId` when the artifact declared none. */
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
  readonly outcome: ScreenOutcome;
  readonly reasons: readonly ScreenReason[];
}

/**
 * The last value a control tried to write that the session refused because it would give two
 * rows one identity.
 *
 * It is not blocking: the record still holds the value the binding showed, and that record is
 * valid, so a submission is unaffected. It is the *entry* that failed, which is why the error
 * carries the runtime's code and the key the entry would have shared rather than a
 * `messageKey` the artifact never declared. A control announces it beside itself; the next
 * successful write to the binding, a structural change to its array, or a reset clears it.
 */
export interface RowKeyFieldError {
  readonly kind: 'row-key';
  readonly blocking: false;
  readonly status: 'FAIL';
  readonly code: 'ROW_KEY_DUPLICATE';
  /** The sibling key the refused entry would have duplicated, kept as identity. */
  readonly rowKey: string | number;
  /** The row's own name when its key is authored text; omitted when the host minted it. */
  readonly rowName?: string;
}

/**
 * One reason a binding, or the form, cannot be submitted as it stands.
 *
 * The union is tagged by `kind` so a host can exhaust it: rule failures carry the artifact's
 * `messageKey`, a missing required value carries the binding it names (and the artifact's
 * sentence only when a `required` rule declared one), while the reasons the artifact states no
 * message for carry the fact instead — inventing a key for them would create an i18n contract
 * no artifact declares.
 */
export type FieldError =
  | RuleFieldError
  | RequiredFieldError
  | CardinalityFieldError
  | InvalidValueFieldError
  | AccessFieldError
  | GateFieldError
  | ScreenFieldError
  | RowKeyFieldError;
