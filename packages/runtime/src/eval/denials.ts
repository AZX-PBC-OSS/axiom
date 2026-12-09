import type { UndecidedBinding } from './undecided.js';

/**
 * The refusals and unfilled inputs one evaluation's reads observed, attributed to the rule and
 * row that made them.
 *
 * A refusal is reported once per field, so the diagnostic stream cannot answer "did *this*
 * expression read something it may not": a later reader takes a cached value and records no new
 * diagnostic. This log records every observation instead — a fresh resolution, a cache hit and a
 * presence question alike — so a caller compares a mark taken around its own work and the answer
 * no longer depends on which rule happened to run first.
 *
 * The rule is part of the fact. A `visible` rule a gate pulled in through `is_relevant`, or a
 * rule a `rule_ok` names, reads under its own identity: its refusal is that rule's verdict, which
 * the fold already carries, and not a limit the asking rule discovered for itself. The row is
 * part of it for the same reason: one row of an array may be withheld while its siblings are
 * readable, and readiness must not skip a row whose own reads all succeeded.
 *
 * The other stream is the complement, `RULES-2.1.1`: an input the rule *may* read that held no
 * decided value, and an input the server holds. A rule that observed only refusals is skipped in
 * readiness, one that also read an unfilled input stays an open question, and one that also read a
 * redacted input leaves a handoff. The handoff is not read from the stream directly: a rule states
 * it through `noteHandoff` where its own decision is known, because a permissive gate policy can
 * report `PASS` for a verdict that decided nothing. A decision error is recorded beside them so a
 * refusal elsewhere in the expression cannot disguise it as access-only.
 */

/** A position in an evaluation's read stream. */
export interface ReadMark {
  readonly denials: number;
}

/** One refused read: the rule and row that were evaluating, and the field it may not read. */
interface Denial {
  readonly ruleId: string | undefined;
  readonly rowKey: string | number | undefined;
  readonly fieldId: string;
}

/** One thing the current rule read that held no decided value, or that the server holds. */
interface MissingInput {
  readonly ruleId: string | undefined;
  readonly rowKey: string | number | undefined;
}

/** The read stream's refusal log, one per evaluation. */
export interface DenialLog {
  /** The current position, so a caller can ask about the reads it makes from here. */
  mark(): ReadMark;
  /** Records the fields one read observed as refused; a permitted read records nothing. */
  note(
    ruleId: string | undefined,
    rowKey: string | number | undefined,
    denied: readonly string[] | undefined,
  ): void;
  /** The fields refused to `ruleId`'s reads since `mark`, deduplicated and in read order. */
  since(mark: ReadMark, ruleId: string | undefined): readonly string[];
  /** Marks that the rule in force read an input that held no decided value. */
  noteMissing(ruleId: string | undefined, rowKey: string | number | undefined): void;
  /** Records that the rule in force read an input the server holds, for its own decision mark. */
  noteDeferred(ruleId: string | undefined, rowKey: string | number | undefined): void;
  /** Records that a read resolved to a host-redacted binding (`[ACCESS-3.1.2]`). */
  noteRedacted(): void;
  /**
   * Records that one rule did not decide and read an input the server holds, `RULES-2.1.1`.
   *
   * It is a decision-side fact, recorded where the rule's own outcome is known: a permissive gate
   * policy can state `PASS` for an undecided verdict, so the report's status alone cannot say
   * whether the server still owes the record an answer.
   */
  noteHandoff(ruleId: string | undefined, rowKey: string | number | undefined): void;
  /** Marks that evaluating the rule's own decision raised. */
  noteDecisionError(ruleId: string | undefined, rowKey: string | number | undefined): void;
  /** The position in the unfilled-input stream, so a caller can scope its own question. */
  missingMark(): number;
  /** Whether an input the rule in force read since `mark` held no decided value. */
  missingSince(mark: number): boolean;
  /** The position in the deferred-input stream, so a caller can scope its own question. */
  deferredMark(): number;
  /** Whether a read since `mark` held a server value, optionally only for one rule. */
  deferredSince(mark: number, ruleId?: string): boolean;
  /** The position in the redacted-read counter, so payload quoting can distinguish redaction from server-tier deferral. */
  redactedMark(): number;
  /** Whether a read since `mark` resolved to a host-redacted binding. */
  redactedSince(mark: number): boolean;
  /** Every rule binding this evaluation could not decide, with its refusal, gap or error. */
  causes(): ReadonlyMap<string, readonly UndecidedBinding[]>;
}

