# @azx-pbc/axiom-form-builder

The authoring **surfaces** for Axiom, as a package you mount in your own React 19 application. It is
the interface half of the pair whose store half is [`@azx-pbc/axiom-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/builder/README.md):
the rule builder, the rule list, the message editor, the condition and validation editors, and the
reference picker an expression inserts a field token from — plus the vocabulary a host's own
selected-row pane speaks.

It is not a full editor shell. A field tray, drag-and-drop canvas, and selected-row rail belong to
your application's design system, so this package ships no icon set, UI primitive library, or shell
chrome. Your host components render over `@azx-pbc/axiom-builder`'s store; see the reference shell
in [`examples/studio/src/editor`](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/studio/src/editor)
for a complete example.

The components are **controlled**. Each one reads the document (or the descriptors) it is handed
and reports what the author asked for; none of them creates a store, persists a draft, calls the
publish gate, or keeps a second copy of the document.

React `^19` is a peer dependency. The manifest states Node `>=24` for the build tools; the modules
themselves run wherever React 19 and a DOM do.

## Install

```sh
pnpm add @azx-pbc/axiom-form-builder react@^19
```

Three workspace siblings come with it: `@azx-pbc/axiom-builder` is the store the surfaces
dispatch to and the model their descriptors are projected from, `@azx-pbc/axiom-compiler` is the
expression parser and printer the rule editors read a source with, and `@azx-pbc/axiom-runtime`
supplies the expression evaluation those editors use. They install as one version.

The package publishes two doors: `.` (the surfaces and the vocabulary) and `./styles.css` (the
token contract and the surfaces' rules, one file). Import the stylesheet once, near your
application root:

```ts
import '@azx-pbc/axiom-form-builder/styles.css';
```

`sideEffects` is `["*.css"]`: every JavaScript module here is free of import-time work, and the
stylesheet is the one file a bundler must keep. The theme is a token contract — an adopter may
replace the file or override a token in place, and the `.ax-*` and `.axb-*` class hooks and state
attributes the surfaces render stay the same.

## What it exports

| Export              | What it is                                                                                               | What it emits                         |
| ------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `RuleBuilder`       | The when/then editor: a sentence template, the questions it reads, and the expression it builds.         | A complete `EmittedRule` on commit.   |
| `RuleList`          | Every declared rule as one sentence, its own expression and its latest status.                           | Edit and remove callbacks by rule id. |
| `RuleMessageEditor` | One rule message per declared locale.                                                                    | The next catalogue rows.              |
| `ConditionEditor`   | One condition, composed with `and`, `or` and `not`, as a sentence over the document's fields and tables. | The next condition draft.             |
| `ValidationEditor`  | One validation: operator, operands, severity and a message per locale.                                   | A `ValidationDraft`.                  |
| `ReferencePicker`   | The searchable field list an expression inserts a `$F1`-style token from.                                | The chosen field reference.           |

Beside the components the door carries the vocabulary a host would otherwise re-derive:

- **The rule catalogue**: `RULE_TEMPLATES`, `ruleTemplateNeedsMessage`, `defaultRuleTemplateDraft`,
  `defaultValidationDraft`, `defaultOperatorFor`, `validationExpression`, `withValidationField`,
  `withValidationOperator`.
- **The projections a list and a message pane render**: `ruleSentence`,
  `RuleSentenceLabels`/`DEFAULT_RULE_SENTENCE_LABELS`, `messageRows`, `missingMessageLocales`,
  `copyMessageFromDefault`, `renameMessageKey`.
- **The tables a decision-table template reads**: `RuleTable` and `RuleTableColumn`.
- **The reference tokens an expression stores**: `referenceIndex`, `referenceTokenOf`,
  `resolveReferenceField`, `resolveReferenceToken`, `insertReferenceAtCaret`,
  `insertTokenAtCaret`, `resolveTokensInSource`.
- **The document-bridge helpers**: `ruleContextOf`, `readableRulesOf`, `commandsForRule`,
  `commandsForInspectorChange`, `freshRuleId`, and `capabilityRuleId`, with their option and
  outcome types (`RuleContextOptions`, `RuleCommandOptions`, `InspectorOutcome`,
  `InspectorCommandOptions`, `GeneratedDeclarationMessages`, `InspectorCommandNotes`). They
  connect an `@azx-pbc/axiom-builder` store to the controlled surfaces without duplicating mapping
  code in each host, and accept optional localisation overrides for generated declaration messages
  and refusal notes.
- **Controlled props and label catalogues**: every surface exports its `*Props` and `*Labels`
  types (`RuleBuilderProps`, `RuleBuilderLabels`, `RuleListProps`, `RuleListLabels`,
  `RuleMessageEditorProps`, `RuleMessageLabels`, `ConditionEditorProps`, `ConditionEditorLabels`,
  `ValidationEditorProps`, `ValidationEditorLabels`, `ReferencePickerProps`,
  `ReferencePickerLabels`, and `RuleSentenceLabels`), along with supporting draft types
  (`ConditionDraft`, `MessageCatalogue`, `RuleProblem`, `RuleTemplateDefinition`). Pass
  `referencePickerLabels` on `RuleBuilder`, `ConditionEditor`, or `ValidationEditor` to localise
  every nested `ReferencePicker` without English fallback text.
- **The selected-row vocabulary**: `InspectorChange`, along with the draft types its arms carry:
  `PaletteValidationDraft`, `PaletteValidationOperator`, `PaletteColumnDraft`, and
  `PaletteColumnType`.

Every one of them is a projection of the builder's own model rather than a second model. See
[`docs/integration/admin-studio.md`](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/admin-studio.md) for the store, the
command contract and the publish gate these components call into.

## Connecting to `AuthoringStore`

A host supplies the tray, the canvas and the rail, projects its `AuthoringDocument` through
`ruleContextOf` and `readableRulesOf`, and dispatches commands returned by `commandsForRule` and
`commandsForInspectorChange`:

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
    for (const command of commandsForRule(withId, 'Value failed validation.')) {
      props.store.dispatch(command);
    }
    setDraft(defaultRuleTemplateDraft('check', context));
  };

  const handleInspectorChange = (change: InspectorChange): string | undefined => {
    const outcome = commandsForInspectorChange(
      document,
      change,
      props.locale,
      props.inspectorOptions,
    );
    for (const command of outcome.commands) {
      props.store.dispatch(command);
    }
    return outcome.note;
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

Two vocabularies leave the surfaces, and both are named. A rule editor hands back a complete
`EmittedRule`; a selected-row pane hands back an `InspectorChange`. `commandsForRule` and
`commandsForInspectorChange` map both vocabularies to `AuthoringCommand` sequences using the
store's own contract, and `capabilityRuleId` derives collision-free rule identifiers for
section-level capability gates. When a host needs custom policy or a change has no store command
(such as replacing table columns after creation), `outcome.note` explains why and can be
localised through `InspectorCommandOptions`.

## What the host owns

Axiom draws the surfaces; your application owns everything an editor is embedded in.

- **The shell.** The tray, the canvas and the rail, their keyboard models and their design system.
  `examples/studio/src/editor` is a complete reference: a 200px tray, a 40px-row canvas and a
  340px rail, with every row action expressed as a builder command.
- **Storage and the draft.** Where the document comes from, how it is saved and who may open it.
  `createAuthoringStore` from `@azx-pbc/axiom-builder` is the store these surfaces dispatch to;
  persistence, autosave and revision history are the host's.
- **Publish transport.** Compiling, verifying scenario suites, diffing against the published
  revision and uploading are `compile`, `verifyPublishReadiness` and `diffAgainstPublished` in the
  builder and compiler packages. This package has no network code and no publish button.
- **Authentication and authorisation.** The surfaces render for whoever mounts them. The actor and
  clock a dispatch records, the fields a role may change, and the route that guards the page are
  yours.
- **Locale selection.** The editor's language is a prop; `document.locales` is what the document
  declares. Which one a person sees, and whether a translation service is called, is the host's
  decision — the surfaces never read `Intl`, a browser setting or a user profile.
- **Theme.** Import `styles.css`, replace it, or override the tokens. The class hooks and state
  attributes are the contract.

## Reading the document back

The surfaces are views over `@azx-pbc/axiom-builder`'s readers rather than a second model:
`layoutIndex` is what a rule's field descriptors are projected from, `projectRule` is what a rule
editor shows, and `fieldCards`/`translationGaps` are what a host's own canvas and translation panes
read.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [Admin Studio integration guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/admin-studio.md)
- [`@azx-pbc/axiom-builder`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/builder/README.md) — headless authoring store and command contract
- [Reference Admin Studio](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/studio) — full example shell over `@azx-pbc/axiom-builder` and `@azx-pbc/axiom-form-builder`
