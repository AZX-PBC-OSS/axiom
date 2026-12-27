import type {
  CompiledField,
  FieldRef,
  GateItemResult,
  RuleResult,
  EvaluatedSuggestion,
  ScreenOutcome,
  ScreenReason,
  Severity,
  WireValue,
  Outcome,
} from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { isWireArray } from '../../model/values.js';
import { rowKeyToken } from '../../model/wire.js';
import { diagnosticDoc } from '../../expr/diagnostics.js';
import { meetAccess } from '../access/overlay.js';
import { fieldKey } from '../access/projection.js';
import { declarationOf, rowKeyOfItem } from '../addressing.js';
import { gateOutcome } from '../gate.js';
import type { GateVerdict } from '../gate.js';
import { presenceOfBinding, rawAt, readValueAt, requiredStatus } from './field-state.js';
import type {
  DecimalScale,
  DerivedRules,
  FormFieldState,
  FormRowState,
  MediaConstraints,
  RowAddressing,
} from './field-state.js';
import type { FormSnapshot } from './snapshot.js';
import type { UndecidedCauses } from '../undecided.js';
import type { FormStateOptions } from './options.js';
import type { ValueState } from './value-state.js';
import {
  heldValuesOf,
  holdsItem,
  hostOptionCode,
  hostUnavailableItems,
} from './unavailable-options.js';

/**
 * The five verdicts a gate can present, `[ENGINE-7.1.5]`: the four the gate surface reports,
 * plus the one a gate its `activeWhen` switched off states. The status-to-verdict answer is
 * `gateOutcome`, the same table `evaluateGate` reads, so a derived state and the gate surface
 * cannot present one status as two verdicts.
 */
export type GateOutcome = GateVerdict | 'INACTIVE';

/** One declared gate's state, with the items it folded. */
export interface FormGateState {
  readonly gateId: string;
  readonly hard: boolean;
  /**
   * The gate's effective severity. Only a `block` gate can refuse the submission; a `warn`
   * or `info` gate still reports its own outcome, but readiness does not turn it into a
   * blocker (`RULES-1.1.5`).
   */
  readonly severity: Severity;
  /** The gate rule's own status, before the verdict's presentation. */
  readonly status: Outcome;
  readonly outcome: GateOutcome;
  readonly items: readonly GateItemResult[];
}

/** One declared screen's state. */
export interface FormScreenState {
  readonly screenId: string;
  readonly severity: Severity;
  /**
   * The sentence the artifact declared for this screen, when it declared one.
   *
   * The evaluated rule result states this key, including its selected withheld alternate; the
   * declaration is the fallback when no result exists. A host that renders a blocked screen
   * translates this key, and an artifact that declared none leaves the screen's own rule id as
   * the visible fallback. The same key is stated on the `screen` arm of
   * `FormUndeterminedCheck`, so a decided and an undecided screen are named alike.
   */
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
  readonly outcome: ScreenOutcome;
  readonly reasons: readonly ScreenReason[];
}

/**
 * One block-severity check this device could not decide.
 *
 * It is not a blocker: a blocker is a decided refusal, and this is the absence of a decision
 * (`RULES-2.1.1`, `RULES-2.1.9`). It still refuses the submission, under the `UNDETERMINED`
 * verdict, because a device that cannot answer "at least one row" must not pass the record on
 * as though it had. `kind` names the check, and the message key the artifact declared lets a
 * host say which question is open.
 */
export type FormUndeterminedCheck =
  | {
      readonly kind: 'rule';
      readonly ruleId: string;
      readonly fieldId?: string;
      readonly rowKey?: string | number;
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
    }
  | {
      readonly kind: 'required';
      readonly fieldId: string;
      readonly rowKey?: string | number;
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
    }
  | {
      readonly kind: 'screen';
      readonly screenId: string;
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
    }
  | {
      /**
       * A block-severity gate, or one of its items, that did not decide.
       *
       * The gate's own *surface* verdict stays `BLOCKED` for an undecided status
       * (`gateOutcome`), because `evaluateGate` has no undecided arm by design. Readiness is the
       * place the distinction belongs: an undecided gate is not a cause the respondent got
       * wrong, so it is listed here rather than in `blockers`. `itemId` is present when one
       * item could not be decided, and absent when the gate's own expression could not.
       */
      readonly kind: 'gate';
      readonly gateId: string;
      readonly itemId?: string;
    }
  | {
      /**
       * A held option code whose availability condition decided neither way, `RULES-7.1.1`.
       *
       * It is an open question rather than a failure: the record may not submit while the device
       * cannot say whether the code it holds may be used, and `cause` says whether a server
       * handoff or an unanswered read left it undecided. A code the record does not hold is not a
       * check, and an unavailable held code is a decided blocker instead (`RULES-7.1.6`).
       */
      readonly kind: 'unavailableOption';
      readonly fieldId: string;
      readonly rowKey?: string | number;
      readonly code: string | number;
      /** The label key the declaration or the loaded page states for the code, when it states one. */
      readonly labelKey?: string;
      readonly cause: 'deferred' | 'unknown';
    };

/**
 * One block-severity check the overlay skipped, `RULES-2.1.1`.
 *
 * A check whose only undecided cause is a read this device may not perform is not an open
 * question and is not a pass: no respondent action decides it, so readiness leaves it out of
 * both lists. A host that paints the report's rule results must leave it out too, which is why
 * the classification travels here rather than being re-derived from the report's `UNKNOWN`.
 */
export type FormSkippedCheck =
  | {
      readonly kind: 'rule';
      readonly ruleId: string;
      readonly fieldId?: string;
      readonly rowKey?: string | number;
    }
  | { readonly kind: 'screen'; readonly screenId: string }
  | { readonly kind: 'gate'; readonly gateId: string; readonly itemId?: string };

/**
 * A computed value the engine could not decide.
 *
 * It is stated for the host and never refuses a submission: a writer is not a check the
 * respondent can satisfy, and `RULES-2.1.7` says an undetermined computation writes `null` and
 * reports its status rather than a substituted value. An author who needs the total to be a
 * requirement declares `required` on it, which then answers `undetermined` here.
 */
export interface FormUndeterminedComputation {
  readonly fieldId: string;
  readonly rowKey?: string | number;
}

/**
 * One thing that stops a submission.
 *
 * Only a decided `FAIL` is a rule blocker: a `DEFERRED` server check is a handoff, not a
 * refusal, and `ready` can be true while `hasDeferredChecks` reports one. A missing required
 * value is the exception to "a blocker is a rule failure": the rule's condition fired, so its
 * result is `PASS`, and the failure is the field's `missingRequired`. It carries its own kind
 * and the binding it names, so a summary can attribute the refusal to a control instead of
 * reading a second list of keys.
 */
