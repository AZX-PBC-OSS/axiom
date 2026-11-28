/**
 * Seven-year replay: the provenance a report records, and the pin that makes it matter.
 *
 * A report states, for every lookup it resolved, the table identity, its canonical digest and
 * the date it resolved at. That is what lets a decision be re-judged years later against the
 * data it was actually made on rather than against whatever the store serves today. The replay
 * below rebuilds the store from the archived documents, checks each document's canonical hash
 * against the provenance the report carries, re-evaluates at the recorded date, and requires the
 * same lookups and the same report hash. Then it evaluates the same record against a store that
 * serves a later publication of the same table and requires the *difference* — a pin that
 * tolerated that would make the first three assertions vacuous.
 *
 * The last part is the override: an approval binds the record, the gate's verdict and every
 * table the gate resolved, so a changed record date, a changed table or a set that now misses
 * all refuse it rather than waiving a decision nobody approved.
 */
import {
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  evaluateGate,
  gateInputHash,
} from '@azx-pbc/axiom-runtime';
import type {
  EvaluationEnv,
  EvaluationInput,
  GateOverride,
  LookupProvenance,
  LookupTableDocument,
  Outcome,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface ReplayProof {
  readonly claims: readonly ClaimResult[];
}

function outcomeOf(
  report: { readonly rules: readonly { readonly ruleId: string; readonly status: Outcome }[] },
  ruleId: string,
): Outcome | 'MISSING' {
  return report.rules.find((rule) => rule.ruleId === ruleId)?.status ?? 'MISSING';
}

function withValues(
  input: EvaluationInput,
  values: Readonly<Record<string, unknown>>,
): EvaluationInput {
  return { ...input, values: { ...input.values, ...values } };
}

/** The archived document one provenance entry names, refused when the archive holds none. */
function archivedDocument(
  documents: readonly LookupTableDocument[],
  entry: LookupProvenance,
): LookupTableDocument {
  if (!('tableVersion' in entry)) {
    throw new Error(`${entry.tableId} is stale in the report, so there is no archived version`);
  }
  const document = documents.find(
    (candidate) =>
      candidate.tableId === entry.tableId && candidate.tableVersion === entry.tableVersion,
  );
  if (document === undefined) {
    throw new Error(`the archive holds no ${entry.tableId} version ${String(entry.tableVersion)}`);
  }
  return document;
}

/** A later publication of every table: the same rows at the next version number. */
function republished(documents: readonly LookupTableDocument[]): readonly LookupTableDocument[] {
  return documents.map((document) => ({ ...document, tableVersion: document.tableVersion + 1 }));
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The date a report recorded for the tables it resolved by date.
 *
 * The replay's clock is the record's provenance, not the request a caller would make today: a
 * report states `asOfDate` on every resolved entry, and re-evaluating at that date is what makes
 * the replay a reproduction rather than a fresh resolution. A report that records no date, or
 * two dates one evaluation cannot share, is refused rather than replayed against a guess.
 */
export function recordedResolutionDate(report: Readonly<Record<string, unknown>>): string {
  const lookups = report['lookups'];
  if (!Array.isArray(lookups)) throw new Error('the report states no `lookups` array');
  const dates = lookups.flatMap((entry) =>
    isRecord(entry) && typeof entry['asOfDate'] === 'string' ? [entry['asOfDate']] : [],
  );
  const [first] = dates;
  if (first === undefined) throw new Error('the report records no resolution date to replay at');
  if (dates.some((date) => date !== first)) {
    throw new Error('the report records more than one resolution date; one replay cannot share it');
  }
  return first;
}

export function proveReplay(scheduling: Fixture, inspection: Fixture): ReplayProof {
  // ── The archived resolution ────────────────────────────────────────────────────────────
  const archive = scheduling.tables;
  const vectorInput = scheduling.vector.input;
  const archivedEnv: EvaluationEnv = {
    ...scheduling.vector.env,
    // The committed report's own provenance date, not the vector request's: the replay is driven
    // by the date the decision was recorded at.
    recordDate: recordedResolutionDate(scheduling.vector.expectedReport),
    lookup: new MemoryLookupStore(archive),
  };
  const archived = evaluate(scheduling.artifact, vectorInput, archivedEnv);
  // Every archived document against the digest the report states for it. A failure names the table
  // and which of the two facts broke, so a reader of a failed run knows where to look.
  const digestProblems = archived.lookups.flatMap((entry) => {
    if (!('tableVersion' in entry)) return [`${entry.tableId} resolved as stale`];
    return canonicalHash(archivedDocument(archive, entry)) === entry.tableSha256
      ? []
      : [`${entry.tableId} version ${String(entry.tableVersion)} hashes to a different document`];
  });
  const membership = archived.lookups.find(
    (entry) => entry.tableId === 't_service_catalogue' && 'hit' in entry,
  );
  const decision = archived.lookups.find(
    (entry) => entry.tableId === 't_service_floor' && 'hit' in entry,
  );

  // The same record against today's store: the table it pinned is republished, so the artifact
  // refuses the answer instead of resolving a version it was never checked with.
  const liveEnv: EvaluationEnv = {
    ...archivedEnv,
    lookup: new MemoryLookupStore(republished(archive)),
  };
  const live = evaluate(scheduling.artifact, vectorInput, liveEnv);

  // A membership miss at the archived date is recorded as a miss, not as an absent answer.
  const missed = evaluate(
    scheduling.artifact,
    withValues(vectorInput, { f_service: 'survey' }),
    archivedEnv,
  );
  const missEntry = missed.lookups.find(
    (entry) => entry.tableId === 't_service_catalogue' && 'hit' in entry,
  );

  // A record dated after the archived publication's window is not answered by it. The window's
  // end is part of what the table says, so a replay cannot read next year out of this year's set;
  // a table treated as open-ended would answer here and the pin would still look satisfied.
  const afterWindow = evaluate(scheduling.artifact, vectorInput, {
    ...archivedEnv,
    recordDate: '2027-06-01',
  });
  const afterCatalogue = afterWindow.lookups.find(
    (entry) => entry.tableId === 't_service_catalogue',
  );

  // ── The override ──────────────────────────────────────────────────────────────────────
  const base = withValues(inspection.vector.input, { f_test_smoke: false });
  const env: EvaluationEnv = { ...inspection.vector.env, lookup: inspection.store };
  const gateId = inspection.artifact.primaryGateId ?? '';
  const decided = evaluateGate(inspection.artifact, base, env);
  if (!decided.hasGate) throw new Error('the inspection artifact declares no gate to override');
  const gateRule = decided.report.rules.find((rule) => rule.ruleId === gateId);
  const approval: GateOverride = {
    gateId,
    actor: 'supervisor',
    reasonCode: 'SUPERVISOR_APPROVAL',
    inputHash: gateInputHash(inspection.artifact, base, env, decided.report, gateId),
    ruleHash: gateRule?.ruleHash ?? '',
    behaviorHash: decided.report.behaviorHash,
  };
  const approved = evaluateGate(inspection.artifact, base, env, [approval]);
  const replayedDate = evaluateGate(
    inspection.artifact,
    base,
    { ...env, recordDate: '2026-09-11' },
    [approval],
  );
  const replayedTable = evaluateGate(
    inspection.artifact,
    base,
    { ...env, lookup: new MemoryLookupStore(republished(inspection.tables)) },
    [approval],
  );
  const replayedMiss = evaluateGate(
    inspection.artifact,
    withValues(base, { f_jurisdiction: 'remote' }),
    env,
    [approval],
  );

  return {
    claims: [
      claim(
        `every archived document hashes to the digest the report records for it${digestProblems.length === 0 ? '' : `: ${digestProblems.join('; ')}`}`,
        digestProblems.length === 0,
      ),
      claim(
        'the archived replay reproduces the lookups and the report hash the report states',
        canonicalizeRestricted(archived.lookups) ===
          canonicalizeRestricted(scheduling.vector.expectedReport['lookups']) &&
          archived.reportHash === scheduling.vector.expectedReportHash,
      ),
      claim(
        'the archived resolution carries an in-set hit and a decision row',
        membership !== undefined &&
          'hit' in membership &&
          membership.hit &&
          decision !== undefined &&
          'hit' in decision &&
          decision.hit &&
          decision.matchedRowId !== null,
      ),
      claim(
        'the same record against a later publication of the same table is refused, so the pin is load-bearing',
        live.reportHash !== archived.reportHash &&
          live.diagnostics.some((diagnostic) => diagnostic.code === 'STALE_DATA') &&
          outcomeOf(live, 'r_service_published') !== 'PASS',
      ),
      claim(
        'a value the archived set does not hold is recorded as a miss rather than an absent answer',
        missEntry !== undefined &&
          'hit' in missEntry &&
          !missEntry.hit &&
          missEntry.key[0] === 'survey',
      ),
      claim(
        'a record dated after the publication window is refused by that publication rather than answered from it',
        afterCatalogue !== undefined &&
          !('tableVersion' in afterCatalogue) &&
          afterCatalogue.reason === 'out_of_range' &&
          outcomeOf(afterWindow, 'r_service_published') !== 'PASS' &&
          afterWindow.reportHash !== archived.reportHash,
      ),
      claim(
        'an approval is accepted against the record, gate and tables it was approved for',
        approved.hasGate &&
          approved.outcome === 'OVERRIDDEN' &&
          approved.overrides.accepted.length === 1,
      ),
      claim(
        'the same approval is refused once the record date, a resolved table or a membership answer changes',
        replayedDate.hasGate &&
          replayedDate.outcome !== 'OVERRIDDEN' &&
          replayedDate.overrides.refused[0]?.reason === 'stale' &&
          replayedTable.hasGate &&
          replayedTable.overrides.refused[0]?.reason === 'stale' &&
          replayedMiss.hasGate &&
          replayedMiss.overrides.refused[0]?.reason === 'stale',
      ),
    ],
  };
}
