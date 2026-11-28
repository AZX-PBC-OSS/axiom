import { assertNever } from '../model/errors.js';
import { rowKeyToken } from '../model/wire.js';
import type { Outcome, RuleResult } from '../model/types.js';

/**
 * What one rule's own reads observed, `[RULES-2.1.1]`, and readiness reads to classify its result.
 *
 * The refusal is the case the classification exists for. A refusal is a read this device can never
 * perform: a `masked`, `hidden` or stored `write_only` value, or a member of one. No respondent
 * action decides it, so a check that came back undecided *only* because of it is skipped and does
 * not hold the submission back. An input the rule may read that held no answer — an absent path, a
 * member no row carries, a computation no writer decided — is a gap the respondent or the server
 * can settle, so that check stays an open question. A held `null` is such a gap too when an
 * expression cannot decide from it; a predicate that decides from the null still decides its check.
 *
 * `missingInput` wins when both are present: a record that also holds an unfilled readable input
 * is not one this device may pass on as submitted, and skipping it would let a check nobody could
 * decide read as a pass.
 *
 * The other two facts are not about the check's disposition. `handoff` is the server's: a rule that
 * did not decide and read a value the record redacted leaves a handoff even when the check itself
 * is skipped, so the record may still submit while `hasDeferredChecks` says the server has to
 * settle it. It is recorded where the rule's own outcome is known, because a permissive gate policy
 * can state `PASS` for an undecided verdict. `engineError` is the decision itself raising, which is
 * a decided refusal and never access-only.
 */
interface UndecidedCause {
  /** Whether a value the rule may not read was refused to it. */
  readonly refused: boolean;
  /** Whether a readable input it read held no decided value. */
  readonly missingInput: boolean;
  /** Whether it did not decide and read a value the server holds, so a handoff remains. */
  readonly handoff: boolean;
  /** Whether evaluating the decision itself raised, rather than merely reading an undecided input. */
  readonly engineError: boolean;
}

/** One row binding's cause; `rowKey` is absent for the rule's own reads outside any row. */
export interface UndecidedBinding extends UndecidedCause {
  readonly rowKey?: string | number;
}

/**
 * What readiness decides about one check, `[RULES-2.1.1]`.
 *
 * It is a disposition rather than a report outcome: the sealed report keeps stating `UNKNOWN`
 * for an access-denied read, and never gains a member for this. `skipped` exists only here, so no
 * wire type and no scenario vocabulary moves.
 */
type CheckDisposition = 'block' | 'undetermined' | 'deferred' | 'skipped';

/** The mutable accumulator one rule's row-less reads and one row's reads merge into. */
interface CauseFacts {
  refused: boolean;
  missingInput: boolean;
  handoff: boolean;
  engineError: boolean;
}

function emptyFacts(): CauseFacts {
  return { refused: false, missingInput: false, handoff: false, engineError: false };
}

/** Merges one binding into an accumulator; every fact is a disjunction over the rule's reads. */
function mergeFacts(facts: CauseFacts, binding: UndecidedCause): void {
  facts.refused ||= binding.refused;
  facts.missingInput ||= binding.missingInput;
  facts.handoff ||= binding.handoff;
  facts.engineError ||= binding.engineError;
}

/** The public cause one merged accumulator states, or `undefined` when no fact is set. */
function toCause(facts: CauseFacts): UndecidedCause | undefined {
  return facts.refused || facts.missingInput || facts.handoff || facts.engineError
    ? {
        refused: facts.refused,
        missingInput: facts.missingInput,
        handoff: facts.handoff,
        engineError: facts.engineError,
      }
    : undefined;
}

/**
 * The causes one evaluation recorded, indexed by rule and canonical row-key token.
 *
 * A rule records one binding per row it could not decide (`eval/denials.ts`), and readiness asks
 * for the cause of every result it states. Walking the binding list for each result made one
 * derivation O(results × bindings) = O(rows²) for an item rule over a large array. Building this
 * index once makes each question a map hit, and the token keeps the integer `1` and the text
 * `"1"` two rows, exactly as `rowKeyToken` names them everywhere else.
 */
export interface UndecidedCauses {
  /** The cause one rule and row states, merged with the rule's row-less reads. */
  causeOf(ruleId: string, rowKey: string | number | undefined): UndecidedCause | undefined;
  /** The disposition one result states, read with the cause the evaluation recorded for it. */
  dispositionOf(
    ruleId: string,
    result: Pick<RuleResult, 'status' | 'rowKey'>,
  ): CheckDisposition | undefined;
}

/** Indexes one evaluation's undecided causes, in one pass over every binding it recorded. */
export function indexUndecidedCauses(
  causes: ReadonlyMap<string, readonly UndecidedBinding[]> | undefined,
): UndecidedCauses {
  const rowless = new Map<string, CauseFacts>();
  const byRow = new Map<string, Map<string, CauseFacts>>();
  for (const [ruleId, bindings] of causes ?? []) {
    for (const binding of bindings) {
      if (binding.rowKey === undefined) {
        let facts = rowless.get(ruleId);
        if (facts === undefined) {
          facts = emptyFacts();
          rowless.set(ruleId, facts);
        }
        mergeFacts(facts, binding);
        continue;
      }
      let rows = byRow.get(ruleId);
      if (rows === undefined) {
        rows = new Map();
        byRow.set(ruleId, rows);
      }
      const token = rowKeyToken(binding.rowKey);
      let facts = rows.get(token);
      if (facts === undefined) {
        facts = emptyFacts();
        rows.set(token, facts);
      }
      mergeFacts(facts, binding);
    }
  }
  const causeOf = (
    ruleId: string,
    rowKey: string | number | undefined,
  ): UndecidedCause | undefined => {
    const ruleRowless = rowless.get(ruleId);
    const rowFacts = rowKey === undefined ? undefined : byRow.get(ruleId)?.get(rowKeyToken(rowKey));
    if (ruleRowless === undefined && rowFacts === undefined) return undefined;
    const merged = emptyFacts();
    if (ruleRowless !== undefined) {
      merged.refused ||= ruleRowless.refused;
      merged.missingInput ||= ruleRowless.missingInput;
      merged.handoff ||= ruleRowless.handoff;
      merged.engineError ||= ruleRowless.engineError;
    }
    if (rowFacts !== undefined) {
      merged.refused ||= rowFacts.refused;
      merged.missingInput ||= rowFacts.missingInput;
      merged.handoff ||= rowFacts.handoff;
      merged.engineError ||= rowFacts.engineError;
    }
    return toCause(merged);
  };
  return {
    causeOf,
    dispositionOf: (ruleId, result) => dispositionOf(result.status, causeOf(ruleId, result.rowKey)),
  };
}

/**
 * The disposition one rule's outcome states, or `undefined` for a decided pass.
 *
 * Only a block-severity check refuses a submission, so the caller applies severity; this states
 * the outcome's own answer. The switch is exhaustive over `Outcome`, so a new outcome fails the
 * typecheck instead of falling through to a disposition nothing decided.
 */
function dispositionOf(
  status: Outcome,
  cause: UndecidedCause | undefined,
): CheckDisposition | undefined {
  switch (status) {
    case 'PASS':
      return undefined;
    case 'FAIL':
      return 'block';
    case 'DEFERRED':
      return 'deferred';
    case 'UNKNOWN':
      return cause?.refused === true && !cause.missingInput && !cause.engineError
        ? 'skipped'
        : 'undetermined';
    default:
      return assertNever(status);
  }
}