export type FormBlocker =
  | {
      readonly kind: 'rule';
      readonly ruleId: string;
      readonly fieldId?: string;
      readonly rowKey?: string | number;
      readonly messageKey: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
      /**
       * The alternatives the failing rule offers, `RULES-6.1.3`.
       *
       * They are the ones the report's result for this failure carries, so a host that paints a
       * blocker can offer what applying would clear it with. Absent when the artifact declares
       * none, when the rule did not fail, and when every alternative named a target or read a
       * value the access boundary withholds: a disabled stub is still an answer about a value the
       * reader may not see. The engine applies none of them; the write guard stays authoritative.
       */
      readonly suggestions?: readonly EvaluatedSuggestion[];
    }
  | {
      readonly kind: 'required';
      /**
       * The field the requirement names; a container's own requirement names the container.
       *
       * There is deliberately no `ruleId`: a requirement blocks because its condition decided
       * `PASS` and presence did not, so no rule failed to name (`RULES-2.1.5`). Several rules
       * may hold one field's requirement at once and the derivation folds them into one answer,
       * so a single id here would attribute the gap to a rule that did not decide it. The
       * binding is the identity a caller can act on.
       */
      readonly fieldId: string;
      /** The row whose member is missing, when the requirement is one row's. */
      readonly rowKey?: string | number;
      /**
       * The row's own name, when its key is one the reader can see.
       *
       * A natural or value key is authored text, so it is the name a sentence may use. A key the
       * host minted addresses the row and names nothing, and is omitted here rather than printed.
       * The decision is made once, where the declaration's addressing is known, so no renderer
       * inspects a key's spelling.
       */
      readonly rowName?: string;
      /**
       * The sentence a `required` rule declared, when it declared one. A missing required
       * value has no message by design — the host writes the sentence — so this is absent
       * unless the artifact itself supplied one.
       */
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
    }
  | {
      readonly kind: 'gate';
      readonly gateId: string;
      readonly itemId: string;
      readonly messageKey: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
      /**
       * The fields the failed gate item read (or that its folded `rule_ok` rule read), when any.
       */
      readonly fields?: readonly FieldRef[];
    }
  | {
      /**
       * An array whose entry count is outside its declared range, `MODEL-2.1.17`.
       *
       * It is a decided blocker with no artifact message: the host writes the sentence, as it
       * does for a missing required value. The count and the limit are stated so the sentence
       * can name both without re-reading the record.
       */
      readonly kind: 'cardinality';
      readonly fieldId: string;
      readonly bound: 'minItems' | 'maxItems';
      readonly count: number;
      readonly limit: number;
    }
  | {
      /**
       * A `decimal` value whose canonical text carries more fractional digits than its
       * declared bound, `MODEL-2.1.27`.
       *
       * It is a decided blocker with the sentence the declaration required, because the fact
       * is not a rule: there is no `validate` result to name, so the artifact carries
       * `maxScaleMessageKey` and this blocker states it. `value` is the canonical decimal text,
       * `scale` the fractional digits it carries, and `limit` the declared bound.
       */
      readonly kind: 'scale';
      readonly fieldId: string;
      readonly member: 'maxScale';
      readonly limit: number;
      readonly scale: number;
      readonly value: string;
      readonly messageKey?: string;
      readonly rowKey?: string | number;
    }
  | {
      /**
       * A captured media value that violates a declared constraint, `MODEL-2.1.20`.
       *
       * Like a count, it is a decided fact with no artifact message: the host writes the
       * sentence. The limit and the offending value are stated so the sentence can name both
       * without re-reading the record: the admitted media types, or the byte bound, and the
       * captured `mime` or `byteSize`. `index` names the element of an array field, and
       * `rowKey` names the row when the capture is an array member.
       */
      readonly kind: 'media';
      readonly fieldId: string;
      readonly member: 'accept';
      readonly limit: readonly string[];
      readonly value: string;
      readonly index?: number;
      readonly rowKey?: string | number;
    }
  | {
      readonly kind: 'media';
      readonly fieldId: string;
      readonly member: 'minBytes' | 'maxBytes';
      readonly limit: number;
      readonly value: number;
      readonly index?: number;
      readonly rowKey?: string | number;
    }
  | {
      /**
       * An array whose declared `rowsFrom` expected count differs from its length, or whose
       * count expression refuses (`MODEL-2.1.22`).
       *
       * Like a count bound it is a decided fact with no artifact message: the host writes the
       * sentence. `source` is the authored expression, so a host can say "three names, three
       * rows"; `reason` is present when the count itself was refused rather than merely
       * different, and `ceiling` names the admitted maximum.
       */
      readonly kind: 'rowCount';
      readonly fieldId: string;
      readonly expected: number;
      readonly actual: number;
      readonly source: string;
      readonly reason?: 'integer' | 'negative' | 'ceiling';
      readonly ceiling?: number;
    }
  | {
      /**
       * A held value the field's declaration refuses, `[DATA-5.1.3]`, `[ENGINE-7.1.5]`.
       *
       * A closed option domain refuses a stale selection; a wire declaration refuses a value
       * whose shape or declared domain it does not admit (a money scale, a quantity unit). It is
       * a decided refusal with no artifact message — a stale option code after a domain change,
       * or a stored value no reader can admit — so the host writes the sentence. `value` is the
       * canonical held value when the refusing domain left one to state; a wire refusal has none,
       * because the declaration rejected it, and `path` names the member the reader refused.
       * `rowKey` names the row when the value lives in an array member.
       */
      readonly kind: 'invalidOption';
      readonly fieldId: string;
      readonly value?: WireValue;
      readonly path?: string;
      readonly rowKey?: string | number;
    }
  | {
      /**
       * A block-severity screen that decided the record needs a human, `RULES-2.1.3`.
       *
       * `SCREEN_FAIL` and `SCREEN_REFER` are both refusals; the outcome and the reasons are
       * stated so the host can name the rule and its causes without reading the screen report
       * again. A screen that merely decided `SCREEN_PASS`, or could not decide at all, is not a
       * blocker.
       */
      readonly kind: 'screen';
      readonly screenId: string;
      readonly outcome: 'SCREEN_FAIL' | 'SCREEN_REFER';
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
      readonly reasons: readonly ScreenReason[];
    }
  | {
      /**
       * A held option code the domain offers and this record may not choose, `RULES-7.1.6`.
       *
       * It is a decided local failure, exactly as `invalidOption` is, so the form is `BLOCKED`
       * and never `UNDETERMINED` on this count. `code` names the held code, and `rowKey` names the
       * row when the field is a record-array member. `messageKey` and `params` carry the sentence
       * the declaration or the host page stated; a host that supplies none writes its own, as it
       * does for a missing required value. `suggestions` are the alternatives the option offers
       * for the held code (`RULES-7.1.4`), already evaluated and access-filtered; the engine
       * applies none of them. The held value itself is never cleared or replaced.
       */
      readonly kind: 'unavailableOption';
      readonly fieldId: string;
      readonly rowKey?: string | number;
      readonly code: string | number;
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
      readonly suggestions?: readonly EvaluatedSuggestion[];
    };

/**
 * The one verdict a host gates a submission on.
 *
 * `SUBMIT` means this device found nothing blocking and nothing undecided; it is still a local
 * proposal, and a `hasDeferredChecks` record is a handoff the server must settle. `BLOCKED`
 * means at least one thing this device *can* see is decided against the record, and the
 * blockers name it. `UNDETERMINED` means nothing decided is wrong, but at least one
 * block-severity check could not be decided: the form is undecided, not wrong, and
 * `undeterminedChecks` names every open question. The report's own status, a gate's `OPEN`
 * badge and local readiness are all *inputs* to this fold, never separate answers a host has
 * to combine.
 */
export type SubmissionVerdict = 'SUBMIT' | 'BLOCKED' | 'UNDETERMINED';

/**
 * The readiness facts a host gates on, stated apart from the report's `status`.
 *
 * It is the subset of `FormState` an admission decision reads: the verdict, the decided blockers,
 * the open checks and whether a server handoff remains. `evaluate()` states it beside the sealed
 * report as `readiness`; `submissionVerdict()` states the same answer as its `outcome` and `form`.
 * `status` is the rules fold and is never this answer.
 */
export interface Readiness {
  readonly verdict: SubmissionVerdict;
  readonly ready: boolean;
  readonly blockers: readonly FormBlocker[];
  readonly undeterminedChecks: readonly FormUndeterminedCheck[];
  /** Every check the access answer skipped, so a host never paints one as passed or failed. */
  readonly skippedChecks: readonly FormSkippedCheck[];
  readonly hasDeferredChecks: boolean;
}

/** The readiness answer, distinct from the report's own folded status. */
interface FormReadiness {
  readonly gates: readonly FormGateState[];
  readonly screens: readonly FormScreenState[];
  readonly blockers: readonly FormBlocker[];
  /**
   * Whether the local readiness fold is clean. It is not `report.status`: a hidden field's
   * branch folds into nothing (`RULES-1.1.5`), and a `validate` rule that fails on a hidden
   * field folds there while leaving nothing for a caller to fix (`RULES-2.1.10`).
   *
   * It is a *fact*, not permission. A host gates on `verdict`; `ready` is the local half of
   * that verdict and is stated here so a control can explain it. It is true exactly when
   * `verdict` is `SUBMIT`, so a deferred handoff leaves it true.
   */
  readonly ready: boolean;
  /** Whether a server-tier decision remains, so `SUBMIT` is a handoff rather than a finish. */
  readonly hasDeferredChecks: boolean;
  /**
   * Every block-severity check the device could not decide, in declaration order.
   *
   * The list is the reason an `UNDETERMINED` verdict is not a `SUBMIT`: a host reads it to say
   * which question is open. It is not a second flag beside `verdict`; `hasUndeterminedChecks`
   * exists only because a form can be `BLOCKED` and undecided at once.
   */
  readonly undeterminedChecks: readonly FormUndeterminedCheck[];
  readonly hasUndeterminedChecks: boolean;
  /**
   * Every check the access answer skipped, in declaration order, `RULES-2.1.1`.
   *
   * It is neither a blocker nor an open question: the report keeps stating `UNKNOWN` for the
   * access-denied read, and this is the readiness classification a host reads to leave the check
   * out of a painted result list rather than counting it as unanswered.
   */
  readonly skippedChecks: readonly FormSkippedCheck[];
  /** Every computed value the engine could not decide. Informational, never a refusal. */
  readonly undeterminedComputations: readonly FormUndeterminedComputation[];
  /** The one verdict a host branches on: `SUBMIT` when nothing local blocks or is undecided. */
  readonly verdict: SubmissionVerdict;
}

/**
 * The block-severity diagnostics one report states, indexed by rule and canonical row-key token.
 *
 * Readiness asks whether one result carries a block diagnostic, once per result. Scanning that
 * rule's diagnostic list for each result made an item rule that emits one diagnostic per row
 * O(rows²), so the index answers the same question in a map hit. The row-less flag is the
 * diagnostic that belongs to the whole rule and reaches every result it stated; a row token keeps
 * the integer `1` and the text `"1"` two rows.
 */
interface RuleDiagnostics {
  /** A block diagnostic with no row: it belongs to the whole rule. */
  blockRowless: boolean;
  /** A row-less `ENGINE_ERROR`: the decision itself raised for the whole rule. */
  engineRowless: boolean;
  /** Rows a block diagnostic names. */
  readonly blockRows: Set<string>;
  /** Rows an `ENGINE_ERROR` diagnostic names. */
  readonly engineRows: Set<string>;
}

type DiagnosticIndex = ReadonlyMap<string, RuleDiagnostics>;

function indexDiagnostics(snapshot: FormSnapshot): DiagnosticIndex {
  const index = new Map<string, RuleDiagnostics>();
  for (const diagnostic of snapshot.report.diagnostics ?? []) {
    const ruleId = diagnostic.ruleId;
    if (ruleId === undefined || diagnostic.severity !== 'block') continue;
    let entry = index.get(ruleId);
    if (entry === undefined) {
      entry = {
        blockRowless: false,
        engineRowless: false,
        blockRows: new Set(),
        engineRows: new Set(),
      };
      index.set(ruleId, entry);
    }
    const engine = diagnostic.code === 'ENGINE_ERROR';
    if (diagnostic.rowKey === undefined) {
      entry.blockRowless = true;
      if (engine) entry.engineRowless = true;
      continue;
    }
    const token = rowKeyToken(diagnostic.rowKey);
    entry.blockRows.add(token);
    if (engine) entry.engineRows.add(token);
  }
  return index;
}

/**
 * Whether one result carries a block-severity diagnostic, which makes it a decided refusal.
 *
 * A row-scoped diagnostic names its row, so one row's `ENGINE_ERROR` does not turn another
 * row's undecided answer into a failure. A diagnostic with no row belongs to the whole rule and
 * reaches every result it stated.
 */
