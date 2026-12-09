import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import { AxiomError } from '../../model/errors.js';
import type { CompiledSchema } from '../../model/schema.js';
import { refusalOf, toEvaluationInput } from '../../model/wire.js';
import type { BoundaryRefusal } from '../../model/wire.js';
import { assertArtifactReceipt } from '../receipt.js';
import { deriveFormState } from './derive.js';
import type { FormState } from './derive.js';
import { NO_FORM_STATE_OPTIONS } from './options.js';
import type { FormStateOptions } from './options.js';
import { evaluateForm } from './snapshot.js';

/** Result of describing form state without throwing on boundary or tier-pairing refusals. */
export type DescribeFormStateResult =
  | { readonly ok: true; readonly state: FormState }
  | { readonly ok: false; readonly refusal: BoundaryRefusal };

/**
 * Evaluates one record and describes the form it produces, `[ENGINE-7.1.5]`.
 *
 * The stateless entry point a backend agent loop calls: it evaluates the record once, then
 * derives exactly the state `deriveFormState` derives from the same snapshot. Keeping the
 * two as composition rather than two classifiers is what stops a host's description and its
 * derived state from disagreeing about one field.
 *
 * `options` reaches both halves: an assigned array's host-owned manifest is what lets the
 * evaluation key its rows, and what lets the derivation state them. Passing it to only one of
 * them made the report row-less where the fields had rows.
 */
export function describeFormState(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): FormState {
  return deriveFormState(compiled, evaluateForm(compiled, input, env, options), options);
}

/**
 * Non-throwing counterpart to {@link describeFormState}.
 *
 * Validates `input` through `toEvaluationInput` and folds boundary and tier-pairing `AxiomError`s
 * (including `CLIENT_ARTIFACT_AT_SERVER_TIER`) into `{ ok: false, refusal }`. An invalid compiled
 * artifact receipt still throws `TypeError`.
 */
export function tryDescribeFormState(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): DescribeFormStateResult {
  assertArtifactReceipt(compiled);
  try {
    const parsed = toEvaluationInput(input);
    return { ok: true, state: describeFormState(compiled, parsed, env, options) };
  } catch (error) {
    if (error instanceof AxiomError) return { ok: false, refusal: refusalOf(error) };
    throw error;
  }
}
