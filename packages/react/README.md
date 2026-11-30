# @azx-pbc/axiom-react

Headless React 19 bindings over `@azx-pbc/axiom-runtime`. One `FormProvider` opens a form session
over a compiled artifact, and the hooks give each control its own evaluated state — value, access,
visibility, enabled, required, computed value, messages and stable setters — plus the form-level
summary and submit/reset handle a React Hook Form user recognises. The behaviours that differ from
`react-hook-form`, and why, are listed under [React Hook Form parity](#react-hook-form-parity):
no difference is silent. The package renders nothing itself:
there is no control, no styling and no Document Object Model (DOM) dependency, so the same binding
runs on React 19 Web and React Native `>=0.78`. It is **not** a form builder and it does not compile
schemas; it depends on the runtime only, and the runtime never depends on React.

## Install

```sh
pnpm add @azx-pbc/axiom-react react@^19
# or: npm install @azx-pbc/axiom-react react@^19
```

`react@^19` is a peer dependency. The manifest states Node `>=24`; the bindings render wherever
React 19 runs.

The five-minute install-to-render path, with the evaluation and publish steps around it, is
[`docs/integration/README.md`](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/README.md).

## Quickstart

`compiled` is the artifact `@azx-pbc/axiom-compiler` produced in a build or server step; a client
never imports the compiler.

```tsx
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';

/** Fields a user may write. An unmentioned field resolves to `read_only`. */
const EDITABLE: readonly AccessEntry[] = [{ fieldId: 'f_note', access: 'read_write' }];

function NoteField(): ReactElement {
  const field = useField('f_note');
  if (!field.visible) return <></>;
  return (
    <label htmlFor={field.a11y.controlId}>
      Note
      <input
        id={field.a11y.controlId}
        value={field.text}
        disabled={field.disabled}
        aria-required={field.a11y.required}
        aria-invalid={field.a11y.invalid}
        aria-busy={field.a11y.busy}
        aria-describedby={field.showError ? field.a11y.errorId : field.a11y.descriptionId}
        onChange={(event) => field.onChange(event.target.value)}
        onBlur={field.onBlur}
      />
      {field.showError ? (
        <p aria-live="polite" id={field.a11y.errorId}>
          {field.visibleErrors[0]?.kind}
        </p>
      ) : null}
    </label>
  );
}

function Submit(): ReactElement {
  const form = useForm();
  const state = useFormState();
  return (
    <button
      type="button"
      disabled={state.isSubmitting}
      onClick={() => void form.handleSubmit(console.log)}
    >
      {state.isDirty ? 'Save changes' : 'Submit'}
    </button>
  );
}

export function NoteForm(props: { readonly compiled: CompiledSchema }): ReactElement {
  return (
    <FormProvider compiled={props.compiled} initialValues={{ f_note: '' }} access={EDITABLE}>
      <NoteField />
      <Submit />
    </FormProvider>
  );
}
```

A write re-renders the bindings whose published state changed: writing one line does not re-render an
unrelated field, while a computed total that depends on it does.

A control reads `field.text`, not `field.value`: the wire value is the union (a money amount is an
object, an authored empty value is `null`), while `text` is the one display answer for every domain —
`maskedText` beside a withheld value, a writer's value for a computed field, money in
its declared scale, and `''` for absent. A control that edits a non-text domain reads
`useFieldValue` for the tagged value.

**Interactive affordances gate on `mayWrite`.** `enabled` states the access and `enabled` rules, so
a writer-owned value and a `signature_ref` are `enabled` while no user write can reach them. A
`<select>`, checkbox or `Pressable` has no platform read-only state: when `mayWrite` is false, paint
the value as static text instead of an interactive control, or the write reaches `setValue` and
throws `WriteRefusedError` out of the change handler. A text input is the one exception only when
`mayWrite` is false because access is exactly `read_only`: it may stay focusable and copyable with
`readOnly`. Every other false answer — masked, computed, a `signature_ref`, a failed `enabled` rule
or a hidden binding — paints static or disabled.

**A masked binding is never an input or a buffer.** When access is `masked`, the record holds a value
this device may not read, so `value` is absent and `maskedText` is present: render that text and no
control. It is the provider's `maskedDisplay` for the field, or `''` when the host supplied none; it
is never derived from the value or its length. `useBufferedInput` has no value to start from and
every keystroke would be refused, so a control must branch on `maskedText` before choosing an input.
`maskedText` is the **visible placeholder**, not the whole announcement: state the withholding
programmatically as well — a visually-hidden sentence in the labelled value, or `aria-description` —
because the placeholder's characters alone do not tell a screen-reader user that a value exists and
is being withheld.

`field.a11y` carries the element ids the markup needs
(`controlId`, `errorId`, `descriptionId`), never `bindingKey`: a natural row key is user text, and an
HTML id may not carry the whitespace it can hold. `descriptionId` is present only when the binding
declares a `descriptionKey`, so a control can put it in `aria-describedby` without creating a
dangling IDREF. `a11y.busy` is true only while a submission that will settle a server-tier check is
in flight; at rest a `deferred` check is reported in `errors` rather than as a control that is
permanently loading.

## Public surface

| Export                                                                              | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FormProvider`                                                                      | Component that opens one session per mount; renders its children behind a context, nothing else.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `useField(fieldId, rowKey?)`                                                        | The frozen `FieldProps` of one binding — a field, or one row of a field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `useFormState()`                                                                    | The `FormSummary`: dirty and touched bindings, validity, readiness, submit counters, errors and blockers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `useForm()` / `useFormHandle()`                                                     | The identity-stable `FormHandle`: submit, reset, export and the session operations. It never subscribes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `useWatch(fieldId, rowKey?)`                                                        | One binding's `ValueState`, and nothing else.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useFieldValue(fieldId, rowKey?)`                                                   | One binding's value tagged by its declaration (`FieldValue`): `absent`, `unreadable`, `text`, `integer`, `boolean`, `money`, `timeslot`, `reference`, `list`, `record` or `opaque`, so a control branches once instead of on `typeof`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `useSchema()` / `useFields()` / `useIdPrefix()`                                     | The artifact the session was opened with, its field declarations, and the element-id prefix this session emits, read from the provider instead of forwarded as props. `useFields()` is the `fields` array `renderLayout` takes; `useIdPrefix()` is the value `renderErrorSummary` and a host's own markup need so their ids resolve inside this provider.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `fieldDomId` / `fieldErrorId` / `fieldDescriptionId`                                | The element ids a binding renders into, from `(idPrefix, bindingKey)`: the session prefix then the percent-encoded key, so two providers over one artifact never share an id and a natural row key's whitespace cannot break `htmlFor` or `aria-describedby`. A control reads them as `a11y.controlId`, `a11y.errorId` and `a11y.descriptionId` (the last only when the binding declares a description); the prefix is `useIdPrefix()`.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `useFieldArray(arrayFieldId)`                                                       | An array binding's identity-stable `rows` (`RowRef[]`), its six structural operations (`append`, `insert`, `remove`, `move`, `moveRow`, `replace`) and the `mutations` permissions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `useBufferedInput(fieldId, format, rowKey?)`                                        | A text control whose raw keystrokes are not the value: `text`, `dirty`, `parseKind`, `parseError` (a stable reason key), `parseErrorParams`, `setText`, `commit`, `onBlur`, `reset`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `useAsyncOptions(fieldId, rowKey?, pageSize?)`                                      | A host-loaded option domain: `items`, `offered`, `loading`, `resolved`, `error`, `hasMore`, `cursor`, `loadMore`, `reload`, `search` and the `basisSignature` the pages are keyed by. `pageSize` defaults to `DEFAULT_OPTION_PAGE_SIZE` (50).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useGate(gateId?)`                                                                  | The named gate, or the artifact's primary gate: `status`, `outcome`, `items`, `open`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `useLayout()` / `useLayoutNode(nodeId, format?)` / `useSection(sectionId, format?)` | The presentation chrome, one node's `LayoutSlice`, or one section's — with `visible`, `access`, `text`, `messageKey`, `messageParams`, `readouts`, `hasErrors`, `errorCount`. `text` is the default-locale rendering; a formatter from `useFormatMessage` resolves another locale or a structured argument.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `renderLayout(input)`                                                               | The host-neutral render tree: one layout walked into sections, groups, wizard steps, controls, callouts, summary cards and repeating records — a total function of the closed layout and control unions, never of identifiers. `input` is `{ layout, fields, translate, stepId? }`; a named `stepId` narrows the wizard node to that step and states it in `RenderWizardNode.currentStepId`. The announced error summary is `renderErrorSummary`.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `renderErrorSummary(input)`                                                         | The announced error summary as one `error_summary` node, or `undefined` when nothing blocks: `{ fields, errors, translate, idPrefix }`. `idPrefix` is **required** — read it with `useIdPrefix()` — because an item that names a field and no `targetId` resolves to that field's control id under this session's prefix; `RenderErrorItem.targetId` defaults to that id, and a row-scoped reason supplies its own. A separate call so a host places the summary itself.                                                                                                                                                                                                                                                                                                                                                                                   |
| `renderValueText(value, valueDisplay?)`                                             | A wire value as host-neutral text for a read-only control or summary, without reading `Intl`. `valueDisplay` is the host's port for a boolean, a list, money or a date; a boolean and a list have no English fallback.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `renderFieldText(field, valueDisplay?)`                                             | The text a binding shows, wherever its value lives: its `maskedText`, its computed value when a writer owns it, else its value — money in its declared scale and a timeslot's date and window, without reading `Intl`. A boolean and a list need `valueDisplay`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `useWizard(initialStepId?)` / `useStep(stepId)`                                     | A session-scoped wizard cursor shared by every caller under one `FormProvider`, with pure next/previous helpers that skip hidden steps, and one step's visibility, index and gate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `useMessage(key, params?)` / `useFormatMessage(locale?, formatValue?)`              | Compiled ICU MF1 messages rendered with zero `Intl`, and the host's display port for dates, instants, money, timeslots and percentages.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `useDirection(locale?)`                                                             | The `'ltr' \| 'rtl'` direction of the locale the form renders, resolved through the artifact's catalogue and the runtime's vendored CLDR script map (`directionOf`). A host paints `dir`/`lang` on the element that holds the text; the library never mutates the document.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `getInputHints(control)`                                                            | Pure, module-cached Web and React Native keyboard/autofill hints for a control.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `FormProviderProps`                                                                 | `compiled`, `initialValues`, optional `idPrefix` (defaults to the `useId()` this mount mints; pass one for readable ids, more than one React root, or a server-matched render), `idFactory` (the host's assigned row ids; required when the artifact declares an `assigned` array), `rowManifest` (the ids a resumed record carries), `context`, `overlay` or `access`, `redacted`, `sessionWrites`, `env`, `showErrors`, `maskedDisplay`, `valueDisplay`, `optionSources`, `cancellation`, `defer`, `onPublish`, `onWriteProposed`, `children`.                                                                                                                                                                                                                                                                                                           |
| `seededIdFactory(seed)`                                                             | A deterministic `IdFactory`: `seed_1`, `seed_2`, … No clock and no random source, so a server render and the client that hydrates it mint the same assigned row ids when each builds its own factory over the same seed. The seed is the host's scope — two sessions whose records may merge must not share one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `FieldProps`                                                                        | `fieldId`, `rowKey?`, `bindingKey`, `descriptor`, `value`, `text`, `initialValue`, `access`, `visible`, `enabled`, `mayWrite`, `disabled`, `readOnly`, `required`, `rowCount?`, `countViolation?` (for `minItems`/`maxItems` cardinality bounds), `computation`, `unavailableOptions?` (the option codes the record refuses or cannot decide, with the reason each stated), `messages`, `errors`, `visibleErrors` (filtered by the reveal policy), `readOnlyDiagnostics`, `invalid`, `showError`, `touched`, `dirty`, `maskedText`, `withheld`, `withheldReason?`, `a11y` (`required`, `invalid`, `disabled`, `readOnly`, `controlId`, `errorId`, `descriptionId?`, `busy`), `hints`, `signature`, `setValue`, `trySetValue`, `onChange`, `setNull`, `removeValue`, `onBlur`.                                                                              |
| `FieldError`                                                                        | Union tagged `validate`, `deferred`, `required`, `cardinality`, `invalid-value`, `access`, `gate`, `screen` or `row-key`; each member is exported with it. A `required` failure is only the runtime's decided `missing`; `undetermined` (a server-tier answer, or a value the server withheld) leaves `ready` false and never becomes a blocking field error. A `cardinality` failure reports a `minItems`/`maxItems` count violation. An `access` failure states a `masked`, `hidden` or `write_only` withholding; a `redacted` value is the server's decision, not the resolved access, so it is never reported as "not editable". A `row-key` failure is the entry a write refused because it would give two rows one identity: it is non-blocking (the record still holds the valid value) but `showError` and `a11y.invalid` announce it immediately. |
| `FormSummary`                                                                       | `isDirty`, `dirtyFields`, `touchedFields`, `isValid`, `isSubmitted`, `isSubmitting`, `isSubmitSuccessful`, `submitCount`, `errors`, `firstErrorBindingKey`, `blockers`, `missingRequiredFields`, `hasDeferredChecks`, `ready`, `verdict`, `pendingProposal` (a value-free `sequence` and `binding` of a waiting confirmation).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `FormHandle`                                                                        | `handleSubmit` (returns the submission promise), `submitHandler` (deprecated thunk), `reset`, `exportSubmission`, `getValues`, `getField`, `getState`, `batch`, `setValue`, `setNull`, `removeValue`, `setContext`, `setEnv`, `setAccess`, `explainField`, `inspectFieldDeps`, `propose`, `applyProposal`, `discardProposal`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `InputHints`                                                                        | `control`, `web` (`type`, `inputMode`, `autoComplete`), `native` (`keyboardType`, `textContentType`, `autoCapitalize`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `FieldValue` / `RenderWizardNode` / `RenderErrorItem`                               | The tagged value a control branches on (`absent`, `text`, `money`, `timeslot`, …); the wizard render node whose `currentStepId` names the step the host chose; an announced error's `targetId`, the control id it links to.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `PublishTrace`, `ShowErrorsPolicy`, `FieldA11y`, `AccessSourceError`                | The publish observer's trace, the reveal policy, the accessibility shape and the dual-access-source refusal.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

`AsyncOptionList` also states `resolved`, which is true for a loaded empty page as well as one
with items, and `readable`, which is false when a withheld dependency prevented any request.

`FormProvider` props are live: changing `overlay`/`access`, `redacted`, `sessionWrites`, `context`,
`env`, `showErrors` or `maskedDisplay` re-derives the session and keeps the values already
entered. `initialValues`, `compiled`, `idPrefix`, `idFactory`, `rowManifest`, `optionSources`,
`cancellation` and `defer` are read once at mount; mount a new provider (a new React `key`) to
start from a different record, artifact, id prefix, row identity or host option configuration. Every element id this form emits begins with the prefix, so two providers
over one artifact cannot collide; read it with `useIdPrefix()` when you paint
`renderErrorSummary` or your own markup.

The handle's `setAccess`, `setContext` and `setEnv` are event-handler operations: what they install
is the session's input from then on, and it survives renders that do not state that input. A prop
that states the same input is the authority — the imperative value yields to it.

`onWriteProposed` turns every user write into a preview: a write whose change set adds a blocker
that offers alternatives is staged and reported to the host instead of committed, and one that adds
none commits immediately. `form.propose(operations)` returns the same shape without writing
anything, for a change set the host derived itself. Answer a proposal with
`form.applyProposal(proposal)`, which commits the candidate the host was shown and records the
dirty and touched marks a keystroke records, or with `form.discardProposal(proposal)`, which writes
nothing and repaints the bindings the proposal named. One proposal is pending at a time: a newer
qualifying write is reported over the one it supersedes, so answer the latest, and applying a
proposal whose basis has since moved is refused with `STALE_BASIS`. A proposal a newer write
replaced, or one the host declined, is refused with `PROPOSAL_SUPERSEDED` before it reaches the
engine. `useFormState().pendingProposal`
is a value-free projection: it states the waiting `sequence` and the `binding` the write edits, never
its operations or candidate. The proposal to apply or discard is the one `onWriteProposed` delivered,
or the one `form.propose` returned.

## Arrays

`useFieldArray(fieldId)` binds one array once and returns its `rows` in order. A row reference keeps
its object identity while the row exists, so a React `key`, a memo boundary and the engine's baseline
all follow a move; the list is republished only when the ordered identity or the mutation permissions
change, so a keystroke in one row re-renders that row's own `useField` binding and not the list.
`mutations` states which of `append`, `insert`, `remove`, `move` and `replace` the container's
committed access and `enabled` answer permit. `append(value)` and `insert(index, value)` parse the
element against the array's item declaration, and a refused structural write throws the same
`WriteRefusedError` a value write does. `remove(rowKey)` names the row's identity, never its
position, so a concurrent reorder cannot delete the wrong row. `moveRow(rowKey, toIndex)` is the
identity-addressed move a drag handler uses when it knows the row rather than its current index;
`move(fromIndex, toIndex)` is the positional one. `replace(values)` is React Hook Form's `replace`:
the whole list in one write, through the container the engine already owns, so an `assigned` array
mints its ids the same way an append does. A surviving natural key keeps its `RowRef` (and the
failure an item rule decided about it); a dropped row retires and an added one starts fresh.

An empty array is a **present** value: a `required` rule on an array is satisfied by `[]`, because
`required` asks whether the record holds a value, not how many rows it holds. To require at least
one row, declare `minItems: 1` on the array field:

```json
{
  "fieldId": "f_lines",
  "primitive": "array",
  "minItems": 1,
  "rowKey": { "mode": "assigned" },
  "fields": [{ "fieldId": "f_line", "primitive": "string", "control": "text" }]
}
```

A row binding is always addressed by `(fieldId, rowKey)`: `useField`, `useWatch`, `useFieldValue`
and `useAsyncOptions` put the row immediately after the field. `useBufferedInput` is the one
exception because its `format` is required and TypeScript forbids a required parameter after an
optional one: it is `(fieldId, format, rowKey?)`, so a row control passes
`useBufferedInput('f_row_value', { kind: 'phone' }, rowKey)`. `useFieldArray(fieldId)` names the
container, which has no row of its own.

```tsx
const rows = useFieldArray('f_lines');
rows.rows.map((row) => <RowControl key={row.bindingKey} rowKey={row.rowKey} />);
rows.mutations.append ? (
  <button type="button" onClick={() => rows.append({ f_line: null })}>
    Add line
  </button>
) : null;
```

### Assigned row identity is the host's

A row of an `assigned` array is named by an id the host's `idFactory` mints — Axiom keeps the
manifest that orders those ids but invents none of them (`[IDENT-2.1.2]`). `FormProvider` requires
the factory when the artifact declares such an array and refuses to open without it
(`ID_FACTORY_REQUIRED`); every call must return an id that has never named a row, and the engine
refuses a session whose rows share one.

That is what makes two sessions composable. A constant or process-global prefix made two
independent sessions mint the same keys, so merging or syncing their rows attached one device's
value to the other's row; a host-chosen source makes each session's ids its own, and the manifest
— not the array position — is what reattaches a value to a row (`[IDENT-3.1.2]`). Carry each
array's manifest through a merge or sync and match rows by those ids, never by index; independent
records need distinct ids.

Two renders of one record do have to agree, or the hydrated page disagrees with the server's
markup and the same input seals a different `reportHash`. Build `seededIdFactory(seed)` on the
server and again on the client over the same seed for that: the ids are a function of the seed and
the ordinal alone. Create the client factory in the render that uses it, as above; StrictMode may
discard an opening render after a stateful factory shared across those mount attempts has advanced.

A resumed draft replays the manifest it was saved with as `rowManifest`, so its rows keep the keys
— and the `reportHash` — they had when it was written. Replay spends no factory ids: the supplied
factory must continue or change the sequence for future rows, not restart a seed that already
minted ids in that manifest.

## Buffered text and the parse/print contract

`useBufferedInput` owns the one text↔value contract. A control passes through text the wire cannot
hold — `12.`, `-`, `+`, `2026-03` — so the text is never the value: a complete entry is parsed and
written canonically, a partial one is kept as text, and a refused one carries a stable
`parseError` reason key and `parseErrorParams`, which the host translates through its own
catalogue. The committed wire value stays authoritative: an external update resyncs the text only
while the buffer was clean, and a dirty buffer is never clobbered. `dirty` compares the parsed value
with the committed one, so `1,200.00` typed over `1200` is clean while still showing as typed.

The formats are `decimal`, `integer`, `money`, `phone` and `date`. `money` takes its `(currency,
scale)` from the field declaration, which is mandatory, so a host supplies no per-field format and
two currencies cannot share a parser. `phone` is E.164 and `date` a civil `YYYY-MM-DD`; a spelled
date no civil day carries is refused rather than stored.

```tsx
const input = useBufferedInput('f_amount', { kind: 'money' });
<input
  value={input.text}
  onChange={(event) => input.setText(event.target.value)}
  onKeyDown={(event) => {
    if (event.key === 'Enter') input.commit();
  }}
  onBlur={input.onBlur}
/>;
{
  input.parseError === undefined ? null : (
    <p aria-live="polite">{translate(input.parseError, input.parseErrorParams)}</p>
  );
}
```

`input.onBlur` commits the entry and then records the visit, so `showErrors: 'touched'`
reveals the failure this control already holds. `input.commit` is Enter's answer:
it writes a complete entry without marking the binding touched.

## Option domains

A field declaring `optionSource: { kind: 'field', fieldId }` takes its domain from another field's
recorded array — the "name three things, then rank them" form. Eligibility follows the same rule
without a loader: the array is read as the access answer delivers it, so a source the device may not
read decides nothing, and a cleared list refuses every non-empty selection. The refusal surfaces once,
as the field's or row's `invalidValue`; the chosen value is left in the record.

A field declaring `optionSource: { kind: 'host', sourceId, dependsOn? }` names a loader the provider
registers in `optionSources`, keyed by `sourceId`. The loader is host code acting for the current
principal: the engine keys each request by the source, the resolved `dependsOn` values, the binding's
row identity, the session `recordDate` and the access version, and it does not filter what the API
returns — **the API must return only the options this principal may select** (`[ACCESS-7.1.1]`). A
change to any member of that basis starts exactly one load through the same path a manual `reload`
uses; editing one row's dependency loads that row and no sibling, and a reorder loads nothing.

`list.search(text)` publishes a combobox reader's query at the edit, dropping the previous matches
and aborting their request. The request carries the text trimmed and capped at 200 code points,
and the loader is called once it has settled for 250 ms. Supply the host's clock as `defer` on
`FormProvider` (`browserDefer` from `@azx-pbc/axiom-web` in a browser); a search without it is
refused before the pages move or a loader is called. `offered` retains the domain evidence across
queries, so narrowing the painted matches does not make the held value ineligible.

Staleness has one answer: `begin()` on a binding's cancellation port cancels the previous request
before it hands out the next signal, and a response that arrives after a newer request began — or
after unmount — commits nothing on either the resolve or the reject arm. `cancellation` supplies the
port factory if the host has its own primitive; the default is structural and needs nothing.

Eligibility is not the hook's answer. The session derives it once from the selected value and the
loaded domain and reports it as the field's or row's `invalidValue` (an `invalid-value` error), so a
selection the loader no longer offers is visible and **not wiped** (`[DATA-5.1.3]`). The binding
renders the items and the honest error; the host decides whether to clear the value.

## Layout, gates and steps

`useLayout()` returns the presentation channel's chrome: sections, steps, callouts and summary cards
with their messages, parameters and readouts. The array is identity-stable across an edit that moves
no visibility, message or readout, so the chrome around a form does not re-render on every keystroke.
`useLayoutNode(nodeId)` and `useSection(sectionId)` return a `LayoutSlice` for one node — `visible`,
`access` (the meet of its member fields' resolved answers), the resolved `text`, `readouts`, and the
visible blocking `errorCount` a collapsed accordion badge shows. A node or section the artifact does
not declare throws rather than rendering nothing.

`useGate(gateId?)` reads the primary gate when none is named and `undefined` when the artifact
declares no gate at all. The verdict is the derived state's own fold, so a badge and a submission
cannot disagree; `open` is a display convenience, never an authorisation.

`useWizard(initialStepId?)` reads one session-scoped cursor owned by `FormProvider`, changing it
only through the returned `setStepId` (which `next` and `previous` use). Every `useWizard()` caller
under the same provider shares one current step, one visited history and one checkpoint answer, so a
header and a footer that both call `useWizard()` stay in sync and a move from one moves both. The
first declared `initialStepId` seeds that shared cursor before any move places it; once seeded or
moved, later callers share the cursor as it stands. `visibleStepIds` drops hidden steps, and the
pure `nextVisibleStepId`/`previousVisibleStepId` answer where a move lands without moving anything: a
hidden middle step is skipped in both directions. `useStep(stepId)` states one step's visibility,
authored index and gate.

## Messages and the format-value port

`useMessage(key, params?)` and `useFormatMessage(locale?, formatValue?)` render the artifact's compiled
ICU MF1 messages through the runtime's own formatter, which carries its CLDR cardinal data: no host
locale database is read, so the same record renders the same text on Node, in a browser and on a
device whose ICU data differs or is absent. The locale is the resolved catalogue key, never the
requested tag. `useFormatMessage` also labels host data — an option loader's `labelKey`, for
example — so a key the catalogue does not declare renders as the key instead of throwing; one
unknown key a server returned must not crash the render. `useMessage` stays strict, because it is
only ever handed a key the artifact itself declared.

Canonical scalars interpolate as they are. A value whose wire spelling is not display text — a money
amount, a date, an instant, a `timeslot`, a percentage — is formatted by the host:
`formatValue(name, value, descriptor)` returns the text, or `undefined` for a kind this host does not
format, in which case the message falls back to its key rather than shipping an ISO date or a
minor-unit amount as prose. Wrap a date, instant or percentage so its meaning travels with it:

```tsx
const format = useFormatMessage('en', (name, value, kind) =>
  kind === 'date' ? formatDate(String(value)) : kind === 'money' ? formatMoney(value) : undefined,
);
format('record.due', { when: { value: '2026-03-01', descriptor: 'date' } });
```

`useFormState().dirtyFields` names every binding whose _record_ value moved from the session's
baseline, so editing one row of an array also names that row's binding and the container it belongs
to. The baseline is what the record held when the session opened, not what access delivered: a
`masked`, `hidden` or server-redacted value that becomes readable is not an edit, and neither is a
computed value. `initialValue` is the baseline as this device may read it, so it is `undefined` where
the access answer withholds the stored value. A binding whose value this device may no longer read
reports `dirty: false` — it cannot compare a value it cannot see, and the projection would not carry
it either.

Access comes from one of two first-class shapes, never both: the host's 4-level `overlay`
(`{ accessVersion, defaultAccess, allowMaskedRead?, rules[] }`), which the runtime resolves, or the
flattened `access` projection from a host that has already resolved access per reference.
`FormProviderProps` is a union over those two shapes, so supplying both is a TypeScript error; a
JavaScript caller that supplies both still throws `AccessSourceError`
(`code: 'ACCESS_SOURCE_INVALID'`), because one could be the stale answer. An unmentioned field
resolves to the fail-closed `read_only`.

`showErrors` (`'touched' | 'always' | 'submit'`, default `'touched'`) decides when a control
_reveals_ a failure it already evaluated; evaluation stays live under every policy. It is the
display policy, not React Hook Form's `mode`: there is no evaluation mode and no
`reValidateMode`, because every pass evaluates. `touched` reveals it once the binding was
visited — a blur or a deliberate write — `always` on the first pass, and `submit` once a submit
was attempted, so an untouched control is never announced invalid merely because the record it
opened with failed
a rule. A write the session refused (`errors` naming `row-key`) is shown immediately under every
rule: it answers something the user just did rather than a rule that decided on its own. The
[parity table](#react-hook-form-parity) states this beside the React Hook Form answer.

`ready` and the failure lists answer different questions. `ready` is the runtime's readiness: a
`required` rule the device cannot settle (`undetermined`, including a value the server withheld as
`redacted`) leaves it false. `errors`, `isValid` and `missingRequiredFields` state only decided
failures: a `required` error and a `missingRequiredFields` entry exist only for `missing`, so a
redacted but writable field is not accused of a failure the user did not cause and still shows as
editable. The `access` error is likewise about the resolved access (`masked`, `hidden`,
`write_only`) and never about a `redacted` value.

`maskedDisplay` is the host's text beside a `masked` value, keyed by `fieldId`; it is never
derived from the value or its length. `valueDisplay` is the host's locale text for a boolean, a
list or any other value whose canonical spelling is not display text.

A control bound to one row of an array passes the row's wire-typed key:
`useField('f_row_value', 'row_1')`. The integer row `1` and the text row `"1"` are two bindings
(`[IDENT-4.1.3]`); a field declared inside an array needs a row key, and one that holds no rows
refuses one.

`handleSubmit(onValid, onInvalid?)` performs the submit and returns the `Promise<void>` that
settles when it finishes: `void form.handleSubmit(save)` in an event handler, or `await` it in
async code. It coalesces a submission already in flight, touches only the bindings that block,
gates on the engine's `verdict`, and hands `onValid` the `onHide: "exclude"` projection of
committed state. A signature covering a withheld value refuses that projection
(`SIGNATURE_COVER_EXCLUDED`) and the returned promise rejects with `isSubmitting` cleared. A
verdict that is not `SUBMIT` runs `onInvalid(errors, blockers)` instead: `BLOCKED` names every
decided reason, while `UNDETERMINED` has none to name and states the open question in
`useFormState().undeterminedChecks`.

The deprecated `submitHandler(onValid, onInvalid?)` returns the same call as a thunk
(`() => Promise<void>`) for a handler that must be passed where an event callback is expected.
Prefer the promise form in new code.

## React Hook Form parity

Axiom is offered as a React Hook Form-class form layer, so the behaviours a team brings from
`react-hook-form` are stated here rather than left to be discovered. "Matches" means the behaviour
is present with the same meaning under Axiom's name; "diverges" means it is deliberately different,
and the reason follows the table.

| Behaviour                         | Axiom                                                                                                                          | `react-hook-form`                                                                    | Verdict                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Validation modes                  | `showErrors`: `touched` (default), `always`, `submit`. Evaluation is live under every policy.                                  | `mode` / `reValidateMode` decide when validation _runs_.                             | Diverges: reveal-only policy, no evaluation mode.                     |
| Per-field errors                  | `useField().errors`: a tagged array (`kind`, `messageKey`, `status`, `blocking`).                                              | `errors.field`: `{ type, message }`.                                                 | Diverges: tagged reasons, host translates the key.                    |
| Summary errors                    | `useFormState().errors`: the form-level blocking list, including screen reasons.                                               | `formState.errors`: every field's error.                                             | Diverges: per-binding errors stay on the binding.                     |
| `isDirty` / `dirtyFields`         | Same meaning; `dirtyFields` is a `bindingKey[]` in declaration order.                                                          | `dirtyFields` is a nested object keyed by name.                                      | Matches, with an array shape.                                         |
| `touchedFields`                   | Same meaning; a `bindingKey[]`; a blur on a binding no user write reaches is a no-op.                                          | Nested object keyed by name.                                                         | Matches, with an array shape.                                         |
| `isValid`                         | No decided blocking field error and no blocking gate. Deliberately narrower than `verdict`.                                    | No errors from the last validation.                                                  | Diverges: read `verdict` to gate a submission.                        |
| `isSubmitted` / `submitCount`     | Same meaning: whether a submit was attempted, and how many.                                                                    | Same.                                                                                | Matches.                                                              |
| `isSubmitting`                    | True while a submission is in flight; a second call coalesces rather than starting one.                                        | Same.                                                                                | Matches.                                                              |
| `isSubmitSuccessful`              | True when the last attempt reached `onValid` and it returned; cleared by the next attempt and by `reset()`.                    | Same.                                                                                | Matches.                                                              |
| `reset()` / `reset(values)`       | Restores the opening record, or re-baselines from `values`; clears touched, dirty, submit counters and errors; never submits.  | Same, plus `keep*` options.                                                          | Matches, without `keep*`.                                             |
| `getValues()`                     | The committed record, copied: includes hidden and `write_only` values. `exportSubmission()` is the projection to send.         | The current values.                                                                  | Matches, with one record per session.                                 |
| `setValue`                        | Evaluates live, marks dirty by comparing to the baseline, never touches. The control throws a refusal; the handle returns one. | `shouldValidate` / `shouldDirty` / `shouldTouch` flags.                              | Diverges: one behaviour, no flags.                                    |
| `handleSubmit(onValid,onInvalid)` | `onValid` only on `SUBMIT`; `onInvalid` names the blockers; in-flight coalesced; returns a `Promise<void>`.                    | Returns an event handler.                                                            | Diverges: await the promise; `submitHandler` keeps the handler shape. |
| `onInvalid` on an undecided form  | Called with empty lists; the open question is `undeterminedChecks`.                                                            | Not reached by an async check that has not settled.                                  | Diverges: `verdict` and `undeterminedChecks` carry it.                |
| Focus first error / `setFocus`    | No focus API and no DOM. `firstErrorBindingKey` names the binding; `a11y.controlId` is the element to focus.                   | `setFocus(name)` and focus-on-failed-submit.                                         | Diverges: the host focuses; the binding names the target.             |
| Arrays                            | `append`, `insert`, `remove(rowKey)`, `move`, `moveRow`, `replace`. Row identity survives a move; errors stay with the row.    | `append`, `prepend`, `insert`, `remove(index)`, `swap`, `move`, `replace`, `update`. | Matches, minus three composites.                                      |
| Deferred server check             | A `deferred` error (`status: "DEFERRED"`, non-blocking) plus `hasDeferredChecks`; `a11y.busy` only while submitting.           | An async validator the form awaits before `onValid`.                                 | Diverges: the submission is the handoff, not a client wait.           |

The reasons the model does not support a closer match:

- **`handleSubmit` returns the submission promise.** React Hook Form's `handleSubmit` returns an
  event handler. Axiom returns the `Promise<void>` so a caller can await the transport it started,
  and a handler that must be passed directly to `onSubmit` uses the deprecated `submitHandler`
  alias for the thunk shape.
- **Validation modes are display, not evaluation.** The runtime derives the whole record on every
  pass, so `invalid` and `isValid` are always current; a mode that suppressed evaluation would
  throw that away and require a second validation engine in React. `showErrors` therefore
  names only when a decided failure is _shown_.
- **Errors are tagged reasons, not `{ type, message }`.** A `validate` failure carries the
  artifact's `messageKey` and `status`, a missing value names its binding, a gate item names the
  gate, and a screen names the screen. There is no single `type`/`message` pair that can hold
  those, and the library ships no words: the host translates the key.
- **`isValid` is not the submission gate.** A record-scope rule or an undecidable check can leave
  `isValid` true while `verdict` is `BLOCKED` or `UNDETERMINED`. One verdict folds the report, the
  gates and local readiness; making `isValid` a second copy of it would lose the distinction
  between "nothing a control shows is wrong" and "this record may be submitted".
- **`setValue` has one behaviour.** The value is evaluated on the next pass whatever the caller
  intended, dirty is a comparison against the record's baseline rather than a flag, and a write is
  not a visit. Flags that suppress those would let a control render a state the record does not
  hold. The control and the handle agree: both evaluate, both mark dirty when the value moves,
  both reveal under `onChange`, and neither touches.
- **No `setFocus` and no focus-first-error.** The package renders no elements and is used on React
  Native and Hermes as well as the web, so it cannot own a focus call. `useFormState()` names the
  first visible binding with a blocking error (`firstErrorBindingKey`) and each binding states
  `a11y.controlId`; a host focuses it after a failed submit. That binding is visible by
  construction; it may be disabled by a failed `enabled` rule, and Axiom reports the blocker
  rather than hiding it — an artifact that requires a value it also disables is a design error the
  user cannot repair.
- **Arrays are identity-addressed.** `remove` names a row's key rather than its index, because a
  key is what survives a reorder. `prepend` is `insert(0, value)`, `swap` is two `move` calls, and
  `update(index, value)` is `remove` + `insert`; each composition keeps the identity rule visible
  instead of adding a fourth way to name a position. `replace` is present.
- **A deferred check is a handoff, not a client wait.** A `server`-tier rule is reported as
  `deferred`, the summary sets `hasDeferredChecks`, and the submission carries the open question
  to the server, which decides again. The client never claims it passed: the binding's `errors`
  keeps the `deferred` entry and `a11y.busy` is true only while a submission that may settle it is
  in flight. An undecidable _requirement_ is the stronger case — `verdict` is `UNDETERMINED` and
  `onValid` does not run.

## Text direction

`useDirection(locale?)` returns `'ltr' | 'rtl'` for the locale the form renders. It resolves the
request through the artifact's catalogue exactly as `useFormatMessage` does — an undeclared locale
falls back to the document default, and a single-locale artifact answers its one locale — then asks
the runtime's vendored CLDR script map (`directionOf`). The map is script-first: `ar` and `he` are
right-to-left, `ar-Latn` and `sd-Deva` are left-to-right, and `en-Arab` is right-to-left. No
`Intl` is read, so the answer is the same on Node, a browser and Hermes.

The host paints the answer; the library does not mutate the document. Put `dir` and `lang` on the
element that holds the text, and switch them with the same locale value the messages use:

```tsx
const direction = useDirection(locale);
const fields = useFields();
const translate = useFormatMessage(locale);
return (
  <section dir={direction} lang={locale}>
    <RenderedForm fields={fields} translate={translate} />
  </section>
);
```

Changing `locale` re-renders that wrapper; the `FormProvider` session and its values are not
remounted. A page with two forms in different directions therefore needs no document-level `dir`.

## The bindings are not a security boundary

The bindings — and the `overlay`/`access`, `redacted`, `sessionWrites` and `maskedDisplay` props —
only reflect an access decision the host already made. A principal can read everything the device
holds and submit anything it chooses, so `visible`, `readOnly`, `disabled`, `setValue`'s refusals
and `WriteRefusedError` are **UI consistency and presentation**, never protection or enforcement.
`useFormState().ready` is a client readiness answer, never a submission authorisation: the server
decides again. Redact on read and authorise on write in the API (`[ACCESS-7.1.1]`–`[ACCESS-7.1.6]`).

## Errors and limits

Refusals throw, never silently pass:

- A hook called outside a `FormProvider` throws; an unknown `fieldId` throws; a field declared
  inside a record array needs a row key, and a field that holds no rows refuses one. The
  declaration cannot check which field a binding names — the artifact is runtime data — so a row
  key on a scalar field is a runtime refusal, not a compile error.
- A provider mounted with a different `compiled` artifact than the session's throws; mount a new
  provider instead.
- `field.setValue` throws `WriteRefusedError` carrying the runtime's write code — `ACCESS_DENIED`
  (including every `user` write to a `signature_ref`), `DISABLED`, `ROW_UNADDRESSABLE` or
  `INVALID_VALUE`. `INVALID_VALUE` is a value the wire contract cannot carry (for example a number
  where a decimal string is declared, or the half-typed decimal `"1."`); the boundary parse that
  refused it is the error's `cause`, so the path survives the translation. Use `useBufferedInput`
  for a text control whose keystrokes pass through such spellings; a control that calls `setValue`
  directly must hold its own draft. A write that would give two rows one identity is the exception:
  the record never takes it, so `setValue` returns without throwing and the binding reports a
  non-blocking `row-key` error with `showError` and `a11y.invalid` set, which the next accepted
  write, a structural change to its array, or a reset clears.
- `useAsyncOptions` on a field that declares no `host` source throws; so does `useFieldArray` on a
  field that holds no rows, and `useLayoutNode`/`useSection` on an id the layout does not declare.
- `useStep` on a step id the artifact does not declare answers `{ visible: false, index: -1 }`
  rather than throwing: a host may render a step list against an artifact that predates one step,
  and hiding it is the safe answer.
- `useWizard().setStepId` on a step the artifact does not declare throws; a declared-but-hidden
  step is accepted and the published cursor reconciles to the nearest visible step, so a host
  never renders a blank page.
- An option loader that resolves a malformed page (no `items` array, an item without a `labelKey`, a
  `nextCursor` that is neither string nor `null`) surfaces an `error` on the page list rather than
  loading nothing silently.
- The handle's own `setValue`/`setNull`/`removeValue`/`batch` return the engine's tagged outcome
  instead of throwing, for a host that branches on a refusal.

Access is fail-closed: a field the access source does not mention resolves to `read_only`, so a form
meant to be editable must say so.

## Environment

React 19 only. The package publishes `react-native`, `browser` and default export conditions and
implements `getServerSnapshot`, so it also renders during server rendering. It deliberately does
not depend on `react-dom` or `react-native`, does not use the DOM, and does not import the
compiler: the build is compiler → runtime ← react.

The hooks are React Compiler compatible: renders are pure, props and state are never mutated, refs
are never read or written during render, and no component or hook is created inside another
component.

## Links

- [Root README](https://github.com/AZX-PBC-OSS/axiom/blob/main/README.md)
- [Access semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/access-v1.md), [rules](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/rules-v1.md)
  and [the session contract](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/engine-v1.md)
- [Web example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/web) — the generic renderer over the committed CLI-compiled fixtures
- [React Native example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/mobile-rn-expo)