function engineFailed(
  diagnostics: DiagnosticIndex,
  ruleId: string,
  rowKey: string | number | undefined,
): boolean {
  const entry = diagnostics.get(ruleId);
  if (entry === undefined) return false;
  if (entry.blockRowless) return true;
  return rowKey !== undefined && entry.blockRows.has(rowKeyToken(rowKey));
}

/**
 * Whether the engine itself failed on `ruleId`, rather than stating a decided diagnostic such
 * as `ROW_IDENTITY`. A branch rule (`visible`, `required`, `enabled`) that raised decided
 * nothing, so the branch it guards is unknown and the record is not admissible; a branch rule
 * answered with any other block diagnostic is the open question the readiness fold states.
 */
function engineErrorFailed(
  diagnostics: DiagnosticIndex,
  ruleId: string,
  rowKey: string | number | undefined,
): boolean {
  const entry = diagnostics.get(ruleId);
  if (entry === undefined) return false;
  if (entry.engineRowless) return true;
  return rowKey !== undefined && entry.engineRows.has(rowKeyToken(rowKey));
}

/**
 * Every result readiness folds for one rule: one per addressed row and every row-less result
 * produced when identity withholding collapsed the public keys.
 *
 * A rule's report is per row, so a question about "the rule" has one answer per row. Reading
 * `firstResult`/`firstUndecided` for an item rule collapsed every row after the first into it: a
 * host painting one line per blocker then left the report's other diagnostics unattached.
 */
function resultsOf(rules: DerivedRules, ruleId: string): readonly RuleResult[] {
  return [
    ...(rules.rowResults.get(ruleId)?.values() ?? []),
    ...(rules.rowlessResults.get(ruleId) ?? []),
  ];
}

/**
 * Derives the gates, screens, blockers and the readiness predicate from one snapshot.
 *
 * `rules` is the derivation's one index of the report, so a rule's own answer is a map hit: the
 * report states one result per rule — and one per row for an item rule — and looking each rule's
 * answer up with a scan of that list, once per compiled rule, made this pass the rules squared.
 */
export function deriveReadiness(
  compiled: CompiledSchema,
  snapshot: FormSnapshot,
  fields: readonly FormFieldState[],
  rules: DerivedRules,
  options: FormStateOptions,
): FormReadiness {
  const diagnostics = indexDiagnostics(snapshot);
  const fieldsById = new Map(fields.map((field) => [field.fieldId, field] as const));
  const rowLookup = createRowLookup(fieldsById);
  const addressing = addressingByField(compiled);
  const gates = deriveGates(compiled, snapshot, rules);
  const screens = deriveScreens(compiled, snapshot, rules);
  // A held code's availability is one fact with two answers: an unavailable code blocks, and an
  // undetermined one is an open question. Both are read in one pass so the two lists cannot
  // disagree about what the record holds.
  const availability = heldAvailability(fields, snapshot, options);
  // Item-scoped `required` rules whose rows could not be stated publicly (for example an
  // unquotable natural key) still fired against internal rows: evaluate their target presence
  // internally without disclosing any key.
  const unaddressedRequired = unaddressedItemRequirements(
    compiled,
    snapshot,
    fieldsById,
    rules,
    options,
  );
  const blockers = deriveBlockers(
    compiled,
    fields,
    fieldsById,
    rowLookup,
    gates,
    screens,
    rules,
    diagnostics,
    addressing,
    availability.blockers,
    unaddressedRequired.blockers,
  );
  const hasDeferredChecks =
    rules.hasDeferred ||
    hasDeferredRequirement(fields) ||
    unaddressedRequired.hasDeferred ||
    gates.some(
      (gate) =>
        // A settled gate (switched off or approved) contributes nothing. Any `DEFERRED` item on
        // an in-force gate is a handoff, whatever the gate's own severity: a `warn` gate still
        // reports a server check the server must settle, and its items decided the fact.
        gate.outcome !== 'INACTIVE' &&
        gate.outcome !== 'OVERRIDDEN' &&
        gate.items.some((item) => item.status === 'DEFERRED'),
    ) ||
    screens.some((screen) => screen.severity === 'block' && screen.outcome === 'DEFERRED');
  const { checks: undeterminedChecks, skipped: skippedChecks } = deriveUndeterminedChecks(
    compiled,
    snapshot,
    fields,
    fieldsById,
    rowLookup,
    gates,
    rules,
    diagnostics,
    availability.checks,
    unaddressedRequired.checks,
  );
  const undeterminedComputations = deriveUndeterminedComputations(fields);
  // Every cause that makes the verdict `BLOCKED` names itself in `blockers`: a rule failure, a
  // missing requirement, a *decided* gate item, an array bound, a media constraint, a row-count
  // mismatch, a scale violation, a refused or unavailable option value and a failed screen. A
  // gate item that did not decide is
  // not one of those — it is an open question, stated in `undeterminedChecks` — so a host that
  // renders "why can I not submit" never reads an empty list beside `BLOCKED`. (`evaluateGate`
  // still answers `BLOCKED` for the same gate: its surface has no undecided arm by design.)
  const blocked = blockers.length > 0;
  const undetermined = undeterminedChecks.length > 0;
  const ready = !blocked && !undetermined;
  return {
    gates,
    screens,
    blockers,
    ready,
    hasDeferredChecks,
    undeterminedChecks,
    hasUndeterminedChecks: undetermined,
    skippedChecks,
    undeterminedComputations,
    // The one verdict, in precedence order: a decided refusal is what the respondent can act on,
    // so it outranks an open question. A gate that blocks contributes a blocker above, so a
    // record can never be `SUBMIT` with a blocking gate; a deferred check is a handoff, not a
    // block, and `hasDeferredChecks` says so.
    verdict: blocked ? 'BLOCKED' : undetermined ? 'UNDETERMINED' : 'SUBMIT',
  };
}

/**
 * Whether a visible requirement is the server's to settle rather than the respondent's.
 *
 * A field the server redacted states `deferred` at its binding, or in each row that holds the
 * value. It is not a blocker and not an open question: it is a handoff, and the answer leaves
 * local readiness clean while `hasDeferredChecks` says the server still has to settle it.
 */
function hasDeferredRequirement(fields: readonly FormFieldState[]): boolean {
  return fields.some(
    (field) =>
      field.visible &&
      (field.missingRequired === 'deferred' ||
        (field.rows ?? []).some((row) => !isRowHidden(row) && row.missingRequired === 'deferred')),
  );
}

/**
 * Every block-severity check this device could not decide, in declaration order.
 *
 * Five sources, one answer:
 *
 * - a `validate` left `UNKNOWN` with no `block` diagnostic is the silent skip `RULES-2.1.1`
 *   used to describe. It emits no violation, but it is not a pass either, and a record that
 *   could not answer "at least one row" must not submit as though it had. A result whose only
 *   undecided cause is a read this device may not perform is skipped instead: no respondent
 *   action decides it, so it is not an open question and the verdict stays `SUBMIT`;
 * - a `required` rule that fired whose presence could not be confirmed: the field's
 *   `missingRequired` is `undetermined`, which is neither a gap nor a satisfied value (a
 *   server-redacted presence is `deferred`, a handoff stated by `hasDeferredChecks`);
 * - a block-severity `screen` whose outcome is `UNKNOWN`, unless only a refused read left it so;
 * - a block-severity gate, or one of its items, that did not decide. The gate's surface verdict
 *   stays `BLOCKED` for that status, but readiness states the open question rather than a
 *   cause the respondent got wrong;
 * - a held option whose availability is undetermined, naming its field, row, code and cause.
 *
 * An engine error is excluded: the rule raised, so it is a decided refusal with a cause and
 * `undecidedBlockers` (or the row facts) already states it. A hidden field is excluded for the
 * same reason a blocker is: the respondent cannot correct a control that is not on screen.
 * A `DEFERRED` result is a server handoff and is reported by `hasDeferredChecks`, not here.
 */
