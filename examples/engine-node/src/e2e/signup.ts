/**
 * The `signup` fixture: identity and contact capture, the validation classes, and a field a
 * capability grants.
 *
 * The form is the shallow one of the four — scalars, one money amount, one multi-select — and
 * its claim is that the *validation* surface works: each block and warn rule fires on a value
 * that breaks it and clears on one that satisfies it, a money amount is compared in its own
 * domain, and the two staff fields appear only for a device the host granted the capability.
 */
import { canonicalizeRestricted, describeFormState, evaluate } from '@azx-pbc/axiom-runtime';
import type { EvaluationEnv, EvaluationInput, Outcome } from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface SignupProof {
  readonly claims: readonly ClaimResult[];
  readonly reportHash: string;
  /** The report in restricted canonical JSON — the bytes the fixture's vector commits to. */
  readonly reportJson: string;
}

/** One validation class: the value that breaks it and the rule that must then fail. */
interface ValidationClass {
  readonly fieldId: string;
  readonly ruleId: string;
  readonly broken: unknown;
}

const VALIDATION_CLASSES: readonly ValidationClass[] = [
  { fieldId: 'f_email', ruleId: 'r_email_shape', broken: 'person.example.com' },
  { fieldId: 'f_phone', ruleId: 'r_phone_shape', broken: '0491 570 006' },
  { fieldId: 'f_site', ruleId: 'r_site_shape', broken: 'not a url' },
  { fieldId: 'f_visits', ruleId: 'r_visits_range', broken: 40 },
  {
    fieldId: 'f_budget',
    ruleId: 'r_budget_positive',
    broken: { minor: '0', currency: 'AUD', scale: 2 },
  },
];

function outcomeOf(
  report: { readonly rules: readonly { readonly ruleId: string; readonly status: Outcome }[] },
  ruleId: string,
): Outcome | 'MISSING' {
  return report.rules.find((rule) => rule.ruleId === ruleId)?.status ?? 'MISSING';
}

/** The record with one field's value replaced, so a claim can read the value that breaks it. */
function withValue(input: EvaluationInput, fieldId: string, value: unknown): EvaluationInput {
  return { ...input, values: { ...input.values, [fieldId]: value } };
}

/**
 * Evaluates the fixture, then proves the validation classes and the capability gate.
 *
 * `reportJson` is compared by the caller against the vector's expected report: a hash could
 * agree while a section drifted, so the bytes are the assertion.
 */
export function proveSignup(fixture: Fixture): SignupProof {
  const input = fixture.vector.input;
  const env: EvaluationEnv = { ...fixture.vector.env, lookup: fixture.store };
  const report = evaluate(fixture.artifact, input, env);
  const reportJson = canonicalizeRestricted(report);

  const classes: ClaimResult[] = [];
  for (const validationClass of VALIDATION_CLASSES) {
    const broken = evaluate(
      fixture.artifact,
      withValue(input, validationClass.fieldId, validationClass.broken),
      env,
    );
    const restored = evaluate(fixture.artifact, input, env);
    classes.push(
      claim(
        `${validationClass.ruleId} fails ${validationClass.fieldId} when the value breaks it and passes it when the value is well formed`,
        outcomeOf(broken, validationClass.ruleId) === 'FAIL' &&
          outcomeOf(restored, validationClass.ruleId) === 'PASS',
      ),
    );
  }

  // A capability is a non-authorisation flag: without it the staff field is not on the screen,
  // and with it is — the same record, the same artifact, only the host's flags differ.
  const grantless: EvaluationEnv = { ...env, capabilities: [] };
  const grantedForm = describeFormState(fixture.artifact, input, env);
  const grantlessForm = describeFormState(fixture.artifact, input, grantless);
  const staffVisible = (form: typeof grantedForm): boolean =>
    form.fields.find((entry) => entry.fieldId === 'f_staff_notes')?.visible ?? false;
  // The multi-select answer must arrive as the same list the respondent submitted, not merely as
  // some value: a scalar array is one value, so its wire text is the whole assertion.
  const channels = grantedForm.fields.find((entry) => entry.fieldId === 'f_channels')?.value;

  const claims: readonly ClaimResult[] = [
    claim(
      'the report hashes to the digest the fixture vector states',
      report.reportHash === fixture.vector.expectedReportHash,
    ),
    claim(
      'a device the host granted the capability sees the staff field on the screen',
      staffVisible(grantedForm),
    ),
    claim(
      'a device without the capability does not have the staff field on the screen',
      !staffVisible(grantlessForm),
    ),
    claim(
      'the multi-select answer is carried as the list the respondent chose',
      channels?.kind === 'value' &&
        canonicalizeRestricted(channels.value) ===
          canonicalizeRestricted(input.values['f_channels']),
    ),
    ...classes,
  ];
  return { claims, reportHash: report.reportHash, reportJson };
}
