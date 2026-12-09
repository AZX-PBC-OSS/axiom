/**
 * `@azx-pbc/axiom-builder` — the headless authoring store.
 *
 * A host that authors a closed schema document needs the document contract outside its own UI
 * code. This package supplies it: every edit is a command over an immutable snapshot, so undo,
 * redo, preview and diff read the same history. It carries no React, no DOM, no clock, no
 * randomness and no business domain: a starter template here would be one client's vocabulary
 * shipped to every client.
 *
 * The store refuses what the compiler refuses. Its hard refusals are the compiler's own
 * predicates: the closed metaschema, the layout grammar and C11, and the structural codes of the
 * compile's verdict. Everything the compile still reports (an unfinished expression, an unresolved
 * reference, a cycle, a missing translation) is accepted as a draft with diagnostics attached.
 * Keeping those drafts instead of refusing them is what lets an author type mid-expression.
 *
 * `compilePreview` states the other half: a live preview is opaque by construction, compiled from
 * a closure-scoped multi-locale fallback copy (or a single-locale fast path when every entry
 * already declares the requested locale) where borrowed text stays filed under its authored source
 * locale for CLDR plural checking, so nothing a UI can read is a deployable artifact or a report
 * hash. A build compiles the document the author holds, strictly, through
 * `@azx-pbc/axiom-compiler`.
 */
export {
  AuthoringError,
  admitsLocale,
  authoredField,
  authoredFields,
  createEmptySchema,
  duplicateDocument,
  serializeDocument,
} from './schema/document.js';
export { DefinitionError, defineDocument } from './definition.js';
export { readDocument } from './schema/read.js';
export type { DocumentRead } from './schema/read.js';
export { createDatasetTable, datasetDigest, readDatasetDocument } from './schema/dataset.js';
export type {
  AuthoredDatasetBinding,
  AuthoredDatasetDocument,
  AuthoredDatasetIdentity,
  AuthoredDecisionRow,
  AuthoredDecisionTable,
  AuthoredHitPolicy,
  AuthoredLookupRow,
  AuthoredLookupTable,
  AuthoredSetTable,
  CreateDatasetOptions,
  DatasetDocumentRead,
} from './schema/dataset.js';
export type {
  AuthoredField,
  AuthoringAnnotations,
  AuthoringCatalogue,
  AuthoringContext,
  AuthoringDatasetReference,
  AuthoringDocument,
  AuthoringField,
  AuthoringGate,
  AuthoringGateItem,
  AuthoringItem,
  AuthoringLayoutNode,
  AuthoringOption,
  AuthoringRowKey,
  AuthoringRule,
  AuthoringScreenReason,
  AuthoringSuggestedRef,
  AuthoringSuggestion,
  AuthoringSuggestionOperation,
  AuthoringTestCase,
  CreateSchemaOptions,
  ScalarPrimitive,
} from './schema/document.js';
export { documentIndex } from './schema/declarations.js';
/**
 * The canonical message keys a declared document files its text under.
 *
 * A host that writes a message key, or reads one back to find its text, has to spell the key the
 * store minted. These are the store's own constructors, so a host never restates the grammar and
 * no second spelling can drift from the one a command writes.
 */