function deriveUndeterminedChecks(
  compiled: CompiledSchema,
  snapshot: FormSnapshot,
  fields: readonly FormFieldState[],
  fieldsById: ReadonlyMap<string, FormFieldState>,
  rowLookup: RowLookup,
  gates: readonly FormGateState[],
  rules: DerivedRules,
  diagnostics: DiagnosticIndex,
  availability: readonly FormUndeterminedCheck[],
  unaddressedRequiredChecks: readonly FormUndeterminedCheck[],
): {
  readonly checks: readonly FormUndeterminedCheck[];
  readonly skipped: readonly FormSkippedCheck[];
} {
  const checks: FormUndeterminedCheck[] = [];
  const skipped: FormSkippedCheck[] = [];
  for (const rule of compiled.rules ?? []) {
    if (rule.kind === 'screen') {
      // A screen with no report section states no decision, exactly as `deriveScreens` reads it.
      const outcome = snapshot.report.screens?.[rule.ruleId]?.outcome ?? 'UNKNOWN';
      if ((rule.severity ?? 'block') !== 'block' || outcome !== 'UNKNOWN') continue;
      // A screen whose only undecided cause is a refused read is not an open question for the
      // respondent: `screenStatus` states the rule's verdict, and the cause is the client's.
      const screenResult = rules.firstResult.get(rule.ruleId);
      if (
        screenResult !== undefined &&
        rules.undecided.dispositionOf(rule.ruleId, screenResult) === 'skipped'
      ) {
        skipped.push({ kind: 'screen', screenId: rule.ruleId });
        continue;
      }
      checks.push({
        kind: 'screen',
        screenId: rule.ruleId,
        ...requiredMessage(
          screenResult?.messageKey ?? rule.messageKey,
          screenResult?.params,
          screenResult?.paramsWithheld,
        ),
      });
      continue;
    }
    if (rule.kind !== 'validate') continue;
    const fieldId = rule.targetFieldId ?? rule.fieldId;
    if (hiddenField(fieldsById, fieldId)) continue;
    if (rule.scope === 'item') {
      // One open question per row the rule could not decide. A row whose own engine error
      // already makes it a blocker is not also an undetermined check.
      let rowlessStated = false;
      for (const result of resultsOf(rules, rule.ruleId)) {
        if (result.severity !== 'block' || result.status !== 'UNKNOWN') continue;
        if (hiddenBinding(fieldsById, rowLookup, fieldId, result.rowKey)) continue;
        if (engineFailed(diagnostics, rule.ruleId, result.rowKey)) continue;
        // Multiple unnameable rows state the same keyless check; one is the complete answer.
        if (result.rowKey === undefined) {
          if (rowlessStated) continue;
          rowlessStated = true;
        }
        if (rules.undecided.dispositionOf(rule.ruleId, result) === 'skipped') {
          skipped.push({
            kind: 'rule',
            ruleId: result.ruleId,
            ...(fieldId === undefined ? {} : { fieldId }),
            ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
          });
          continue;
        }
        checks.push({
          kind: 'rule',
          ruleId: result.ruleId,
          ...(fieldId === undefined ? {} : { fieldId }),
          ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
          ...requiredMessage(
            result.messageKey ?? rule.messageKey,
            result.params,
            result.paramsWithheld,
          ),
        });
      }
      continue;
    }
    const undecided = rules.firstUndecided.get(rule.ruleId);
    if (undecided === undefined) continue;
    if (engineFailed(diagnostics, rule.ruleId, undecided.rowKey)) continue;
    if (rules.undecided.dispositionOf(rule.ruleId, undecided) === 'skipped') {
      skipped.push({
        kind: 'rule',
        ruleId: undecided.ruleId,
        ...(fieldId === undefined ? {} : { fieldId }),
        ...(undecided.rowKey === undefined ? {} : { rowKey: undecided.rowKey }),
      });
      continue;
    }
    checks.push({
      kind: 'rule',
      ruleId: undecided.ruleId,
      ...(fieldId === undefined ? {} : { fieldId }),
      ...(undecided.rowKey === undefined ? {} : { rowKey: undecided.rowKey }),
      ...requiredMessage(
        undecided.messageKey ?? rule.messageKey,
        undecided.params,
        undecided.paramsWithheld,
      ),
    });
  }
  const requirementRules = undeterminedRequirementRules(
    compiled,
    snapshot,
    fieldsById,
    rowLookup,
    rules,
    diagnostics,
  );
  checks.push(...requirementRules.checks);
  skipped.push(...requirementRules.skipped);
  checks.push(...undeterminedRequirements(fields));
  // Avoid repeating a keyless required open question already stated by an undecided rule condition.
  const statedKeylessRequired = new Set(
    checks.flatMap((check) =>
      check.kind === 'required' && check.rowKey === undefined ? [check.fieldId] : [],
    ),
  );
  for (const check of unaddressedRequiredChecks) {
    if (check.kind === 'required' && statedKeylessRequired.has(check.fieldId)) continue;
    checks.push(check);
  }
  const gateChecks = undeterminedGates(gates, rules.undecided);
  checks.push(...gateChecks.checks);
  skipped.push(...gateChecks.skipped);
  checks.push(...availability);
  return { checks, skipped };
}

/**
 * The blockers and open questions the codes this record holds state, `RULES-7.1.6` and
 * `ENGINE-7.1.7`.
 *
 * One pass over every visible binding, so the two lists cannot disagree about what is held. A
 * declared code's answer comes from the evaluation that decided it, and a host page's answer is
 * taken as given and matched by the value the page holds. An unheld unavailable code blocks
 * nothing: it is a fact of the domain, stated on the field's `unavailableOptions`, not a failure
 * of this record.
 *
 * A hidden field contributes nothing, exactly as it contributes no other blocker: the respondent
 * cannot correct a control the page does not paint.
 */
function heldAvailability(
  fields: readonly FormFieldState[],
  snapshot: FormSnapshot,
  options: FormStateOptions,
): {
  readonly blockers: readonly FormBlocker[];
  readonly checks: readonly FormUndeterminedCheck[];
} {
  const found: HeldAvailability = { snapshot, options, blockers: [], checks: [] };
  for (const field of fields) {
    if (!field.visible) continue;
    // A row member's domain is keyed by its row, including a member whose own value is a
    // multi-select array. A top-level container's domain is keyed by the field instead, so its
    // row lookups find no entry and the field-level read below states its selection once.
    for (const row of field.rows ?? []) {
      if (isRowHidden(row)) continue;
      readHeldBinding(found, field, row.rowKey, row.value);
    }
    readHeldBinding(found, field, undefined, field.value);
  }
  return { blockers: found.blockers, checks: found.checks };
}

/** The lists one readiness pass is filling, with the inputs a binding's answer is read from. */
interface HeldAvailability {
  readonly snapshot: FormSnapshot;
  readonly options: FormStateOptions;
  readonly blockers: FormBlocker[];
  readonly checks: FormUndeterminedCheck[];
}

/**
 * The name a row is shown by, when its key is one the reader can see.
 *
 * A natural key is the value of the declaration's key member and a value key is the item itself:
 * both are authored text, so both are the row's name. A key the host minted addresses the row and
 * names nothing a person recognises. This is the one place that decision is made; a sentence
 * receives the answer and never inspects the key's spelling.
 */
function rowNameOf(
  rowKey: string | number,
  addressing: RowAddressing | undefined,
): string | undefined {
  return addressing === 'natural' || addressing === 'value' ? String(rowKey) : undefined;
}

/**
 * The addressing every field inherits, walked once from the declarations.
 *
 * An array states how its own rows are named, and each member of that array is a row of it, so a
 * member inherits the array's answer. A nested array addresses nothing in v1, and so do its
 * members. Readiness turns this into a row name once, rather than making every renderer decide
 * whether a key looks generated.
 */
function addressingByField(compiled: CompiledSchema): ReadonlyMap<string, RowAddressing> {
  const addressing = new Map<string, RowAddressing>();
  const visit = (
    fields: readonly CompiledField[],
    enclosing: RowAddressing | undefined,
    insideArray: boolean,
  ): void => {
    for (const field of fields) {
      const isArray = field.primitive === 'array';
      const declared: RowAddressing | undefined = isArray
        ? insideArray
          ? 'unsupported'
          : (field.rowKey?.mode ?? (field.items === undefined ? undefined : 'value'))
        : enclosing;
      if (declared !== undefined) addressing.set(field.fieldId, declared);
      if (field.fields !== undefined) {
        visit(field.fields, isArray ? declared : enclosing, insideArray || isArray);
      }
    }
  };
  visit(compiled.fields, undefined, false);
  return addressing;
}

/**
 * One binding's held codes, as the blocker or the open question each of them states.
 *
 * A declared code's answer is the one the evaluation decided. A host page's answer is taken as
 * given and matched by the value the page holds, because the engine evaluates no declaration for
 * a code it does not know (`RULES-7.1.5`). A loaded page item states its answer whether the
 * domain is complete or still partial, so an unavailable code blocks as soon as its page loads.
 */
function readHeldBinding(
  found: HeldAvailability,
  field: FormFieldState,
  rowKey: string | number | undefined,
  value: ValueState,
): void {
  const key = fieldKey(
    rowKey === undefined ? { fieldId: field.fieldId } : { fieldId: field.fieldId, rowKey },
  );
  const at = rowKey === undefined ? {} : { rowKey };
  for (const answer of found.snapshot.optionAvailability.get(key)?.held ?? []) {
    if (answer.kind === 'undetermined') {
      const labelKey = field.options?.find((option) => option.code === answer.code)?.labelKey;
      found.checks.push({
        kind: 'unavailableOption',
        fieldId: field.fieldId,
        ...at,
        code: answer.code,
        ...(labelKey === undefined ? {} : { labelKey }),
        cause: answer.cause,
      });
      continue;
    }
    found.blockers.push({
      kind: 'unavailableOption',
      fieldId: field.fieldId,
      ...at,
      code: answer.code,
      ...(answer.messageKey === undefined ? {} : { messageKey: answer.messageKey }),
      ...(answer.params === undefined ? {} : { params: answer.params }),
      ...(answer.paramsWithheld === true ? { paramsWithheld: answer.paramsWithheld } : {}),
      ...(answer.suggestions === undefined ? {} : { suggestions: answer.suggestions }),
    });
  }
  if (field.optionSource?.kind !== 'host') return;
  const held = heldValuesOf(value);
  if (held.length === 0) return;
  for (const item of hostUnavailableItems(found.options.optionDomains?.get(key))) {
    if (!holdsItem(item, held)) continue;
    const code = hostOptionCode(item);
    if (code === undefined) continue;
    found.blockers.push({
      kind: 'unavailableOption',
      fieldId: field.fieldId,
      ...at,
      code,
      ...(item.unavailableMessageKey === undefined
        ? {}
        : { messageKey: item.unavailableMessageKey }),
      ...(item.unavailableParams === undefined ? {} : { params: item.unavailableParams }),
    });
  }
}

/**
 * The gates and gate items that could not decide, `[RULES-4.1.1]`.
 *
 * An inactive gate requires nothing, a deferred one is the server's handoff and an approved one
 * was settled by its override, so none of those is an open question. An item that could not be
 * decided is the more specific question and is stated per item; a gate whose own expression did
 * not decide, with no undecided item, is stated once without an `itemId`. A gate whose status is
 * `UNKNOWN` is `BLOCKED` on its surface verdict (`gateOutcome`), which is right there and must
 * not be restated here as a failure.
 */
