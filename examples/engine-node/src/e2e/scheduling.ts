/**
 * The `scheduling` fixture: a callout booked into a visit window against a published service
 * catalogue and a case-pinned price floor.
 *
 * The fixture proves the parts of a scheduling form that a clock-free engine has to get right:
 * a `timeslot` value whose own `localDate` must fall inside the requested range, an
 * `optionSource` that tells a host which availability page to load and which dates it depends
 * on, a *data*-bound set resolved at the host's record date, a *behaviour*-bound decision table
 * that takes no date at all, and the provenance entry each resolution leaves in the report.
 */
import { canonicalizeRestricted, describeFormState, evaluate } from '@azx-pbc/axiom-runtime';
import type {
  EvaluationEnv,
  EvaluationInput,
  LookupProvenance,
  Outcome,
} from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface SchedulingProof {
  readonly claims: readonly ClaimResult[];
  readonly reportHash: string;
  readonly reportJson: string;
  /** Every table the run resolved, as the report states it for a seven-year replay. */
  readonly lookups: readonly LookupProvenance[];
}

function outcomeOf(
  report: { readonly rules: readonly { readonly ruleId: string; readonly status: Outcome }[] },
  ruleId: string,
): Outcome | 'MISSING' {
  return report.rules.find((rule) => rule.ruleId === ruleId)?.status ?? 'MISSING';
}

function provenanceFor(
  lookups: readonly LookupProvenance[],
  tableId: string,
): LookupProvenance | undefined {
  return lookups.find((entry) => entry.tableId === tableId);
}

/** The two tables the artifact pins, so a provenance entry can be checked member by member. */
function pinnedVersion(fixture: Fixture, tableId: string): number | undefined {
  return fixture.artifact.datasets?.find((ref) => ref.tableId === tableId)?.tableVersion;
}

export function proveScheduling(fixture: Fixture): SchedulingProof {
  const input = fixture.vector.input;
  const env: EvaluationEnv = { ...fixture.vector.env, lookup: fixture.store };
  const report = evaluate(fixture.artifact, input, env);
  const reportJson = canonicalizeRestricted(report);
  const lookups = report.lookups;

  const catalogue = provenanceFor(lookups, 't_service_catalogue');
  const floor = provenanceFor(lookups, 't_service_floor');
  const unpublishable: EvaluationInput = {
    ...input,
    values: { ...input.values, f_service: 'survey' },
  };
  const missed = evaluate(fixture.artifact, unpublishable, env);
  const missedCatalogue = provenanceFor(missed.lookups, 't_service_catalogue');

  const form = describeFormState(fixture.artifact, input, env);
  const slot = form.fields.find((entry) => entry.fieldId === 'f_slot');

  return {
    claims: [
      claim(
        'the report hashes to the digest the fixture vector states',
        report.reportHash === fixture.vector.expectedReportHash,
      ),
      claim(
        'the visit window is read from the timeslot and must sit inside the requested range',
        outcomeOf(report, 'r_slot_in_window') === 'PASS' &&
          outcomeOf(
            evaluate(
              fixture.artifact,
              {
                ...input,
                values: {
                  ...input.values,
                  f_slot: {
                    slotId: 'slot_2',
                    localDate: '2026-09-09',
                    start: '2026-09-09T09:00:00.000Z',
                    end: '2026-09-09T11:00:00.000Z',
                  },
                },
              },
              env,
            ),
            'r_slot_in_window',
          ) === 'FAIL',
      ),
      claim(
        'the host is told which availability page the timeslot comes from and which dates it depends on',
        slot?.optionSource?.kind === 'host' &&
          slot.optionSource.sourceId === 's_availability' &&
          slot.optionSource.dependsOn?.join(',') === 'f_start_date,f_end_date',
      ),
      claim(
        'the published-service set resolves at the record date and its provenance names the pinned version and date',
        catalogue !== undefined &&
          'hit' in catalogue &&
          catalogue.hit &&
          catalogue.asOfDate === fixture.vector.env.recordDate &&
          catalogue.tableVersion === pinnedVersion(fixture, 't_service_catalogue'),
      ),
      claim(
        'a service the catalogue does not publish is a recorded miss, and the rule fails',
        missedCatalogue !== undefined &&
          'hit' in missedCatalogue &&
          !missedCatalogue.hit &&
          outcomeOf(missed, 'r_service_published') === 'FAIL',
      ),
      claim(
        'the case-pinned price floor resolves through a decision row and states no as-of date',
        floor !== undefined &&
          'hit' in floor &&
          floor.hit &&
          floor.asOfDate === undefined &&
          floor.matchedRowId !== null &&
          outcomeOf(report, 'r_price_floor') === 'PASS',
      ),
      claim(
        'the photo array and the signature are both carried by the form',
        form.fields.some((entry) => entry.fieldId === 'f_photos' && entry.value.kind === 'value') &&
          form.fields.some((entry) => entry.fieldId === 'f_signature' && entry.fillable === false),
      ),
    ],
    reportHash: report.reportHash,
    reportJson,
    lookups,
  };
}
