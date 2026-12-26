# Embedding an Admin Studio

Axiom provides both a headless authoring store and prebuilt rule-editing components so you can embed form authoring inside your own Admin Studio. `@azx-pbc/axiom-builder` manages the draft document, applies edits as atomic commands, enforces compiler validation rules, and runs live previews. Your application renders the surrounding workspace (fixture pickers, preview panes, settings, and publish controls). For a complete working reference, see [`examples/studio`](../../examples/studio).

To save you from building complex rule editors from scratch, [`@azx-pbc/axiom-form-builder`](../../packages/form-builder/README.md) ships ready-to-use React components for the rule builder, rule list, condition and validation editors, and field reference picker, along with the `InspectorChange` event types for your own property inspector. Layout chrome such as the field palette tray, canvas, and side rail stay in your application so they match your product design (see [`examples/studio/src/editor`](../../examples/studio/src/editor) for an example shell). This guide covers the headless store and command contract; see the `@azx-pbc/axiom-form-builder` README for the UI component API.

The authoring store supports the complete schema lifecycle: editing existing rules (`editRule`), deleting unpublished rules (`removeRule`), retiring published fields while preserving historical data (`deprecateField`), removing unreferenced draft fields (`removeField`), changing an unpublished field's primitive type (`setFieldPrimitive`), and advancing `schemaVersion` when releasing behavior changes (`setSchemaVersion`). Build helpers accept pinned lookup tables, and every dispatched command can record an actor and timestamp for audit history.

## Install

```sh
pnpm add @azx-pbc/axiom-builder @azx-pbc/axiom-compiler @azx-pbc/axiom-runtime
pnpm add @azx-pbc/axiom-react @azx-pbc/axiom-web react@^19 react-dom@^19 # live Web form preview
pnpm add @azx-pbc/axiom-form-builder react@^19         # optional: shipped rule builder and inspector UI
```

`@azx-pbc/axiom-builder` is the headless authoring store (depending on the compiler and runtime). Add `@azx-pbc/axiom-react` and `@azx-pbc/axiom-web` if your studio mounts the live Web form preview shown below; backend-only draft services need neither package. If you use the UI components from `@azx-pbc/axiom-form-builder`, import its optional stylesheet `@azx-pbc/axiom-form-builder/styles.css`.

## 1. Connect the authoring store to React

`createAuthoringStore` creates a stateful editing session from an authoring document. Its `getState` and `subscribe` callbacks implement React's `useSyncExternalStore` interface; both are function-valued members, so the binding receives the references themselves. `getState` returns referentially stable snapshots, so a five-line hook bridges the store directly to React without copying draft state into component state:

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

When loading a draft from a database or HTTP response, validate it with `readDocument` first. It parses `unknown` input and returns a typed result so you never have to cast untrusted JSON.

In production studios, pass your currently published compiled artifact as the baseline when opening a draft. With a published baseline set, published field declarations stay locked against destructive edits (only `deprecateField` is permitted to retire them). Published rules keep their `ruleId` and cannot be deleted, while `editRule` lets authors update rule logic for the next schema version (and the publish diff ensures `schemaVersion` is bumped before release).

## 2. Edit documents through atomic commands