function undeterminedGates(
  gates: readonly FormGateState[],
  causes: UndecidedCauses,
): {
  readonly checks: readonly FormUndeterminedCheck[];
  readonly skipped: readonly FormSkippedCheck[];
} {
  const checks: FormUndeterminedCheck[] = [];
  const skipped: FormSkippedCheck[] = [];
  for (const gate of gates) {
    if (gate.severity !== 'block') continue;
    if (gate.outcome === 'INACTIVE' || gate.outcome === 'OVERRIDDEN') continue;
    const cause = causes.causeOf(gate.gateId, undefined);
    const failed = cause?.engineError === true;
    // The read-only policy answers only the access part of a mixed outcome. A readable gap or an
    // engine error still leaves its own open question when the policy made the report DEFERRED.
    if (gate.outcome === 'DEFERRED' && !cause?.missingInput && !failed) continue;
    const items = gate.items.filter((item) => item.status === 'UNKNOWN');
    const record = (): void => {
      if (items.length > 0) {
        for (const item of items) {
          checks.push({ kind: 'gate', gateId: gate.gateId, itemId: item.itemId });
        }
        return;
      }
      if (gate.status === 'UNKNOWN') checks.push({ kind: 'gate', gateId: gate.gateId });
    };
    // A gate whose own reads were only refused already answered through its `onReadOnlyError`
    // policy (`[ACCESS-6.1.2]`): the refusal is the client's limitation, not an open question for
    // the respondent, so a `warn` gate opens without leaving a check behind it.
    if (cause?.refused === true && !cause.missingInput && !failed) {
      if (items.length > 0) {
        for (const item of items) {
          skipped.push({ kind: 'gate', gateId: gate.gateId, itemId: item.itemId });
        }
      } else if (gate.status === 'UNKNOWN') {
        skipped.push({ kind: 'gate', gateId: gate.gateId });
      }
      continue;
    }
    record();
  }
  return { checks, skipped };
}

/**
 * The requirements whose own condition never decided, at the field or in one row.
 *
 * `undeterminedRequirements` reads a requirement that *holds* and whose presence is unknown.
 * This states the other open question: a `required` rule left `UNKNOWN`, which means the device
 * cannot say whether the field is required at all (`RULES-2.1.5`). A row that could not be
 * addressed answers once against its member; a duplicate natural key answers once per offending
 * row, carrying the key the record states (`IDENT-2.1.9`). `DEFERRED` is excluded: on the client
 * it is optional, not undecided, and `hasDeferredChecks` already states it.
 */
function undeterminedRequirementRules(
  compiled: CompiledSchema,
  snapshot: FormSnapshot,
  fieldsById: ReadonlyMap<string, FormFieldState>,
  rowLookup: RowLookup,
  rules: DerivedRules,
  diagnostics: DiagnosticIndex,
): {
  readonly checks: readonly FormUndeterminedCheck[];
  readonly skipped: readonly FormSkippedCheck[];
} {
  const checks: FormUndeterminedCheck[] = [];
  const skipped: FormSkippedCheck[] = [];
  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'required') continue;
    const fieldId = rule.targetFieldId ?? rule.fieldId;
    if (fieldId === undefined) continue;
    if (hiddenField(fieldsById, fieldId)) continue;
    const stated = new Set<string>();
    const results = resultsOf(rules, rule.ruleId);
    for (const result of results) {
      // Only a block-severity check refuses a submission; an author who declared a requirement
      // `warn` opted out of that, exactly as `undecidedBlockers` reads a validate (`RULES-1.1.5`).
      if (result.severity !== 'block' || result.status !== 'UNKNOWN') continue;
      if (hiddenBinding(fieldsById, rowLookup, fieldId, result.rowKey)) continue;
      // A requirement whose own condition raised is a decided refusal, stated by
      // `undecidedBlockers`; it is not an open question the respondent can answer. Any other
      // block diagnostic (`ROW_IDENTITY`) is the open question this fold states.
      if (engineErrorFailed(diagnostics, rule.ruleId, result.rowKey)) continue;
      // A condition whose only undecided cause is a refused read cannot be settled by any
      // respondent action, so it holds nobody to the requirement (`RULES-2.1.1`). It is still a
      // declared check a result panel must omit, so the readiness projection names it here.
      // A row key carries its wire type: the integer `1` and the text `"1"` name two rows, and
      // `String` folded them into one. A row-less result keeps a token no row key can produce.
      const token = result.rowKey === undefined ? '' : rowKeyToken(result.rowKey);
      if (stated.has(token)) continue;
      stated.add(token);
      if (rules.undecided.dispositionOf(rule.ruleId, result) === 'skipped') {
        skipped.push({
          kind: 'rule',
          ruleId: result.ruleId,
          fieldId,
          ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
        });
        continue;
      }
      checks.push({
        kind: 'required',
        fieldId,
        ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
        ...requiredMessage(
          result.messageKey ?? rule.messageKey,
          result.params,
          result.paramsWithheld,
        ),
      });
    }
  }
  return { checks, skipped };
}

/**
 * The visible requirements the device could not decide, at the row or at the field.
 *
 * Only a requirement that *fired* is asked this question: a row's `required` is true when its
 * condition passed, and the field's own requirement holds likewise. A `DEFERRED` condition
 * leaves the requirement optional on this device (`RULES-2.1.5`) and is reported by
 * `hasDeferredChecks`; an `UNKNOWN` condition is the different open question stated above.
 * A requirement whose presence is `undetermined` — a record value its declaration refuses, or a
 * condition that did not decide — is the open question this states. A server-redacted value is
 * `deferred` instead: it is the server's handoff, reported by `hasDeferredChecks`.
 *
 * A row's requirement answers per row, so one undecided row is one open question at that
 * binding; a member's field-level answer is the rows' fold and is therefore not stated twice.
 */
function undeterminedRequirements(
  fields: readonly FormFieldState[],
): readonly FormUndeterminedCheck[] {
  const checks: FormUndeterminedCheck[] = [];
  for (const field of fields) {
    if (!field.visible) continue;
    let namedRow = false;
    for (const row of field.rows ?? []) {
      if (isRowHidden(row)) continue;
      if (!row.required || row.missingRequired !== 'undetermined') continue;
      if (row.requiredSeverity !== 'block') continue;
      namedRow = true;
      checks.push({
        kind: 'required',
        fieldId: field.fieldId,
        rowKey: row.rowKey,
        ...requiredMessage(row.requiredMessageKey, row.requiredParams, row.requiredParamsWithheld),
      });
    }
    if (namedRow || !field.required || field.missingRequired !== 'undetermined') continue;
    if (field.requiredSeverity !== 'block') continue;
    checks.push({
      kind: 'required',
      fieldId: field.fieldId,
      ...requiredMessage(
        field.requiredMessageKey,
        field.requiredParams,
        field.requiredParamsWithheld,
      ),
    });
  }
  return checks;
}

/** Every computed value the engine could not decide, at the field or in one row. */
function deriveUndeterminedComputations(
  fields: readonly FormFieldState[],
): readonly FormUndeterminedComputation[] {
  const computations: FormUndeterminedComputation[] = [];
  for (const field of fields) {
    if (!field.visible) continue;
    if (field.computation.kind === 'undetermined' && field.computation.status === 'UNKNOWN') {
      computations.push({ fieldId: field.fieldId });
    }
    for (const row of field.rows ?? []) {
      if (isRowHidden(row)) continue;
      if (row.computation.kind === 'undetermined' && row.computation.status === 'UNKNOWN') {
        computations.push({ fieldId: field.fieldId, rowKey: row.rowKey });
      }
    }
  }
  return computations;
}

/** Every declared gate, with the verdict its report section and rule status state. */
function deriveGates(
  compiled: CompiledSchema,
  snapshot: FormSnapshot,
  rules: DerivedRules,
): readonly FormGateState[] {
  const gates: FormGateState[] = [];
  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'gate') continue;
    const report = snapshot.report.gates?.[rule.ruleId];
    const status = rules.firstResult.get(rule.ruleId)?.status;
    const active = report === undefined || !('active' in report) || report.active !== false;
    const items = active && report !== undefined && 'items' in report ? report.items : [];
    const overridden =
      report !== undefined && 'overrides' in report && (report.overrides?.length ?? 0) > 0;
    gates.push({
      gateId: rule.ruleId,
      hard: rule.gate.hard,
      severity: rule.severity ?? 'block',
      status: status ?? 'UNKNOWN',
      outcome: !active ? 'INACTIVE' : overridden ? 'OVERRIDDEN' : gateOutcome(status ?? 'UNKNOWN'),
      items,
    });
  }
  return gates;
}

/** Every declared screen, with the outcome and reasons its report section states. */
function deriveScreens(
  compiled: CompiledSchema,
  snapshot: FormSnapshot,
  rules: DerivedRules,
): readonly FormScreenState[] {
  const screens: FormScreenState[] = [];
  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'screen') continue;
    const report = snapshot.report.screens?.[rule.ruleId];
    // The evaluated result names the sentence the screen states, which is the authored withheld
    // alternate when its arguments were withheld; the declaration is only the fallback for a
    // screen that produced no result at all.
    const result = rules.firstResult.get(rule.ruleId);
    screens.push({
      screenId: rule.ruleId,
      severity: rule.severity ?? 'block',
      ...requiredMessage(
        result?.messageKey ?? rule.messageKey,
        result?.params,
        result?.paramsWithheld,
      ),
      outcome: report?.outcome ?? 'UNKNOWN',
      reasons: report?.reasons ?? [],
    });
  }
  return screens;
}

/**
 * The decided block failures of visible fields and rows, the items of a blocked gate, the block
 * rules the engine could not decide, the required values no visible control holds, a held value
 * a closed option domain refuses or currently makes unavailable, a value its declaration refuses,
 * and a block screen that decided against the record.
 */
