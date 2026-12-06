/**
 * The Axiom authoring surfaces, as one door.
 *
 * This package ships the *surfaces* and the vocabulary an authoring application is built from —
 * the rule builder, the rule list, the condition and validation editors, the reference picker, and
 * the projections a host renders beside them. It does not ship the application shell: the tray, the
 * canvas and the selected-row rail are the host's own components over the builder's store, because
 * a host brings its own design system and this package declares none. The reference Studio in
 * `examples/studio` is that host, and it mounts these pieces inside its own tray, canvas and rail.
 *
 * The door is a contract: `test/package-entry-surface.test.ts` pins it by name, so adding an export
 * fails that test until the list is updated, and `test/packed-consumer.test.ts` proves a
 * consumer of the tarball compiles against exactly this list.
 *
 * The components are controlled: they read the document they are handed and report what the author
 * asked for. None of them creates a store, writes a message catalogue or publishes on the host's
 * behalf. Two vocabularies leave them: `EmittedRule` is a complete rule the
 * builder hands back, and `InspectorChange` is the selected-row pane's own vocabulary, which a host
 * maps to its commands because several of those edits are not one command.
 *
 * The stylesheet is a separate import so a host can ship its own:
 *
 *   import '@azx-pbc/axiom-form-builder/styles.css';
 */
export {
  ConditionEditor,
  DEFAULT_CONDITION_EDITOR_LABELS,
  DEFAULT_RULE_BUILDER_LABELS,
  DEFAULT_RULE_LIST_LABELS,
  DEFAULT_RULE_MESSAGE_LABELS,
  DEFAULT_RULE_SENTENCE_LABELS,
  DEFAULT_VALIDATION_EDITOR_LABELS,
  RuleBuilder,
  RuleList,
  RULE_TEMPLATES,
  RuleMessageEditor,
  ValidationEditor,
  conditionExpression,
  copyMessageFromDefault,
  defaultConditionDraft,
  defaultOperatorFor,
  defaultRuleTemplateDraft,
  defaultValidationDraft,
  messageRows,
  renameMessageKey,
  ruleTemplateMessageRequirement,
  ruleTemplateNeedsMessage,
  missingMessageLocales,
  ruleSentence,
  validationExpression,
  withValidationField,
  withValidationOperator,
} from './rules/index.js';
export type {
  ConditionDraft,
  ConditionEditorLabels,
  ConditionEditorProps,
  EmittedRule,
  ExpressionProblem,
  MessageCatalogue,
  MessageKeyRename,
  MessageRow,
  ReadableRule,
  RuleBuilderLabels,
  RuleBuilderProps,
  RuleContext,
  RuleField,
  RuleListLabels,
  RuleListProps,
  RuleMessageEditorProps,
  RuleMessageLabels,
  RuleMessageRequirement,
  RuleProblem,
  RuleSection,
  RuleSentenceLabels,
  RuleSeverity,
  RuleStatus,
  RuleTable,
  RuleTableColumn,
  RuleTemplateDefinition,
  RuleTemplateDraft,
  RuleTemplateId,
  ValidationDraft,
  ValidationEditorLabels,
  ValidationEditorProps,
  ValidationOperator,
} from './rules/index.js';

export {
  DEFAULT_REFERENCE_PICKER_LABELS,
  ReferencePicker,
  insertReferenceAtCaret,
  insertTokenAtCaret,
  referenceIndex,
  referenceTokenOf,
  resolveReferenceField,
  resolveReferenceToken,
  resolveTokensInSource,
} from './reference/index.js';
export type {
  FieldReference,
  ReferencePickerLabels,
  ReferencePickerProps,
  ReferableField,
} from './reference/index.js';

export type {
  InspectorChange,
  PaletteColumnDraft,
  PaletteColumnType,
  PaletteValidationDraft,
  PaletteValidationOperator,
} from './inspector.js';

export {
  capabilityRuleId,
  commandsForInspectorChange,
  commandsForRule,
  freshRuleId,
  readableRulesOf,
  ruleContextOf,
} from './bridge/index.js';
export type {
  GeneratedDeclarationMessages,
  InspectorCommandNotes,
  InspectorCommandOptions,
  InspectorOutcome,
  RuleCommandOptions,
  RuleContextOptions,
} from './bridge/index.js';
