# @azx-pbc/axiom-builder

A framework-free authoring store for Axiom schema and dataset documents. Every edit dispatches a typed command against an immutable snapshot, giving you 200-step undo/redo, live compiler diagnostics, safe live previews, visual rule projection, translation gap tracking, and revision diffing out of the box.

Part of Axiom's eight-package workspace (`builder -> compiler -> runtime`), it has zero React, DOM, clock, or random dependencies. Subscribe from React (`useSyncExternalStore`), Vue, Svelte, or plain TypeScript using `getState` and `subscribe`, or pair it with [`@azx-pbc/axiom-form-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/form-builder/README.md) for controlled React 19 rule-editing components.

## Install

```sh
pnpm add @azx-pbc/axiom-builder
# or: npm install @azx-pbc/axiom-builder
```

Requires Node `>=24` for tooling and runs in browsers, Node build scripts, and server-side editors. It depends only on `@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-runtime` and publishes no `react-native` export condition.

## Quickstart

```ts
import {
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  exportMissingTranslations,
} from '@azx-pbc/axiom-builder';
import { compile } from '@azx-pbc/axiom-compiler';

const store = createAuthoringStore(
  createEmptySchema({ schemaId: 'measure_form', defaultLocale: 'en', locales: ['en', 'es'] }),
);

store.dispatch({
  kind: 'addField',
  field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
});

// The label is only in `en` so far. Live preview still works while
// strict compilation waits until `es` is translated.
const preview = compilePreview(store.getState().document);
if (preview.ok) {
  console.log(
    preview.state.fields.map((field) => field.fieldId),
    preview.translationGaps,
  );
}

for (const gap of exportMissingTranslations(store.getState().document)) {
  console.log(gap.locale, gap.messageKey, 'from', gap.sourceText);
}

store.dispatch({
  kind: 'importTranslations',
  translations: [{ messageKey: 'field.f_measure', locale: 'es', text: 'Medida' }],
});

const built = compile(JSON.stringify(store.getState().document));
console.log(built.ok, store.canUndo());
```

## Store state and undo history

`getState()` returns an `AuthoringState` snapshot containing `document`, compiler `diagnostics`, `canUndo`, and `canRedo`. Putting `canUndo` and `canRedo` directly on the snapshot lets React's `useSyncExternalStore(store.subscribe, store.getState, store.getState)` update both the canvas and undo/redo buttons in one subscription. `store.canUndo()` and `store.canRedo()` expose the same flags for imperative code.

Every committed `dispatch()` returns `effects`:

- `effects.truncated`: `true` when reaching `HISTORY_LIMIT` (200 steps) drops the oldest undo state.
- `effects.coalesced`: `true` when rapid edits to the same slot (like typing message text or an expression) merge into one undo step.
- `effects.clamped`: lists any fields whose `colSpan` was narrowed when a parent group's column count decreased.

```ts
const state = store.getState();
state.canUndo; // false at initial state
state.canRedo; // true after calling store.undo()

const committed = store.dispatch({
  kind: 'setMessageText',
  messageKey: 'field.f_note',
  locale: 'en',
  text: 'Note',
});
committed.ok && committed.effects.truncated; // true if the 200-step cap trimmed history
```

## Public surface