function deriveBlockers(
  compiled: CompiledSchema,
  fields: readonly FormFieldState[],
  fieldsById: ReadonlyMap<string, FormFieldState>,
  rowLookup: RowLookup,
  gates: readonly FormGateState[],
  screens: readonly FormScreenState[],
  rules: DerivedRules,
  diagnostics: DiagnosticIndex,
  addressing: ReadonlyMap<string, RowAddressing>,
  availability: readonly FormBlocker[],
  unaddressedRequiredBlockers: readonly FormBlocker[],
): readonly FormBlocker[] {
  const blockers: FormBlocker[] = [
    ...undecidedBlockers(compiled, fieldsById, rowLookup, rules, diagnostics),
    ...availability,
    ...unaddressedRequiredBlockers,
  ];
  // A field-, record- or array-scope failure is read from the rule that decided it, so a
  // record-scope `validate` that names no field still blocks a submission.
  for (const rule of compiled.rules ?? []) {
    if (rule.scope === 'item') continue;
    if (rule.kind !== 'validate' && rule.kind !== 'compute' && rule.kind !== 'defaultCompute') {
      continue;
    }
    const result = rules.firstResult.get(rule.ruleId);
    if (result === undefined || result.severity !== 'block' || result.status !== 'FAIL') continue;
    const fieldId = rule.fieldId;
    if (hiddenField(fieldsById, fieldId)) continue;
    blockers.push({
      kind: 'rule',
      ruleId: result.ruleId,
      ...(fieldId === undefined ? {} : { fieldId }),
      messageKey: result.messageKey ?? rule.messageKey ?? diagnosticDoc('ENGINE_ERROR').messageKey,
      ...(result.params === undefined ? {} : { params: result.params }),
      ...(result.paramsWithheld === true ? { paramsWithheld: result.paramsWithheld } : {}),
      ...suggestionsOf(result),
    });
  }
  // A row-scoped failure attaches its diagnostic to the member (a cell error) or to the array
  // (a row-wide violation), so it is read from the row facts rather than the rule result. The
  // same row walk states a decided missing requirement, so a blocker list is one pass over the
  // visible entries whether it answers a rule or the record's presence.
  for (const field of fields) {
    if (!field.visible) continue;
    let namedRow = false;
    for (const row of field.rows ?? []) {
      if (isRowHidden(row)) continue;
      if (row.required && row.missingRequired === 'missing') {
        namedRow = true;
        // Only a block-severity requirement refuses the submission; a `warn`/`info` rule
        // opted out while still presenting the asterisk (`RULES-1.1.5`).
        if (row.requiredSeverity === 'block') {
          const rowName = rowNameOf(row.rowKey, addressing.get(field.fieldId));
          blockers.push({
            kind: 'required',
            fieldId: field.fieldId,
            rowKey: row.rowKey,
            ...(rowName === undefined ? {} : { rowName }),
            ...requiredMessage(
              row.requiredMessageKey,
              row.requiredParams,
              row.requiredParamsWithheld,
            ),
          });
        }
      }
      if (row.invalidValue !== undefined) {
        blockers.push({
          kind: 'invalidOption',
          fieldId: field.fieldId,
          value: row.invalidValue,
          rowKey: row.rowKey,
        });
      }
      if (row.media !== undefined) {
        pushMediaViolations(blockers, field.fieldId, row.media, row.rowKey);
      }
      pushScaleBlocker(blockers, field.fieldId, row.decimalScale, row.rowKey);
      for (const message of row.messages) {
        addMessage(blockers, message, field.fieldId, row.rowKey, rules);
      }
    }
    // A member's field-level requirement is the rows' answer, already stated above. Everything
    // else states its requirement at its own binding.
    if (
      !namedRow &&
      field.required &&
      field.missingRequired === 'missing' &&
      field.requiredSeverity === 'block'
    ) {
      blockers.push({
        kind: 'required',
        fieldId: field.fieldId,
        ...requiredMessage(
          field.requiredMessageKey,
          field.requiredParams,
          field.requiredParamsWithheld,
        ),
      });
    }
    if (field.invalidValue !== undefined) {
      blockers.push({
        kind: 'invalidOption',
        fieldId: field.fieldId,
        value: field.invalidValue,
      });
    }
  }
  blockers.push(...unaddressedItemFailures(compiled, fieldsById, rowLookup, rules));
  for (const field of fields) {
    if (!field.visible) continue;
    const cardinality = field.cardinality;
    if (cardinality?.kind === 'belowMin') {
      blockers.push({
        kind: 'cardinality',
        fieldId: field.fieldId,
        bound: 'minItems',
        count: cardinality.count,
        limit: cardinality.minItems,
      });
    } else if (cardinality?.kind === 'aboveMax') {
      blockers.push({
        kind: 'cardinality',
        fieldId: field.fieldId,
        bound: 'maxItems',
        count: cardinality.count,
        limit: cardinality.maxItems,
      });
    }
    if (field.media?.kind === 'violated') {
      pushMediaViolations(blockers, field.fieldId, field.media);
    }
    pushScaleBlocker(blockers, field.fieldId, field.decimalScale);
    const rowCount = field.rowCount;
    if (rowCount?.kind === 'mismatch' || rowCount?.kind === 'refused') {
      blockers.push({
        kind: 'rowCount',
        fieldId: field.fieldId,
        expected: rowCount.expected,
        actual: rowCount.actual,
        source: rowCount.source,
        ...(rowCount.kind === 'refused' ? { reason: rowCount.reason } : {}),
        ...(rowCount.ceiling === undefined ? {} : { ceiling: rowCount.ceiling }),
      });
    }
  }
  for (const gate of gates) {
    if (gate.severity !== 'block') continue;
    if (gate.outcome !== 'BLOCKED') continue;
    // A gate item that decided `FAIL` is a cause the respondent can act on. An `UNKNOWN` item
    // is not: it is a block-severity check that did not run, and `undeterminedGates` states it
    // as the open question. Reporting it here accused a respondent who had simply not typed a
    // number yet, and made `BLOCKED` mean "wrong or unfilled" (`ENGINE-7.1.5`).
    const failed = gate.items.filter((item) => item.status === 'FAIL');
    if (failed.length > 0) {
      for (const item of failed) {
        const itemFields = gateItemBlockerFields(item, rules);
        blockers.push({
          kind: 'gate',
          gateId: gate.gateId,
          itemId: item.itemId,
          messageKey: item.messageKey,
          ...(item.params === undefined ? {} : { params: item.params }),
          ...(item.paramsWithheld === true ? { paramsWithheld: item.paramsWithheld } : {}),
          ...(itemFields === undefined ? {} : { fields: itemFields }),
        });
      }
      continue;
    }
    // No item failed, so the gate's own expression is the cause — and only a decided `FAIL` is
    // a cause. An `UNKNOWN` status has none and is an undetermined check instead.
    if (gate.status === 'FAIL') blockers.push(gateVerdictBlocker(rules, gate.gateId));
  }
  for (const screen of screens) {
    if (screen.severity !== 'block') continue;
    if (screen.outcome !== 'SCREEN_FAIL' && screen.outcome !== 'SCREEN_REFER') continue;
    blockers.push({
      kind: 'screen',
      screenId: screen.screenId,
      outcome: screen.outcome,
      ...requiredMessage(screen.messageKey, screen.params, screen.paramsWithheld),
      reasons: screen.reasons,
    });
  }
  pushRefusalBlockers(blockers, fields);
  return blockers;
}

/**
 * Records the values their declaration refuses that no other blocker already names.
 *
 * A rule that reads a refused value already states the failure — the report carries its
 * `ENGINE_ERROR` and the rule blocks — so the derivation's refusal must not add a second cause for
 * one mistake. It is stated only where nothing else blocks that binding, which is the case a host
 * renders when no rule reads the value: the record holds something, the declaration refuses it,
 * and without this the form would look submittable. `path` names the member the reader refused.
 */
function pushRefusalBlockers(blockers: FormBlocker[], fields: readonly FormFieldState[]): void {
  for (const field of fields) {
    if (!field.visible) continue;
    for (const row of field.rows ?? []) {
      if (isRowHidden(row)) continue;
      if (row.refusal === undefined) continue;
      if (blockedBinding(blockers, field.fieldId, row.rowKey)) continue;
      blockers.push({
        kind: 'invalidOption',
        fieldId: field.fieldId,
        path: row.refusal.path,
        rowKey: row.rowKey,
      });
    }
    if (field.refusal === undefined) continue;
    if (blockedBinding(blockers, field.fieldId, undefined)) continue;
    blockers.push({ kind: 'invalidOption', fieldId: field.fieldId, path: field.refusal.path });
  }
}

/** Whether a blocker already names this binding as a decided failure. */
function blockedBinding(
  blockers: readonly FormBlocker[],
  fieldId: string,
  rowKey: string | number | undefined,
): boolean {
  return blockers.some(
    (blocker) =>
      'fieldId' in blocker &&
      blocker.fieldId === fieldId &&
      bindingToken('rowKey' in blocker ? blocker.rowKey : undefined) === bindingToken(rowKey),
  );
}

/** A binding's row key as a wire-typed token, so the integer `1` and the text `"1"` differ. */
function bindingToken(rowKey: string | number | undefined): string {
  return rowKey === undefined ? '' : rowKeyToken(rowKey);
}

