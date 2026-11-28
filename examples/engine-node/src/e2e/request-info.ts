/**
 * The `request-info` fixture: a post-visit survey with a conditional follow-up.
 *
 * The form asks for a star rating, a four-point and a five-point Likert answer, a freeform list
 * that the respondent then ranks, and — only when there is a pet on the property — the pet's
 * name and an addendum photo. Everything here is authorable in the schema: the ranking takes
 * its options from another field, the pet branch is one `visible` rule plus `onHide: "exclude"`,
 * and no per-form code decides any of it.
 *
 * The projection is where the branch becomes observable: hiding an excludable field removes it
 * from the exported submission, and a signature that covers an excluded value refuses to travel
 * without it.
 */
import {
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  EvaluationInput,
  EvaluationReport,
  FormFieldState,
  Outcome,
} from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface RequestInfoProof {
  readonly claims: readonly ClaimResult[];
  readonly reportHash: string;
  readonly reportJson: string;
}

function outcomeOf(
  report: { readonly rules: readonly { readonly ruleId: string; readonly status: Outcome }[] },
  ruleId: string,
): Outcome | 'MISSING' {
  return report.rules.find((rule) => rule.ruleId === ruleId)?.status ?? 'MISSING';
}

function fieldOf(fields: readonly FormFieldState[], fieldId: string): FormFieldState | undefined {
  return fields.find((entry) => entry.fieldId === fieldId);
}

/** The gate the fixture designates, so a status is asked for by name. */
const SIGNOFF_GATE = 'r_gate_signoff';

/** The status one gate item reports, or `MISSING` when the gate does not carry it. */
function gateItemStatus(report: EvaluationReport, itemId: string): Outcome | 'MISSING' {
  const gate = report.gates?.[SIGNOFF_GATE];
  if (gate === undefined || !('items' in gate)) return 'MISSING';
  return gate.items.find((item) => item.itemId === itemId)?.status ?? 'MISSING';
}

/** The record without one member, so a claim can be observed with the member absent. */
function withoutValue(input: EvaluationInput, fieldId: string): EvaluationInput {
  const values = Object.fromEntries(
    Object.entries(input.values).filter(([key]) => key !== fieldId),
  );
  return { ...input, values };
}

/** The refusal a projection raised, or `undefined` when it produced a submission. */
function projectionRefusal(
  fixture: Fixture,
  input: EvaluationInput,
  env: Parameters<typeof exportSubmission>[2],
): string | undefined {
  try {
    exportSubmission(fixture.artifact, input, env);
    return undefined;
  } catch (error) {
    if (error instanceof Error && 'code' in error) return String(error.code);
    throw error;
  }
}

export function proveRequestInfo(fixture: Fixture): RequestInfoProof {
  const input = fixture.vector.input;
  const env = { ...fixture.vector.env, lookup: fixture.store };
  const report = evaluate(fixture.artifact, input, env);
  const reportJson = canonicalizeRestricted(report);
  const form = describeFormState(fixture.artifact, input, env);

  // The pet branch: the same artifact, one value different, and two fields leave the screen.
  const withPet = input;
  const withoutPet = { ...input, values: { ...input.values, f_has_pet: false } };
  const petFields = (fields: readonly FormFieldState[]): readonly boolean[] =>
    ['f_pet_name', 'f_pet_document'].map((fieldId) => fieldOf(fields, fieldId)?.visible ?? false);
  const petForm = describeFormState(fixture.artifact, withPet, env);
  const noPetForm = describeFormState(fixture.artifact, withoutPet, env);
  const petSubmission = exportSubmission(fixture.artifact, withPet, env);
  // The signature travels in the exported submission, so the excluded-value case is asked of a
  // record that carries none: the projection's job there is the exclusion, not the signature.
  const unsignedNoPet = exportSubmission(
    fixture.artifact,
    withoutValue(withoutPet, 'f_signature'),
    env,
  );
  const coveredRefusal = projectionRefusal(fixture, withoutPet, env);

  // An answer outside a closed option domain is held as an invalid value, never as a value the
  // control would submit: the four-point scale refuses five.
  const outOfDomain = describeFormState(
    fixture.artifact,
    { ...input, values: { ...input.values, f_wait_likert: 5 } },
    env,
  );
  const waitField = fieldOf(outOfDomain.fields, 'f_wait_likert');

  const overloadedRanking = evaluate(
    fixture.artifact,
    {
      ...input,
      values: { ...input.values, f_ranking: ['manchego', 'cheddar', 'brie', 'gouda'] },
    },
    env,
  );
  const unboundIdentity = evaluate(
    fixture.artifact,
    { ...input, context: { role: 'RESPONDENT' } },
    env,
  );

  const rating = fieldOf(form.fields, 'f_visit_rating');
  const wait = fieldOf(form.fields, 'f_wait_likert');
  const value = fieldOf(form.fields, 'f_value_likert');
  const ranking = fieldOf(form.fields, 'f_ranking');

  return {
    claims: [
      claim(
        'the report hashes to the digest the fixture vector states',
        report.reportHash === fixture.vector.expectedReportHash,
      ),
      claim(
        'the star rating and the two Likert scales are bounded by the domains the schema declares',
        rating?.options?.length === 5 &&
          wait?.options?.length === 4 &&
          value?.options?.length === 5 &&
          waitField?.invalidValue === 5 &&
          waitField.value.kind === 'value',
      ),
      claim(
        'the ranking takes its candidate list from the freeform answers the respondent listed',
        ranking?.optionSource?.kind === 'field' &&
          ranking.optionSource.fieldId === 'f_favourites' &&
          outcomeOf(report, 'r_ranking_within_favourites') === 'PASS' &&
          outcomeOf(overloadedRanking, 'r_ranking_within_favourites') === 'FAIL',
      ),
      claim(
        'the pet branch shows its two fields when there is a pet and hides both when there is not',
        petFields(petForm.fields).every(Boolean) &&
          petFields(noPetForm.fields).every((shown) => !shown),
      ),
      claim(
        'the exported submission carries the pet branch when it is on the screen and excludes the hidden field when it is not',
        'f_pet_name' in petSubmission &&
          'f_pet_document' in petSubmission &&
          !('f_pet_document' in unsignedNoPet) &&
          !('f_pet_name' in unsignedNoPet),
      ),
      claim(
        'a signature that covers a value the projection excludes refuses to travel without it',
        coveredRefusal === 'SIGNATURE_COVER_EXCLUDED',
      ),
      claim(
        'an identity the host has not bound yet fails the gate item that asks for it',
        outcomeOf(unboundIdentity, 'r_identity_bound') === 'FAIL' &&
          gateItemStatus(unboundIdentity, 'g_identity') === 'FAIL' &&
          outcomeOf(report, 'r_identity_bound') === 'PASS' &&
          gateItemStatus(report, 'g_identity') === 'PASS',
      ),
    ],
    reportHash: report.reportHash,
    reportJson,
  };
}