| Purpose                  | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start a document         | `createEmptySchema`, `duplicateDocument`, `defineDocument`, `serializeDocument`, `authoredFields`, `authoredField`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Load a stored draft      | `readDocument`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Author with a store      | `createAuthoringStore`, `HISTORY_LIMIT`, `parseCommand`, `MAX_MEMBER_NESTING`, `COMMAND_KINDS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Start a dataset          | `createDatasetTable`, `readDatasetDocument`, `datasetDigest`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Author a dataset         | `createDatasetStore`, `parseDatasetCommand`, `DATASET_COMMAND_KINDS`, `DATASET_COMMAND_KIND_SET`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Validate dataset pins    | `checkDatasetPin`, `datasetPinChecks`, `publishDataset`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Suggest ids and palette  | `suggestFieldId`, `FIELD_PALETTE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Translations             | `translationGaps`, `exportMissingTranslations`, `importTranslations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Message keys and locales | `documentTextLocale`, `admitsLocale`, `titleMessageKey`, `fieldMessageKey`, `fieldDeclarationMessageKeys`, `optionMessageKey`, `optionAvailabilityMessageKey`, `suggestionMessageKey`, `ruleMessageKey`, `gateItemMessageKey`, `screenReasonMessageKey`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Live preview             | `compilePreview`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| UI cards and diagnostics | `fieldCards`, `diagnosticCardField`, `messageCardFieldIds`, `unattachedDiagnostics`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Layout index             | `layoutIndex`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Visual rule forms        | `projectRule`, `toVisual`, `emitVisual`, `visualSource`, `representVisual`, `parseVisual`, `documentIndex`, `MAX_VISUAL_NESTING`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Field impact analysis    | `referencesOf`, `ruleExpressionSlots`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Build and publish        | `buildDocument`, `reviewDocument`, `diffAgainstPublished`, `diffAgainstCompiled`, `declaredEvidenceRepairs`, `notCausalRepairs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Types: document          | `AuthoredField`, `AuthoringDocument`, `AuthoringField`, `AuthoringOption`, `AuthoringRowKey`, `AuthoringItem`, `AuthoringRule`, `AuthoringGate`, `AuthoringGateItem`, `AuthoringScreenReason`, `AuthoringTestCase`, `AuthoringContext`, `AuthoringDatasetReference`, `AuthoringAnnotations`, `AuthoringLayoutNode`, `AuthoringCatalogue`, `CreateSchemaOptions`, `ScalarPrimitive`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Types: layout            | `IndexedLayoutNode`, `IndexedReadout`, `LayoutIndex`, `LayoutKind`, `LayoutPlacement`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Types: commands          | `AuthoringCommand`, `AccessOverlaySpec`, `AddFieldSpec`, `AddOptionSpec`, `AddRecordArraySpec`, `AddRuleSpec`, `AddRuleTestCaseCommand`, `AuthoredMessage`, `ContextRootSpec`, `DatasetColumnSpec`, `DatasetPinSpec`, `EditFieldSpec`, `EditFieldCommand`, `EditRuleCommand`, `EditRuleSpec`, `FieldDeclarationSpec`, `FieldPrimitiveSpec`, `FieldRefSpec`, `ItemDeclarationSpec`, `DeprecateOptionCommand`, `EditLayoutNodeCommand`, `GateItemSpec`, `GateSpec`, `LayoutPath`, `MemberFieldSpec`, `MemberSpec`, `MoveLayoutNodeCommand`, `OptionAvailabilitySpec`, `OptionSourceSpec`, `PinDatasetCommand`, `PlaceFieldCommand`, `RemoveContextRootCommand`, `RemoveFieldCommand`, `RemoveLayoutNodeCommand`, `RemoveRuleCommand`, `RowKeySpec`, `ScreenReasonSpec`, `SetContextRootCommand`, `SetDocumentTitleCommand`, `SetFieldDeclarationCommand`, `SetFieldPrimitiveCommand`, `SetLocalesCommand`, `SetOnHideCommand`, `SetOptionAvailabilityCommand`, `SetPrimaryCommand`, `SetRuleExprCommand`, `SetRuleSuggestsCommand`, `SetSignatureCoversCommand`, `SuggestedRefSpec`, `SuggestionSpec`, `SuggestionOperationSpec`, `TestCaseSpec`, `UnpinDatasetCommand`, `AuthoringRuleKind`, `CommandParse` |
| Types: evidence          | `EvidenceAssertion`, `EvidenceRepair`, `NotCausalRepair`, `SuggestedCase`, `VerifiedEvidence`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Types: store             | `AuthoringStore`, `AuthoringStoreOptions`, `AuthoringState`, `DispatchOutcome`, `DispatchEffects`, `HistoryOutcome`, `HistoryRefusal`, `ClampedField`, `PublishedBaseline`, `AuthoringRefusal`, `AuthoringRefusalCode`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Types: palette           | `FieldPaletteEntry`, `PaletteNeeds`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Types: translations      | `TranslationGap`, `MissingTranslation`, `TranslationEntry`, `TranslationImport`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Types: reading           | `DocumentRead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Types: preview           | `PreviewOptions`, `PreviewCompileResult`, `PreviewSuccess`, `PreviewFailure`, `PreviewEngine`, `PreviewEngineConfig`, `PreviewCandidate`, `PreviewFieldExplanation`, `PreviewFormState`, `PreviewReportFacts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Types: cards             | `FieldCard`, `CardContext`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Types: visual forms      | `VisualExpr`, `VisualValue`, `ScalarVisualValue`, `VisualList`, `RuleExpression`, `OrderedComparison`, `TextMatchOperator`, `PresenceCheck`, `FormatCheck`, `DateSpan`, `VisualRepresentation`, `VisualRefusal`, `VisualRefusalReason`, `VisualParse`; the closed operator lists `ORDERED_COMPARISONS`, `TEXT_MATCH_OPERATORS`, `PRESENCE_CHECKS`, `FORMAT_CHECKS`, `DATE_SPANS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Types: impact            | `FieldReferences`, `DependencyRead`, `FieldReference`, `FieldReferenceKind`, `UnparseableExpression`, `ExpressionSlot`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Types: revisions         | `BuildDocumentOptions`, `DocumentReview`, `ReviewDocumentOptions`, `DiffAgainstCompiledOptions`, `DiffAgainstPublishedOptions`, `PublishedDiff`, `PublishedDiffResult`, `RevisionRefusal`, `RevisionVerdict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Types: dataset           | `AuthoredDatasetDocument`, `AuthoredDatasetBinding`, `AuthoredDatasetIdentity`, `AuthoredLookupTable`, `AuthoredDecisionTable`, `AuthoredSetTable`, `AuthoredLookupRow`, `AuthoredDecisionRow`, `AuthoredHitPolicy`, `CreateDatasetOptions`, `DatasetDocumentRead`, `DatasetCommand`, `DatasetCommandParse`, `DatasetCellInput`, `DatasetRowSpec`, `AddDatasetRowCommand`, `ReplaceDatasetRowCommand`, `RemoveDatasetRowCommand`, `SetDatasetCellCommand`, `SetDatasetColumnsCommand`, `SetDatasetValuesCommand`, `SetDatasetHitPolicyCommand`, `SetDatasetEffectiveRangeCommand`, `DatasetStore`, `DatasetStoreOptions`, `DatasetState`, `DatasetDispatchOutcome`, `DatasetDispatchEffects`, `DatasetHistoryOutcome`, `DatasetPin`, `DatasetPinCheck`, `DatasetPublication`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Errors                   | `AuthoringError`, `DefinitionError`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Loading a saved draft

