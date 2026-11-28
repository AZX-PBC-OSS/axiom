/**
 * The three calls a host needs to mount a controlled validation editor.
 *
 * `ValidationEditor` is controlled: it takes a draft and returns the next one. A host can only
 * use that if it can seed the first draft, replace the operator or field a draft names, and turn
 * a complete draft into the expression a rule stores. Those are the functions below — one door
 * beside the editor rather than four modules a host has to find.
 */
export { defaultOperatorFor } from './operators.js';
export {
  defaultValidationDraft,
  validationExpression,
  withValidationField,
  withValidationOperator,
} from './validation.js';
export { defaultRuleTemplateDraft } from './templates.js';
