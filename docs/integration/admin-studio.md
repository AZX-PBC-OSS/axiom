# Embedding an Admin Studio

Axiom ships the authoring store and, beside it, the authoring UI. `@azx-pbc/axiom-builder` is
headless: it holds the document an author is editing, applies their edits as commands, refuses what
the compiler refuses, and previews the draft. What a host paints around it — fixtures, a preview
pane, settings, a publish button — is the host's, and this guide is the shape the reference
application [`examples/studio`](../../examples/studio) uses.

The parts every host would otherwise rebuild are published:
[`@azx-pbc/axiom-form-builder`](../../packages/form-builder/README.md) ships the rule builder, the
rule list, the condition and validation editors and the reference picker as React components, plus
the `InspectorChange` vocabulary a host's own selected-row pane speaks. The tray, the canvas and the
rail are **not** in the package: they are the host's components over the builder's store, and
[`examples/studio/src/editor`](../../examples/studio/src/editor) is the reference shell. Read this
guide for the store and the command contract those components call into; read that package's README
when you want the surfaces rather than the store.

Read it in this order: the store and its React bridge, the edits, the two preview doors, the rule
editor, translations, scenario suites, and the publish gate.

The store authors the whole lifecycle, not only creation. A rule can be edited after it is added
(`editRule`) and removed (`removeRule`); a field can be retired so it leaves the form and keeps its
declaration and recorded values (`deprecateField`), removed while it is still unreferenced
(`removeField`), or given a new value domain (`setFieldPrimitive`); and the edition a behaviour
change publishes under advances with `setSchemaVersion`. Every compiled entry takes the pinned
tables it needs, and every dispatch can carry the actor and clock reading the host attributes it to.

## Install

```sh
pnpm add @azx-pbc/axiom-builder @azx-pbc/axiom-compiler @azx-pbc/axiom-runtime
pnpm add @azx-pbc/axiom-react react@^19                # if the host mounts a live React form preview
pnpm add @azx-pbc/axiom-form-builder react@^19         # optional: shipped rule builder and inspector UI
```

`@azx-pbc/axiom-builder` is the headless authoring store and carries the compiler and runtime as its
dependencies. `@azx-pbc/axiom-react` provides the form runtime bindings for a live preview pane; an
authoring server that only stores drafts does not need it. If you use the shipped rule-editor UI
from `@azx-pbc/axiom-form-builder`, also import its optional stylesheet
`@azx-pbc/axiom-form-builder/styles.css`.

## 1. The store, and its whole React bridge

`createAuthoringStore` takes the document the host holds and answers a session. Its `getState` and
`subscribe` pair is the `useSyncExternalStore` contract, and the state object is returned by
identity, so the bridge below is all a React host needs: no copy of the document in component
state, no synchronisation effect, no second source of truth.

```typescript
import { createAuthoringStore } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { useState, useSyncExternalStore } from 'react';

export function useDraft(document: AuthoringDocument) {
  const [store] = useState(() => createAuthoringStore(document));
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return { store, state };
}
```

A draft from outside the process — a stored document, another service's value — comes through
`readDocument` first. It takes the untrusted value and answers a tagged read, so every later entry
receives a document of the declared type without a cast.

A commercial host usually opens the store with the revision it has published, so a published
field's declaration is immutable in the editor and `deprecateField` is the only change it admits.
A published rule is different: its id is permanent and it cannot be removed, but `editRule` may
change what it decides, because that behaviour change is what a new edition exists to carry and the
publish diff refuses it at the old edition. The published revision is a compiled artifact; the draft
is the document an author edits.

## 2. Editing is a command, and a refusal changes nothing

Every edit is one `dispatch` of a command from the closed union. A dispatch either commits exactly
one undo step or refuses and leaves the document and the history untouched by identity. That is the
property a UI depends on: a refused edit cannot leave half a change behind, and an author can always
undo what the store accepted.