Use `readDocument(value)` to validate any `unknown` JSON value from disk, storage, or an API before opening a store. It returns `{ ok: true, document }` or `{ ok: false, refusal }` without type casts.

`readDocument` copies the input through the runtime's restricted-JSON reader and runs the compiler's metaschema validation. Because drafts store author-written source text, expressions or messages stored as pre-compiled AST objects are rejected with a fix hint, and every test case must include `values`.

```ts
import { readDocument } from '@azx-pbc/axiom-builder';

const stored: unknown = JSON.parse(await draft.text());
const read = readDocument(stored);
if (!read.ok) return showRefusal(read.refusal);
const store = createAuthoringStore(read.document);
```

## Command errors vs. diagnostics

Invalid commands return a structured `AuthoringRefusal` (`code`, `path`, `detail`, `repair`) and leave the store state and undo history untouched. Paths starting with `#` point to the bad property in the command itself (like `#.rule.message`), while `$` points to a path in the document.

| Code                         | Cause                                                                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MALFORMED_COMMAND`          | Missing, mistyped, or unknown command properties; a `validate` rule missing `message`; or member nesting deeper than `MAX_MEMBER_NESTING` (16).           |
| `UNKNOWN_FIELD`              | The command references a `fieldId` not declared in the document.                                                                                          |
| `UNKNOWN_OPTION`             | The command references an option `code` not declared on that field.                                                                                       |
| `UNKNOWN_MESSAGE`            | `setMessageText` or `importTranslations` targets a key not referenced by the draft or already in `messages`.                                              |
| `UNDECLARED_LOCALE`          | `setMessageText` or `importTranslations` uses a locale not listed in `document.locales` (add it via `setLocales` first).                                  |
| `INVALID_LOCALE`             | A command states a locale that is not a canonical locale tag (`Spanish`, `ES`, `pt-br`); write `es`, `es-419` or `pt-BR`.                                 |
| `UNKNOWN_RULE`               | `setRuleExpr` or `addRuleTestCase` references a `ruleId` not declared in the document.                                                                    |
| `UNKNOWN_GATE`               | `setPrimary` references a `ruleId` that is not a declared `gate`.                                                                                         |
| `UNKNOWN_SCREEN`             | `setPrimary` references a `ruleId` that is not a declared `screen`.                                                                                       |
| `UNKNOWN_DATASET`            | `unpinDataset` references a `tableId` not pinned in the document.                                                                                         |
| `UNKNOWN_CONTEXT_ROOT`       | `removeContextRoot` references a `path` not declared in `context.roots`.                                                                                  |
| `UNREPRESENTABLE_EXPRESSION` | Visual rule references an undeclared path, uses an unsupported operand type, targets `defaultCompute`, or cannot print to canonical Expr v1.              |
| `DUPLICATE_ID`               | A field id, rule id, option code, step id, layout placement, or message key already exists, or a translation batch repeats a `(messageKey, locale)` pair. |
| `PUBLISHED_FIELD`            | Attempted to modify a published declaration in `PublishedBaseline` (updating `descriptionKey` or `placeholderKey` via `editField` is allowed).            |
| `ALREADY_DEPRECATED`         | The field or option is already deprecated.                                                                                                                |
| `UNKNOWN_LAYOUT`             | The layout path does not point to an existing node.                                                                                                       |
| `INVALID_STRUCTURE`          | The resulting document fails structural compiler checks (such as an invalid row key or mismatched primitive/control pair).                                |
| `UNKNOWN_PROPERTY`           | An undeclared property rejected by the metaschema (`unevaluatedProperties`).                                                                              |
| `INVALID_LAYOUT`             | Invalid node nesting, tone, anchor reference, or `visibleWhen` on a node type that does not support conditional hiding.                                   |
| `COLUMN_OVERFLOW`            | A field's `colSpan` exceeds the parent group's `columns`.                                                                                                 |
| `UNKNOWN_TABLE`              | A dataset command targets a `tableId` not held by the dataset store.                                                                                      |
| `UNKNOWN_ROW`                | A dataset command targets a `rowId` not present in the table.                                                                                             |
| `UNKNOWN_COLUMN`             | A dataset command targets a `columnId` not declared on the table.                                                                                         |
| `INVALID_CELL`               | A dataset cell value does not match its column's primitive format.                                                                                        |
| `DUPLICATE_KEY`              | A row duplicates another row's composite key in a `UNIQUE` table (`FIRST` and `COLLECT` allow duplicate keys).                                            |
| `INVALID_ROW`                | Row fields do not match the table kind (for example, missing `output` or `outcome`, or wrong key length).                                                 |
| `INVALID_COLUMNS`            | Keyed table has no `key` column, or attempts to change column definitions while rows exist.                                                               |
| `INVALID_TABLE`              | Edit is incompatible with the table's `kind` or `binding`, or specifies an empty effective date range.                                                    |
| `DATASET_PIN_MISMATCH`       | Table version or digest no longer matches the schema's pin when calling `publishDataset`.                                                                 |
| `STALE_EDITION`              | Opened document has a `schemaVersion` older than the published version in `PublishedBaseline`.                                                            |

In-progress mistakes (unfinished expressions, type errors, unresolved references, cycles, duplicate writers, and missing translations) are **diagnostics**, not command errors. The store commits the draft and surfaces them on `state.diagnostics` so your UI can underline issues while the author keeps editing. Because the compiler checks message completeness before reading expressions, translation gaps appear first.

## Schema commands

`dispatch()` takes an `AuthoringCommand` and returns either the updated state or an `AuthoringRefusal`. Use `parseCommand(value)` to validate untrusted command payloads outside a store (`{ ok: true, command }` or `{ ok: false, refusal }`).

| Command                 | What it changes                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `addField`              | Adds a scalar field, array field, or top-level `record` (with at least one member), automatically placing it in the layout unless `placement: 'none'` is passed.                                                                                                                                                                    |
| `editField`             | Updates `control`, `optionSource` (unpublished fields only), `descriptionKey`, `placeholderKey`, `onHide`, or `annotations` (omitted properties stay unchanged; `null` clears them).                                                                                                                                                |
| `setFieldPrimitive`     | Changes an unpublished field's primitive and value domain while keeping its `fieldId` and message copy.                                                                                                                                                                                                                             |
| `removeField`           | Deletes an unpublished field if nothing references it (retire published fields with `deprecateField`).                                                                                                                                                                                                                              |
| `addOption`             | Adds an option with a default-locale label to a field.                                                                                                                                                                                                                                                                              |
| `deprecateOption`       | Marks an option retired while keeping it valid for existing records and historical signatures.                                                                                                                                                                                                                                      |
| `addRule`               | Adds any of the 8 rule kinds from a visual form or Expr v1 source string, with optional author-only `note` (1 to 500 trimmed characters, excluded from `behaviorHash`). State `message` to file text under `messageKey` or the default `rule.<ruleId>`; a key alone declares the rule's own slot for later `setMessageText` writes. |
| `editRule`              | Updates an existing rule's settings (severity, gate items, hard flag, screen reasons) while preserving `ruleId`, `kind`, and `scope`.                                                                                                                                                                                               |
| `removeRule`            | Deletes an unpublished rule by `ruleId`.                                                                                                                                                                                                                                                                                            |
| `addRuleTestCase`       | Appends an embedded test case (`caseId`, `values`, `expected`, and optional environment fields) to a rule.                                                                                                                                                                                                                          |
| `setRuleExpr`           | Updates a rule's expression from a visual form or source text (consecutive edits coalesce into one undo step).                                                                                                                                                                                                                      |
| `setRuleNote`           | Sets a rule's non-rendered author note (1 to 500 trimmed characters; consecutive edits coalesce).                                                                                                                                                                                                                                   |
| `setMessageText`        | Updates one message string for one locale (consecutive edits coalesce).                                                                                                                                                                                                                                                             |
| `deprecateField`        | Retires a published field.                                                                                                                                                                                                                                                                                                          |
| `addLayoutNode`         | Inserts one of the 10 layout node kinds under an optional parent path.                                                                                                                                                                                                                                                              |
| `editLayoutNode`        | Updates properties on a layout node at a child-index path (`null` clears a property; children and columns use their own commands).                                                                                                                                                                                                  |
| `removeLayoutNode`      | Removes a layout node and its subtree while leaving field declarations intact for re-placement.                                                                                                                                                                                                                                     |
| `setGroupColumns`       | Sets a group's `columns` count, clamping any wider child `colSpan` values and reporting them in `effects.clamped`.                                                                                                                                                                                                                  |
| `placeField`            | Places an unplaced field into the layout at a parent path and optional `colSpan`.                                                                                                                                                                                                                                                   |
| `moveLayoutNode`        | Moves a node from `target` to `parent` at `index` (rejecting moves into its own subtree).                                                                                                                                                                                                                                           |
| `setPrimary`            | Sets the document's `primaryGateId` or `primaryScreenId`.                                                                                                                                                                                                                                                                           |
| `pinDataset`            | Adds or updates a `datasetRef` (`tableId` and `tableVersion`) while keeping declaration order stable.                                                                                                                                                                                                                               |
| `unpinDataset`          | Removes a pinned dataset by `tableId`.                                                                                                                                                                                                                                                                                              |
| `setContextRoot`        | Declares or replaces a read-only `context.roots` entry.                                                                                                                                                                                                                                                                             |
| `removeContextRoot`     | Removes a declared context root by `path`.                                                                                                                                                                                                                                                                                          |
| `setOnHide`             | Sets the document-level `onHide` policy (`preserve`, `exclude`, or `null` to reset).                                                                                                                                                                                                                                                |
| `setDocumentTitle`      | Sets the document's title under the `title` message key.                                                                                                                                                                                                                                                                            |
| `setSignatureCovers`    | Sets the ordered field ids covered by an unpublished `signature_ref` field.                                                                                                                                                                                                                                                         |
| `setOptionAvailability` | States, replaces or clears one choice's `availableWhen` condition with its reason, arguments and alternatives; `null` makes the choice always available.                                                                                                                                                                            |
| `setRuleSuggests`       | Replaces one `validate` rule's alternatives, or clears them with `null`.                                                                                                                                                                                                                                                            |
| `setLocales`            | Atomically updates `locales` and `defaultLocale` (removing texts for dropped locales in the same undo step).                                                                                                                                                                                                                        |
| `addRecordArray`        | Adds a record array with its `rowKey` and initial row members in one undo step.                                                                                                                                                                                                                                                     |
| `addRowMember`          | Adds a field or nested record inside a record array.                                                                                                                                                                                                                                                                                |
| `addRecordMember`       | Adds a member inside a record container.                                                                                                                                                                                                                                                                                            |
| `setRowKey`             | Updates an unpublished record array's `rowKey`.                                                                                                                                                                                                                                                                                     |
| `setSchemaVersion`      | Advances `schemaVersion` forward (whole number `>= 2`).                                                                                                                                                                                                                                                                             |
| `importTranslations`    | Applies a batch of localized strings in a single undo step.                                                                                                                                                                                                                                                                         |

Member trees in container commands can nest up to `MAX_MEMBER_NESTING` (16) levels deep.

A sentence an alternative labels or an unavailable option explains is stated as an `AuthoredMessage`: `{ text }` is what the author wrote, which the store files under a key it mints from the words, and `{ key }` names a slot a sentence is already filed under without writing one. A key is how a host keeps an alternative's identity through an edit, copies it across declarations, or leaves a slot for someone else to translate; the store refuses both arms at once because that would overwrite the slot the key already names. The original bare-string literal spelling remains accepted and has the same meaning as `{ text }`.

## Authoring datasets

Datasets (`spec/metaschema/dataset.v1.json`) have their own store (`createDatasetStore`) and command set backed by the dataset compiler. Both schema and dataset documents serialize through `serializeDocument`, and consecutive edits to one cell coalesce into a single undo step (call `seal()` to close a coalescing run).

```ts
import {
  createDatasetStore,
  createDatasetTable,
  publishDataset,
  serializeDocument,
} from '@azx-pbc/axiom-builder';