Every change goes through `store.dispatch(command, context?)` for a single command or `store.dispatchAll(commands, context?)` for an atomic multi-command batch (such as the command list returned by `@azx-pbc/axiom-form-builder`'s `commandsForRule` or `commandsForInspectorChange(...).commands`). Each call either commits cleanly as one undoable step (checking, compiling, and notifying subscribers once for the whole batch), returns the previous state with no new history step or subscriber notification when the batch is empty (`dispatchAll([])`) or produces no net document change, or refuses with a structured error, rolling back the entire batch and leaving both the document and undo history unchanged.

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

To change a field's value type before publishing, dispatch `setFieldPrimitive`: it replaces the primitive and control while preserving the field's `fieldId`, label, help text, annotations, and layout position. It fails on published fields (since live records already store the previous type) and on container fields (`record` and `array`). When you dispatch `addField`, the label is written to the document's `defaultLocale`; in multi-locale forms, the other locales automatically appear in the missing translations work list.

The command union covers the full schema surface: gate `items`, `hard`, and `activeWhen`; screen `reasons` and `referWhen`; `defaultCompute` `overrideFieldId`; pinned datasets; context roots; `signature_ref` `covers`; and rule `testCases`. `editRule` updates an existing rule while keeping its `ruleId`, `kind`, and `scope`, and `removeRule` deletes an unpublished rule along with its exclusive message keys. You can also add a field with `placement: 'none'` and place it into the layout tree later with `placeField`.

Here are the main lifecycle commands used after initial creation:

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

Attempting to remove a published field or published rule fails with `PUBLISHED_FIELD` and suggests the safe alternative (`deprecateField`). Removing an unpublished field also prunes its exclusive label, help, and option message keys (provided no other field, rule, or layout node references them), allowing the `fieldId` to be reused cleanly without leaving orphaned strings behind.

Choice controls (`select`, `radio`, `combobox`) and option-based scales (`rating`, `likert`) require an option domain (`options` or `optionSource`) when created (`FIELD_PALETTE` flags this with `needs.options`). Omitting it fails immediately with `MISSING_OPTION_DOMAIN`. Once created, use `addOption` to append additional choices:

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

Every `signature_capture` field requires a non-empty `covers` list. Include `covers` in `addField` (after creating the fields it covers) and update it with `setSignatureCovers` before publishing; a signature field with no covered fields will not compile.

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

## 3. Preview drafts and run strict builds

Studio workflows use two separate compilation paths:

- **`compilePreview`** compiles a locale fallback of an in-progress draft inside a closure. It returns the derived form state and missing translation gaps together with the declarations, message catalogue, locale resolution and layout evaluation a form session binds, and it exposes no publishable artifact, report hash, or behavior hash. The handle's `locales` and `defaultLocale` name the languages its form actually paints, which is what a host's `lang` and `dir` come from. `datasetHash` names the compiled tables the draft was checked against and `ruleTargets` maps each rule that decides one binding to its field, so a warning dialog links a reported rule to its control. This lets authors edit a live interactive form while translations are still incomplete. The handle is structurally `@azx-pbc/axiom-react`'s `PreviewFormSource`, so a React host mounts it directly.
- **`compile`** runs the strict production build, requiring every declared locale, reference, and layout constraint to be valid. Its compiled artifact powers deployed React forms and the publish gate, and it is never required to render an interactive preview.

A `PreviewSuccess` also carries `contextRoots`, the context roots the previewed draft declares. Hydrate the host facts those roots name and pass them on `PreviewFormProvider`'s `context` prop. `toContextRoots({ context: { roots: preview.contextRoots } }, hydratedContext)` converts a nested host object into the flat keys evaluation reads, keeps declared structured roots whole, and refuses a key the mounted preview does not declare; scope the host context to that preview's `contextRoots` when the host also holds facts for other drafts, and pass no `context` when the preview declares no roots. When a draft stops compiling and the studio keeps its last preview, project against the kept preview's `contextRoots`, because those are the declarations the mounted form evaluates.

```tsx
import type { ReactElement } from 'react';
import type { PreviewSuccess } from '@azx-pbc/axiom-builder';
import {
  PreviewFormProvider,
  seededIdFactory,
  useFormatMessage,
  useLocaleAttributes,
} from '@azx-pbc/axiom-react';
import { toContextRoots } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, WireRecord } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';

function DraftForm(props: { readonly locale: string }): ReactElement {
  const attributes = useLocaleAttributes(props.locale);
  const translate = useFormatMessage(attributes.lang);
  // `RenderedForm` reads the draft's declarations from the session, so no `fields` prop is
  // threaded down from the handle. The resolved language also labels any borrowed fallback text.
  return <RenderedForm translate={translate} locale={attributes.lang} />;
}

export function DraftPreview(props: {
  readonly preview: PreviewSuccess;
  readonly record: WireRecord;
  readonly recordId: string;
  readonly locale: string;
  readonly access: readonly AccessEntry[];
  /** The host's hydrated facts, already scoped to this preview's declared context roots. */
  readonly hydratedContext?: Readonly<Record<string, unknown>>;
}): ReactElement {
  const roots = props.preview.contextRoots;
  const context =
    roots === undefined || roots.length === 0 || props.hydratedContext === undefined
      ? undefined
      : toContextRoots({ context: { roots } }, props.hydratedContext);
  return (
    <PreviewFormProvider
      key={`${props.preview.sourceHash}:${props.preview.datasetHash}:${props.recordId}`}
      preview={props.preview}
      initialValues={props.record}
      access={props.access}
      idFactory={seededIdFactory(props.preview.sourceHash)}
      {...(context === undefined ? {} : { context })}
    >
      <DraftForm locale={props.locale} />
    </PreviewFormProvider>
  );
}
```

Omitting a required declared context root makes each read of that root evaluate `UNKNOWN`. A blocking rule that cannot settle without it reports `UNKNOWN`, which can leave the preview's verdict `UNDETERMINED` instead of `SUBMIT`; a client and server that hydrate different roots can produce sealed reports whose `reportHash` values differ even when neither side raises a rule failure, and nothing compares them automatically. Hydrate the same declared roots on both sides, then compare the reports or independently re-evaluate the submission on the server before submitting a record.

Pass the author session's access projection so the preview is interactive; omitting every access source intentionally paints it read-only. The key opens a fresh session when the draft, the tables it was compiled against, or the record changes, not when the preview locale does: recompiling the same draft and datasets for another language repaints the open session in place and keeps the values entered so far. The seeded factory supplies assigned-row ids. When reopening a saved record, pass its `rowManifest` too so existing assigned-row keys replay, and use a different `idFactory` seed from the one that minted those keys so an appended row cannot collide with them. A structural or expression error makes `compilePreview` fail, and the studio then keeps the last preview it compiled rather than falling back to a strict artifact.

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

`serializeDocument` converts the draft into canonical JSON text for `compile`, ensuring every build passes through the same strict text parser.

When a draft pins lookup datasets, build it with `buildDocument` and pass your authored tables. Only tables pinned by the document are compiled, and any missing pinned table fails with `DATASET_DECLARATION_MISSING`:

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

To show both the revision diff and publish readiness on every edit without compiling twice, call `reviewDocument`: it builds the strict artifact once and computes both `diff` and `readiness` from it. For the same unmutated `document` object of a single-locale, dataset-free draft under default build options, the builder's one-slot hold shares a single default compile across store open, committed dispatch, default `buildDocument` or `reviewDocument`, and `compilePreview` in any order. Stepping through undo or redo to an older draft recompiles once and shares that compile across preview and review. A preview that needs a locale fallback, and a build for another tier, producer, or set of table declarations, still compiles its own.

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

Always render your studio preview from the evaluated layout tree via `renderLayout` (which preserves sections, groups, wizard steps, container `columns`, and field `colSpan`), instead of looping over a flat list of fields. See `examples/studio/src/preview/layout-tree.tsx` for a reference layout preview renderer.

### Edit a draft as JSON or YAML

A source editor is the other door into the draft. `readSourceDocument(text, format)` from `@azx-pbc/axiom-builder/source` reads JSON or YAML text into an authored draft and reports its refusals as `SourceProblem` entries carrying the refusal's `code`, `path`, `detail` and `repair`, plus any `expected`, `suggestions` and one-based `line`. It walks the text in the compiler's `'draft'` scope, so a draft that is merely unfinished, such as an empty declaration list, an expression mid-edit or a language awaiting translation, is admitted while structural defects are refused.

A custom pipeline has two stages rather than two parsers. `inspectSchemaDocument(text)` and `inspectYamlDocument(text)` ingest and check the text once; hand an accepted inspection to `compileInspected` when you also need the strict build, and, when a draft-scope refusal carries `inspection.tree` for authoring work, narrow that tree with `readDocument` when you only need the authored draft. Ask for the `'draft'` scope: it reports the empty declaration list an authoring store opens with, so a draft that is merely unfinished is refused for what it says rather than for being incomplete. `readSourceDocument` performs exactly that sequence for the common case, and a custom pipeline that needs the inspected tree for a strict build can follow the same steps directly.

```typescript
import { createAuthoringStore } from '@azx-pbc/axiom-builder';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';
import { readSourceDocument } from '@azx-pbc/axiom-builder/source';
import type { SourceFormat, SourceProblem } from '@azx-pbc/axiom-builder/source';

export function openSource(
  text: string,
  format: SourceFormat,
): AuthoringStore | readonly SourceProblem[] {
  const read = readSourceDocument(text, format);
  return read.ok ? createAuthoringStore(read.document) : read.problems;
}
```

Identity never moves. Hashes, revisions and digests are taken over `serializeDocument(document)`'s canonical text, so presentation is derived from that text: an indented spelling or a YAML rendering of the same tree is what an author reads, and neither one is ever hashed. Apply an edit as one `replace` of the whole document so a single undo returns to the previous draft, and refuse the text without writing anything when it does not read. The reference studio's `src/studio/source.ts` re-exports the builder's `readSourceDocument` as `readSource` and adds `applySource` and `sourceText` for applying and presenting a draft; `src/source-panel.tsx` is the CodeMirror 6 editor over it.

## 4. Visual rule editing and advanced expression fallback

`projectRule` inspects a rule and returns either a structured visual model (when the expression fits the supported visual vocabulary) or the raw source string (for arithmetic, aggregates, computed writers, or other complex expressions). It never silently negates or rewrites an expression behind the author's back.

When the user saves a visual rule, the store formats it to canonical Expr source before committing. Rules opened in the advanced editor save their source text directly, so complex formulas are never lost in a lossy visual round-trip:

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

## 5. Manage translations as an explicit work list

Every locale listed in `locales` must have a complete set of messages before a strict build succeeds. Call `exportMissingTranslations` to extract a work list of every missing `(messageKey, locale)` pair along with its source text, then apply completed translations atomically with `importTranslations`. Because `exportMissingTranslations` uses the same walk as the compiler, the translator queue matches the exact gaps blocking publication.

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

Inspect the tagged result returned by `importTranslations` so a rejected batch is surfaced to the user. Inside an interactive studio, dispatch the `importTranslations` store command so the entire batch records as a single undo step.

## 6. Scenario suites: captured, written, and imported from a spreadsheet

Authors can capture test scenarios directly from preview evaluations, write JSON scenario suites, or import and export CSV spreadsheets. `captureScenario` evaluates a record and saves the requested assertions alongside the actual `reportHash`. One shared runner powers the studio, `axiom-cli test`, and the publish gate:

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

CSV scenario matrices intentionally support top-level scalar values and assertions only. Structured values (money amounts, timeslots, media attachments, and redactions) belong in JSON suites; placing them in CSV returns an error naming the column and suggested fix instead of coercing data. Supported CSV header prefixes are `caseId`, `tier`, `recordDate`, `value.<fieldId>`, `context.<rootPath>`, `expect.rule.<ruleId>`, `expect.gate.<gateId>.<itemId>`, `expect.computed.<fieldId>`, and `expect.hidden.<fieldId>`.

In CI, pass the same CSV and JSON files via `--suite`:

```sh
pnpm exec axiom-cli test form.json --suite matrix.csv --suite cases.json --coverage=require
```

## 7. Run the publish gate and revision diff

Publishing requires passing two sequential checks:

1. **`compile`** verifies the schema is valid and complete.
2. **`verifyPublishReadiness`** runs all embedded `testCases` and attached scenario suites, confirming that every rule has executed evidence for each reachable branch. A total predicate has only one reachable branch, and an unambiguous field consequence can supply that evidence; deferred or ambiguous outcomes do not count. Because the studio and `axiom-cli test` call the exact same verifier, their verdicts always match.

Authors can add test cases directly through `addRule` or `addRuleTestCase`. To display actionable guidance in your UI, pass `built.declaredEvidence` to `declaredEvidenceRepairs` and pass the verification result to `notCausalRepairs`. The repair walk evaluates candidate records against every missing branch, so run it when the panel that shows it is open rather than on every edit. For gates, note that `expect.gates` status assertions are marked `not_causal`, and `expect.gateItems` only proves an individual item; `notCausalRepairs` guides authors to add `expect.rules` assertions that credit the gate itself:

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

Compare a draft against the currently published artifact with `diffAgainstPublished`: it classifies changes as `none` (presentation-only), `additive` (behavior changes under a bumped `schemaVersion`), or `requires-migration` (with explicit migration details). Deleting a published declaration returns `removal_forbidden` because published fields must be retired with `deprecateField`. Pass the same `tables` array you give to `buildDocument`, or use `reviewDocument` to share a single compilation.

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

If a draft changes behavior without bumping `schemaVersion`, `diffAgainstPublished` blocks publication with `version_not_advanced`. Dispatch `setSchemaVersion` with a higher integer version to clear it:

```typescript
import type { AuthoringStore } from '@azx-pbc/axiom-builder';

export function publishTheChange(store: AuthoringStore): void {
  // ... the rule edit that moved behaviour ...
  // `diffAgainstPublished` now answers `version_not_advanced`; the repair is the edition:
  store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
}
```

### Audit history

Every `store.dispatch` and `store.dispatchAll` call accepts optional `{ actor, at }` metadata supplied by your app (the store never reads system clocks or user sessions itself). Call `store.history()` to read the ordered list of committed steps up to the current undo position, each with a human-readable summary. Coalesced typing runs collapse into a single undo entry:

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

This history is an audit log; enforce authoring permissions in your application before dispatching commands. `PublishedBaseline` also accepts published `rules` so the store blocks deletion of live rules (omitting `rules` remains backwards-compatible with older integrations).

## What an administrator can and cannot do in v1

Supported authoring operations:

- Add, edit, and remove fields; create unplaced fields and place them later; move and remove layout nodes; configure multi-column groups.
- Change an unpublished field's primitive type with `setFieldPrimitive` while keeping its ID and layout placement.
- Retire a published field with `deprecateField` (hiding it from the form while keeping its schema declaration and stored data), or delete an unpublished, unreferenced field with `removeField`.
- Add rules, edit rule expressions, severity, targets, gate items and hardness, screen reasons, messages, and test cases with `editRule`, and delete unpublished rules with `removeRule`.
- Update localized copy per `(messageKey, locale)` with `setMessageText` or batch-apply translations with `importTranslations`.
- Pin lookup tables and compile, preview, or diff drafts against supplied datasets.
- Bump `schemaVersion` with `setSchemaVersion` and inspect the revision diff before releasing.
- Clone an existing document under a new `schemaId` with `duplicateDocument`, resetting the copy to version 1.

Current v1 limitations:

- **Renaming IDs or changing rule kinds:** You cannot rename a `fieldId` or change an existing rule's `ruleId`, `kind`, or `scope`. Create a new declaration with a new ID instead.
- **Destructive edits on published schemas:** You cannot delete or retype a published field, remove a published rule, add a member to a published `record`, or change a published array's row key. Retire old fields with `deprecateField` and add new fields alongside them.
- **Publishing workflow:** The builder validates readiness and diffs revisions, while your application handles storing and releasing the artifact returned by `buildDocument`.
- **Gate `hard` vs. `severity`:** Setting `hard: true` prevents overrides, while blocking submission requires `severity: 'block'`. Among rule and gate outcomes, only `block`-severity ones hold `readiness.verdict` below `SUBMIT` or move `report.status` from `PASS`; block-severity diagnostics such as `ENGINE_ERROR` and `STALE_DATA` still move `report.status` regardless of the owning rule's severity, and structural constraints (required fields, cardinality, scale, media limits, row count, invalid or unavailable options, and screen blockers) can hold readiness below `SUBMIT` independently. A gate with `severity: 'warn'` or `'info'` therefore does not by itself block either surface, but `evaluateGate()` still reports that gate's verdict: an unoverridden gate deciding `FAIL` or `UNKNOWN` is `BLOCKED` regardless of severity unless a permissive read-only refusal applies (`onReadOnlyError: 'warn'` leaves an undecided non-hard gate `PASS`/`OPEN`; `'defer'` yields `DEFERRED`), accepted overrides yield `OVERRIDDEN`, and declared-fact blockers can force `BLOCKED` even when the gate itself is open. Its failing branch is reachable and coverable: declare an embedded `testCases` entry whose input makes the gate fail with `expected: 'FAIL'`, or assert the gate's failing outcome under a scenario suite's `expect.rules`. A vector that raises `ENGINE_ERROR` earns no coverage credit, and `DEFERRED` or `UNKNOWN` observations prove neither branch. Use `severity: 'block'` for gates or validation rules meant to stop submission.

## The reference application

[`examples/studio`](../../examples/studio) is a complete Vite + React 19 Admin Studio built on these APIs. Its `src/studio/` directory holds the application services and shared shell helpers: the store session, the rule and inspector bridges, draft storage, the source door, translation work, scenario suites, and the publish gate. `src/editor/` is the structure editor (tray, canvas and selected-row rail), `src/preview/` renders the compiled layout tree, and `src/fixtures/` includes six schemas (a booking window, a multi-column request, an offline assessment, a four-language survey, a regional rate lookup and a site audit) whose strict builds, evidence and runtime report hashes are verified end to end.

If you embed the Studio packages in a Vite app of your own under pnpm, name the runtime's subpath exports in `optimizeDeps.include` so the dev server pre-bundles them before the first browser load; see [Adoption limits: Vite and pnpm strict-tree pre-bundling](./adoption-limits.md#vite-and-pnpm-strict-tree-pre-bundling).

Treat the example as a starting template you own and customize. Keep `@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-builder` strictly inside your Admin Studio or authoring backend; end-user form apps should receive precompiled JSON artifacts and never bundle the compiler or builder.

## Next steps

- [Authoring: getting started](../authoring/getting-started.md): Walk through building a schema from scratch.
- [Publishing](../authoring/publishing.md): Deep dive into publish evidence and scenario suites.
- [Authoring store reference](../../packages/builder/README.md): Complete command and state API for `@azx-pbc/axiom-builder`.
- [Form builder UI reference](../../packages/form-builder/README.md): Prebuilt rule builder and inspector components in `@azx-pbc/axiom-form-builder`.
- [Host a form](./host-a-form.md): Render compiled artifacts in Web and React Native apps.
