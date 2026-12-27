import type { OptionDomains } from '../options.js';

/**
 * What a caller may supply to a form-state derivation that the artifact cannot derive.
 *
 * `identity` is the row identity of an assigned array, which the session manifest owns. A
 * caller that has none leaves that array `unsupported` rather than inventing an identity in
 * the derivation. A caller that has it reaches both halves of `describeFormState`: the
 * evaluation keys its report rows from the same manifest, so the report and the fields state
 * one answer rather than a row-less report beside rows.
 *
 * `optionDomains` is the domain a host's loader has returned for a binding whose field
 * declares an `optionSource`, keyed by `fieldKey`. It is the one input eligibility is read
 * from, so no caller recomputes it and the engine stores no page or cursor of its own. A bare
 * item list is shorthand for a complete domain; an `OptionDomain` with `complete: false` states
 * partial evidence, so a held selection absent from its loaded items is not refused until the
 * domain completes.
 */
export interface FormStateOptions {
  readonly identity?: ReadonlyMap<string, readonly (string | number)[]> | undefined;
  readonly optionDomains?: OptionDomains | undefined;
}

/** The derivation options a caller that states none reads. */
export const NO_FORM_STATE_OPTIONS: FormStateOptions = {};