const store = createDatasetStore(
  createDatasetTable({
    tableId: 't_prices',
    tableVersion: 2,
    kind: 'lookup',
    binding: 'data',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2027-01-01',
    hitPolicy: 'UNIQUE',
  }),
  // Track whether the draft still satisfies the schema's pin.
  { pin: { tableId: 't_prices', tableVersion: 2 } },
);

store.dispatch({
  kind: 'setDatasetColumns',
  tableId: 't_prices',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'tier', primitive: 'integer', role: 'key' },
    { columnId: 'amount', primitive: 'money', role: 'output' },
  ],
});

store.dispatch({
  kind: 'addDatasetRow',
  tableId: 't_prices',
  row: {
    rowId: 'row_us_gold',
    key: [
      { kind: 'string', value: 'US' },
      { kind: 'integer', value: 1 },
    ],
    output: { amount: { kind: 'money', value: { minor: '1250', currency: 'USD', scale: 2 } } },
  },
});

const bytes = publishDataset(store.getState().document, {
  tableId: 't_prices',
  tableVersion: 2,
});
if (bytes.ok) await save(bytes.text);
```

| Command                    | What it changes                                                                         |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `addDatasetRow`            | Appends a row with typed key cells, `output`, and (for decision tables) `outcome`.      |
| `replaceDatasetRow`        | Updates a row's values by `rowId` while enforcing `UNIQUE` keys.                        |
| `removeDatasetRow`         | Deletes a row by `rowId`.                                                               |
| `setDatasetCell`           | Updates a single typed cell matching its column primitive (consecutive edits coalesce). |
| `setDatasetColumns`        | Sets columns and composite keys on an empty keyed table.                                |
| `setDatasetValues`         | Sets the membership list on a `set` table.                                              |
| `setDatasetHitPolicy`      | Updates `UNIQUE`, `FIRST`, or `COLLECT` (and `collectLimit`).                           |
| `setDatasetEffectiveRange` | Sets `[effectiveFrom, effectiveTo)` on a `data` table.                                  |

Table identity (`tableId`, `tableVersion`, `binding`, and `kind`) is fixed at creation in `createDatasetTable`; changing it requires creating a new table version (`DATA-1.1.2`).

### Verifying dataset pins

Use `checkDatasetPin` (returns `match`, `version_mismatch`, `digest_mismatch`, `other_table`, or `unserved`) and `datasetPinChecks` to detect when editing rows changes a dataset's SHA-256 digest without bumping its version (`DATA-4.1.6`). `publishDataset` enforces pin alignment before serializing and fails with `DATASET_PIN_MISMATCH` on drift. Load existing dataset files with `readDatasetDocument(text)` and compute hashes with `datasetDigest`.

## Protecting published fields and diffing revisions

Pass `{ published }` (`PublishedBaseline`) to `createAuthoringStore` to prevent accidental edits to already-published fields. Opening a draft with an older `schemaVersion` throws `AuthoringError`. Published fields cannot be deleted or re-typed; retire them with `deprecateField`, bump the version with `setSchemaVersion`, and add a replacement with a new `fieldId`. Updating presentation copy (`descriptionKey` and `placeholderKey` via `editField`) remains allowed because it does not alter behavior. Remember that this is an authoring workflow guard in the editor, while your server and compiled artifacts enforce runtime security.

Use `diffAgainstPublished(published, draft, { datasets?, catalogue?, upcasters? })` to classify changes using the compiler's `classifyArtifactDiff` and `revisionRequirements` (matching `axiom-cli diff`):

```ts
import { diffAgainstPublished } from '@azx-pbc/axiom-builder';

