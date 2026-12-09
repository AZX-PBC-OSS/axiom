import { AxiomError } from '../model/errors.js';
import type {
  Diagnostic,
  DiagnosticCode,
  EvaluationReport,
  GateOverride,
  Outcome,
  RuleResult,
} from '../model/types.js';
import { refusalOf, toGateOverride } from '../model/wire.js';
import { reportStatus, sealReport } from './seal.js';
import type { FoldableResult } from './seal.js';

/**
 * Gate overrides at the stateless boundary: reading what a host approved, and what an
 * approval waives.
 *
 * Axiom never approves an override — the host does — so the record arrives untrusted. It is
 * read into the closed `gateOverride` shape here, and an accepted one is the reader's own
 * frozen record rather than the caller's object, so a host that keeps writing to its copy
 * cannot rewrite a decision the report already binds.
 */

/** Why a gate call would not accept one override. */
export type GateOverrideRefusal =
  | 'malformed'
  | 'hard_gate'
  | 'inactive_gate'
  | 'stale'
  | 'unknown_gate'
  | 'no_gate'
  | 'unreadable_input';

/**
 * One override the call would not accept, with the reason it was refused.
 *
 * `override` is the caller's value as supplied: a malformed record has no `GateOverride`
 * shape to report, and stating what arrived is what lets a host find the record it stored
 * wrong. A refusal that only says "malformed" names neither the member nor the rule, which is
 * the least an operator repairing the record that a credit decision was recorded against needs,
 * so the malformed arm carries the same `path` and `detail` the wire door states for a bad value.
 */
export type GateRefusal =
  | {
      readonly override: unknown;
      readonly reason: 'malformed';
      /**
       * The member a malformed record broke, in the request's own path spelling: a lower-case
       * `reasonCode` is refused at `$.overrides[i].reasonCode`, a missing one at `$.overrides[i]`.
       */
      readonly path: string;
      /** Why a malformed record was refused, without the path. */
      readonly detail: string;
    }
  | {
      readonly override: GateOverride;
      readonly reason: Exclude<GateOverrideRefusal, 'malformed'>;
      readonly path?: never;
      readonly detail?: never;
    };

/** What a gate call accepted and refused. */
export interface GateOverrideOutcome {
  readonly accepted: readonly GateOverride[];
  readonly refused: readonly GateRefusal[];
}

/** The overrides that crossed the boundary, before any of them is weighed against the gate. */
export interface ReadOverrides {
  readonly wellFormed: readonly GateOverride[];
  readonly refused: readonly GateRefusal[];
}

/**
 * Reads every host-supplied override through the boundary.
 *
 * A malformed record is refused with its cause rather than thrown: an approval step that
 * stored a broken record is a fact about that record, not a failure of the gate call, and
 * the well-formed overrides beside it still stand.
 *
 * The record states no approval state of its own (`RULES-4.1.1`): that state is the host's
 * record, and a member here could only invite a reader to treat it as the engine's verdict. What
 * approves an override is its presence in the set the host hands `evaluateGate`, and the three
 * hashes then bind that approval to the one gate decision it was recorded against. A client that
 * computes a matching hash can therefore
 * satisfy its own client verdict — which is why that verdict is a proposal the server re-derives
 * (`[ACCESS-7.1.4]`) — and `evaluateSubmission` admits no `overrides` member at all, so a
 * forwarded body cannot nominate an approval set for itself.
 */
export function readGateOverrides(overrides: readonly unknown[]): ReadOverrides {
  const wellFormed: GateOverride[] = [];
  const refused: GateRefusal[] = [];
  overrides.forEach((raw, index) => {
    try {
      wellFormed.push(toGateOverride(raw, `$.overrides[${String(index)}]`));
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      // The one data form the wire boundary already answers with, so a malformed override names
      // its member the same way a bad submitted value does. `detail` no longer repeats the path;
      // the path is a member of the refusal and a host can branch on it.
      const refusal = refusalOf(error);
      refused.push({
        override: raw,
        reason: 'malformed',
        path: refusal.path,
        detail: refusal.detail,
      });
    }
  });
  return { wellFormed, refused };
}