```typescript
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

export function addNote(store: AuthoringStore): void {
  const added = store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  });
  if (!added.ok) {
    console.error(added.refusal.code, added.refusal.path, added.refusal.detail);
    return;
  }
  // A later edit states only what it changes.
  store.dispatch({ kind: 'editField', fieldId: 'f_note', field: { control: 'textarea' } });
  // An empty group lays out the columns the next fields are added into.
  store.dispatch({ kind: 'addLayoutNode', node: { kind: 'group', columns: 2, children: [] } });
}
```

A command that would move a value's domain is a declaration decision rather than a metadata edit,
and `setFieldPrimitive` is the one command that makes it: it states the whole new domain and keeps
the field's id, label, help text, annotations and layout placement. It is refused on a published
field — a device reads the old domain — and on a container, whose members are its declaration.
`addField` writes the label into the document's default locale, which is why adding a field in a
four-locale document creates translation work rather than an untranslated label nobody notices.

The union covers the document the compiler admits, member for member: a gate's `items`, `hard` and
`activeWhen`; a screen's `reasons` and `referWhen`; a `defaultCompute` writer's `overrideFieldId`; a
dataset pin; a context root; a `signature_ref`'s `covers`; and a rule's embedded `testCases`.
`editRule` writes those members after `addRule`, keeping the rule's id, kind and scope, and
`removeRule` removes the rule with its own texts. A field may also be declared without a placement
and placed later, which is the draft state an author who is still designing the layout needs.

The lifecycle commands are the ones an administrator reaches for after the first draft:

```typescript
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

export function correctTheIntake(store: AuthoringStore): void {
  // One gate item changes its condition; every other member is left as it is.
  store.dispatch({
    kind: 'editRule',
    ruleId: 'r_gate',
    rule: {
      severity: 'warn',
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_note',
            message: 'A note of more than five characters is required',
            expression: { mode: 'advanced', source: 'len(f_note) > 5' },
          },
        ],
      },
    },
  });
  // A rule the host has not published can be removed with the texts it owned.
  store.dispatch({ kind: 'removeRule', ruleId: 'r_old' });
  // Retirement keeps the declaration and its recorded values; the form stops presenting it.
  store.dispatch({ kind: 'deprecateField', fieldId: 'f_legacy' });
  // Removal is offered only while nothing else names the field: no rule read, no rule target, no
  // signature coverage and no other field's option source or row key. Layout leaves are stripped.
  store.dispatch({ kind: 'removeField', fieldId: 'f_typo' });
  // Retyping keeps the id, so the layout leaf and every rule that names the field still resolve.
  store.dispatch({
    kind: 'setFieldPrimitive',
    fieldId: 'f_quantity',
    field: { primitive: 'integer', control: 'integer' },
  });
}
```

`removeField` refuses a field the published baseline names, and `removeRule` refuses a published
rule; both refusals are `PUBLISHED_FIELD` with the replacement stated. A field's catalogue text goes
with the field: the label, help and option sentences it minted are pruned unless another
declaration, rule or layout node still names one, so the same `fieldId` can be declared again
immediately and no unreachable text ships in the compiled artifact.

A chooser (`select`, `radio`, `combobox`) and an option-bound scale (`rating`, `likert`) draw
their choices or their point count from a declared domain, so the domain is stated in the same
`addField` that states the control. `FIELD_PALETTE` reports this as `needs.options`; a command that
omits it is refused with `MISSING_OPTION_DOMAIN` and a repair naming `options`/`optionSource`,
rather than committing a field the compiler's candidate gate would reject. `addOption` then adds
to a field that already has a domain.

```typescript
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

export function addAGradeField(store: AuthoringStore): void {
  store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_grade',
      label: 'Grade',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'a', label: 'A' },
        { code: 'b', label: 'B' },
      ],
    },
  });
}
```

`covers` is mandatory on every `signature_capture` field, not an enhancement an author may skip.
`addField` states the coverage as the field is declared, once the values it binds already exist, and
`setSignatureCovers` edits that list until the field is published; a capture that declares none does
not compile.