const result = diffAgainstPublished(publishedArtifact, store.getState().document, {
  catalogue, // optional: retained schemas if skipping versions
  upcasters, // optional: per-hop field upcasters
});
if (result.kind === 'refused') return showRefusal(result.refusal);
switch (result.diff.verdict) {
  case 'none': // layout or copy only: no version bump needed
  case 'additive': // behavior changed; version advanced cleanly
  case 'requires-migration': // valid change, needs migrations listed in `migrations`
}
```

Under `EVOL-1.1.1`, layout, copy, and test-case edits report `none` (same `behaviorHash`) and need no version bump. Any behavior change requires a higher `schemaVersion` (otherwise refused as `version_not_advanced`). Skipping multiple versions requires passing the intermediate artifacts in `catalogue` (missing versions fail with `version_not_retained`).

When `verdict` is `requires-migration`, each item explains what must be supplied:

| Kind                       | When it fires                                    | How to resolve                              |
| -------------------------- | ------------------------------------------------ | ------------------------------------------- |
| `requires-upcaster`        | Primitive or money `(currency, scale)` changed   | Provide an upcaster (`EVOL-2.1.4`)          |
| `requires-mapping`         | Option code removed, or open/host domain closed  | Provide a value mapping                     |
| `requires-identity-review` | Array `rowKey` mode or natural key field changed | Re-establish row identity (`EVOL-2.1.6`)    |
| `requires-host-mapping`    | Context root re-typed or removed                 | Map archived context data                   |
| `requires-measure-review`  | Pinned datasets changed                          | Review new measurement basis (`EVOL-1.1.2`) |

Four breaking changes are refused outright: `removal_forbidden` (dropping a published field instead of deprecating it, `EVOL-3.1.2`), `deprecated_field_rule` (adding a new rule targeting a deprecated field, `EVOL-3.1.3`), `row_scope_unpairable` (moving a field into or out of an array, `EVOL-2.1.6`), and `upcaster_unresolved` (`EVOL-2.1.7`). Drafts that fail compilation report `draft_not_compiling`, and mismatched ids report `different_schema`.

## Publishing evidence, palette, cards, and layout index

Write embedded rule test cases with `addRule` or `addRuleTestCase`, then verify full readiness with `verifyPublishReadiness` from `@azx-pbc/axiom-compiler`:

```ts
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import { declaredEvidenceRepairs, notCausalRepairs } from '@azx-pbc/axiom-builder';

