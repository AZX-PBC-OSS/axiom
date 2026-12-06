/**
 * The rule-authoring module's door.
 *
 * The rule surface is three editors and a list, plus the two projections a host needs to render
 * one: the sentence a rule reads as (`ruleSentence`) and the catalogue rows its messages live in
 * (`messageRows`, `missingMessageLocales`, `copyMessageFromDefault`). The expression builders,
 * operator tables and template catalogue behind them are internal: a host that needs one of those
 * is authoring a different product, and the compiler's Expr entry is where the vocabulary lives.
 */
export { ConditionEditor, DEFAULT_CONDITION_EDITOR_LABELS } from './ConditionEditor.js';
export type { ConditionEditorLabels, ConditionEditorProps } from './ConditionEditor.js';
export { RuleBuilder, DEFAULT_RULE_BUILDER_LABELS } from './RuleBuilder.js';
export type { RuleBuilderLabels, RuleBuilderProps } from './RuleBuilder.js';
export { RuleList, DEFAULT_RULE_LIST_LABELS } from './RuleList.js';
export type { RuleListLabels, RuleListProps } from './RuleList.js';
export { RuleMessageEditor, DEFAULT_RULE_MESSAGE_LABELS } from './RuleMessageEditor.js';
export type { RuleMessageEditorProps, RuleMessageLabels } from './RuleMessageEditor.js';
export { ValidationEditor, DEFAULT_VALIDATION_EDITOR_LABELS } from './ValidationEditor.js';
export type { ValidationEditorLabels, ValidationEditorProps } from './ValidationEditor.js';
export { ruleSentence, DEFAULT_RULE_SENTENCE_LABELS } from './sentence.js';
export type { RuleSentenceLabels } from './sentence.js';
export {
  RULE_TEMPLATES,
  ruleTemplateMessageRequirement,
  ruleTemplateNeedsMessage,
} from './templates.js';
export { conditionExpression, defaultConditionDraft } from './condition.js';
export {
  defaultOperatorFor,
  defaultRuleTemplateDraft,
  defaultValidationDraft,
  validationExpression,
  withValidationField,
  withValidationOperator,
} from './validation-editor-api.js';
export type {
  EmittedRule,
  RuleMessageRequirement,
  RuleProblem,
  RuleTemplateDefinition,
  RuleTemplateDraft,
  RuleTemplateId,
} from './templates.js';
export {
  copyMessageFromDefault,
  messageRows,
  missingMessageLocales,
  renameMessageKey,
} from './messages.js';
export type { MessageCatalogue, MessageKeyRename, MessageRow } from './messages.js';
export type {
  ConditionDraft,
  ExpressionProblem,
  ReadableRule,
  RuleContext,
  RuleField,
  RuleSection,
  RuleSeverity,
  RuleStatus,
  RuleTable,
  RuleTableColumn,
  ValidationDraft,
  ValidationOperator,
} from './types.js';