```typescript
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

export function authorTheRest(store: AuthoringStore): void {
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      message: 'The intake requirements are not met',
      expression: { mode: 'advanced', source: 'true' },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_note',
            message: 'A note is required',
            expression: { mode: 'advanced', source: 'len(f_note) > 0' },
          },
        ],
      },
    },
  });
  // The first gate a command adds is the primary until `setPrimary` repoints it.
  store.dispatch({ kind: 'setPrimary', ruleKind: 'gate', ruleId: 'r_gate' });
  store.dispatch({ kind: 'pinDataset', tableId: 'risk_band', tableVersion: 3 });
  store.dispatch({
    kind: 'setContextRoot',
    root: { path: 'tenant.region', primitive: 'string', nullability: 'required' },
  });
  store.dispatch({ kind: 'setSignatureCovers', fieldId: 'f_signature', covers: ['f_note'] });
  // A vector the publish gate will execute against the compiled artifact.
  store.dispatch({
    kind: 'addRuleTestCase',
    ruleId: 'r_gate',
    testCase: { caseId: 'c_note_missing', values: { f_note: '' }, expected: 'FAIL' },
  });
  // Declared now, placed when the layout exists.
  store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_late',
      label: 'Late',
      primitive: 'string',
      control: 'text',
      placement: 'none',
    },
  });
  store.dispatch({ kind: 'placeField', fieldId: 'f_late', parent: [0] });
}
```

## 3. Two preview doors, and why both exist

`compilePreview` compiles a single-locale fallback of the draft **in closure scope**. It hands back
the evaluated form state, the translation gaps, and an evaluation function — and nothing that can
be published. No member returns an artifact, and the handle states neither a report hash nor a
behaviour hash. That is what lets an author see and try a draft that is still missing translations.

`compile` is the strict build: every declared locale complete, every reference resolved, every
layout rule satisfied. Its artifact is what the React bindings render and what the publish gate
verifies. A host shows the preview while the draft is incomplete and mounts the strict form once it
builds.

```typescript
import { compilePreview, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { compile } from '@azx-pbc/axiom-compiler';

export function previewThenBuild(document: AuthoringDocument) {
  const preview = compilePreview(document, { locale: 'en' });
  if (preview.ok) {
    console.log(preview.state.fields.length, 'fields', preview.translationGaps.length, 'gaps');
  }
  const built = compile(serializeDocument(document));
  return built.ok ? built.schema : built.diagnostics;
}
```

`serializeDocument` is the draft's canonical text, and `compile` takes text rather than an object
on purpose: the boundary that parses the document is the boundary that refuses a malformed one.

A draft whose rules read a table is built through `buildDocument`, which supplies the compiler with
the compiled declarations of the document's own pinned tables. The host hands it the authored tables
it holds, or the dataset stores editing them; only the pinned ones are compiled. A pinned table the
host did not supply is refused by name, so a lookup rule cannot be published unchecked.

```typescript
import { buildDocument, type DatasetInput } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

export function buildWithTables(document: AuthoringDocument, tables: readonly DatasetInput[]) {
  const built = buildDocument(document, { tables });
  if (!built.ok) {
    // A missing table is `DATASET_DECLARATION_MISSING`, naming the table and the pin it broke.
    console.error(built.diagnostics.map((diagnostic) => diagnostic.detail));
    return built.diagnostics;
  }
  return built.schema;
}
```

`reviewDocument` compiles the draft once and reads the revision diff and the publish verdict off
that one artifact. A host that then asks `compilePreview` for a live form pays two compiles per
edit, not three: the preview is a compile of its own because it compiles a single-locale fallback
the strict build cannot use.

```typescript
import { reviewDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, DatasetInput, PublishedDiffResult } from '@azx-pbc/axiom-builder';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';

export function review(
  document: AuthoringDocument,
  published: CompiledSchema,
  tables: readonly DatasetInput[],
  suites: readonly ScenarioSuiteDocument[],
): {
  readonly diff: PublishedDiffResult | undefined;
  readonly ready: boolean | undefined;
} {
  const review = reviewDocument(document, { published, tables, suites, verify: true });
  if (!review.build.ok) return { diff: undefined, ready: false };
  return {
    diff: review.diff,
    ready: review.readiness?.ready,
  };
}
```

