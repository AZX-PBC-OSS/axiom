/**
 * The command surface of the authoring store, kept as one public entry.
 *
 * The union and its specs live in `commands/shapes.ts`, the narrowing in `commands/parse.ts` and
 * one reader per family beside it. A caller imports from this module exactly as before: a split
 * for readability is not a second door, and nothing here re-validates what `parseCommand`
 * narrowed.
 */
export {
  COMMAND_KINDS,
  DATASET_COMMAND_KINDS,
  DATASET_COMMAND_KIND_SET,
  coalesceKeyOf,
  datasetCoalesceKeyOf,
} from './commands/shapes.js';
export type {
  AddDatasetRowCommand,
  AddFieldSpec,
  AddOptionSpec,
  AddRecordArrayCommand,
  AddRecordArraySpec,
  AddRuleCommand,
  AddRuleSpec,
  AddRuleTestCaseCommand,
  AuthoredMessage,
  AuthoringCommand,
  AuthoringRuleKind,
  ContextRootSpec,
  DatasetCellInput,
  DatasetCommand,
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
  GateEditSpec,
  GateItemSpec,
  GateSpec,
  LayoutPath,
  MemberFieldSpec,
  MemberSpec,
  MoveLayoutNodeCommand,
  OptionAvailabilitySpec,
  PinDatasetCommand,
  PlaceFieldCommand,
  RemoveContextRootCommand,
  RemoveDatasetRowCommand,
  RemoveFieldCommand,
  RemoveLayoutNodeCommand,
  RemoveRuleCommand,
  ReplaceDatasetRowCommand,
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
  SetRuleNoteCommand,
  SetRuleSuggestsCommand,
  SetSignatureCoversCommand,
  SuggestionOperationSpec,
  SuggestionSpec,
  TestCaseSpec,
  UnpinDatasetCommand,
} from './commands/shapes.js';
export { parseCommand } from './commands/parse.js';
export type { CommandParse } from './commands/parse.js';
export { parseDatasetCommand } from './commands/dataset.js';
export type { DatasetCommandParse } from './commands/dataset.js';
export { MAX_MEMBER_NESTING } from './commands/readers.js';
