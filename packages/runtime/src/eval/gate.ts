import { canonicalHash, canonicalizeRestricted } from '../canonical/jcs.js';
import { parsePlainDate } from '../expr/plain-date.js';
import { compareCodePoints } from '../expr/strings.js';
import { AxiomError } from '../model/errors.js';
import type {
  CompiledRule,
  EvaluationReport,
  FieldRef,
  GateItemResult,
  GateOverride,
  GatePolicy,
  GateReport,
  LookupMissReason,
  LookupProvenance,
  Outcome,
} from '../model/types.js';
import { effectiveTier } from '../model/access.js';
import type { EvaluationEnv, EvaluationInput } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import { toFieldRef } from '../model/wire.js';
import { fieldKey } from './access/projection.js';
import { createAccessWindow } from './access/window.js';
import type { GateOverrideOutcome, ReadOverrides } from './overrides.js';
import { applyApprovedOverrideBatch, approvalMatchesReport } from './overrides.js';
import { assertArtifactReceipt } from './receipt.js';
import { projectSubmission } from './submission.js';
import type { SubmissionSnapshot } from './submission.js';

/**
 * The gate's stateless semantics: what a gate status means as a verdict, what a record's
 * input hash binds, and how an approved override is weighed.
 *
 * Everything here is a function of a report and the declarations it was decided under, so
 * the gate surface can be read — and tested — without an evaluation in progress.
 */

/** The four verdicts `evaluateGate()` reports. */
export type GateVerdict = 'OPEN' | 'BLOCKED' | 'DEFERRED' | 'OVERRIDDEN';

/** The stateless verdict one gate rule status stands for. */
export function gateOutcome(status: Outcome): Exclude<GateVerdict, 'OVERRIDDEN'> {
  switch (status) {
    case 'PASS':
      return 'OPEN';
    case 'DEFERRED':
      return 'DEFERRED';
    case 'FAIL':
    case 'UNKNOWN':
      return 'BLOCKED';
  }
}

/**
 * A gate's status when a read-only refusal reached it.
 *
 * `policy` is `undefined` for a hard gate, which has no permissive setting. A genuine `FAIL`
 * stays a failure under every policy: the policy governs what an *undecided* gate does, not
 * whether a decided one is overruled.
 */
export function gateStatusUnderPolicy(policy: GatePolicy | undefined, status: Outcome): Outcome {
  switch (policy) {
    case undefined:
    case 'block':
      return 'FAIL';
    case 'warn':
      return status === 'FAIL' ? 'FAIL' : 'PASS';
    case 'defer':
      return status === 'FAIL' ? 'FAIL' : 'DEFERRED';
  }
}

/**
 * The status the report decided for one gate, before any override is applied: an approval
 * binds the verdict it replaced, so a `DEFERRED` gate's approval cannot also describe a `FAIL`.
 * `undefined` when the report carries no result for that gate.
 */
export function decidedGateStatus(report: EvaluationReport, gateId: string): Outcome | undefined {
  return report.rules.find((rule) => rule.ruleId === gateId)?.status;
}

/** Every item result an active gate reported. An inactive gate decided no item, so it has none. */
export function gateItemsOf(gate: GateReport | undefined): readonly GateItemResult[] {
  return gate !== undefined && 'items' in gate ? gate.items : [];
}

/**
 * Every gate item's status, sorted by `itemId` and deduplicated, so the order the artifact
 * declares its items in cannot move an approval and a swapped verdict cannot hide behind an
 * unchanged fold. The compiler refuses two items of one gate sharing an id, so an item's id is
 * its identity and this binds every item the artifact declares. An inactive gate reported no
 * item, so it commits to none.
 */
export function gateItemCommitments(
  gate: GateReport | undefined,
): readonly { readonly itemId: string; readonly status: Outcome }[] {
  const byId = new Map<string, Outcome>();
  for (const item of gateItemsOf(gate)) byId.set(item.itemId, item.status);
  return [...byId.entries()]
    .sort(([left], [right]) => compareCodePoints(left, right))
    .map(([itemId, status]) => ({ itemId, status }));
}

