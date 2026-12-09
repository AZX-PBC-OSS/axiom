import { canonicalHashOwned } from '../canonical/jcs.js';
import { andAll } from '../expr/logic.js';
import { assertNever } from '../model/errors.js';
import { normalizeReportFieldRefs } from '../model/normalize-report.js';
import type {
  Diagnostic,
  EvaluationReport,
  Outcome,
  RuleKind,
  RuleResult,
} from '../model/types.js';
import { isRecord } from '../model/values.js';

/**
 * Sealing a report: the hash that binds its content, the status fold it carries, and the
 * immutability a caller relies on.
 *
 * A report is the engine's record of a decision, so a consumer that mutates it holds a value
 * whose `reportHash` no longer describes it. Freezing the tree makes the two one thing: what
 * was hashed is what the caller can read, and a later write fails instead of quietly
 * invalidating the evidence.
 */

/**
 * Freezes a value tree. Every object reachable from a report is the engine's own at this
 * point — record values crossed the wire reader, which copies them, and an accepted override
 * is built by the override reader — so freezing costs the caller nothing it owns.
 *
 * `seen` keeps the walk total on a tree that could not be canonicalised anyway: a cycle is
 * refused by the hash, and this function must not turn a refusal into a stack overflow.
 */
export function freezeTree<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
  // A tree this function froze has frozen children before its parent, so a frozen node is
  // already whole: re-walking it costs a pass over the form and the report on every keystroke.
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    for (const item of value) freezeTree(item, seen);
    return Object.freeze(value);
  }
  if (isRecord(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    for (const member of Object.values(value)) freezeTree(member, seen);
    return Object.freeze(value);
  }
  return value;
}

/**
 * The report seals this process has performed.
 *
 * The companion to `restrictedCanonicalizations`, which counts only the untrusted entry. A seal
 * hashes through `canonicalHashOwned`, so a counted pass of zero says nothing about whether the
 * pass sealed: this counter is how a test or a benchmark states that separately. It is a
 * measurement hook, never an input; no decision reads it, and its reader is published on
 * `@azx-pbc/axiom-runtime/testing` rather than a host door.
 */
let sealCount = 0;

/** The number of report seals since the process started. */
export function sealsPerformed(): number {
  return sealCount;
}

/**
 * A report body with the hash that binds it, frozen so the binding cannot be undone.
 *
 * The hash is taken through the trusted entry. Every leaf of a body has already crossed a
 * boundary that validated it — a record value through the wire reader, a writer's result
 * against its target declaration, an identifier or a version through the compiler — so the
 * restricted profile's checks have been discharged and `canonicalizeOwned` does not repeat
 * them. It does not skip the copy: the serialiser is still handed a shielded, prototype-less
 * tree, because an ambient `Object.prototype.toJSON` would otherwise be reachable from an
 * uncopied body and decide a report's bytes. The hash itself is
 * unchanged, so a report's bytes are what they always were.
 */
export function sealReport(body: Omit<EvaluationReport, 'reportHash'>): EvaluationReport {
  sealCount += 1;
  const normalized = normalizeReportFieldRefs(body);
  return freezeTree({ ...normalized, reportHash: canonicalHashOwned(normalized) });
}

/**
 * The rule kinds whose `FAIL` states a normal branch rather than a record failure,
 * `RULES-1.1.5`.
 *
 * A `required` rule fires on `PASS` (`RULES-2.1.5`) and an `enabled` rule reports the control it
 * leaves writable (`RULES-2.1.6`), so their `FAIL` is the branch in which the requirement or the
 * control does not apply. A `visible` rule's `FAIL` states that the field is hidden
 * (`RULES-2.1.4`), which is the branch the author declared the field for. All three are whole
 * and valid records: the report states the rule's own result, and nothing stands between the
 * record and submission.
 */
const BRANCH_FAIL_KINDS: ReadonlySet<RuleKind> = new Set(['visible', 'required', 'enabled']);

/** The members of a rule result the fold reads. */
export type FoldableResult = Pick<RuleResult, 'kind' | 'severity' | 'status'>;

/**
 * One rule result's admission outcome, `RULES-1.1.5`.
 *
 * A `visible`, `required` or `enabled` `FAIL` states a branch — the field is hidden, the
 * condition does not hold, or the control is not writable — so it folds as `PASS` into an
 * admission question. Every other result is its own outcome. `rule_ok_in` folds this, and
 * `isBlocking` is the same classification read as a predicate, so a step fold and the report
 * status cannot disagree about one rule.
 */
export function admissionOutcome(result: FoldableResult): Outcome {
  if (result.status === 'FAIL' && BRANCH_FAIL_KINDS.has(result.kind)) return 'PASS';
  return result.status;
}

/**
 * Whether one rule result counts against the record, `RULES-1.1.5`.
 *
 * Only a `block`-severity result participates, and a `FAIL` of a kind whose failure is a branch
 * (`RULES-1.1.5`) is not a blocking fact. `UNKNOWN` and `DEFERRED` always count, because nothing
 * was decided — and that is the classification `no_blocking(kind)` folds too (`RULES-1.1.9`), so
 * the two queries cannot disagree about one result.
 */
export function isBlocking(result: FoldableResult): boolean {
  if (result.severity !== 'block') return false;
  const outcome = admissionOutcome(result);
  switch (outcome) {
    case 'PASS':
      return false;
    case 'FAIL':
      return true;
    case 'UNKNOWN':
    case 'DEFERRED':
      return true;
    default:
      return assertNever(outcome);
  }
}

/**
 * The report's status: the fold of every `block`-severity rule's status and every
 * `block`-severity diagnostic.
 *
 * A diagnostic is evidence the evaluation could not resolve a fact the report rests on — a
 * stale table, an engine error — so a `warn` rule that leaves such a diagnostic must not let
 * the report say `PASS` over it. Every diagnostic folds as `UNKNOWN`: the engine did not
 * decide the thing it reports, whatever the cause. Its own severity decides whether it
 * reaches this fold, which is why a gate's `UNDETERMINED` cause is recorded at the gate's
 * effective severity (`RULES-1.1.5`, `RULES-2.1.2`): a `warn` or `info` gate states the cause
 * without blocking, exactly as `no_blocking` answers for it. An accepted override waives the
 * gate-decision diagnostics it approved and passes the rest to this fold unchanged.
 *
 * A `FAIL` is not always a blocking fact: a `visible`, `required` or `enabled` rule states a
 * branch, so its `FAIL` contributes nothing (`RULES-1.1.5`). An `UNKNOWN` or `DEFERRED` result of
 * those kinds still folds, because nothing was decided.
 */
export function reportStatus(
  rules: readonly FoldableResult[],
  diagnostics: readonly Pick<Diagnostic, 'severity'>[],
): Outcome {
  const blocked: Outcome[] = [];
  for (const rule of rules) {
    if (isBlocking(rule)) blocked.push(rule.status);
  }
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === 'block') blocked.push('UNKNOWN');
  }
  return andAll(blocked);
}
