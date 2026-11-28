import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import { deriveFormState } from './derive.js';
import type { FormState } from './derive.js';
import { NO_FORM_STATE_OPTIONS } from './options.js';
import type { FormStateOptions } from './options.js';
import { evaluateForm } from './snapshot.js';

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