/** A capability set in the one order and multiplicity a hash may depend on. */
function sortedCapabilities(capabilities: readonly string[] | undefined): readonly string[] {
  return [...new Set(capabilities ?? [])].sort(compareCodePoints);
}

/**
 * One table a report resolved against, as a commitment an override binds.
 *
 * A resolved table commits to its name, the version the artifact pinned and the digest of
 * the document that answered; `asOfDate` is not a commitment — the record date already bound
 * into the hash derives it, and it stays in the provenance as audit evidence. A table the
 * store could not resolve commits to no version or digest, so the reason it could not answer
 * is bound instead: a gate that saw a missing table and one that saw a table outside the
 * record date did not see the same thing.
 */
type TableCommitment =
  | { readonly tableId: string; readonly tableVersion: number; readonly tableSha256: string }
  | { readonly tableId: string; readonly reason: LookupMissReason };

/** The tables a report resolved against, deduplicated and in canonical order. */
function tableCommitments(lookups: readonly LookupProvenance[]): readonly TableCommitment[] {
  const byText = new Map<string, TableCommitment>();
  for (const entry of lookups) {
    const commitment: TableCommitment =
      'tableSha256' in entry
        ? {
            tableId: entry.tableId,
            tableVersion: entry.tableVersion,
            tableSha256: entry.tableSha256,
          }
        : { tableId: entry.tableId, reason: entry.reason };
    byText.set(canonicalizeRestricted(commitment), commitment);
  }
  return [...byText.entries()]
    .sort(([left], [right]) => compareCodePoints(left, right))
    .map(([, commitment]) => commitment);
}

/** References validated, normalized and ordered canonically without repeats, so host order cannot move a hash. */
function sortedRefs(refs: readonly FieldRef[], path: string): readonly FieldRef[] {
  const byKey = new Map<string, FieldRef>();
  refs.forEach((raw, index) => {
    const ref = toFieldRef(raw, `${path}[${String(index)}]`);
    byKey.set(fieldKey(ref), ref);
  });
  return [...byKey.entries()]
    .sort(([left], [right]) => compareCodePoints(left, right))
    .map(([, ref]) => ref);
}

/**
 * The SHA-256 a gate override is approved against: everything the gate actually judged plus
 * everything the submission would carry.
 *
 * `values` is the value tree the gate read, because a `visible` rule never stops an
 * expression reading a hidden field, so a hash of the projection alone would leave a value
 * the gate depended on unbound. `projected` is the submission the same record and snapshot
 * would export, so hiding a value under an `exclude` policy changes the hash without
 * changing any value. `context`, the sorted `redacted` set and `recordDate` are the record's
 * own facts, and `tables` is every version the evaluation resolved — hit or miss, including
 * a set-membership test.
 *
 * `tier`, `capabilities` and the gate's own decision are bound because a gate's verdict is a
 * function of them, not of the record: a client-tier `DEFERRED` approval must not be
 * replayable against the server-tier `FAIL` it deferred to. `gateStatus` is the named gate's
 * pre-override status and `gateItems` every item's, so an approval belongs to the verdict it
 * replaced rather than to a fold that happens to be unchanged. Both are the named gate's own,
 * so re-designating which gate is primary — a presentation choice the artifact states at the
 * document root — leaves every recorded approval valid.
 *
 * Access is not bound as a member of its own, but the submission it shapes is: a value an
 * overlay withholds stops travelling, so the hash moves with it. A record the wire contract
 * cannot read has no hash: the caller refuses the override rather than binding an approval
 * to a record it could not reduce to canonical form.
 */
