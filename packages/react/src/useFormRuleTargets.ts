import { useFormSession } from './useField.js';

/**
 * Every rule's declared target field, by rule id.
 *
 * A warning dialog names a rule the form's report carries (a `severity: 'warn'` failure attached
 * to no binding) and links it to the control it is about without reading a draft document or an
 * artifact's raw rule list. A rule that decides exactly one binding states one entry; a rule
 * naming several bindings, or none, states none, because one rule id cannot name one control.
 *
 * The answer is the same under `FormProvider` and `PreviewFormProvider`: a compiled session
 * derives it from the artifact's rules, and a preview handle states it, so a host rendering
 * warnings works identically over a build and over a draft.
 *
 * The map belongs to the source the render paints with, so an edit that moves no declaration
 * re-renders nothing that memoises it. It is typed read-only, as every declaration map here is.
 */
export function useFormRuleTargets(): ReadonlyMap<string, string> {
  const { store, candidate } = useFormSession('useFormRuleTargets');
  return store.presentationFor(candidate).ruleTargets;
}