A preview is not the flat declaration list. The layout is part of what a device receives, so a
preview renders the artifact's own presentation: `renderLayout` walks the evaluated layout into
sections, groups, wizard steps and field leaves, and each leaf carries the `colSpan` its placement
declares while each container carries its `columns`. The reference adapter that paints that tree —
a grid per container, a span per leaf, and the studio's documented subset of controls — is
`examples/studio/src/preview/layout-tree.tsx`; a preview built from the declaration list would show
an author a form that cannot reveal a wrong layout.

## 4. Rules: the visual form, and the advanced fallback

`projectRule` reads a rule as the editor holds it. A rule inside the closed visual vocabulary comes
back as its visual form; every other rule — arithmetic, an aggregate, a writer — comes back as the
source the document stores, unchanged. The projection never negates and never rewrites: an author's
"error when" sentence cannot silently become a `not(...)`.

A visual edit is written back as a visual expression, which the store prints to canonical source
before it commits. A source edit is written as the text it is. Because a rule outside the
vocabulary opens in the advanced arm, an author's formula is never round-tripped through a
representation that could not hold it.

```typescript
import { documentIndex, projectRule } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';

export function showRule(document: AuthoringDocument, ruleId: string) {
  const rule = (document.rules ?? []).find((declared) => declared.ruleId === ruleId);
  return rule === undefined ? undefined : projectRule(rule, documentIndex(document));
}

export function rewriteRule(store: AuthoringStore, ruleId: string): void {
  store.dispatch({
    kind: 'setRuleExpr',
    ruleId,
    expression: {
      mode: 'visual',
      visual: {
        kind: 'comparison',
        op: '>=',
        left: { kind: 'path', path: 'f_quantity' },
        right: { kind: 'literal', domain: 'integer', value: 1 },
      },
    },
  });
  // The advanced arm is the source itself, for a rule the vocabulary cannot show.
  store.dispatch({
    kind: 'setRuleExpr',
    ruleId,
    expression: { mode: 'advanced', source: 'len(f_note) >= 1' },
  });
}
```

## 5. Translations are a work list, not a fallback

A document that declares `locales` is complete in each of them, and a build refuses an entry that
is missing one. `exportMissingTranslations` is the work list — one row per missing
`(messageKey, locale)` with the source text a translator starts from — and `importTranslations`
commits a batch as one document change. The gap list and the compiler's refusal are derived from the
same walk, so the work a translator is given and the work that blocks a publish cannot disagree.

```typescript
import { exportMissingTranslations, importTranslations } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, MissingTranslation } from '@azx-pbc/axiom-builder';

export function translate(
  document: AuthoringDocument,
  translate: (work: MissingTranslation) => string,
) {
  const work = exportMissingTranslations(document);
  return importTranslations(
    document,
    work.map((missing) => ({
      messageKey: missing.messageKey,
      locale: missing.locale,
      text: translate(missing),
    })),
  );
}
```

The host supplies the translated text and receives the tagged outcome, so a refused batch cannot
masquerade as a translated draft. A store host commits the same batch as an `importTranslations`
command so the translation is one undo step beside the edits that created it.

## 6. Scenario suites: captured, written, and imported from a spreadsheet

A capture evaluates a record and writes down the assertions the caller asked for, with the report
hash of the evaluation it actually ran. A suite is a whole-form case document, and there is one
runner for it: the same suites execute in the studio, in `axiom-cli test`, and in the publish gate.

```typescript
import {
  captureScenario,
  exportScenarioCsv,
  parseScenarioCsv,
  parseScenarioSuite,
  runScenarioSuite,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

export function prove(compiled: CompiledSchema, matrix: string) {
  const capture = captureScenario(
    compiled,
    { values: {} },
    { tier: 'server' },
    {
      scenarioId: 's_empty',
      targets: (compiled.rules ?? []).map((rule) => ({
        kind: 'rule' as const,
        ruleId: rule.ruleId,
      })),
    },
  );
  if (!capture.ok) return capture.diagnostics;

  const json = parseScenarioSuite(capture.text);
  const csv = parseScenarioCsv(matrix, compiled);
  const suites = [json, csv].flatMap((parsed) => (parsed.ok ? [parsed.suite] : []));
  for (const suite of suites) runScenarioSuite(compiled, suite);

  // A spreadsheet an author keeps: the same suite as deterministic RFC 4180 text.
  exportScenarioCsv(capture.suite, compiled);
  return verifyPublishReadiness(compiled, { suites });
}
```