export function gateInputHash(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  report: EvaluationReport,
  gateId: string,
): string {
  assertArtifactReceipt(compiled);
  // The projection reads the access answer the evaluation resolved; resolving the same
  // window keeps one answer rather than a second overlay.
  const window = createAccessWindow(compiled.fields, input, env);
  const snapshot: SubmissionSnapshot = {
    report,
    access: window.snapshotAccess(),
    window,
  };
  if (env.recordDate !== undefined) parsePlainDate(env.recordDate, '$.recordDate');
  const gateStatus = decidedGateStatus(report, gateId);
  return canonicalHash({
    values: input.values,
    projected: projectSubmission(compiled, input, snapshot),
    ...(input.context === undefined ? {} : { context: input.context }),
    ...(input.redacted === undefined ? {} : { redacted: sortedRefs(input.redacted, '$.redacted') }),
    ...(env.recordDate === undefined ? {} : { recordDate: env.recordDate }),
    tier: effectiveTier(env),
    capabilities: sortedCapabilities(env.capabilities),
    ...(gateStatus === undefined ? {} : { gateStatus }),
    gateItems: gateItemCommitments(report.gates?.[gateId]),
    tables: tableCommitments(report.lookups),
  });
}

/**
 * The input hash an override is matched against, or `undefined` when the record has none.
 *
 * A record outside the canonical wire contract has no hash, so no approval can be shown to
 * belong to it; the evaluation already reported the offending value. A document whose
 * signature would travel without a value it binds is a different failure — an authoring
 * defect that stops the export altogether — so its named refusal reaches the caller instead
 * of being reported as an unreadable record.
 */
export function gateInputHashOrNone(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  report: EvaluationReport,
  gateId: string,
): string | undefined {
  try {
    return gateInputHash(compiled, input, env, report, gateId);
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    if (error.code === 'SIGNATURE_COVER_EXCLUDED') throw error;
    return undefined;
  }
}

/** Everything one gate call decided, before it is shaped into `GateEvaluation`. */
export interface GateDecision {
  /** The verdict of the gate this call decides — the artifact's primary gate. */
  readonly outcome: GateVerdict;
  /** The canonical rule hash of the primary gate rule, matching `report.rules[].ruleHash`. */
  readonly ruleHash: string;
  readonly report: EvaluationReport;
  readonly gate: GateReport;
  readonly overrides: GateOverrideOutcome;
}

/**
 * Weighs every well-formed override against the gate it names, and reports the primary gate's
 * verdict.
 *
 * An override belongs to one gate's verdict: `inputHashOf` binds that gate's own decision
 * inputs, so re-designating which gate is primary leaves an approval for either gate valid. An
 * override is accepted only when it names a declared gate, that gate is in force and not
 * `hard`, and the record, the gate's own `ruleHash` and the schema's `behaviorHash` all still
 * match the evaluation it would satisfy. An accepted override satisfies its gate and is
 * recorded in the report so the report hash binds it; a refused one is reported with its reason
 * and changes nothing.
 */