/** One binding while it is being accumulated, before it becomes the answer readiness reads. */
interface BindingCause {
  rowKey?: string | number;
  refused?: true;
  missingInput?: true;
  handoff?: true;
  engineError?: true;
}

/** The key one row is grouped under, keeping the integer `1` and the text `"1"` apart. */
function rowKeyOf(rowKey: string | number | undefined): string {
  return rowKey === undefined ? '' : `${typeof rowKey}:${String(rowKey)}`;
}

export function createDenialLog(): DenialLog {
  const observed: Denial[] = [];
  const missing: MissingInput[] = [];
  const deferred: MissingInput[] = [];
  const handoffs: MissingInput[] = [];
  const decisionErrors: MissingInput[] = [];
  let redacted = 0;
  const binding = (
    perRule: Map<string | undefined, Map<string, BindingCause>>,
    ruleId: string | undefined,
    rowKey: string | number | undefined,
  ): BindingCause => {
    let rows = perRule.get(ruleId);
    if (rows === undefined) {
      rows = new Map();
      perRule.set(ruleId, rows);
    }
    const key = rowKeyOf(rowKey);
    const known = rows.get(key);
    if (known !== undefined) return known;
    const created: BindingCause = rowKey === undefined ? {} : { rowKey };
    rows.set(key, created);
    return created;
  };
  return {
    mark: () => ({ denials: observed.length }),
    note(ruleId, rowKey, denied) {
      if (denied === undefined) return;
      for (const fieldId of denied) observed.push({ ruleId, rowKey, fieldId });
    },
    since(mark, ruleId) {
      const fields = observed
        .slice(mark.denials)
        .filter((denial) => denial.ruleId === ruleId)
        .map((denial) => denial.fieldId);
      return [...new Set(fields)];
    },
    noteMissing(ruleId, rowKey) {
      missing.push({ ruleId, rowKey });
    },
    noteDeferred(ruleId, rowKey) {
      deferred.push({ ruleId, rowKey });
    },
    noteRedacted() {
      redacted += 1;
    },
    noteHandoff(ruleId, rowKey) {
      handoffs.push({ ruleId, rowKey });
    },
    noteDecisionError(ruleId, rowKey) {
      decisionErrors.push({ ruleId, rowKey });
    },
    missingMark: () => missing.length,
    missingSince: (mark) => missing.length > mark,
    deferredMark: () => deferred.length,
    deferredSince: (mark, ruleId) =>
      ruleId === undefined
        ? deferred.length > mark
        : deferred.slice(mark).some((entry) => entry.ruleId === ruleId),
    redactedMark: () => redacted,
    redactedSince: (mark) => redacted > mark,
    causes() {
      const perRule = new Map<string | undefined, Map<string, BindingCause>>();
      for (const denial of observed) binding(perRule, denial.ruleId, denial.rowKey).refused = true;
      for (const entry of missing) {
        binding(perRule, entry.ruleId, entry.rowKey).missingInput = true;
      }
      for (const entry of handoffs) {
        binding(perRule, entry.ruleId, entry.rowKey).handoff = true;
      }
      for (const entry of decisionErrors) {
        binding(perRule, entry.ruleId, entry.rowKey).engineError = true;
      }
      const causes = new Map<string, UndecidedBinding[]>();
      for (const [ruleId, rows] of perRule) {
        // A rule id is a non-empty identifier, so the key an absent rule groups under names no
        // rule: a caller looking a rule's causes up never collides with it.
        causes.set(
          ruleId ?? '',
          [...rows.values()].map((cause) => ({
            ...(cause.rowKey === undefined ? {} : { rowKey: cause.rowKey }),
            refused: cause.refused === true,
            missingInput: cause.missingInput === true,
            handoff: cause.handoff === true,
            engineError: cause.engineError === true,
          })),
        );
      }
      return causes;
    },
  };
}