A CSV matrix is a restricted document by design: it holds top-level scalar values and assertions,
and it refuses the cells that would need a JSON suite — a money amount, a timeslot, an attachment,
a redaction. The refusal names the column and the repair rather than coercing a cell. The header
families are `caseId`, `tier`, `recordDate`, `value.<fieldId>`, `context.<rootPath>`,
`expect.rule.<ruleId>`, `expect.gate.<gateId>.<itemId>`, `expect.computed.<fieldId>` and
`expect.hidden.<fieldId>`.

In CI, the same matrix is a `--suite`:

```sh
pnpm exec axiom-cli test form.json --suite matrix.csv --suite cases.json --coverage=require
```

## 7. The publish gate

Publishing is two questions the compiler answers in order. `compile` is the strict build, and a
draft that fails it has no revision to publish. `verifyPublishReadiness` is the evidence question,
asked of that artifact with the suites the author captured or imported: every rule needs executed
evidence for each reachable branch. A total predicate has only one reachable branch, and an
unambiguous field consequence can supply that evidence; a deferred or ambiguous observation earns
none. A green studio and a green `axiom-cli test` cannot disagree, because both read the same fold.

A command authors evidence as well as declarations: `addRule` accepts `testCases` and
`addRuleTestCase` appends one, so a draft may carry the cases the gate executes. What a compile's
embedded vectors still leave is not a bare path either — `declaredEvidenceRepairs` turns each gap
into the exact case or assertion that closes it. A gate is the sharp edge: an `expect.gates` status
or outcome assertion is `not_causal`, and an `expect.gateItems` assertion proves one item rather than
the gate's own firing table, so `notCausalRepairs` names the `expect.rules` assertion that credits
the gate instead.

```typescript
import { compile, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import {
  declaredEvidenceRepairs,
  notCausalRepairs,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

export function evidenceTodo(
  document: AuthoringDocument,
  suites: readonly ScenarioSuiteDocument[],
) {
  const built = compile(serializeDocument(document));
  if (!built.ok) return built.diagnostics;
  const verification = verifyPublishReadiness(built.schema, { suites });
  return {
    // "add `r_positive_firing` with expected `FAIL`", "rewrite this vector's `expected`", …
    declared: declaredEvidenceRepairs(built.declaredEvidence, built.schema),
    // "assert `expect.rules` for `r_gate` with FAIL and PASS"; an `expect.gates` pass earns nothing.
    notCausal: notCausalRepairs(verification, built.schema),
    ready: verification.ready,
  };
}
```

Against the revision a host already serves, `diffAgainstPublished` states what the draft would
change: `none` for a presentation-only edit, `additive` for a behaviour change at a later edition,
and `requires-migration` with the named requirements a recorded revision still needs. Dropping a
published declaration is `removal_forbidden`, not a migration; a retired field stays deprecated.
The diff takes the same `tables` input as a build, and `reviewDocument` derives it from the build's
artifact rather than compiling the draft a second time.

```typescript
import { diffAgainstPublished } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

export function reviewRevision(published: CompiledSchema, draft: AuthoringDocument) {
  const revision = diffAgainstPublished(published, draft);
  if (revision.kind === 'refused') return revision.refusal;
  return revision.diff.verdict;
}
```

A behaviour change at the published edition is refused, and that refusal is the gate working:
`setSchemaVersion` only moves forward, and the draft has to state a later edition before the same
change can publish.

```typescript
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

export function publishTheChange(store: AuthoringStore): void {
  // ... the rule edit that moved behaviour ...
  // `diffAgainstPublished` now answers `version_not_advanced`; the repair is the edition:
  store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
}
```

### Who changed what

