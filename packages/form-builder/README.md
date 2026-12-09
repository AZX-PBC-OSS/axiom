# @azx-pbc/axiom-form-builder

Controlled React 19 authoring components for Axiom. This package is the UI companion to [`@azx-pbc/axiom-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/builder/README.md): it ships the rule builder, rule list, message editor, condition editor, validation editor, and field reference picker, along with the `InspectorChange` vocabulary for wiring up your own property inspector.

It intentionally omits an editor shell. Your app brings its own field palette, drag-and-drop canvas, inspector sidebar, icon set, and design system, wired to `@azx-pbc/axiom-builder`'s store. See the reference studio shell in [`examples/studio/src/editor`](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/studio/src/editor) for a complete working example.

Every component is **controlled**. Each reads the document or descriptors you pass in and fires callbacks when the user makes a change. None of the components create a store, save drafts, call the publish gate, or keep an internal copy of the document.

React `^19` is a peer dependency. Tooling requires Node `>=24`, and the components run anywhere React 19 and a DOM are available.

## Install

```sh
pnpm add @azx-pbc/axiom-form-builder react@^19
```

This installs three lockstep workspace packages alongside it: `@azx-pbc/axiom-builder` (the authoring store and projection model), `@azx-pbc/axiom-compiler` (expression parsing and printing), and `@azx-pbc/axiom-runtime` (expression evaluation).

The package publishes three entry points: `.` (components and helpers), `./styles.css` (CSS design tokens and component rules), and `./rules.css` (component rules only, without the unlayered `:root { --ax-* }` token declarations). Import `styles.css` once near your application root, or import `rules.css` when your host already owns the `--ax-*` tokens:

```ts
import '@azx-pbc/axiom-form-builder/styles.css';
// or, when your host defines its own --ax-* design tokens:
import '@azx-pbc/axiom-form-builder/rules.css';
```

`sideEffects` is set to `["*.css"]`, so all JavaScript modules are tree-shakeable while bundlers preserve the stylesheet. You can replace `styles.css` or override its CSS variables in place; the `.ax-*` and `.axb-*` class hooks and state attributes remain stable.

The published `styles.css` is one cascade built in a fixed order: `@azx-pbc/axiom-web`'s `tokens.css` (the `--ax-*` design-token contract) first, then the authoring rules (`rules.css`). Import order is therefore already correct when you import the single door, and importing `@azx-pbc/axiom-web/tokens.css` earlier in your app cannot fork the token contract: both doors inline the same file. Override a `--ax-*` token in your own CSS after the import, or restate it programmatically through `ThemeScope` / `applyTheme`; every corner and focus ring in the authoring surfaces reads a token (`--ax-radius-*`, `--ax-focus-ring-width`, `--ax-focus-ring-offset`), so a host's radii and focus geometry follow without touching this sheet.

## What it exports

| Export              | What it does                                                                                 | What it emits                         |
| ------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------- |
| `RuleBuilder`       | When/then rule editor with sentence templates, field pickers, and live expression output.    | A complete `EmittedRule` on commit.   |
| `RuleList`          | Displays every declared rule as a readable sentence, its expression, and its current status. | Edit and remove callbacks by rule id. |
| `RuleMessageEditor` | Edits one rule's message text across every declared locale.                                  | The updated message catalogue rows.   |
| `ConditionEditor`   | Builds nested `and`, `or`, and `not` conditions over fields and datasets.                    | The updated condition draft.          |
| `ValidationEditor`  | Edits one validation rule: operator, operands, severity, and localized messages.             | A `ValidationDraft`.                  |
| `ReferencePicker`   | Searchable field list for inserting `$F1`-style field tokens into expressions.               | The selected field reference.         |

Alongside the components, the package exports helper functions and types so you do not have to rebuild mapping logic:

- **Rule templates and defaults**: `RULE_TEMPLATES`, `ruleTemplateMessageRequirement`, `ruleTemplateNeedsMessage`, `defaultRuleTemplateDraft`, `defaultConditionDraft`, `conditionExpression`, `defaultValidationDraft`, `defaultOperatorFor`, `validationExpression`, `withValidationField`, `withValidationOperator`, and `RuleSeverity`. `ruleTemplateMessageRequirement(template)` answers `'required'`, `'optional'`, or `'none'` for a template id, so a host can decide whether its own message slot applies before rendering; `ruleTemplateNeedsMessage` remains as `ruleTemplateMessageRequirement(template) === 'required'`. Validation templates (`check`, `no-duplicate`, `choose-from-table`) expose optional `severity` (`'block' | 'warn' | 'info'`, defaulting to `'block'`), and `calculate-formula` exposes an optional companion `overrideFieldId` that emits `defaultCompute` when set.
- **List and message projections**: `ruleSentence`, `RuleSentenceLabels`, `DEFAULT_RULE_SENTENCE_LABELS`, `messageRows`, `missingMessageLocales`, `copyMessageFromDefault`, `renameMessageKey`.
- **Decision-table descriptors**: `RuleTable` and `RuleTableColumn`.
- **Expression reference tokens**: `referenceIndex`, `referenceTokenOf`, `resolveReferenceField`, `resolveReferenceToken`, `insertReferenceAtCaret`, `insertTokenAtCaret`, `resolveTokensInSource`.
- **Store bridge helpers**: `ruleContextOf`, `readableRulesOf`, `commandsForRule`, `commandsForInspectorChange`, `freshRuleId`, and `capabilityRuleId`, with types `RuleContextOptions`, `RuleCommandOptions`, `InspectorOutcome`, `InspectorCommandOptions`, `GeneratedDeclarationMessages`, and `InspectorCommandNotes`. These connect `@azx-pbc/axiom-builder` directly to the UI components and accept optional localization overrides for generated messages and notes.
- **Props and label catalogues**: `*Props` and `*Labels` types for every component (`RuleBuilderProps`, `RuleBuilderLabels`, `RuleListProps`, `RuleListLabels`, `RuleMessageEditorProps`, `RuleMessageLabels`, `ConditionEditorProps`, `ConditionEditorLabels`, `ValidationEditorProps`, `ValidationEditorLabels`, `ReferencePickerProps`, `ReferencePickerLabels`, and `RuleSentenceLabels`), plus draft types (`ConditionDraft`, `MessageCatalogue`, `RuleMessageRequirement`, `RuleProblem`, `RuleTemplateDefinition`). Every `labels` prop is a `Partial`, so a host spreads the matching default catalogue (`DEFAULT_RULE_BUILDER_LABELS`, `DEFAULT_RULE_LIST_LABELS`, `DEFAULT_RULE_MESSAGE_LABELS`, `DEFAULT_CONDITION_EDITOR_LABELS`, `DEFAULT_VALIDATION_EDITOR_LABELS`, `DEFAULT_REFERENCE_PICKER_LABELS`, `DEFAULT_RULE_SENTENCE_LABELS`) and overrides only the keys it translates. Pass `referencePickerLabels` to `RuleBuilder`, `ConditionEditor`, or `ValidationEditor` to localize nested `ReferencePicker` instances completely.
- **Inspector change vocabulary**: `InspectorChange`, along with `PaletteValidationDraft`, `PaletteValidationOperator`, `PaletteColumnDraft`, and `PaletteColumnType`.

All of these helpers project directly from `@azx-pbc/axiom-builder`'s model. Read [`docs/integration/admin-studio.md`](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/admin-studio.md) for the full store, command contract, and publish gate workflow.

## Connecting to `AuthoringStore`

Your app provides the shell, projects the `AuthoringDocument` with `ruleContextOf` and `readableRulesOf`, and dispatches commands produced by `commandsForRule` and `commandsForInspectorChange(...).commands`:

```tsx
import { useState, useSyncExternalStore } from 'react';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';
import {
  RuleBuilder,
  RuleList,
  commandsForInspectorChange,
  commandsForRule,
  defaultRuleTemplateDraft,
  freshRuleId,
  readableRulesOf,
  ruleContextOf,
} from '@azx-pbc/axiom-form-builder';
import type {
  EmittedRule,
  InspectorChange,
  InspectorCommandOptions,
  ReferencePickerLabels,
  RuleBuilderLabels,
  RuleListLabels,
  RuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';

export function RulesPane(props: {
  readonly store: AuthoringStore;
  readonly locale: string;
  readonly labels?: Partial<RuleBuilderLabels>;
  readonly listLabels?: Partial<RuleListLabels>;
  readonly referencePickerLabels?: Partial<ReferencePickerLabels>;
  readonly inspectorOptions?: InspectorCommandOptions;
}) {
  const { document } = useSyncExternalStore(
    props.store.subscribe,
    props.store.getState,
    props.store.getState,
  );
  const context = ruleContextOf(document, props.locale);
  const rules = readableRulesOf(document);
  const [draft, setDraft] = useState<RuleTemplateDraft>(() =>
    defaultRuleTemplateDraft('check', context),
  );

  const handleCommit = (rule: EmittedRule): void => {
    const withId: EmittedRule = {
      ...rule,
      ruleId: rule.ruleId ?? freshRuleId(document, `r_${rule.kind}`),
    };
    const dispatched = props.store.dispatchAll(commandsForRule(withId, 'Value failed validation.'));
    if (dispatched.ok) {
      setDraft(defaultRuleTemplateDraft('check', context));
    }
  };

  const handleInspectorChange = (change: InspectorChange): string | undefined => {
    const outcome = commandsForInspectorChange(
      document,
      change,
      props.locale,
      props.inspectorOptions,
    );
    const dispatched = props.store.dispatchAll(outcome.commands);
    return dispatched.ok ? outcome.note : dispatched.refusal.detail;
  };

  return (
    <>
      <RuleList
        rules={rules}
        context={context}
        labels={props.listLabels}
        onRemove={(ruleId) => props.store.dispatch({ kind: 'removeRule', ruleId })}
      />
      <RuleBuilder
        value={draft}
        context={context}
        labels={props.labels}
        referencePickerLabels={props.referencePickerLabels}
        onChange={setDraft}
        onCommit={handleCommit}
      />
      <button
        type="button"
        onClick={() =>
          handleInspectorChange({
            kind: 'required',
            fieldId: 'f_amount',
            required: true,
            messageKey: 'f_amount.required',
          })
        }
      >
        Mark amount required
      </button>
    </>
  );
}
```

Rule editors emit `EmittedRule`, and inspector panes emit `InspectorChange`. `commandsForRule` returns an `AuthoringCommand` list, and `commandsForInspectorChange` returns an `InspectorOutcome` (`{ commands, note? }`) whose `.commands` list you pass to `store.dispatchAll(...)` (`commandsForRule(...)` and `commandsForInspectorChange(...).commands`), so multi-command edits (such as writing a field bound and its generated message together) commit and undo atomically in one step. `capabilityRuleId` generates collision-free ids for section-level capability gates. When a change has no store command (such as replacing table columns after creation), `outcome.note` explains why and can be localized through `InspectorCommandOptions`.

## Host-owned rule messages

Some hosts store a rule's human-facing message text in their own state or catalogue rather than as a message key. Pass `messageValue` and `onMessageChange` together (the pair is all-or-nothing) and `RuleBuilder` renders one unified Message input whenever the selected template can carry a message, per `ruleTemplateMessageRequirement`:

- `required` templates (`check`, `no-duplicate`, `block-submission`, `choose-from-table`): the input is marked required and the Add action stays blocked until the trimmed text is non-empty.
- `optional` templates (`require`, `show-hide`): the input renders but never blocks.
- `none` templates (`calculate-*`): no message input renders.

On commit the human text stays in your `messageValue`. When its trimmed value is non-empty and the template carries a message, the emitted rule carries the placeholder key `host.message`, which says a sentence exists without pretending it is a catalogue key. `commandsForRule` drops that placeholder and lets the store file your literal text under the key it mints (`rule.<ruleId>`, and `gate.<ruleId>.<itemId>` for a gate's items), so the placeholder never reaches a document; a host that builds `addRule` itself must strip it the same way. Empty optional messages and templates whose requirement is `none` omit `messageKey`. Localize the field through `RuleBuilderLabels` (`message`, `messagePlaceholder`, `messageHelp`, `messageRequiredError`, `messagePreview`, `noMessageYet`).

Without the pair, `RuleBuilder` renders the standalone Message name field instead, for a template whose `ruleTemplateMessageRequirement` is `required`. The name the author types is the message key the emitted rule carries, and it is the slot `RuleMessageEditor` fills: pass the emitted rule to `commandsForRule(rule, '')` and the store declares that key with no text, so the editor's text writes land under the key the author named rather than under `rule.<ruleId>`. Switching to a template that shows no key field (`require`, `show-hide`, `calculate-*`) drops the key, so a rule never persists a message slot no field could show.

## What your app owns

Axiom provides the editing components; your application owns the surrounding studio:

- **Editor shell**: The field palette, canvas, inspector sidebar, keyboard shortcuts, and design system. See `examples/studio/src/editor` for a complete reference layout (200px palette, 40px-row canvas, and 340px inspector) wired to builder commands.
- **Draft storage**: Loading, saving, autosaving, and storing draft revision history around `createAuthoringStore` from `@azx-pbc/axiom-builder`.
- **Publishing**: Compiling, running scenario suites, diffing revisions, and uploading artifacts using `compile`, `verifyPublishReadiness`, and `diffAgainstPublished`. This package includes no network code or publish button.
- **Authentication and authorization**: Guarding editor routes, recording who made each edit, and restricting which roles can modify specific fields.
- **Locale selection**: Choosing the UI language passed via props and connecting external translation tools. The components never read `Intl`, browser settings, or user profiles.
- **Styling**: Importing `styles.css`, overriding its CSS variables, or writing your own rules against the `.ax-*` and `.axb-*` classes.

## Reading document data back

These components build directly on `@azx-pbc/axiom-builder`'s read helpers: `layoutIndex` feeds field descriptors, `projectRule` powers the rule editor, and `fieldCards` and `translationGaps` feed your canvas and translation panels.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [Admin Studio integration guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/admin-studio.md)
- [`@azx-pbc/axiom-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/builder/README.md): headless authoring store and command contract
- [Reference Admin Studio](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/studio): complete studio shell built on `@azx-pbc/axiom-builder` and `@azx-pbc/axiom-form-builder`