/**
 * The diagnostics an accepted override waives.
 *
 * An approval decides the gate, so it waives exactly the causes of that gate's decision: the
 * gate rule's own `UNDETERMINED`, and the refusals the gate's own reads observed. Everything
 * else stays folded into the report status — an override says "a human accepted this gate's
 * verdict", never "a table the record could not be checked against no longer matters", and
 * never "the engine's failure is not a failure".
 */
const WAIVED_CODES: ReadonlySet<DiagnosticCode> = new Set(['UNDETERMINED', 'ACCESS_DENIED']);

function waivedDiagnostics(
  diagnostics: readonly Diagnostic[],
  gateRuleId: string,
  deniedFields: readonly string[],
): ReadonlySet<Diagnostic> {
  const denied = new Set(deniedFields);
  const waived = new Set<Diagnostic>();
  for (const diagnostic of diagnostics) {
    if (!WAIVED_CODES.has(diagnostic.code)) continue;
    if (diagnostic.code === 'UNDETERMINED' && diagnostic.ruleId === gateRuleId) {
      waived.add(diagnostic);
    } else if (
      diagnostic.code === 'ACCESS_DENIED' &&
      diagnostic.fieldId !== undefined &&
      denied.has(diagnostic.fieldId)
    ) {
      waived.add(diagnostic);
    }
  }
  return waived;
}

/**
 * The report status once the waived gates are `PASS`: every other block-severity rule and every
 * unwaived block diagnostic still folds, so the report never says `PASS` over evidence it
 * could not resolve. The kind travels with each result because the fold reads it: a
 * `visible`/`required`/`enabled` `FAIL` is a branch that blocks nothing (`RULES-1.1.5`), and an
 * override must not fold the record differently from the report it rewrote.
 */
function waivedStatus(
  rules: readonly FoldableResult[],
  diagnostics: readonly Diagnostic[],
  waived: ReadonlySet<Diagnostic>,
): Outcome {
  return reportStatus(
    rules,
    diagnostics.filter((diagnostic) => !waived.has(diagnostic)),
  );
}

/**
 * The report with every approved gate marked `PASS` and every approval recorded.
 *
 * The waiver sets are unioned before the status is computed. Rewriting one gate at a time would
 * make the next gate fold the retained diagnostic stream afresh and resurrect the previous gate's
 * waiver. Every diagnostic stays as evidence; only its contribution to the status is waived.
 *
 * This is the trusted applier: every entry must already have been weighed against the report and
 * the gate it names. `decideGate` does that weighing, and `applyApprovedOverrides` now does it too
 * rather than leaving it to its caller, so neither public door forwards an unweighed record here.
 * It rewrites the gate id it is handed without re-reading the approval.
 */
export function applyApprovedOverrideBatch(
  report: EvaluationReport,
  approvals: readonly {
    readonly gateRuleId: string;
    readonly accepted: readonly GateOverride[];
    readonly deniedFields: readonly string[];
  }[],
): EvaluationReport {
  const approvedGateIds = new Set(approvals.map((approval) => approval.gateRuleId));
  const rules = report.rules.map((result) =>
    approvedGateIds.has(result.ruleId) ? { ...result, status: 'PASS' as const } : result,
  );
  let gates = report.gates;
  const waived = new Set<Diagnostic>();
  for (const approval of approvals) {
    const gate = gates?.[approval.gateRuleId];
    if (gate !== undefined) {
      gates = {
        ...gates,
        [approval.gateRuleId]: { ...gate, overrides: approval.accepted },
      };
    }
    for (const diagnostic of waivedDiagnostics(
      report.diagnostics,
      approval.gateRuleId,
      approval.deniedFields,
    )) {
      waived.add(diagnostic);
    }
  }
  // An approval changes the verdict, the rule results it waives and the gate entries it records;
  // every other member is evidence the evaluation produced and must survive verbatim. Rebuilding
  // the body from an allowlist silently dropped `composition`, so the re-sealed hash no longer
  // covered which configuration produced the report (`[EVOL-4.1.4]`). The spread keeps the whole
  // report and only the digest is removed, because the seal must hash the body without it.
  const { reportHash: _previousHash, ...facts } = report;
  const body = {
    ...facts,
    status: waivedStatus(rules, report.diagnostics, waived),
    rules,
    ...(gates === undefined ? {} : { gates }),
  } satisfies Omit<EvaluationReport, 'reportHash'>;
  return sealReport(body);
}