Every dispatch can carry the identity and the clock reading the host supplies; the store reads
neither and invents neither. The retained trail is the commands that produced the state at the
cursor, oldest first, with a summary of what each changed. A coalesced run of keystrokes is one
entry, because it is one undo step.

```typescript
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

export function record(store: AuthoringStore): void {
  const outcome = store.dispatch(
    { kind: 'setDocumentTitle', text: 'Intake 2026' },
    { actor: 'ana@example', at: '2026-01-02T03:04:05Z' },
  );
  if (outcome.ok) {
    for (const step of store.history()) {
      console.log(step.at, step.actor, step.summary);
    }
  }
}
```

The trail is an audit record, not access control: it states who a change was attributed to, and a
host that needs authorisation enforces it before it dispatches. `PublishedBaseline` also accepts the
published `rules`, so the store refuses removing a rule a device already carries; a baseline that
states no rules is read as "no rule was published", which keeps an older host working.

## What an administrator can do, and what they cannot

With the shipped commands an administrator can:

- add, edit and remove a field; declare it without a placement and place it later; move and remove
  layout nodes; set a group's columns;
- retype an unpublished field with `setFieldPrimitive`, keeping its id and placement;
- retire a field with `deprecateField` — it leaves the form, keeps its declaration and recorded
  values — or remove an unpublished, unreferenced one with `removeField`;
- add a rule, edit its expression, severity, targets, gate items and hardness, screen reasons,
  message and evidence with `editRule`, and remove it with `removeRule`;
- edit messages per `(messageKey, locale)` with `setMessageText` or an `importTranslations` batch;
- pin a table and build, preview or diff against the tables the host supplies;
- advance the edition with `setSchemaVersion`, and read the revision diff against the published
  artifact before publishing;
- copy a document under a new identity with `duplicateDocument`, which keeps every declaration and
  starts the copy at its first edition.

Current v1 limits:

- rename a field's `fieldId`, or change a rule's `ruleId`, `kind` or `scope`; those are identities,
  and the replacement is a new declaration with a new id;
- remove or retype a field the published baseline declares, or remove a published rule; the repair
  is retirement and a new declaration, and the publish diff refuses the removal independently;
- add a field to a published record, or change a published array's row key;
- publish from the store: publishing is the host's action over `buildDocument`'s artifact, and this
  package states the verdict, not the release;
- gain a gate that can block by setting `hard` alone: `hard` refuses overrides, not outcomes. A gate
  whose `severity` is `warn` or `info` reports without folding into `report.status`; the compiler's
  semantics admit that document, so the publish gate does not refuse it. Its ordinary firing case is
  unreachable, though: the only `FAIL` such a gate can report is an `ENGINE_ERROR`, so the evidence
  walk's firing requirement is met only by a case whose item expression raises. An author who means
  a submission to be refused wants a `block`-severity gate or a `validate` rule.

## The reference application

[`examples/studio`](../../examples/studio) is one Vite + React 19 application over these entries.
Its `src/studio/` directory is one module per surface — the store bridge, the field and layout
edits, the rule editor, the preview, the translations, the scenarios, the diff and the publish gate
— and its `src/fixtures/` holds four capability-named documents (a booking window, a multi-column
budget request, an assessment captured offline, a survey). Its test suite drives each fixture through
the whole loop, including a runtime evaluation that reproduces the report hash the capture
recorded.

It is a reference, not a dependency: copy the shape, own your UI. Keep `@azx-pbc/axiom-compiler`
and `@azx-pbc/axiom-builder` inside your Admin Studio or authoring service only — client-facing
respondent apps should ship compiled artifacts and never bundle the compiler or builder.

## Where to go next

- [Authoring: getting started](../authoring/getting-started.md) — the authoring ladder from an empty
  document.
- [Publishing](../authoring/publishing.md) — executed publish evidence and scenario suites.
- [Authoring store reference](../../packages/builder/README.md) — full command and state API for
  `@azx-pbc/axiom-builder`.
- [Form builder UI reference](../../packages/form-builder/README.md) — shipped rule builder and
  inspector components for `@azx-pbc/axiom-form-builder`.
- [Host a form](./host-a-form.md) — hosting a compiled artifact in Web and React Native.