/** Locates a target member inside an array's row declaration, descending into nested records. */
function findRowMember(
  members: readonly CompiledField[],
  targetId: string,
  prefix: readonly string[] = [],
): { readonly field: CompiledField; readonly path: readonly string[] } | undefined {
  for (const candidate of members) {
    const nextPath = [...prefix, candidate.fieldId];
    if (candidate.fieldId === targetId) return { field: candidate, path: nextPath };
    if (candidate.primitive === 'record' && candidate.fields !== undefined) {
      const nested = findRowMember(candidate.fields, targetId, nextPath);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

/**
 * Evaluates target presence internally for item-scoped `required` rules whose rows could not be
 * addressed publicly (such as an unquotable natural key), folding into keyless blockers, keyless
 * open questions, and deferred handoffs without ever disclosing a row key (`[ACCESS-1.3.4]`,
 * `[ACCESS-3.1.1]`).
 */
function unaddressedItemRequirements(
  compiled: CompiledSchema,
  snapshot: FormSnapshot,
  fieldsById: ReadonlyMap<string, FormFieldState>,
  rules: DerivedRules,
  options: FormStateOptions,
): {
  readonly blockers: readonly FormBlocker[];
  readonly checks: readonly FormUndeterminedCheck[];
  readonly hasDeferred: boolean;
} {
  const missingByField = new Map<string, FormBlocker>();
  const undeterminedByField = new Map<string, FormUndeterminedCheck>();
  let hasDeferred = false;

  const recordMissing = (fieldId: string, result: RuleResult, ruleMessageKey?: string): void => {
    if (missingByField.has(fieldId)) return;
    missingByField.set(fieldId, {
      kind: 'required',
      fieldId,
      ...requiredMessage(result.messageKey ?? ruleMessageKey, result.params, result.paramsWithheld),
    });
  };
  const recordUndetermined = (
    fieldId: string,
    result: RuleResult,
    ruleMessageKey?: string,
  ): void => {
    if (undeterminedByField.has(fieldId)) return;
    undeterminedByField.set(fieldId, {
      kind: 'required',
      fieldId,
      ...requiredMessage(result.messageKey ?? ruleMessageKey, result.params, result.paramsWithheld),
    });
  };

  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'required' || rule.scope !== 'item') continue;
    const arrayId = rule.fieldId;
    const targetId = rule.targetFieldId;
    if (arrayId === undefined || targetId === undefined) continue;
    const field = fieldsById.get(targetId);
    if (field === undefined || !field.visible) continue;
    if ((field.rows ?? []).length > 0) continue;
    if (!resultsOf(rules, rule.ruleId).some((result) => result.status === 'PASS')) continue;

    const ordered = snapshot.report.rules.filter((result) => result.ruleId === rule.ruleId);
    const firstBlockingPass = ordered.find(
      (result) => result.status === 'PASS' && result.severity === 'block',
    );
    const arrayDecl = declarationOf(compiled, arrayId);
    const located =
      arrayDecl !== undefined && arrayDecl.topLevel
        ? findRowMember(arrayDecl.field.fields ?? [], targetId)
        : undefined;
    if (arrayDecl === undefined || !arrayDecl.topLevel || located === undefined) {
      if (firstBlockingPass !== undefined) {
        recordUndetermined(targetId, firstBlockingPass, rule.messageKey);
      }
      continue;
    }

    const ownComputed = snapshot.computed.get(arrayId);
    let rows: readonly unknown[] | undefined;
    if (ownComputed !== undefined) {
      if (ownComputed.kind === 'undetermined') {
        if (firstBlockingPass !== undefined) {
          recordUndetermined(targetId, firstBlockingPass, rule.messageKey);
        }
        continue;
      }
      if (isWireArray(ownComputed.value)) rows = ownComputed.value;
    } else {
      const rawArray = rawAt(snapshot.input.values, arrayDecl.path);
      if (Array.isArray(rawArray)) rows = rawArray;
    }

    if (rows === undefined || ordered.length !== rows.length) {
      if (firstBlockingPass !== undefined) {
        recordUndetermined(targetId, firstBlockingPass, rule.messageKey);
      }
      continue;
    }

    const manifest = options.identity?.get(arrayId);
    for (let index = 0; index < rows.length; index += 1) {
      const result = ordered[index];
      if (result === undefined || result.status !== 'PASS') continue;
      const rowKey = result.rowKey ?? rowKeyOfItem(arrayDecl.field, rows, index, manifest);
      if (rowKey === undefined) {
        if (result.severity === 'block') recordUndetermined(targetId, result, rule.messageKey);
        continue;
      }
      let access = snapshot.access.accessFor({ fieldId: arrayId, rowKey });
      for (const segment of located.path) {
        access = meetAccess(access, snapshot.access.accessFor({ fieldId: segment, rowKey }));
      }
      if (access === 'hidden') continue;

      const cellComputed =
        snapshot.computed.getRow(located.field.fieldId, rowKey) ??
        snapshot.computed.get(located.field.fieldId);
      const cellRaw = rawAt(rows[index], located.path);
      const cellRead =
        cellComputed === undefined && cellRaw !== undefined && cellRaw !== null
          ? readValueAt(rows[index], located.path, located.field)
          : undefined;
      const presence = presenceOfBinding(
        snapshot,
        located.field,
        cellRaw,
        cellRead?.kind === 'value' ? cellRead.value : undefined,
        cellComputed,
        rowKey,
      );

      const status = requiredStatus(
        { required: true, undetermined: false },
        presence,
        snapshot.access.mayFill({ fieldId: located.field.fieldId, rowKey }),
      );
      if (status === 'missing') {
        if (result.severity === 'block') recordMissing(targetId, result, rule.messageKey);
      } else if (status === 'undetermined') {
        if (result.severity === 'block') recordUndetermined(targetId, result, rule.messageKey);
      } else if (status === 'deferred') {
        hasDeferred = true;
      }
    }
  }

  return {
    blockers: [...missingByField.values()],
    checks: [...undeterminedByField.values()],
    hasDeferred,
  };
}

/**
 * Item failures whose rows the derivation could not key, so no row entry could carry them.
 *
 * A duplicate natural key is data the record holds rather than a reason to lose a decision
 * (`IDENT-2.1.9`): the report answers per offending row and carries the key, while the derived
 * state addresses no row because two rows share one identity. The same gap opens for an array
 * whose identity does not reconcile (a missing natural key, an unmanifested assigned array).
 * Reading the report's decided failure here keeps the verdict's answer equal to the report's,
 * instead of admitting a record the evaluation refused. A row that *is* addressed already
 * states the message on its entry, so this adds nothing twice.
 */
function unaddressedItemFailures(
  compiled: CompiledSchema,
  fieldsById: ReadonlyMap<string, FormFieldState>,
  rowLookup: RowLookup,
  rules: DerivedRules,
): readonly FormBlocker[] {
  const blockers: FormBlocker[] = [];
  for (const rule of compiled.rules ?? []) {
    if (rule.kind !== 'validate' || rule.scope !== 'item') continue;
    const fieldId = rule.targetFieldId ?? rule.fieldId;
    if (fieldId === undefined) continue;
    const field = fieldsById.get(fieldId);
    if (field === undefined || !field.visible) continue;
    const carried = (field.rows ?? []).some(
      (row) =>
        !isRowHidden(row) &&
        row.messages.some(
          (message) =>
            message.ruleId === rule.ruleId &&
            message.severity === 'block' &&
            message.status === 'FAIL',
        ),
    );
    if (carried) continue;
    let rowlessStated = false;
    for (const result of resultsOf(rules, rule.ruleId)) {
      if (result.severity !== 'block' || result.status !== 'FAIL') continue;
      if (hiddenBinding(fieldsById, rowLookup, fieldId, result.rowKey)) continue;
      if (result.rowKey === undefined) {
        if (rowlessStated) continue;
        rowlessStated = true;
      }
      blockers.push({
        kind: 'rule',
        ruleId: result.ruleId,
        fieldId,
        ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
        messageKey:
          result.messageKey ?? rule.messageKey ?? diagnosticDoc('ENGINE_ERROR').messageKey,
        ...(result.params === undefined ? {} : { params: result.params }),
        ...(result.paramsWithheld === true ? { paramsWithheld: result.paramsWithheld } : {}),
        ...suggestionsOf(result),
      });
    }
  }
  return blockers;
}

/**
 * Records every declared media constraint one capture violates.
 *
 * A field's capture states the element `index`; an array member's states the row `rowKey`.
 * Both are stated so a sentence can name the capture without re-reading the record, and a
 * member's violation never repeats the field-level answer its rows already carry, because a
 * member has no field-level capture to answer.
 */
function pushMediaViolations(
  blockers: FormBlocker[],
  fieldId: string,
  media: MediaConstraints,
  rowKey?: string | number,
): void {
  if (media.kind !== 'violated') return;
  for (const violation of media.violations) {
    const at = {
      ...(violation.index === undefined ? {} : { index: violation.index }),
      ...(rowKey === undefined ? {} : { rowKey }),
    };
    if (violation.kind === 'accept') {
      blockers.push({
        kind: 'media',
        fieldId,
        member: 'accept',
        limit: violation.limit,
        value: violation.mime,
        ...at,
      });
    } else {
      blockers.push({
        kind: 'media',
        fieldId,
        member: violation.kind,
        limit: violation.limit,
        value: violation.byteSize,
        ...at,
      });
    }
  }
}

/**
 * States the blocker for a `decimal` value above its declared fractional-digit bound.
 *
 * A row member's fact lives once per row, so `rowKey` names the row; a field-level fact names
 * no row. An absent, withheld or undecided value is never a blocker, exactly as an undecided
 * requirement is not.
 */
function pushScaleBlocker(
  blockers: FormBlocker[],
  fieldId: string,
  scale: DecimalScale | undefined,
  rowKey?: string | number,
): void {
  if (scale?.kind !== 'aboveMax') return;
  blockers.push({
    kind: 'scale',
    fieldId,
    member: 'maxScale',
    limit: scale.maxScale,
    scale: scale.scale,
    value: scale.value,
    ...(scale.messageKey === undefined ? {} : { messageKey: scale.messageKey }),
    ...(rowKey === undefined ? {} : { rowKey }),
  });
}

/** The sentence a `required` rule declared, when the artifact supplied one. */
function requiredMessage(
  messageKey: string | undefined,
  params: Readonly<Record<string, WireValue>> | undefined,
  paramsWithheld: true | undefined,
): {
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
} {
  return {
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(params === undefined ? {} : { params }),
    ...(paramsWithheld === true ? { paramsWithheld } : {}),
  };
}

/**
 * The fields a failed gate item references: its own evaluated reads when present, or the failing
 * reads of the rule its `rule_ok(<ruleId>)` expression folds when the item itself read no fields.
 */
function gateItemBlockerFields(
  item: GateItemResult,
  rules: DerivedRules,
): readonly FieldRef[] | undefined {
  if (item.fields !== undefined && item.fields.length > 0) return item.fields;
  if (item.ruleId === undefined) return undefined;
  const rows = rules.rowResults.get(item.ruleId);
  if (rows !== undefined && rows.size > 0) {
    const seen = new Set<string>();
    const refs: FieldRef[] = [];
    for (const rowResult of rows.values()) {
      if (rowResult.status !== 'FAIL') continue;
      for (const ref of rowResult.fields ?? []) {
        const key = fieldKey(ref);
        if (seen.has(key)) continue;
        seen.add(key);
        refs.push(ref);
      }
    }
    if (refs.length > 0) return refs;
  }
  const folded = rules.firstResult.get(item.ruleId)?.fields;
  return folded !== undefined && folded.length > 0 ? folded : undefined;
}

/**
 * The blocker a gate's own verdict states when no item does.
 *
 * A gate blocks on its own expression failing, on that expression raising, or on a read-only
 * refusal its policy turns into a failure, and none of those is an item verdict. Reporting an
 * empty blocker list for a gate the engine refuses would let readiness call the record
 * submittable, so the gate's own result answers here.
 */
function gateVerdictBlocker(rules: DerivedRules, gateId: string): FormBlocker {
  const rule = rules.ruleById.get(gateId);
  const result = rules.firstResult.get(gateId);
  return {
    kind: 'rule',
    ruleId: gateId,
    messageKey: result?.messageKey ?? rule?.messageKey ?? diagnosticDoc('ENGINE_ERROR').messageKey,
    ...(result?.params === undefined ? {} : { params: result.params }),
    ...(result?.paramsWithheld === true ? { paramsWithheld: result.paramsWithheld } : {}),
  };
}

/**
 * The blockers a block rule the engine could not decide states, `[RULES-2.1.9]`.
 *
 * A block rule whose expression raises reports `UNKNOWN` and carries a block diagnostic, and
 * that blocks exactly as a `FAIL` does. A block-severity diagnostic is what separates it from
 * an answer the rules spec assigns to a device that could not see a value, which is warn or
 * info (`ACCESS_DENIED`, `REQUIRED_UNKNOWN`, `DEFERRED_SERVER_CHECK`). A `validate` left
 * `UNKNOWN` with no such diagnostic is not a decided failure either; `deriveUndeterminedChecks`
 * states it, and the form is undecided rather than submittable.
 *
 * A gate states its own undecided verdict through its outcome, and a screen through the
 * undetermined-check list, so both are excluded here rather than counted twice.
 */
function undecidedBlockers(
  compiled: CompiledSchema,
  fieldsById: ReadonlyMap<string, FormFieldState>,
  rowLookup: RowLookup,
  rules: DerivedRules,
  diagnostics: DiagnosticIndex,
): readonly FormBlocker[] {
  const blockers: FormBlocker[] = [];
  for (const rule of compiled.rules ?? []) {
    // A block-severity rule the engine could not decide refuses the submission whatever its
    // kind: a `visible`, `required` or `enabled` rule that raised decided nothing, so the
    // branch it guards is unknown and the record is not admissible (`RULES-2.1.9`).
    if (
      rule.kind !== 'validate' &&
      rule.kind !== 'compute' &&
      rule.kind !== 'defaultCompute' &&
      rule.kind !== 'visible' &&
      rule.kind !== 'required' &&
      rule.kind !== 'enabled'
    ) {
      continue;
    }
    const fieldId = rule.targetFieldId ?? rule.fieldId;
    if (hiddenField(fieldsById, fieldId)) continue;
    // `validate`, `compute` and `defaultCompute` block on any block diagnostic; the branch
    // kinds block only when the engine raised, because every other diagnostic is an open
    // question rather than a refusal.
    const failed =
      rule.kind === 'visible' || rule.kind === 'required' || rule.kind === 'enabled'
        ? engineErrorFailed
        : engineFailed;
    if (rule.scope === 'item') {
      // Every row the engine could not decide is its own blocker, as every row the report
      // states is its own diagnostic. Reading one result per rule attached row `a` and left
      // row `b`'s failure stated only in the report.
      let rowlessStated = false;
      for (const result of resultsOf(rules, rule.ruleId)) {
        if (result.severity !== 'block' || result.status !== 'UNKNOWN') continue;
        if (hiddenBinding(fieldsById, rowLookup, fieldId, result.rowKey)) continue;
        if (!failed(diagnostics, rule.ruleId, result.rowKey)) continue;
        if (result.rowKey === undefined) {
          if (rowlessStated) continue;
          rowlessStated = true;
        }
        blockers.push({
          kind: 'rule',
          ruleId: result.ruleId,
          ...(fieldId === undefined ? {} : { fieldId }),
          ...(result.rowKey === undefined ? {} : { rowKey: result.rowKey }),
          messageKey:
            result.messageKey ?? rule.messageKey ?? diagnosticDoc('ENGINE_ERROR').messageKey,
          ...(result.params === undefined ? {} : { params: result.params }),
          ...(result.paramsWithheld === true ? { paramsWithheld: result.paramsWithheld } : {}),
        });
      }
      continue;
    }
    const undecided = rules.firstUndecided.get(rule.ruleId);
    if (undecided === undefined) continue;
    if (!failed(diagnostics, rule.ruleId, undecided.rowKey)) continue;
    blockers.push({
      kind: 'rule',
      ruleId: undecided.ruleId,
      ...(fieldId === undefined ? {} : { fieldId }),
      ...(undecided.rowKey === undefined ? {} : { rowKey: undecided.rowKey }),
      messageKey:
        undecided.messageKey ?? rule.messageKey ?? diagnosticDoc('ENGINE_ERROR').messageKey,
      ...(undecided.params === undefined ? {} : { params: undecided.params }),
      ...(undecided.paramsWithheld === true ? { paramsWithheld: undecided.paramsWithheld } : {}),
    });
  }
  return blockers;
}

/** Whether a single row entry is hidden by its resolved access, so readiness omits it. */
function isRowHidden(row: FormRowState): boolean {
  return row.access === 'hidden';
}

/** Lazy per-field row lookup indexed by canonical row-key token, avoiding linear row scans. */
type RowLookup = (fieldId: string, rowKey: string | number) => FormRowState | undefined;

function createRowLookup(fieldsById: ReadonlyMap<string, FormFieldState>): RowLookup {
  const byField = new Map<string, ReadonlyMap<string, FormRowState>>();
  return (fieldId, rowKey) => {
    let index = byField.get(fieldId);
    if (index === undefined) {
      const built = new Map<string, FormRowState>();
      for (const row of fieldsById.get(fieldId)?.rows ?? []) {
        built.set(rowKeyToken(row.rowKey), row);
      }
      byField.set(fieldId, built);
      index = built;
    }
    return index.get(rowKeyToken(rowKey));
  };
}

/**
 * Whether the artifact hides a field, so a failure on it is nothing the caller can fix. A
 * failure that names no field is about the record and always visible.
 */
function hiddenField(
  fieldsById: ReadonlyMap<string, FormFieldState>,
  fieldId: string | undefined,
): boolean {
  return fieldId !== undefined && fieldsById.get(fieldId)?.visible === false;
}

/**
 * Whether a field or a specific addressed row is hidden, matching the binding visibility contract
 * (`field.visible && row.access !== 'hidden'`) without importing the engine layer.
 */
function hiddenBinding(
  fieldsById: ReadonlyMap<string, FormFieldState>,
  rowLookup: RowLookup,
  fieldId: string | undefined,
  rowKey: string | number | undefined,
): boolean {
  if (hiddenField(fieldsById, fieldId)) return true;
  if (fieldId === undefined || rowKey === undefined) return false;
  const row = rowLookup(fieldId, rowKey);
  return row !== undefined && isRowHidden(row);
}

/** Records a block-severity validation failure as a blocker. */
function addMessage(
  blockers: FormBlocker[],
  message: {
    readonly ruleId: string;
    readonly severity: Severity;
    readonly status: Outcome;
    readonly messageKey: string;
    readonly params?: Readonly<Record<string, WireValue>>;
    readonly paramsWithheld?: true;
  },
  fieldId: string,
  rowKey: string | number | undefined,
  rules: DerivedRules,
): void {
  if (message.severity !== 'block' || message.status !== 'FAIL') return;
  blockers.push({
    kind: 'rule',
    ruleId: message.ruleId,
    fieldId,
    ...(rowKey === undefined ? {} : { rowKey }),
    messageKey: message.messageKey,
    ...(message.params === undefined ? {} : { params: message.params }),
    ...(message.paramsWithheld === true ? { paramsWithheld: message.paramsWithheld } : {}),
    ...suggestionsOfRow(rules, message.ruleId, rowKey),
  });
}

/**
 * The alternatives a rule result states, for the blocker that result becomes.
 *
 * A failing `validate` rule offers alternatives that clear it, and the blocker is where a host
 * reads them: the report's result and the readiness blocker name the same failure, so they state
 * the same alternatives. An absent member stays absent, which is what an artifact that declares
 * none and one whose alternatives the access filter removed look like (`RULES-6.1.3`).
 */
function suggestionsOf(result: RuleResult): {
  readonly suggestions?: readonly EvaluatedSuggestion[];
} {
  return result.suggestions === undefined ? {} : { suggestions: result.suggestions };
}

/**
 * The alternatives one row's own result states, so a row-scoped blocker offers what its rule did.
 *
 * An item-scoped rule answers once per row, so the alternatives that belong to this blocker are
 * the ones that row's result carries: the failing row's `current` reference was resolved there.
 */
function suggestionsOfRow(
  rules: DerivedRules,
  ruleId: string,
  rowKey: string | number | undefined,
): { readonly suggestions?: readonly EvaluatedSuggestion[] } {
  if (rowKey === undefined) return {};
  const result = rules.rowResults.get(ruleId)?.get(rowKeyToken(rowKey));
  return result === undefined ? {} : suggestionsOf(result);
}