export function decideGate(request: {
  /** Every declared gate rule, keyed by its `ruleId`. */
  readonly gateRules: ReadonlyMap<string, CompiledRule>;
  /** The gate this call reports a verdict for. */
  readonly primaryGateId: string;
  readonly report: EvaluationReport;
  /** The record's input hash for one gate, or `undefined` when the record has none. */
  readonly inputHashOf: (gateId: string) => string | undefined;
  readonly candidates: ReadOverrides;
  readonly deniedFieldsOf: (gateId: string) => readonly string[];
}): GateDecision {
  const refused = [...request.candidates.refused];
  // One index of the report's decisions and one grouped candidate list, built before the gate
  // loop: a scan per gate and a re-copied array per approved record made this quadratic in a
  // report with many gates and overrides.
  const resultByRuleId = new Map(
    request.report.rules.map((result) => [result.ruleId, result] as const),
  );
  // Grouped by the rule itself, so a gate the artifact does not declare is refused here and
  // every gate weighed below is one this artifact reported.
  const candidatesByGate = new Map<CompiledRule, GateOverride[]>();
  for (const override of request.candidates.wellFormed) {
    const gateRule = request.gateRules.get(override.gateId);
    if (gateRule === undefined) {
      refused.push({ override, reason: 'unknown_gate' });
      continue;
    }
    const forGate = candidatesByGate.get(gateRule);
    if (forGate === undefined) candidatesByGate.set(gateRule, [override]);
    else forGate.push(override);
  }

  const accepted: GateOverride[] = [];
  const acceptedByGate = new Set<string>();
  const approvals: {
    gateRuleId: string;
    accepted: readonly GateOverride[];
    deniedFields: readonly string[];
  }[] = [];
  // Gates are visited in code-point order so the host's list order cannot decide the accepted
  // list. Every candidate is weighed against the original, pre-override report; the report is
  // rewritten once below so one gate's waiver cannot be lost when the next gate is applied.
  for (const gateRule of [...candidatesByGate.keys()].sort((left, right) =>
    compareCodePoints(left.ruleId, right.ruleId),
  )) {
    const gateResult = resultByRuleId.get(gateRule.ruleId);
    const inputHash = request.inputHashOf(gateRule.ruleId);
    const gateReport = request.report.gates?.[gateRule.ruleId];
    if (gateResult === undefined || gateReport === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `gate ${gateRule.ruleId} reported no gate section`,
        gateRule.ruleId,
      );
    }
    // An inactive gate's section states `active: false` and no items; an active one has no
    // `active` member at all, so the union is narrowed rather than tested for a falsy value.
    const inactive = 'active' in gateReport && gateReport.active === false;
    const approved: GateOverride[] = [];
    for (const override of candidatesByGate.get(gateRule) ?? []) {
      // An inactive gate decided nothing — its `activeWhen` switched it off — so there is no
      // verdict an approval could satisfy or be stale against. The check precedes the hash
      // because an inactive gate reports `PASS`, which is the same status its own approval would
      // bind: accepting here recorded a human approving a gate that never ran.
      if (inactive) {
        refused.push({ override, reason: 'inactive_gate' });
        continue;
      }
      if (gateRule.gate?.hard === true) {
        refused.push({ override, reason: 'hard_gate' });
        continue;
      }
      if (inputHash === undefined || override.inputHash !== inputHash) {
        refused.push({ override, reason: inputHash === undefined ? 'unreadable_input' : 'stale' });
        continue;
      }
      // The same report-stated facts `applyApprovedOverrides` weighs, so the door and the replay
      // helper cannot disagree about whether a record belongs to this gate.
      if (!approvalMatchesReport(request.report, gateResult, override)) {
        refused.push({ override, reason: 'stale' });
        continue;
      }
      approved.push(override);
    }
    if (approved.length === 0) continue;
    // A host may replay a long approval log; appending one at a time keeps a large list a
    // large list rather than an argument-count overflow.
    for (const override of approved) accepted.push(override);
    acceptedByGate.add(gateRule.ruleId);
    approvals.push({
      gateRuleId: gateRule.ruleId,
      accepted: approved,
      deniedFields: request.deniedFieldsOf(gateRule.ruleId),
    });
  }
  const satisfied =
    approvals.length === 0 ? request.report : applyApprovedOverrideBatch(request.report, approvals);

  // The records are frozen by the boundary reader; the list a caller receives is frozen here
  // so an accepted approval cannot be dropped from the view of what the call accepted.
  const overrides: GateOverrideOutcome = Object.freeze({
    accepted: Object.freeze(accepted),
    refused: Object.freeze(refused),
  });
  const primary = satisfied.gates?.[request.primaryGateId];
  const primaryResult = satisfied.rules.find((result) => result.ruleId === request.primaryGateId);
  if (primary === undefined || primaryResult === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `gate ${request.primaryGateId} reported no gate section`,
      request.primaryGateId,
    );
  }
  return {
    outcome: acceptedByGate.has(request.primaryGateId)
      ? 'OVERRIDDEN'
      : gateOutcome(primaryResult.status),
    ruleHash: primaryResult.ruleHash,
    report: satisfied,
    gate: primary,
    overrides,
  };
}