export {
  fieldDeclarationMessageKeys,
  fieldMessageKey,
  gateItemMessageKey,
  optionAvailabilityMessageKey,
  optionMessageKey,
  ruleMessageKey,
  screenReasonMessageKey,
  suggestionMessageKey,
  titleMessageKey,
} from './schema/document.js';
export { documentTextLocale } from './i18n/text-locale.js';
export { layoutIndex } from './schema/layout.js';
export type {
  IndexedLayoutNode,
  IndexedReadout,
  LayoutIndex,
  LayoutKind,
  LayoutPlacement,
} from './schema/layout.js';
export { suggestFieldId } from './schema/field-id.js';
export { FIELD_PALETTE } from './schema/palette.js';
export type { FieldPaletteEntry, PaletteDeclaration, PaletteNeeds } from './schema/palette.js';
export {
  COMMAND_KINDS,
  DATASET_COMMAND_KINDS,
  DATASET_COMMAND_KIND_SET,
  parseCommand,
  parseDatasetCommand,
  MAX_MEMBER_NESTING,
} from './store/commands.js';
export type {
  AccessOverlaySpec,
  AddDatasetRowCommand,
  AddFieldSpec,
  AddOptionSpec,
  AddRecordArraySpec,
  AddRuleSpec,
  AddRuleTestCaseCommand,
  AuthoredMessage,
  AuthoringCommand,
  AuthoringRuleKind,
  CommandParse,
  ContextRootSpec,
  DatasetCellInput,
  DatasetColumnSpec,
  DatasetCommand,
  DatasetCommandParse,
  DatasetPinSpec,
  DatasetRowSpec,
  DeprecateOptionCommand,
  EditFieldCommand,
  EditFieldSpec,
  EditLayoutNodeCommand,
  EditRuleCommand,
  EditRuleSpec,
  FieldDeclarationSpec,
  FieldPrimitiveSpec,
  FieldRefSpec,
  GateEditSpec,
  GateItemSpec,
  GateSpec,
  ItemDeclarationSpec,
  LayoutPath,
  MemberFieldSpec,
  MemberSpec,
  MoveLayoutNodeCommand,
  OptionAvailabilitySpec,
  OptionSourceSpec,
  PinDatasetCommand,
  PlaceFieldCommand,
  RemoveContextRootCommand,
  RemoveDatasetRowCommand,
  RemoveFieldCommand,
  RemoveLayoutNodeCommand,
  RemoveRuleCommand,
  ReplaceDatasetRowCommand,
  RowKeySpec,
  ScreenReasonSpec,
  SetContextRootCommand,
  SetDatasetCellCommand,
  SetDatasetColumnsCommand,
  SetDatasetEffectiveRangeCommand,
  SetDatasetHitPolicyCommand,
  SetDatasetValuesCommand,
  SetDocumentTitleCommand,
  SetFieldDeclarationCommand,
  SetFieldPrimitiveCommand,
  SetLocalesCommand,
  SetOnHideCommand,
  SetOptionAvailabilityCommand,
  SetPrimaryCommand,
  SetRuleExprCommand,
  SetRuleSuggestsCommand,
  SetSignatureCoversCommand,
  SuggestedRefSpec,
  SuggestionOperationSpec,
  SuggestionSpec,
  TestCaseSpec,
  UnpinDatasetCommand,
} from './store/commands.js';
export { createAuthoringStore } from './store/store.js';
export type {
  AuthoringStore,
  AuthoringStoreOptions,
  DispatchContext,
  DispatchEffects,
  DispatchOutcome,
  HistoryOutcome,
  HistoryRefusal,
} from './store/store.js';
export { createDatasetStore } from './store/dataset-store.js';
export type {
  DatasetDispatchEffects,
  DatasetDispatchOutcome,
  DatasetHistoryOutcome,
  DatasetState,
  DatasetStore,
  DatasetStoreOptions,
} from './store/dataset-store.js';
export {
  checkDatasetPin,
  datasetPinChecks,
  publishDataset,
} from './store/dataset-pin.js';
export type {
  DatasetPin,
  DatasetPinCheck,
  DatasetPublication,
} from './store/dataset-pin.js';
export type { AuthoringState, HistoryStep } from './store/history.js';
export { HISTORY_LIMIT } from './store/history.js';
export type { ClampedField } from './store/apply.js';
export {
  AUTHORING_REFUSAL_CODES,
  AUTHORING_REFUSAL_REPAIRS,
  authoringRefusal,
} from './store/refusals.js';
export type { AuthoringRefusal, AuthoringRefusalCode } from './store/refusals.js';
export type { PublishedBaseline } from './store/published.js';
export { declaredEvidenceRepairs, notCausalRepairs } from './evidence/repairs.js';
export type {
  EvidenceAssertion,
  EvidenceRepair,
  NotCausalRepair,
  SuggestedCase,
  VerifiedEvidence,
} from './evidence/repairs.js';
export { evidenceSummary } from './evidence/summary.js';
export type { EvidenceSummary } from './evidence/summary.js';
export {
  isTranslationGapDiagnostic,
  partitionDiagnostics,
  translationGaps,
} from './i18n/gaps.js';
export type { DiagnosticPartition, TranslationGap } from './i18n/gaps.js';
export {
  exportMissingTranslations,
  importTranslations,
} from './i18n/translations.js';
export type {
  MissingTranslation,
  TranslationEntry,
  TranslationImport,
} from './i18n/translations.js';
export { compilePreview } from './preview/compile-preview.js';
export type { PreviewOptions } from './preview/compile-preview.js';
export type {
  PreviewCandidate,
  PreviewCandidateDelta,
  PreviewCompileResult,
  PreviewEngine,
  PreviewEngineConfig,
  PreviewFailure,
  PreviewFieldExplanation,
  PreviewFormState,
  PreviewProposal,
  PreviewReportFacts,
  PreviewSuccess,
} from './preview/handle.js';
export {
  diagnosticCardField,
  fieldCards,
  messageCardFieldIds,
  unattachedDiagnostics,
} from './cards/selectors.js';
export type { CardContext, FieldCard } from './cards/selectors.js';
export { projectRule, toVisual } from './visual/project.js';
export { emitVisual, visualSource } from './visual/emit.js';
export { representVisual } from './visual/represent.js';
export type {
  VisualRefusal,
  VisualRefusalReason,
  VisualRepresentation,
} from './visual/represent.js';
export { MAX_VISUAL_NESTING, parseVisual } from './visual/parse.js';
export type { VisualParse } from './visual/parse.js';
export {
  DATE_SPANS,
  FORMAT_CHECKS,
  ORDERED_COMPARISONS,
  PRESENCE_CHECKS,
  TEXT_MATCH_OPERATORS,
} from './visual/vocabulary.js';
export type {
  DateSpan,
  FormatCheck,
  OrderedComparison,
  PresenceCheck,
  RuleExpression,
  ScalarVisualValue,
  TextMatchOperator,
  VisualExpr,
  VisualList,
  VisualValue,
} from './visual/vocabulary.js';
export { referencesOf, ruleExpressionSlots } from './impact/references.js';
export type {
  DependencyRead,
  ExpressionSlot,
  FieldReference,
  FieldReferenceKind,
  FieldReferences,
  UnparseableExpression,
} from './impact/references.js';
/**
 * What publishing a draft would mean against the revision a host published: a presentation-only
 * edit, a behaviour change a version bump carries, what the revision still needs of recorded
 * values, or a refusal the revision contract states. The classification is the compiler's, so
 * `axiom-cli diff` and an authoring host agree about whether behaviour moved.
 */
export { buildDocument } from './publish/build.js';
export type { BuildDocumentOptions } from './publish/build.js';
export { diffAgainstCompiled, diffAgainstPublished } from './publish/diff.js';
export type {
  DiffAgainstCompiledOptions,
  DiffAgainstPublishedOptions,
  PublishedDiff,
  PublishedDiffResult,
  RevisionRefusal,
  RevisionVerdict,
} from './publish/diff.js';
export { reviewDocument } from './publish/review.js';
export type { DocumentReview, ReviewDocumentOptions } from './publish/review.js';
export type { DatasetInput, DatasetSource } from './schema/dataset-input.js';