store.dispatch({
  kind: 'addRuleTestCase',
  ruleId: 'r_positive',
  testCase: { caseId: 'c_negative', values: { f_measure: '-1' }, expected: 'FAIL' },
});

const compiled = compile(JSON.stringify(store.getState().document));
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

const parsed = parseScenarioSuite(suiteSource);
const verification = verifyPublishReadiness(compiled.schema, {
  suites: parsed.ok ? [parsed.suite] : [],
});

// Concrete test cases or assertions to close remaining declared gaps.
for (const repair of declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema)) {
  console.log(repair.gap.path, repair.repair);
}

// Replace non-causal gate verdict assertions with targeted `expect.rules` assertions.
for (const repair of notCausalRepairs(verification, compiled.schema)) {
  console.log(repair.repair, repair.assertions);
}
```

- **`FIELD_PALETTE`**: Derived directly from the compiler's primitive/control matrix. Each entry lists `needs` (`options`, `moneyDomain`, `rowKey`, `members`, `covers`) so your UI can collect required settings before dispatching `addField` or `addRecordArray`. When `needs.options` is `true`, the entry also carries `optionCodeKind` (`'text'`, `'ordinal'`, `'boolean'`, or `'amount'`) so your UI knows which `options[].code` format the declaration admits.
- **`fieldCards(document, context)` & `unattachedDiagnostics`**: Group field declarations, diagnostics, and translation gaps per field in a single `O(F + D + G)` pass so editors can render inline error badges on each field card. `messageCardFieldIds(document)` builds the matching message-key-to-field-id index once for projections that resolve many keys, including copied-text rows whose missing-locale gap has already been filled.
- **`layoutIndex(document)`**: Indexes the layout tree from the compiler's `readLayout`, exposing `root`, `nodes` (depth-first), `groups`, `placements`, `wizard`, `nodeAt(path)`, and `placementOf(fieldId)` with child-index paths ready for layout commands. Unknown layout shapes appear as `kind: 'unknown'` so users can inspect and fix them.

```ts
import { layoutIndex } from '@azx-pbc/axiom-builder';

