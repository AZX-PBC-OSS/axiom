/**
 * The report's shape and the authority of a computed value.
 *
 * Three things about a report are easy to get subtly wrong and expensive to discover late, so
 * they are asserted together here: a report keys its gates and its screens by rule identifier
 * and carries no singular alias beside them; a computed value is the sole authority for its
 * target, including when it is undetermined; and the runtime's stateless projection, recomputing
 * a record, discards a value a client claimed for a computed target.
 *
 * Everything here runs in-process: this is the runtime's projection contract, not an HTTP
 * server's. The served boundary is proved where a server exists (`examples/web`).
 */
import { evaluate, exportSubmission } from '@azx-pbc/axiom-runtime';
import type { EvaluationInput, Outcome } from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface ReportContractProof {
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

function withoutValue(input: EvaluationInput, fieldId: string): EvaluationInput {
  const values = Object.fromEntries(
    Object.entries(input.values).filter(([key]) => key !== fieldId),
  );
  return { ...input, values };
}

function exported(submission: Readonly<Record<string, unknown>>, fieldId: string): unknown {
  return submission[fieldId];
}

/** The two sections a report designates its primaries in, and the designations themselves. */
export interface PrimarySections {
  readonly primaryGateId?: string;
  readonly primaryScreenId?: string;
  readonly gates?: Readonly<Record<string, unknown>>;
  readonly screens?: Readonly<Record<string, unknown>>;
}

/**
 * Whether a report designates each primary as the sole key of its section.
 *
 * Both sections must carry exactly one entry: an absent section with an undefined primary would
 * otherwise compare equal and pass, which is the hole a "both primaries" claim must not have.
 */
export function designatesBothPrimaries(report: PrimarySections): boolean {
  const gateKeys = Object.keys(report.gates ?? {});
  const screenKeys = Object.keys(report.screens ?? {});
  return (
    gateKeys.length === 1 &&
    screenKeys.length === 1 &&
    report.primaryGateId === gateKeys[0] &&
    report.primaryScreenId === screenKeys[0]
  );
}

export function proveReportContract(fixture: Fixture): ReportContractProof {
  const input = fixture.vector.input;
  const env = { ...fixture.vector.env, lookup: fixture.store };
  const report = evaluate(fixture.artifact, input, env);
  const gateIds = new Set(
    (fixture.artifact.rules ?? [])
      .filter((rule) => rule.kind === 'gate')
      .map((rule) => rule.ruleId),
  );
  const screenIds = new Set(
    (fixture.artifact.rules ?? [])
      .filter((rule) => rule.kind === 'screen')
      .map((rule) => rule.ruleId),
  );
  const reportMembers = Object.keys(report);
  const gateKeys = Object.keys(report.gates ?? {});
  const screenKeys = Object.keys(report.screens ?? {});

  // A client claims the computed reading's answer; the writer owns the value, so the export
  // carries what the artifact computed and never what the client said.
  const claimed = evaluate(fixture.artifact, withValues(input, { f_reading_delta: '999' }), env);
  const claimedSubmission = exportSubmission(
    fixture.artifact,
    withValues(input, { f_reading_delta: '999' }),
    env,
  );

  // Without the baseline the writer cannot answer, and an undetermined write is the field's
  // only authority: the export omits the submitted claim rather than falling back to it.
  const unbaselined = withValues(withoutValue(input, 'f_baseline'), {
    f_reading_delta: '999',
  });
  const unknown = evaluate(fixture.artifact, unbaselined, env);
  const unknownSubmission = exportSubmission(fixture.artifact, unbaselined, env);

  // A server-tier writer defers on the device and is answered at the server tier.
  const serverInput = withValues(input, { f_reading_delta: '999' });
  const clientSubmission = exportSubmission(fixture.artifact, serverInput, env);
  const serverReport = evaluate(fixture.artifact, serverInput, { ...env, tier: 'server' });
  const serverSubmission = exportSubmission(fixture.artifact, serverInput, {
    ...env,
    tier: 'server',
  });
  const serverScore = serverReport.rules.find((rule) => rule.ruleId === 'r_server_score');
  const claimedValue = claimed.rules.find((rule) => rule.ruleId === 'r_reading_delta')?.value;

  return {
    claims: [
      claim(
        'the report keys its gates and screens by rule identifier, designates both primaries and carries no singular alias',
        gateKeys.every((gateId) => gateIds.has(gateId)) &&
          screenKeys.every((screenId) => screenIds.has(screenId)) &&
          // A primary that named a gate the report does not carry would still be a primary, so
          // the designation is the section's sole key: exactly one entry, which it must name.
          designatesBothPrimaries(report) &&
          !reportMembers.includes('gate') &&
          !reportMembers.includes('screen'),
      ),
      claim(
        'a computed value shadows the value the client submitted for its target',
        outcomeOf(claimed, 'r_reading_delta') === 'PASS' &&
          typeof claimedValue === 'string' &&
          claimedValue !== '999' &&
          exported(claimedSubmission, 'f_reading_delta') === claimedValue,
      ),
      claim(
        'an undetermined computed value is still the sole authority: the claim is omitted and the report cannot pass',
        outcomeOf(unknown, 'r_reading_delta') === 'UNKNOWN' &&
          !('f_reading_delta' in unknownSubmission) &&
          unknown.status !== 'PASS',
      ),
      claim(
        'a server-tier computed value defers on the device and is answered at the server tier',
        serverScore?.status === 'PASS' &&
          !('f_server_score' in clientSubmission) &&
          typeof exported(serverSubmission, 'f_server_score') === 'string',
      ),
      claim(
        'the stateless projection, recomputing the record, discards the value the client claimed for the computed target',
        typeof claimedValue === 'string' &&
          exported(serverSubmission, 'f_reading_delta') === claimedValue &&
          exported(serverSubmission, 'f_reading_delta') !== '999',
      ),
    ],
  };
}