/**
 * Whether one accepted record approves this gate of this report.
 *
 * The report alone states three of the four facts an approval is bound to: the record names the
 * gate, the gate result's `ruleHash` is the one the record was minted against, and the report's
 * `behaviorHash` is the artifact's. The fourth, `inputHash`, is the record's own values, which
 * the report deliberately does not carry, so only `evaluateGate` — which holds the record and the
 * environment — can weigh it.
 *
 * `gateResult` is the named gate's entry in `report.rules`, so a caller that already found it
 * does not re-scan the report once per record. Sharing this predicate is what keeps the trusted
 * applier and the untrusted door from disagreeing about which records belong to a gate.
 */
export function approvalMatchesReport(
  report: EvaluationReport,
  gateResult: RuleResult,
  override: GateOverride,
): boolean {
  return (
    override.gateId === gateResult.ruleId &&
    override.ruleHash === gateResult.ruleHash &&
    override.behaviorHash === report.behaviorHash
  );
}

/**
 * The report with one gate's accepted overrides applied, or a refusal that changes nothing.
 *
 * This is a replay for a host that has already decided an approval, not the door for an untrusted
 * record. It weighs the three facts a report can state about the records it is handed — each
 * names the gate, the gate's `ruleHash` and the artifact's `behaviorHash` still match — and it
 * applies only those records. When none survives, it refuses the whole call with a typed
 * `AxiomError` at `$.accepted`; the report the caller passed is unchanged, because nothing is
 * built until a record has proved it belongs to this gate.
 *
 * It cannot weigh `inputHash` (the report does not carry the record it was decided from) or a
 * gate's `hard` declaration (the report does not carry the artifact), so a host holding an
 * unvetted record calls `evaluateGate`, which weighs all three hashes and the declaration and
 * reports each refusal as data. This helper's throw is the same boundary one level up:
 * `readGateOverrides` reports a malformed *record* as data because the record crossed from an
 * untrusted store, while a call that proves nothing about the gate it names violates this
 * helper's precondition — and returning the report unchanged would make "nothing was approved"
 * indistinguishable from "this gate was approved".
 *
 * An accepted record can no more approve itself here than at `evaluateGate`: a record minted for
 * another gate, another artifact or another version of the gate rule is not applied, and the
 * gate keeps the verdict the evaluation decided.
 */
export function applyApprovedOverrides(
  report: EvaluationReport,
  gateRuleId: string,
  accepted: readonly GateOverride[],
  deniedFields: readonly string[],
): EvaluationReport {
  const gateResult = report.rules.find((result) => result.ruleId === gateRuleId);
  if (gateResult === undefined || report.gates?.[gateRuleId] === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `the report carries no gate ${gateRuleId}`,
      '$.gateRuleId',
    );
  }
  const approved = accepted.filter((override) =>
    approvalMatchesReport(report, gateResult, override),
  );
  if (approved.length === 0) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `no accepted override approves gate ${gateRuleId} of this report`,
      '$.accepted',
    );
  }
  return applyApprovedOverrideBatch(report, [{ gateRuleId, accepted: approved, deniedFields }]);
}