const index = layoutIndex(store.getState().document);
index.placementOf('f_note'); // { path, fieldId, colSpan, parentColumns, node } or undefined
index.nodeAt([0, 0])?.kind; // 'group'
index.wizard?.path; // top-level wizard path or undefined
```

## Visual rules, field impact, and live preview

- **Visual rules (`projectRule`)**: Projects supported expressions into a lossless visual tree (comparisons, `in`, text matches `contains`/`starts_with`/`ends_with`/`ascii_match`, presence checks `empty`/`present`/`absent`, format checks `is_email`/`is_phone`/`is_url`, `is_unique`, `len`, `days_between`/`months_between`, `has_cap`, and `and`/`or`/`not`) without normalizing user structure or injecting silent negations. More advanced expressions (arithmetic, comprehensions, `defaultCompute`, or syntax errors) open as exact source text. Use `emitVisual`, `visualSource`, and `representVisual` to round-trip back to canonical Expr v1 (non-canonical inputs return `non_canonical`).
- **Field impact (`referencesOf(document, fieldId)`)**: Lists every rule, layout expression (`dependencyReads`), structural reference (`references`), message key (`messageKeys`), and unparseable expression (`unparseable`) that touches a field before deleting it. Cached per document identity so checking 500 fields parses each expression once.
- **Live preview (`compilePreview(document, options?)`)**: Compiles an in-progress draft into a live preview handle even when translations are incomplete (falling back cleanly in an isolated closure while preserving source-locale plural rules). The handle states everything a form session binds: `schemaId`, `fields`, `locales`, `defaultLocale`, `primaryGateId`, `contextRoots`, `ruleReads`, `ruleTargets`, `formatMessage`, `hasMessage`, `resolveLocale`, and `evaluateLayout`, beside `ok`, `previewOnly`, `sourceHash`, `datasetHash`, `state` (`PreviewFormState` without `behaviorHash`), `translationGaps`, `evaluatePreview(input, env?)`, and `createPreviewEngine(config?)`. Those members are typed only from `@azx-pbc/axiom-runtime`, so the handle is structurally `@azx-pbc/axiom-react`'s `PreviewFormSource` without the builder importing React: a host mounts it directly as `<PreviewFormProvider preview={preview} initialValues={record}>` and gets a live form over the document being edited. Preview handles intentionally omit compiled artifacts and report hashes so drafts cannot be mistaken for publishable builds. `sourceHash` names the draft and `datasetHash` the tables it compiled against; a mount compares both, so a recompile for another locale (the same draft against the same tables) repaints the open session in place, while a draft or dataset that moved is refused rather than evaluated against values entered under the old rules. `ruleTargets` maps each rule that decides one binding to its field, so a warning dialog links a reported rule id to its control. `formatMessage` renders authored text for the preview's own locale and never exposes the internal unwritten-slot placeholder: an undeclared key, or one with no text in any locale, renders as the key itself. `locales` and `defaultLocale` state the languages the handle's form actually paints, so `lang` and `dir` taken from `resolveLocale` describe the words on screen rather than a language the draft holds no text in. `createPreviewEngine({ identity })` replays the row keys a resumed draft already assigned, so a reopened preview addresses the same rows. Reuses the store's compiled artifact automatically on the single-locale fast path, and uses `resolveSchemaLocale` for locale matching (failing with `MESSAGE_LOCALE` in strict mode).

## Environment

- Targets browsers, Node `>=24`, and ES2023 runtimes with zero Node built-ins, DOM globals, `Intl`, clock, or random calls.
- Runs one compile per committed dispatch (reused by single-locale previews). Undo and redo are `O(1)` cursor moves retaining up to `HISTORY_LIMIT` (200) structurally shared snapshots.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [Admin Studio integration guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/admin-studio.md): embed `@azx-pbc/axiom-builder` and `@azx-pbc/axiom-form-builder` in an authoring UI
- [`@azx-pbc/axiom-form-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/form-builder/README.md): controlled React 19 rule-builder, rule-list, condition, validation, and message-editor components
- [`@azx-pbc/axiom-runtime`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/runtime/README.md): artifact evaluator and session engine
- [`@azx-pbc/axiom-compiler`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/compiler/README.md): schema/dataset compiler and `axiom-cli`
- [ADR 0003: Headless builder package](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/adr/0003-axiom-builder-package.md): why the authoring store is headless and why previews are opaque
