# @azx-pbc/axiom-builder

A framework-free authoring store for Axiom schema documents, created in an explicit locale. Every
edit is a command over an immutable snapshot, so undo, redo, preview and diff read the same
history; what cannot be a draft is refused by the compiler's own check, and what can is reported as
the diagnostics a compile still states. A draft's rules are readable back as the when/then forms an
editor shows, exactly or as the source they were written as. Part of Axiom's eight-package lockstep
workspace (`builder -> compiler -> runtime`), it has no React, DOM, clock, randomness or business
domain dependencies; pair it with
[`@azx-pbc/axiom-form-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/form-builder/README.md)
for controlled React 19 authoring surfaces.

`getState` and `subscribe` are the store's `useSyncExternalStore`-compatible pair, so a React, Vue,
Svelte or plain-DOM UI subscribes to it without this package depending on any of them; what it
renders is a host's business.

## Install

```sh
pnpm add @azx-pbc/axiom-builder
# or: npm install @azx-pbc/axiom-builder
```

The package states no `react-native` export condition and has no React dependency: it runs in a
browser preview, in a Node build step and in a server-side editor alike. Its only dependencies are
`@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-runtime`.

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

// The label is written in `en` only, so the document is not yet complete in `es`. The preview
// renders anyway; a build refuses until the text is translated.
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

## Store state and history

`getState()` returns an `AuthoringState`: the document, the diagnostics a compile of it reports,
and `canUndo`/`canRedo` for the cursor. The flags are on the snapshot rather than only on the store
methods, so one `useSyncExternalStore(store.subscribe, store.getState, store.getState)` renders the
document and both buttons without a second read a render did not subscribe to; `store.canUndo()` and
`store.canRedo()` answer the same two flags for imperative code. Two cursor positions with the same
document are still different states (undoing to the document the store opened re-enables redo), so
the snapshot's identity carries the position as well as the content.

A committed dispatch returns `effects`. `effects.truncated` is true on the one commit that dropped
the oldest retained state because the chain reached `HISTORY_LIMIT` (200 steps). A host offering
"undo to the beginning" reads it to know that the beginning is no longer the document it opened;
`undo()` then answers `{ ok: false, reason: 'nothing_to_undo' }`. `effects.coalesced` reports a step
merged into the one before it, and `effects.clamped` names every field a narrower group had to
narrow.

```ts
const state = store.getState();
state.canUndo; // false at the document the store opened
state.canRedo; // true after an undo moved the cursor back

const committed = store.dispatch({
  kind: 'setMessageText',
  messageKey: 'field.f_note',
  locale: 'en',
  text: 'Note',
});
committed.ok && committed.effects.truncated; // true on the commit that dropped the oldest step
```

## Public surface

| Purpose              | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start a document     | `createEmptySchema`, `duplicateDocument`, `defineDocument`, `serializeDocument`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Load a stored draft  | `readDocument`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Author with a store  | `createAuthoringStore`, `HISTORY_LIMIT`, `parseCommand`, `MAX_MEMBER_NESTING`, `COMMAND_KINDS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Start a dataset      | `createDatasetTable`, `readDatasetDocument`, `datasetDigest`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Author a dataset     | `createDatasetStore`, `parseDatasetCommand`, `DATASET_COMMAND_KINDS`, `DATASET_COMMAND_KIND_SET`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Keep a pin honest    | `checkDatasetPin`, `datasetPinChecks`, `publishDataset`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Suggest an id        | `suggestFieldId`, `FIELD_PALETTE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Translations         | `translationGaps`, `exportMissingTranslations`, `importTranslations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Preview              | `compilePreview`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Cards for a UI       | `fieldCards`, `diagnosticCardField`, `unattachedDiagnostics`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Layout for an editor | `layoutIndex`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Visual rule forms    | `projectRule`, `toVisual`, `emitVisual`, `visualSource`, `representVisual`, `parseVisual`, `documentIndex`, `MAX_VISUAL_NESTING`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Field impact         | `referencesOf`, `ruleExpressionSlots`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Build and publish    | `buildDocument`, `reviewDocument`, `diffAgainstPublished`, `diffAgainstCompiled`, `declaredEvidenceRepairs`, `notCausalRepairs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Types: document      | `AuthoringDocument`, `AuthoringField`, `AuthoringOption`, `AuthoringRowKey`, `AuthoringItem`, `AuthoringRule`, `AuthoringGate`, `AuthoringGateItem`, `AuthoringScreenReason`, `AuthoringTestCase`, `AuthoringContext`, `AuthoringDatasetReference`, `AuthoringAnnotations`, `AuthoringLayoutNode`, `AuthoringCatalogue`, `CreateSchemaOptions`, `ScalarPrimitive`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Types: layout        | `IndexedLayoutNode`, `IndexedReadout`, `LayoutIndex`, `LayoutKind`, `LayoutPlacement`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Types: commands      | `AuthoringCommand`, `AddFieldSpec`, `AddOptionSpec`, `AddRecordArraySpec`, `AddRuleSpec`, `AddRuleTestCaseCommand`, `ContextRootSpec`, `DatasetPinSpec`, `EditFieldSpec`, `EditFieldCommand`, `EditRuleCommand`, `EditRuleSpec`, `FieldDeclarationSpec`, `FieldPrimitiveSpec`, `DeprecateOptionCommand`, `EditLayoutNodeCommand`, `GateItemSpec`, `GateSpec`, `LayoutPath`, `MemberFieldSpec`, `MemberSpec`, `MoveLayoutNodeCommand`, `PinDatasetCommand`, `PlaceFieldCommand`, `RemoveContextRootCommand`, `RemoveFieldCommand`, `RemoveLayoutNodeCommand`, `RemoveRuleCommand`, `ScreenReasonSpec`, `SetContextRootCommand`, `SetDocumentTitleCommand`, `SetFieldDeclarationCommand`, `SetFieldPrimitiveCommand`, `SetLocalesCommand`, `SetOnHideCommand`, `SetPrimaryCommand`, `SetRuleExprCommand`, `SetSignatureCoversCommand`, `TestCaseSpec`, `UnpinDatasetCommand`, `AuthoringRuleKind`, `CommandParse` |
| Types: evidence      | `EvidenceAssertion`, `EvidenceRepair`, `NotCausalRepair`, `SuggestedCase`, `VerifiedEvidence`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Types: store         | `AuthoringStore`, `AuthoringStoreOptions`, `AuthoringState`, `DispatchOutcome`, `DispatchEffects`, `HistoryOutcome`, `HistoryRefusal`, `ClampedField`, `PublishedBaseline`, `AuthoringRefusal`, `AuthoringRefusalCode`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Types: palette       | `FieldPaletteEntry`, `PaletteNeeds`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Types: translations  | `TranslationGap`, `MissingTranslation`, `TranslationEntry`, `TranslationImport`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Types: reading       | `DocumentRead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Types: preview       | `PreviewOptions`, `PreviewCompileResult`, `PreviewSuccess`, `PreviewFailure`, `PreviewEngine`, `PreviewEngineConfig`, `PreviewCandidate`, `PreviewFieldExplanation`, `PreviewFormState`, `PreviewReportFacts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Types: cards         | `FieldCard`, `CardContext`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Types: visual forms  | `VisualExpr`, `VisualValue`, `ScalarVisualValue`, `VisualList`, `RuleExpression`, `OrderedComparison`, `TextMatchOperator`, `PresenceCheck`, `FormatCheck`, `DateSpan`, `VisualRepresentation`, `VisualRefusal`, `VisualRefusalReason`, `VisualParse`; the closed operator lists `ORDERED_COMPARISONS`, `TEXT_MATCH_OPERATORS`, `PRESENCE_CHECKS`, `FORMAT_CHECKS`, `DATE_SPANS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Types: impact        | `FieldReferences`, `DependencyRead`, `FieldReference`, `FieldReferenceKind`, `UnparseableExpression`, `ExpressionSlot`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Types: revisions     | `BuildDocumentOptions`, `DocumentReview`, `ReviewDocumentOptions`, `DiffAgainstCompiledOptions`, `DiffAgainstPublishedOptions`, `PublishedDiff`, `PublishedDiffResult`, `RevisionRefusal`, `RevisionVerdict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Types: dataset       | `AuthoredDatasetDocument`, `AuthoredDatasetBinding`, `AuthoredDatasetIdentity`, `AuthoredLookupTable`, `AuthoredDecisionTable`, `AuthoredSetTable`, `AuthoredLookupRow`, `AuthoredDecisionRow`, `AuthoredHitPolicy`, `CreateDatasetOptions`, `DatasetDocumentRead`, `DatasetCommand`, `DatasetCommandParse`, `DatasetCellInput`, `DatasetRowSpec`, `AddDatasetRowCommand`, `ReplaceDatasetRowCommand`, `RemoveDatasetRowCommand`, `SetDatasetCellCommand`, `SetDatasetColumnsCommand`, `SetDatasetValuesCommand`, `SetDatasetHitPolicyCommand`, `SetDatasetEffectiveRangeCommand`, `DatasetStore`, `DatasetStoreOptions`, `DatasetState`, `DatasetDispatchOutcome`, `DatasetDispatchEffects`, `DatasetHistoryOutcome`, `DatasetPin`, `DatasetPinCheck`, `DatasetPublication`                                                                                                                                    |
| Errors               | `AuthoringError`, `DefinitionError`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Reading a stored draft

`readDocument(value)` is the one door a draft from outside the process comes through: a file, a
stored document, another process's value. It takes `unknown` and answers `{ ok: true, document }` or
`{ ok: false, refusal }`, so a caller reaches every later entry with a document of the declared type
and never with a cast.

The runtime's restricted-profile reader first copies the value onto plain data without invoking
host accessors, then the closed metaschema answers, so its refusal is the compiler's own — its
failing keyword, document path and the detail an author repairs. Reading the validated tree adds
only the narrowing. Expression and catalogue slots are deliberately narrower than the metaschema,
which also admits the compiled form: an expression may be source text or the closed AST, and a
catalogue entry may be source text or a compiled message AST. A draft carries the text an author
writes, so a document holding the parsed form is refused with the repair. A test case's `values`
is required because the metaschema requires it: a case with no input decides nothing.

```ts
import { readDocument } from '@azx-pbc/axiom-builder';

const stored: unknown = JSON.parse(await draft.text());
const read = readDocument(stored);
if (!read.ok) return showRefusal(read.refusal);
const store = createAuthoringStore(read.document);
```

## Refusals

A refusal commits nothing: the state and the undo chain are untouched, by identity. Every refusal
carries the `code`, the `path`, the `detail` and a `repair` the store states for you. A command
refusal's path is rooted at `#` — `#.rule.message` for the member the command itself got wrong — and
`$` appears only where the refusal is about a location in the document the command would write.

| Code                         | Cause                                                                                                                                                                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MALFORMED_COMMAND`          | A command whose members are missing, wrong-typed, unknown, or name a value the contract does not pair; a `validate` rule with no `message`; a member tree nested deeper than `MAX_MEMBER_NESTING`.                                                       |
| `UNKNOWN_FIELD`              | The command names a `fieldId` the document does not declare.                                                                                                                                                                                             |
| `UNKNOWN_OPTION`             | The command names an option `code` the field's own `options` domain does not declare.                                                                                                                                                                    |
| `UNKNOWN_MESSAGE`            | A `setMessageText` or `importTranslations` key is named by no declaration, rule or layout node of the draft and `messages` does not already hold it.                                                                                                     |
| `UNDECLARED_LOCALE`          | A `setMessageText` or `importTranslations` names a locale the document's `locales` set does not declare; declare it with `setLocales` first.                                                                                                             |
| `UNKNOWN_RULE`               | A `setRuleExpr` or `addRuleTestCase` names a `ruleId` the document does not declare.                                                                                                                                                                     |
| `UNKNOWN_GATE`               | A `setPrimary` names a `ruleId` the document does not declare as a `gate`.                                                                                                                                                                               |
| `UNKNOWN_SCREEN`             | A `setPrimary` names a `ruleId` the document does not declare as a `screen`.                                                                                                                                                                             |
| `UNKNOWN_DATASET`            | An `unpinDataset` names a `tableId` the document does not pin.                                                                                                                                                                                           |
| `UNKNOWN_CONTEXT_ROOT`       | A `removeContextRoot` names a `path` the document does not declare in `context.roots`.                                                                                                                                                                   |
| `UNREPRESENTABLE_EXPRESSION` | A visual form reads a path this draft does not declare at that rule's scope, a form's operand type the vocabulary does not accept, a visual on a `defaultCompute` writer, or a tree the printer has no canonical source for.                             |
| `DUPLICATE_ID`               | A field id, rule id, option code, step id, layout placement or minted message key is already taken; a translation batch repeats one `(messageKey, locale)`.                                                                                              |
| `PUBLISHED_FIELD`            | The change would rewrite a declaration the `PublishedBaseline` already published. An `editField` of `descriptionKey` or `placeholderKey` is the exception: message copy is presentation, so a published field's help text and placeholder may change.    |
| `ALREADY_DEPRECATED`         | The field or option is already retired.                                                                                                                                                                                                                  |
| `UNKNOWN_LAYOUT`             | The layout path names no node.                                                                                                                                                                                                                           |
| `INVALID_STRUCTURE`          | The candidate is not a document the compiler's structural stage admits (a row key the contract refuses, a control the primitive does not pair with).                                                                                                     |
| `UNKNOWN_PROPERTY`           | A member the node does not declare, which is `unevaluatedProperties` in the closed metaschema.                                                                                                                                                           |
| `INVALID_LAYOUT`             | An illegal containment, member, tone, anchor reference, or conditional `visibleWhen` placed on a node that cannot be hidden (such as a group, wizard, field, heading, divider, or data-bearing step).                                                    |
| `COLUMN_OVERFLOW`            | A `colSpan` wider than the columns its layout parent lays out.                                                                                                                                                                                           |
| `UNKNOWN_TABLE`              | A dataset command names a `tableId` the dataset store does not hold.                                                                                                                                                                                     |
| `UNKNOWN_ROW`                | A dataset command names a `rowId` the table does not declare.                                                                                                                                                                                            |
| `UNKNOWN_COLUMN`             | A dataset command names a `columnId` the table does not declare, or a row output member that is not an output column.                                                                                                                                    |
| `INVALID_CELL`               | A typed cell is not the canonical spelling of its column’s primitive, or is stated as another primitive.                                                                                                                                                 |
| `DUPLICATE_KEY`              | A row’s composite key equals another row’s under a `UNIQUE` table; `FIRST` and `COLLECT` admit a repeated key.                                                                                                                                           |
| `INVALID_ROW`                | A row’s members do not fit the table kind: a lookup row’s `outcome`, a missing lookup `output`, a missing decision outcome, a `PASS` row with no output, or a key vector of the wrong arity.                                                             |
| `INVALID_COLUMNS`            | A keyed table would declare no `key` column, or its column ids, primitives, roles or order would change while rows are addressed by them.                                                                                                                |
| `INVALID_TABLE`              | An edit the table’s `kind` or `binding` does not admit, or an empty half-open effective range.                                                                                                                                                           |
| `DATASET_PIN_MISMATCH`       | The document no longer answers the pin: another version, another digest, or another table. `publishDataset` refuses rather than serialising rows under bytes the pin does not name.                                                                      |
| `STALE_EDITION`              | The pasted document states an edition older than the host published; opening it would put the draft behind its published revision. State the published edition or a later one: an edition only moves forward, and the host owns the number it published. |

Everything else a compile reports is a **diagnostic**, not a refusal: an unfinished expression, a
type error, an unresolved reference, a cycle, a duplicate writer and a missing translation are all
legal states of a draft. They arrive on the new state's `diagnostics` and are placed on cards, so an
editor can underline them while the author keeps typing. The stage order is the compiler's: a
document with a missing translation is refused before its expressions are read, so the gap is
reported first and an expression error appears once the text is translated.

## Commands

`dispatch` takes one command from a closed union and answers with a committed state or a refusal.
`parseCommand(value)` is the same narrowing without a store, for a host that persists a command or
receives one from a UI; its `CommandParse` is `{ ok: true, command }` or `{ ok: false, refusal }`.

| Command              | What it authors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `addField`           | A scalar field; a scalar/attachment array with its `options` domain, its `optionSource` or its `rowKey`; or a top-level `record` with at least one member, placed in the layout unless `placement: 'none'` leaves the declaration for a later `placeField`                                                                                                                                                                                                                                                                                                                                                                                                         |
| `editField`          | A declared field's `control`, `descriptionKey`, `placeholderKey`, `onHide` or `annotations`. An absent member is left alone and a `null` removes it, so one command changes, clears and ignores without three shapes. `primitive`, `items`, `rowKey` and `options` have dedicated commands                                                                                                                                                                                                                                                                                                                                                                         |
| `setFieldPrimitive`  | Changes an unpublished field's primitive and value domain while preserving its `fieldId` and message copy; refused on published fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `removeField`        | Removes an unpublished field that is not referenced by any rule, layout, option source, row key, or signature cover; published fields must be retired with `deprecateField` instead                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `addOption`          | One option on a declared field, with its label in the default locale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `deprecateOption`    | Retires one code of a declared field's option domain. The code stays a legal value: a renderer shows it as retired, while existing records and signatures still name it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `addRule`            | One rule of any of the eight kinds the metaschema enumerates, with its `expression` as the editor holds it (a visual form or source). A `gate` carries its `items`, `hard`, `activeWhen` and `onReadOnlyError`; a `screen` its `reasons` and `referWhen`; a `defaultCompute` its `overrideFieldId`; a `visible`/`enabled` rule its `fieldIds`. A `validate`, `gate` or `screen` requires its `message` (minted as `rule.<ruleId>`), `validate` defaults `severity` to `block`, and a retired field gains none. An optional `note` records why the rule exists: author-facing text of 1 to 500 characters after trimming, never rendered and outside `behaviorHash` |
| `editRule`           | Updates a declared rule's payload (such as severity, gate items, hard flag, or screen reasons) while preserving its `ruleId`, `kind`, and `scope`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `removeRule`         | Removes an unpublished rule by `ruleId`; published rule ids are retained and refused on removal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `addRuleTestCase`    | One embedded vector on a declared rule, as the metaschema's `testCase` states it: `caseId`, `values`, `expected`, and the optional `context`, `redacted`, `sessionWrites`, `accessOverlay`, `recordDate`, `capabilities` and `tier`. The publish gate executes it                                                                                                                                                                                                                                                                                                                                                                                                  |
| `setRuleExpr`        | One declared rule's expression: the visual form the editor holds, stored as the printer's canonical source, or source text stored byte for byte. Consecutive source edits of one rule coalesce into a single undo step                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `setRuleNote`        | One declared rule's author-facing `note`: why the rule exists, 1 to 500 characters after trimming. Never rendered, never translated and no message key; it travels into the compiled artifact and is outside `behaviorHash`. A blank note is refused at the member. Consecutive edits of one rule's note coalesce into a single undo step                                                                                                                                                                                                                                                                                                                          |
| `setMessageText`     | The text of one message in one locale; consecutive edits of one slot coalesce into a single undo step. The key must be one the draft names — a declaration, a rule or a layout node — or one `messages` already holds (`UNKNOWN_MESSAGE`)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `deprecateField`     | Retires a field; the only change a published declaration admits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `addLayoutNode`      | One node of the closed ten-kind layout grammar, as wire JSON, under an optional parent path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `editLayoutNode`     | The members of one node at a child-index path, merged over the node that is there: an absent member is left alone and a `null` removes it, as `editField` does. `kind` is its identity and is checked rather than replaced, and the tree below it stays: `children` belongs to `addLayoutNode` and `removeLayoutNode`, `columns` to `setGroupColumns`                                                                                                                                                                                                                                                                                                              |
| `removeLayoutNode`   | One node at a child-index path and everything below it. The declarations it placed stay declared, so the palette can place them again                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `setGroupColumns`    | A group's `columns`; every field child that no longer fits is narrowed and reported in `effects.clamped`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `placeField`         | Places a declared field that was added with `placement: 'none'`, under an optional parent path and with an optional `colSpan`. A field that already has a placement is refused as `DUPLICATE_ID`; moving a placed leaf is `moveLayoutNode`                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `moveLayoutNode`     | Removes the node at `target` and places it under `parent` at `index` (append when absent). Both paths address the tree as it stands, so a removal that shifts a sibling is accounted for; a destination inside the moved subtree is refused as `INVALID_LAYOUT`                                                                                                                                                                                                                                                                                                                                                                                                    |
| `setPrimary`         | Designates the primary `gate` or `screen` a caller acts on when it names none. A document that declares a gate or a screen designates exactly one; the first rule of that kind a command adds is designated until this repoints it                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pinDataset`         | Declares or replaces a `datasetRef` — a `tableId` and the `tableVersion` the document resolves against — keeping declaration order stable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `unpinDataset`       | Removes a declared table pin by `tableId`; a pin the document does not state is `UNKNOWN_DATASET`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `setContextRoot`     | Declares or replaces one read-only evaluation root — its dotted `path`, `primitive`, optional `nullability` and, for an array, its item declaration. A reserved root or a malformed path is refused at the member                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `removeContextRoot`  | Removes a declared context root by `path`, and the `context` block with it when the last root goes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `setOnHide`          | The document-level hiding policy, `preserve` or `exclude`; `null` clears it back to the default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `setDocumentTitle`   | The document's title text, minted under the `title` message key and stated as `titleKey`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `setSignatureCovers` | The field ids a `signature_ref` field's signature binds, in the order the signature declares them. Refused on a published declaration, on another primitive, on a self-cover, and on an empty or duplicate list                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `setLocales`         | The document's locale policy — the set every catalogue entry is complete in and the one a renderer shows by default — as one pair, so no intermediate state names a default the set does not carry. A dropped locale's texts go with it in the same undo step; a new language commits as a draft with the gaps a compile reports                                                                                                                                                                                                                                                                                                                                   |
| `addRecordArray`     | A record array with its row key and at least one row member, as one undo step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `addRowMember`       | One member — a field or a nested record — of a record array                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `addRecordMember`    | One member of a record container                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `setRowKey`          | A record array's row identity; refused on a published array                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `setSchemaVersion`   | The edition the draft states: a whole number at least 2, and only forward past the one the draft holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `importTranslations` | A batch of texts as one document change; every key must be one the draft names (or one `messages` already holds), and one batch may state a locale once per key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

A container command's member tree nests at most `MAX_MEMBER_NESTING` (16) records deep; a deeper
tree is refused as `MALFORMED_COMMAND` rather than walking a recursive structure its parser cannot
bound.

## Dataset row authoring

A dataset is a second closed document, so it has a second store and a second command union. The
document is `spec/metaschema/dataset.v1.json` — `tableId`, `tableVersion`, `binding` and `kind`, and
then, by kind, a set's `values` or a keyed table's `columns`, `rows` and `hitPolicy` — and the
`createDatasetStore` gate is the dataset compiler itself. A command either commits one undo step,
succeeds without a step because it restates the table, or refuses, exactly as the schema store does;
`serializeDocument` writes either document, so one save path and one undo/redo comparison serve both.
Consecutive edits of one cell coalesce into one step, and `seal()` ends that run so returning to the
cell is a step of its own.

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
  // The pin the schema states. The state reports whether the rows still answer it.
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

| Command                    | What it authors                                                                                                                                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `addDatasetRow`            | One row: its `rowId`, one typed cell per key column in declaration order, and — for a decision table — its `outcome` and `output`. A lookup row states an `output` and no `outcome`; a `PASS` row states both.                                                                     |
| `replaceDatasetRow`        | One row’s values, addressed by `rowId` and never renamed by the edit. The key may move; a duplicate under `UNIQUE` is refused.                                                                                                                                                     |
| `removeDatasetRow`         | One row, addressed by `rowId`.                                                                                                                                                                                                                                                     |
| `setDatasetCell`           | One cell with typed input: the `kind` is the column’s primitive, so text in a money column is refused rather than coerced. A quantity cell is `{ value, unit }`, checked against the column’s declared units and scale. Consecutive edits of one cell coalesce into one undo step. |
| `setDatasetColumns`        | A keyed table’s columns and with them its composite key. Refused while rows are addressed by them unless the declaration is unchanged, because a row’s key is positional and its output is keyed by column id.                                                                     |
| `setDatasetValues`         | A set table’s closed membership domain.                                                                                                                                                                                                                                            |
| `setDatasetHitPolicy`      | A keyed table’s `UNIQUE`/`FIRST`/`COLLECT` policy and, for `COLLECT`, its `collectLimit`; the cap goes when the policy does.                                                                                                                                                       |
| `setDatasetEffectiveRange` | A `data` table’s half-open `[effectiveFrom, effectiveTo)` range; refused on a `behavior` table and for an empty range.                                                                                                                                                             |

`createDatasetTable` supplies the members an edit never changes: the table id, the version, the
clock binding and the kind. A published version is not edited in place (`DATA-1.1.2`), so changing
the binding or the kind is a new table, not a command.

### Keeping the pin honest

A schema’s `datasetRef` pins a version; the artifact’s pin adds the restricted-JCS SHA-256 of the
bytes that version resolved (`DATA-4.1.6`). `checkDatasetPin` answers a discriminated union —
`match`, `version_mismatch`, `digest_mismatch`, `other_table`, `unserved` — because an edit to the
rows of a published version changes the digest without changing the version, and that state must be
reported rather than serialised over. `createDatasetStore(document, { pin })` puts the answer on
every state (`state.pin`), `datasetPinChecks(pins, documents)` answers a whole draft’s pins at once,
and `publishDataset` refuses with `DATASET_PIN_MISMATCH` — naming both versions or both digests —
instead of handing a caller bytes the pin does not name. With no pin stated it publishes, because a
table being authored for the first time has nothing to contradict. `serializeDocument` stays a
formatter — it writes the bytes of either document and judges no pin — so a host that publishes
through it owns that check; `publishDataset` is the door that already owns it.

`readDatasetDocument(text)` is the load door: the dataset compiler’s ingestion, closed metaschema and
semantic checks run first, and the walk that follows states the authored union (the conditional
`binding`, `hitPolicy` and row members the metaschema cannot express as a type). `datasetDigest`
reports the digest an artifact would pin.

## Published declarations

`createAuthoringStore(document, { published })` takes the host's `PublishedBaseline` — the version it
published and the field ids that version declared — and throws `AuthoringError` when the draft states
an older `schemaVersion` than the baseline: a draft is opened at or after the edition it continues.
Published-ness is derived per dispatch from that baseline and the draft's own declarations; the store
keeps no set that can drift. A published field cannot be deleted or rewritten: it is retired with
`deprecateField`. An edition is `deprecateField`, then `setSchemaVersion`, then `addField` with the
new field id — the version identifies the declaration set a device ships, so a retirement and its
replacement are a new edition rather than a rewrite of the old one, and `setSchemaVersion` only moves
forward. This is a workflow guard, not a security boundary — the store runs in the author's process,
and a client can always craft a document. What governs a submission is the compiled artifact and the
host's own authorisation, never the editor's opinion.

One exception is message copy. `editField` may still change a published field's `descriptionKey` and
`placeholderKey`: `diffAgainstPublished` classifies a revision that moves only presentation as
`none`, so the copy is not part of the declaration a device reads a value through. `control`,
`onHide` and `annotations` remain refused, and a spec that mixes copy with one of them is refused
whole rather than applied in part.

## Diffing against the published revision

`diffAgainstPublished(published, draft, { datasets?, catalogue?, upcasters? })` compiles the draft
strictly and compares it with the published artifact. Pass the compiled `DatasetDeclaration`s its
expressions read, just as for `compile`: a dataset reference alone does not describe the table's
columns or kind. The classification is the compiler's — `classifyArtifactDiff` and
`revisionRequirements`, the same answers `axiom-cli diff` prints — so this diff and
`verifyPublishReadiness()` cannot disagree about whether behaviour moved: both read
`artifactBehaviour`.

```ts
import { diffAgainstPublished } from '@azx-pbc/axiom-builder';

const result = diffAgainstPublished(publishedArtifact, store.getState().document, {
  catalogue, // optional: the artifacts the host retains for editions the draft skips
  upcasters, // optional: the transforms the host publishes, keyed by hop then fieldId
});
if (result.kind === 'refused') return showRefusal(result.refusal);
switch (result.diff.verdict) {
  case 'none': // layout or copy alone: publish without moving the edition
  case 'additive': // behaviour moved; the advanced edition carries it
  case 'requires-migration': // lawful, not yet migratable: `migrations` names what is missing
}
```

`EVOL-1.1.1` is the contract. A revision that moves only `layout`, message text or a rule's vectors
reports `none` with equal `publishedBehaviorHash`/`draftBehaviorHash`, so it may publish without a
version bump. A behaviour change must advance the edition; the same change at the published edition
is refused as `version_not_advanced`, because a device resolving that edition would evaluate a form
it never named.

The transition is read **one edition at a time**, because each hop states its own requirements.
A consecutive edition is the one hop the call already holds both ends of; a draft that skips
editions needs the host's `catalogue`, and a skipped edition it does not hold is refused as
`version_not_retained` rather than assumed to be an identity.

A lawful revision can still be **not yet migratable**. `requires-migration` carries one entry per
kind the revision asks for, and the host supplies that transform, mapping or binding to publish:

| kind                       | when                                                                  | what resolves it                                                   |
| -------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `requires-upcaster`        | a primitive, or a money `(currency, scale)`, changed                  | an upcaster (`EVOL-2.1.4`)                                         |
| `requires-mapping`         | a published option code is gone, or an open/host domain became closed | a declared value mapping                                           |
| `requires-identity-review` | an array's `rowKey` mode or natural-key member changed                | the host re-establishing row identity (`EVOL-2.1.6`)               |
| `requires-host-mapping`    | a context root was re-typed or removed                                | the host mapping its archived context                              |
| `requires-measure-review`  | the pinned tables changed                                             | the host deciding against the new measurement basis (`EVOL-1.1.2`) |

Four states are **refused**, because no transform repairs them:

- `removal_forbidden` — the draft drops a published declaration. A retired field is marked
  `annotations.deprecated` and kept; its `fieldId` is reserved forever, and the upcast refuses the
  recorded value of a declaration a target does not name (`EVOL-3.1.2`, `EVOL-2.1.7`). The refusal
  names every removed declaration the walk sees, including one dropped at an intermediate edition.
- `deprecated_field_rule` — a rule newly targets a deprecated field (`EVOL-3.1.3`).
- `row_scope_unpairable` — a declaration kept while moving into or out of an array: a row is never
  an upcaster key, so its recorded values have no pairing (`EVOL-2.1.6`).
- `upcaster_unresolved` — a transform names no value-bearing declaration on both sides of its hop
  (`EVOL-2.1.7`).

A draft that does not compile is refused as `draft_not_compiling` with the compiler's diagnostics
attached, and a draft of another `schemaId` as `different_schema`.

The classification must agree with `artifactBehaviour`, so a classifier that calls a moved revision
presentation-only — or an unchanged one a behaviour change — throws `AxiomError` (`ENGINE_ERROR`).
`classify` exists for a caller that already holds the answer and for the test that proves the
invariant; the default is the compiler's classifier, and the identities this call derived are handed
to it rather than derived twice.

## Publishing a draft

A command writes evidence as well as declarations. `addRule` takes `testCases` and
`addRuleTestCase` appends one vector to a declared rule, so a store-authored document can carry the
cases the publish gate executes. An external `ScenarioSuiteDocument` remains the channel for
whole-form evidence, and both are executed by `verifyPublishReadiness`:

```ts
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import { declaredEvidenceRepairs, notCausalRepairs } from '@azx-pbc/axiom-builder';

// One rule may embed both branches it can reach; the commands wrote them.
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

// The gaps a compile's own vectors leave, each with the exact case or assertion that closes it.
for (const repair of declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema)) {
  console.log(repair.gap.path, repair.repair);
}

// A gate verdict assertion earns `not_causal`; this names the `expect.rules` assertion instead.
for (const repair of notCausalRepairs(verification, compiled.schema)) {
  console.log(repair.repair, repair.assertions);
}
```

`compiled.declaredEvidence` names the branches a draft's embedded vectors leave — one entry per
rule, with `path` naming the member to repair — and it is never a readiness verdict. Only
`verifyPublishReadiness` (or `axiom-cli test`, which writes the same verdict) states `ready`, from the
evidence it executed. `declaredEvidenceRepairs` states the exact case for each gap; for a gate it
names the `expect.rules` assertion, because `expect.gates` reports the gate's verdict rather than one
rule's branch, and a `gateItems` assertion proves one item rather than the gate's own firing table.

## Palette

`FIELD_PALETTE` is a view of the compiler's control matrix, not a second list: one row per
`(primitive, control)` pair the matrix pairs, plus the container and scalar-array rows it derives.
Every row states `needs` (`options`, `moneyDomain`, `rowKey`, `members`) — the members the matching
`addField` or `addRecordArray` must also carry — so a UI builds a complete command from the row
instead of discovering the missing member from a refusal.

## Cards

`fieldCards(document, context)` projects each declaration, its diagnostics and its missing
translations into plain data a UI renders; `unattachedDiagnostics` is the remainder that names no
card. Both read one walk of the declarations — each declaration's own message keys, not a re-walk
of every container's subtree — and one pass over the diagnostics and the gaps, `O(F + D + G)`,
rather than re-walking the declaration tree per card and diagnostic. A diagnostic
reaches the card of the declaration it names: a rule's expression error lands on the card of the
field the rule targets, a message's locale gap on the card of the field whose label it is, and a
nested layout node's diagnostic on the card of the field that node places.

## Layout for an editor

`layoutIndex(document)` is the document's layout as an editor addresses it: one walk of the
compiler's own `readLayout`, not a second parser. It answers the questions a layout UI asks without
a cast into wire JSON:

- `root` and `nodes` — the tree and the same nodes in depth-first declaration order;
- `groups` — every node that lays its children out in columns;
- `placements` — every `field` leaf with its placement path and column facts;
- `wizard` — the one wizard the grammar admits at the top level, or `undefined`;
- `nodeAt(path)` and `placementOf(fieldId)` — exact lookups; a path that names no node, or a field
  the layout does not place, answers `undefined`.

Each `IndexedLayoutNode` carries `kind`, the child-index `path` every layout command takes
(`addLayoutNode`'s `parent`, `editLayoutNode`/`removeLayoutNode`'s `target`, `setGroupColumns`'
`group`), its `parent`, `index` and `depth`, and the column facts `columns`, `parentColumns` and
`colSpan`. Presentation members — `sectionId`, `stepId`, `gateId`, `fieldId`, title/description/text
keys, a callout's `tone`, `hideWhenEmpty`, `summaryFields` and `readouts` — are typed members here.
A spelling the grammar does not admit is reported as `kind: 'unknown'` rather than dropped, because
a draft still occupies the path the author has to repair; expression slots (`visibleWhen`, `params`,
a readout's `value`) stay `unknown`, since the document type does not narrow authored source text or
a loaded draft's compiled form either.

```ts
import { layoutIndex } from '@azx-pbc/axiom-builder';

const index = layoutIndex(store.getState().document);
index.placementOf('f_note'); // { path, fieldId, colSpan, parentColumns, node } or undefined
index.nodeAt([0, 0])?.kind; // 'group' for a group at that child-index path
index.wizard?.path; // the one wizard's path, or undefined
```

## Visual rules

`projectRule(rule, documentIndex(document))` states one rule's expression as the editor shows it:
either the visual form, or the source the author stored — unchanged, byte for byte. The visual
vocabulary is closed and is the AST's own shape, so an edit cannot change what a rule means:

- a comparison (`==`, `!=`, `<`, `<=`, `>`, `>=`) over declared fields, row members (`$it.member`, on
  an item-scoped rule only) and declared context roots, including `context.record_date`;
- a list membership (`in`), the text matches `contains`/`starts_with`/`ends_with`/`ascii_match`, the
  presence checks `empty`/`present`/`absent`, the format checks `is_email`/`is_phone`/`is_url`, and
  the two `is_unique` arities;
- a count (`len(path)` against a whole number) and a signed date window (`days_between` or
  `months_between`, with the operand order the author wrote);
- `has_cap("…")`, shown as a capability flag;
- `and`, `or` and unary `not`, kept in the nesting and order the author wrote.

Nothing is normalised. `not (not (x))` stays two negations, `(a or b) and c` keeps its shape, and a
validate rule is shown as what makes it valid ("Valid when …") — the projection never injects a
negation, so no sentence becomes a silent `not(...)`.

Everything else — arithmetic, aggregates, comprehensions, a coalesce, a conditional, a
`defaultCompute` writer, or source that does not parse yet — opens as source. `emitVisual` turns a
visual form back into the tree it was read from, and `visualSource` spells that tree with the
compiler's printer: the builder holds no grammar and no second emitter, so switching a rule to
source hands the author canonical Expr v1 rather than another writer's text. `representVisual`
states the other direction — whether a form may be stored for this draft at this rule's scope, by
projecting its emission back and comparing the trees. A value a caller builds past the type — an
`undefined` member, a prototype, a negative zero — is refused as `non_canonical` rather than thrown:
the comparison is over canonical JSON, and the refusal is part of the public contract.

## Field impact

`referencesOf(document, fieldId)` answers "what happens if this field is deleted?" before the draft
compiles. It walks every rule's expression slots — the expression, its message `params`, a screen's
`referWhen` and reasons (only a screen's: the runtime folds no other kind's), a gate's activation
condition and items, and a layout node's `visibleWhen`, `params` and readout values — through the
same `parseExpr` and the runtime's `collectReadRefs` the compiled artifact's own dependency report
uses. `dependencyReads` is that half.

`references` is the other half: the members that name the field without holding an expression — a
rule's `fieldId`, `fieldIds`, `targetFieldId`, `overrideFieldId` and test-case values, redactions,
session writes and access rules; a layout node that places or lists it; a `signature_capture`
field's `covers`; an `optionSource` that keys on it; and a natural `rowKey.fieldId`. `messageKeys`
is the keys the declaration itself names; before deleting one, reconcile it with any other
declaration or layout node that shares it. A slot whose value does not parse — or is not text at
all, which a hand-edited file can hold — is named in `unparseable` instead of counting as no
reference: while that list is non-empty no field is proven unreferenced.

The rule-sourced half is exactly the compiled report's `ruleReads`: for a document that compiles,
`dependencyReads` entries whose `source` is `'rule'` equal `ruleReads` for that rule, same field set
and same row-scoped flags, because both walk the runtime's one `collectReadRefs`. The equality stops
there. `inspectDeps` maps every read to a bare `fieldId` and drops `rowScoped`, so it cannot state
row scope at all, and it has no layout reads: `dependencyReads` reports those additionally, and a
caller comparing the two must keep them out of the rule-sourced set.

One pass answers every field: the slot parses and read walks are held against the document's
identity, so asking about all 500 fields of a large draft parses each expression once rather than
once per field.

## Preview

`compilePreview(document, options?)` returns a handle over a live form, not a build. A draft with
missing translations cannot pass the strict compile a release runs, so the preview compiles a
multi-locale fallback copy in a closure scope that no member of the handle reaches: borrowed text
stays filed under its authored source locale (so ICU plural rules are judged against the language
the author wrote), unwritten slots hold an internal placeholder inside closure scope, and a draft
whose every entry already declares the requested locale takes the single-locale fast path with
`locales: [locale]`. The handle states:

- `ok` / `previewOnly`, so a caller can tell a preview from a compile result;
- `sourceHash`, a SHA-256 of the draft the preview was built from — deliberately not a report hash;
- `state`, a `PreviewFormState`: the runtime's derived form state with its report narrowed to
  `PreviewReportFacts` (the report body without `behaviorHash`);
- `translationGaps`, the outstanding texts, from the compiler's own completeness walk;
- `evaluatePreview(input, env?)`, which evaluates another record against the same artifact and
  answers the same `PreviewFormState`;
- `createPreviewEngine(config?)`, a live session whose every report-bearing member — `report()`,
  `getFormState()`, `preview()` and `propose()` proposals, and an `explainField()` explanation — is narrowed to the
  digest-free body. Its writes follow the access overlay the session's `input` supplies; with none,
  the runtime's fail-closed `read_only` default applies and a write is refused, exactly as it is in
  a host's own session.

The store supplies the only reusable artifact. A committed dispatch whose candidate reaches the
compile stage compiles it once, and the artifact is kept against the committed document together
with the source text the compile read;
the preview of that state reuses it when the draft serialises identically to the preview copy (as
on the single-locale fast path when every entry already declares the requested locale). So a
keystroke and the preview of its result cost one compile, not two, and the reuse
is still exact: a document mutated after the gate read it, a different locale, or a draft the strict
compile refused falls back to a compile. A caller cannot supply an artifact of its own: a stated
source hash and locale do not prove which document produced a schema, so an unproven artifact is
never evaluated as the draft's preview.

No member returns the compiled schema or the artifact, and the preview states neither digest: a
hashed report reads as a claim about what would ship, and a preview is not what ships. Locale
selection is the runtime's one selector, `resolveSchemaLocale`: an exact declared tag, then a
declared prefix, then the default — never a sibling region. A strict request for a tag the document
does not carry refuses with `MESSAGE_LOCALE` instead of showing another language's text.

## Environment

- Targets: browsers, Node `>=24` and any ECMAScript 2023 host. No Node built-in, DOM global, `Intl`,
  clock or random source is referenced: `pnpm lint` enforces that with the same override the runtime
  and the compiler use, and the packed tarball carries no such reference in its declarations or its
  emitted code.
- Complexity: one compile per committed dispatch (the price of live diagnostics), and no second
  compile for the preview of the state that dispatch produced when the draft serialises identically
  to its preview copy (the single-locale fast path). Undo and redo are cursor moves over retained
  states: O(1) each, with at most `HISTORY_LIMIT + 1` states retained.
- Memory: history holds structurally shared documents, so an edit retains only the declarations it
  rebuilt along the path it touched. `HISTORY_LIMIT` is 200 undo steps.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [Admin Studio integration guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/admin-studio.md) — embedding `@azx-pbc/axiom-builder` and `@azx-pbc/axiom-form-builder` in an authoring UI.
- [`@azx-pbc/axiom-form-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/form-builder/README.md) — controlled React 19 rule-builder, rule-list, condition, validation, and message-editor components over this store.
- [`@azx-pbc/axiom-runtime`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/runtime/README.md) — the artifact evaluator and session engine.
- [`@azx-pbc/axiom-compiler`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/compiler/README.md) — the strict schema and dataset compiler and `axiom-cli`.
- [ADR 0003: Headless builder package](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/adr/0003-axiom-builder-package.md) — why the authoring store is headless and why previews are opaque.
