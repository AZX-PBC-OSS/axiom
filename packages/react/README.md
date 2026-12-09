# @azx-pbc/axiom-react

Headless React 19 hooks over `@azx-pbc/axiom-runtime`. Wrap your form in `FormProvider` to manage a session over a compiled schema, then read per-field state (value, access, visibility, enabled, required, computed values, errors, and stable setters) and form-level submit/reset controls through hooks.

If you are coming from `react-hook-form`, see [React Hook Form parity](#react-hook-form-parity) for an exact comparison of what works the same and what differs. This package ships zero controls, zero CSS, and zero DOM imports, so it works identically on React 19 Web and React Native `>=0.78`. It depends only on `@azx-pbc/axiom-runtime` and never bundles the schema compiler.

## Install

```sh
pnpm add @azx-pbc/axiom-react react@^19
# or: npm install @azx-pbc/axiom-react react@^19
```

`react@^19` is a peer dependency. Tooling requires Node `>=24`, and the hooks run anywhere React 19 runs.

For a five-minute install-to-render walkthrough including evaluation and publish checks, see [`docs/integration/README.md`](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/README.md).

## Quickstart

Pass a compiled schema produced at build time or on your server into `FormProvider`:

```tsx
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';

/** Fields the user can edit. Unlisted fields default to `read_only`. */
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

Subscriptions are granular: editing one field re-renders only that field and any computed fields or rules that depend on it.

### Key rules when building custom controls

- **Read `field.text` for display**: `field.value` is a typed union (money is an object, empty authored values are `null`), whereas `field.text` gives a ready-to-render string across every type (`maskedText` for withheld values, computed output for computed fields, scaled money text, and `''` when omitted). For structured controls, use `useFieldValue` to branch on a tagged union.
- **Gate interactive inputs on `field.mayWrite`**: Computed fields and `signature_ref` fields can have `enabled: true` while blocking user writes. When `mayWrite` is `false`, render static text (or disabled controls) for selects, checkboxes, and buttons so clicks do not trigger `WriteRefusedError`. Text inputs are the one exception: when access is specifically `read_only`, you can keep `<input readOnly />` focusable and copyable.
- **Never render an input for a `masked` field**: When access is `masked`, `value` is omitted and `maskedText` contains the placeholder string you passed in `maskedDisplay` (or `''` if omitted). Render that static text instead of an input or `useBufferedInput`, and include a screen-reader notice (visually hidden text or `aria-description`) explaining that the value is withheld.
- **Use `field.a11y` for element ids**: Read `controlId`, `errorId`, and `descriptionId` from `field.a11y` instead of using `bindingKey` directly (natural row keys can contain whitespace, which breaks HTML ids). `descriptionId` is defined only when the field has a `descriptionKey`. `a11y.busy` is `true` only while a submission settling a server-tier check is in flight.

## Public surface

| Export                                                                              | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FormProvider`                                                                      | Opens one form session per mount and provides context to descendant hooks. Its `renderError` prop replaces the painted subtree when a descendant throws while rendering.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `FormErrorBoundary` / `renderErrorDetail` / `useHasHostRenderError`                 | The error boundary the provider mounts, the guarded `unknown`-to-text conversion every renderer states a failure's detail with, and the flag a renderer reads to learn whether the host already supplied a `renderError` of its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `useField(fieldId, rowKey?)`                                                        | Returns the frozen `FieldProps` for one field or array row field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `useFieldVisible(fieldId, rowKey?)`                                                 | Returns a binding's effective visibility (`boolean`) and notifies only when visibility flips (with `reset()` clearing the baseline so subscribers re-sync once on the next publish). Container members (`record`, `records`) guard on this hook instead of `useField` so edits to children do not re-render container subtrees.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useFormState()`                                                                    | Returns `FormSummary`: dirty and touched fields, validity, readiness, submit counters, errors, and blockers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `useForm()` / `useFormHandle()`                                                     | Returns the stable `FormHandle` (submit, reset, export, and session methods) without subscribing to re-renders.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useFormRuleTargets()`                                                              | Returns the rule-to-control map a warning dialog links a reported `ruleId` through: one entry per rule that decides exactly one binding. It answers identically under `FormProvider` and `PreviewFormProvider`, so a host renders warnings without reading a draft document or the artifact's raw rule list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `useBindingAttempt(writer, retire)`                                                 | Owns one binding's asynchronous work: `begin(onAbort?)` starts an interaction and returns the epoch it owns, `owns(epoch)` answers whether its answer still belongs to the mounted control and the record it is bound to, and `finish(epoch)` releases a settled interaction's abort callback. A newer `begin()`, a writer change (a `reset()`) or an unmount invokes the registered `onAbort`, so host work that is still open can be dismissed; unmount never retires, and the guard re-arms under StrictMode.                                                                                                                                                                                                                                                                                                                                                                                             |
| `useWatch(fieldId, rowKey?)`                                                        | Subscribes to one field's `ValueState` only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `useFormValueDisplay()`                                                             | Returns the `valueDisplay` prop the nearest `FormProvider` or `PreviewFormProvider` was given (`undefined` when none), so every renderer consults one value-display source without the host cloning copy contexts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `useOptionalFormValueDisplay()`                                                     | The same port for an adapter that paints a tree which need not sit under a session (a host-built `LayoutTree`), answering `undefined` where `useFormValueDisplay()` refuses.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `useFieldValue(fieldId, rowKey?)`                                                   | Returns a field's value tagged by type (`absent`, `unreadable`, `text`, `integer`, `boolean`, `money`, `timeslot`, `reference`, `list`, `record`, or `opaque`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useSchema()` / `useFields()` / `useFormFields()` / `useIdPrefix()`                 | Reads the compiled schema, its field declarations (ready for `renderLayout`), and the session's element-id prefix (needed by `renderErrorSummary` and custom markup). `useFormFields()` answers the same declarations array as `useFields()` under either provider; it is the name a renderer reads when its `fields` prop is omitted, so `@azx-pbc/axiom-web` paints a compiled schema and a draft preview identically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `fieldDomId` / `fieldErrorId` / `fieldDescriptionId`                                | Builds safe element ids from `(idPrefix, bindingKey)` by percent-encoding the key so multiple forms never collide and whitespace in natural row keys stays valid in HTML.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `useFieldArray(arrayFieldId)`                                                       | Returns identity-stable `rows` (`RowRef[]`), array operations (`append`, `insert`, `remove`, `move`, `moveRow`, `replace`), and `mutations` permissions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `useUnaddressedRowKeys(values)`                                                     | React keys for the rows of a list the engine holds no row identity for (a `media_ref[]` inside a repeating record row): `keys` positionally, and `expectRemoval(index)` / `expectAppend(value)` to call before the write that removes or appends a row so the survivors keep the keys they had.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useBufferedInput(fieldId, format, rowKey?)`                                        | Manages raw keystroke drafts for formatted text inputs (`text`, `dirty`, `parseKind`, `parseError`, `parseErrorParams`, `setText`, `commit`, `onBlur`, `reset`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `useAsyncOptions(fieldId, rowKey?, pageSize?)`                                      | Connects a paginated async option loader (`items`, `offered`, `loading`, `resolved`, `error`, `hasMore`, `cursor`, `loadMore`, `reload`, `search`, `basisSignature`). Defaults `pageSize` to `DEFAULT_OPTION_PAGE_SIZE` (50).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `useGate(gateId?)`                                                                  | Returns the named gate (or primary gate) with `status`, `outcome`, `items`, and `open`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `useLayout()` / `useLayoutNode(nodeId, format?)` / `useSection(sectionId, format?)` | Reads layout presentation nodes (`visible`, `access`, `text`, `messageKey`, `messageParams`, `readouts`, `hasErrors`, `errorCount`). Pass a formatter from `useFormatMessage` to format non-default locales or structured params.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `renderLayout(input)`                                                               | Builds a framework-neutral render tree of sections, groups, wizard steps, controls, callouts, summary cards, and repeating records from `{ layout, fields, translate, stepId? }`. Passing `stepId` narrows a wizard node and sets `RenderWizardNode.currentStepId`. Use `renderErrorSummary` separately to render the blocking error summary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `renderErrorSummary(input)`                                                         | Returns one `error_summary` node (or `undefined` when nothing blocks) from `{ fields, errors, translate, idPrefix }`. Pass `useIdPrefix()` as `idPrefix` so each `RenderErrorItem.targetId` links to the matching control id.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `renderValueText(value, valueDisplay?)`                                             | Converts a wire value to display text without calling `Intl`. Pass `valueDisplay` to format booleans, lists, money, or dates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `renderFieldText(field, valueDisplay?)`                                             | Formats a field's display text from `maskedText`, computed value, or stored value without calling `Intl`. Booleans and lists require `valueDisplay`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `useWizard(initialStepId?)` / `useStep(stepId)`                                     | Shares one wizard cursor across all callers under the same `FormProvider`, skipping hidden steps automatically, and reads per-step visibility, index, and gate status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `useMessage(key, params?)` / `useFormatMessage(locale?, formatValue?)`              | Renders compiled ICU MF1 messages using bundled CLDR plural rules with zero `Intl`, delegating dates, instants, money, timeslots, and percentages to `formatValue`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `useDirection(locale?)`                                                             | Returns `'ltr' \| 'rtl'` for the resolved locale using the runtime's bundled CLDR script map (`directionOf`). Apply `dir` and `lang` to your form container element.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `getInputHints(control)`                                                            | Returns cached Web and React Native keyboard/autofill hints for a control.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `FormProviderProps`                                                                 | Props for `FormProvider`: `compiled`, `initialValues`, optional `idPrefix` (defaults to React's `useId()`), `idFactory` (required for `assigned` arrays), `rowManifest`, `context`, `overlay` or `access`, `redacted`, `sessionWrites`, `env`, `showErrors`, `maskedDisplay`, `valueDisplay`, `optionSources`, `cancellation`, `defer`, `onPublish`, `onWriteProposed`, and `children`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `seededIdFactory(seed)`                                                             | Deterministic `IdFactory` (`seed_1`, `seed_2`, ...) with zero clock or randomness, ideal for matching SSR and client hydration. Use distinct seeds across sessions whose records may be merged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `FieldProps`                                                                        | Complete per-field snapshot: `fieldId`, `rowKey?`, `bindingKey`, `descriptor`, `value`, `text`, `initialValue`, `access`, `visible`, `enabled`, `mayWrite`, `disabled`, `readOnly`, `required`, `rowCount?`, `countViolation?`, `computation`, `unavailableOptions?`, `messages`, `errors`, `visibleErrors`, `readOnlyDiagnostics`, `invalid`, `showError`, `touched`, `dirty`, `maskedText`, `withheld`, `withheldReason?`, `a11y`, `hints`, `signature`, `setValue`, `trySetValue`, `onChange`, `setNull`, `removeValue`, `onBlur`.                                                                                                                                                                                                                                                                                                                                                                        |
| `FieldError`                                                                        | Tagged error union (`validate`, `deferred`, `required`, `cardinality`, `invalid-value`, `access`, `gate`, `screen`, `row-key`). `required` fires only for decided `missing` values (never `undetermined`), `cardinality` reports `minItems`/`maxItems` violations, `access` reports `masked`/`hidden`/`write_only` withholding, and `row-key` immediately flags duplicate natural row keys without overwriting the valid value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `FormSummary`                                                                       | Form-level state: `isDirty`, `dirtyFields`, `touchedFields`, `isValid`, `isSubmitted`, `isSubmitting`, `isSubmitSuccessful`, `submitCount`, `errors`, `firstErrorBindingKey`, `blockers`, `missingRequiredFields`, `hasDeferredChecks`, `ready`, `verdict`, `pendingProposal`, `verdictStated`, `verdictSequence`. `verdictStated` is `true` after every refused submit (a validation refusal or an export refusal) and returns to `false` on the next committed user value or structural write, or on `reset()`; `verdictSequence` counts refused verdicts monotonically, so a host distinguishes a fresh refusal from one it already announced.                                                                                                                                                                                                                                                            |
| `FormHandle`                                                                        | Imperative methods: `handleSubmit` (returns `Promise<void>`), `submitHandler` (deprecated thunk), `reset`, `exportSubmission`, `getValues`, `getRowManifest`, `getField`, `getState`, `getReport`, `batch`, `setValue`, `setNull`, `removeValue`, `setContext`, `setEnv`, `setAccess`, `explainField`, `inspectFieldDeps`, `propose`, `applyProposal`, `discardProposal`. `getRowManifest()` returns a defensive copy of the committed session's assigned-row identity manifest for host draft persistence alongside `getValues()` (not access-filtered; withheld assigned arrays retain their ids). `getReport()` reads the committed session's sealed report directly (the read-only door: nothing is staged, nothing mutates), so a host inspecting rule decisions asks here rather than staging an empty change set through `propose`; a preview states the same facts without either deployment digest. |
| `InputHints`                                                                        | Platform hints: `control`, `web` (`type`, `inputMode`, `autoComplete`), `native` (`keyboardType`, `textContentType`, `autoCapitalize`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `FieldValue` / `RenderWizardNode` / `RenderErrorItem`                               | Tagged field value union, wizard render node with `currentStepId`, and error summary item with `targetId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `PublishTrace`, `ShowErrorsPolicy`, `FieldA11y`, `AccessSourceError`                | Observer trace type, error-reveal policy union, accessibility id bag, and dual-access-source error class.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

`AsyncOptionList` also includes `resolved` (true once a page loads, even if empty), `readable` (false when a withheld dependency prevents loading), and `meta` (the resolved page's own metadata, such as the time zone a slot page was answered for; `undefined` until a page resolves, and cleared with the pages on a dependency change, search reset, reload, revocation, or the last consumer unmounting). Across `loadMore()` within the same basis and query, `meta` is sticky: omitting `meta` on an appended page preserves the prior page's metadata, a non-empty `meta` replaces it whole, and an explicit `{}` clears it to `undefined`.

### Live props, imperative updates, and staged proposals

Changing `overlay`/`access`, `redacted`, `sessionWrites`, `context`, `env`, `showErrors`, or `maskedDisplay` on `FormProvider` re-evaluates the session while preserving entered values. Mount-only props (`initialValues`, `compiled`, `idPrefix`, `idFactory`, `rowManifest`, `optionSources`, `cancellation`, and `defer`) are read once; change the provider's React `key` to start a fresh session with new values.

Imperative updates (`setAccess`, `setContext`, `setEnv`) persist across re-renders unless the corresponding prop is passed on `FormProvider`, in which case the prop takes precedence.

Passing `onWriteProposed` enables staged writes for configurator workflows. If a user edit introduces a blocker that offers alternatives, the write is staged and sent to `onWriteProposed` instead of committing immediately. You can also call `form.propose(operations)` directly. Commit a proposal with `form.applyProposal(proposal)` or cancel it with `form.discardProposal(proposal)`. Only one proposal can be pending at a time: a newer qualifying write supersedes the previous one (`PROPOSAL_SUPERSEDED`), and applying an outdated proposal fails with `STALE_BASIS`. `useFormState().pendingProposal` exposes only the `sequence` and `binding` of a pending proposal.

## Arrays and row keys

`useFieldArray(fieldId)` returns an ordered `rows` list whose `RowRef` objects keep stable references across reorders. Typing inside one row re-renders only that row's `useField` hook, not the whole list. `mutations` indicates which operations (`append`, `insert`, `remove`, `move`, `replace`) are currently permitted.

`append` and `insert` validate values against the item schema and throw `WriteRefusedError` if disallowed. `remove(rowKey)` and `moveRow(rowKey, toIndex)` target rows by key so concurrent reorders never hit the wrong row; `move(fromIndex, toIndex)` moves by position. `replace(values)` replaces the full array in one commit, keeping existing `RowRef` objects for surviving natural keys and minting fresh ids for new `assigned` rows.

Note that an empty array `[]` counts as a present value for a `required` rule. To require at least one row, set `minItems: 1` on the array field:

```json
{
  "fieldId": "f_lines",
  "primitive": "array",
  "minItems": 1,
  "rowKey": { "mode": "assigned" },
  "fields": [{ "fieldId": "f_line", "primitive": "string", "control": "text" }]
}
```

A list declared inside a repeating record row has no row identity of its own: its rows would need the parent row as a cursor, so the engine reports no `addressableRows` for it and `useFieldArray` refuses the binding. Key those rows with `useUnaddressedRowKeys(values)`, and call `expectRemoval(index)` or `expectAppend(value)` immediately before the corresponding write. The survivors keep their keys; a key derived from the value alone cannot tell two identical rows apart once one of them is removed.

Pass `(fieldId, rowKey)` to `useField`, `useWatch`, `useFieldValue`, and `useAsyncOptions` when targeting a row field. For `useBufferedInput`, `rowKey` is the third argument because `format` is required: `useBufferedInput('f_row_value', { kind: 'phone' }, rowKey)`.

```tsx
const rows = useFieldArray('f_lines');
rows.rows.map((row) => <RowControl key={row.bindingKey} rowKey={row.rowKey} />);
rows.mutations.append ? (
  <button type="button" onClick={() => rows.append({ f_line: null })}>
    Add line
  </button>
) : null;
```

### Managing `assigned` row ids

For arrays with `rowKey: { mode: 'assigned' }`, your app provides `idFactory` on `FormProvider` (`[IDENT-2.1.2]`). Mounting without `idFactory` fails with `ID_FACTORY_REQUIRED`, and every returned id must be unique within the array. Call `form.getRowManifest()` to capture a defensive copy of the committed session's assigned-row identity manifest alongside `form.getValues()`, and replay it via `rowManifest` when reopening the draft so sessions sync and merge rows by id instead of array index (`[IDENT-3.1.2]`). Like `getValues()`, `getRowManifest()` is host persistence bookkeeping rather than an access-filtered view: a `hidden` or `masked` assigned array, or a `write_only` value the session wrote, retains its ids (while an assigned array whose identity is unreconciled is absent from the returned record), so do not use it to render row counts or diagnostics for withheld containers, and align entries with the projected rows if persisting a subset from `exportSubmission()`.

For SSR hydration, create a fresh `seededIdFactory(seed)` with the same seed on both server and client during render (creating it inside render prevents React StrictMode double-mounts from shifting ordinals). When resuming a saved draft, pass its saved `rowManifest` and configure `idFactory` to generate fresh ids that will not collide with existing entries in the manifest.

## Buffered text inputs

`useBufferedInput` handles inputs where intermediate keystrokes are not valid wire values (such as `12.`, `-`, or `2026-03`). Valid entries commit canonically, incomplete drafts stay in the buffer, and invalid entries expose a localized `parseError` key and `parseErrorParams`. External updates sync into the buffer only while `dirty` is `false`. Because `dirty` compares parsed values, typing `1,200.00` over `1200` keeps the typed text while reporting `dirty: false`.

Supported formats are `decimal`, `integer`, `money` (reads required `currency` and `scale` from the field schema), `phone` (E.164), and `date` (civil `YYYY-MM-DD`, rejecting impossible calendar dates).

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

`input.onBlur` commits and marks the field touched (revealing errors under `showErrors: 'touched'`). `input.commit()` commits on Enter without marking the field touched.

## Option sources

- **Field-backed options (`optionSource: { kind: 'field', fieldId }`)**: Reads options from another array field in the form. If access withholds the source field, eligibility stays undecided. Clearing the source list flags any remaining selection as `invalidValue` without erasing it.
- **Async loaders (`optionSource: { kind: 'host', sourceId, dependsOn? }`)**: Calls the loader registered under `optionSources[sourceId]`. Requests are keyed by source, `dependsOn` values, row key, `recordDate`, and access version. Your backend endpoint must return only options the current user is allowed to select (`[ACCESS-7.1.1]`). Editing a dependency reloads only affected bindings; reordering rows triggers no reload.

Calling `list.search(text)` trims and caps the query at 200 code points, cancels any in-flight request, and debounces for 250 ms using the `defer` timer passed to `FormProvider` (use `browserDefer` from `@azx-pbc/axiom-web` in browsers). `offered` keeps previously verified options across filtered searches so typing a search query does not invalidate the currently selected value.

Stale responses arriving after a newer request or after unmount are discarded automatically via the cancellation port. If a previously selected value is no longer in the loaded domain, Axiom marks it with an `invalid-value` error while keeping the user's value visible (`[DATA-5.1.3]`).

## Layout, gates, and wizards

`useLayout()` returns sections, steps, callouts, and summary cards with resolved messages and readouts. Its reference stays stable across edits that do not change visibility, text, or readouts. `useLayoutNode(nodeId)` and `useSection(sectionId)` return one node's `LayoutSlice` (including `visible`, `access`, `text`, `readouts`, and blocking `errorCount` for collapsed section badges), throwing if the id does not exist.

`useGate(gateId?)` reads the named gate (or primary gate), returning `undefined` if the schema declares no gates. `open` is a UI display helper.

`useWizard(initialStepId?)` shares one session-level step cursor across all components under `FormProvider`, keeping headers, sidebars, and footers in sync. `visibleStepIds`, `nextVisibleStepId`, and `previousVisibleStepId` automatically skip hidden steps. `useStep(stepId)` returns `{ visible: false, index: -1 }` for undeclared step ids so step lists degrade gracefully against older schemas.

## Previews over an opaque draft

`<PreviewFormProvider preview={source} ...>` opens a form session over a `PreviewFormSource` instead of a compiled schema. The source is the draft handle an authoring tool produces: it names `previewOnly`, `sourceHash`, `datasetHash`, `schemaId`, `fields`, its locales, its rule reads and rule targets, and its message and layout doors, and carries none of the three facts an artifact is read from: no `CompiledSchema`, no `reportHash`, no `behaviorHash`. `useSchema()` and the typed-artifact binding doors refuse under a preview, and every report-bearing door (`getReport()`, `propose`, proposals, `explainField()`) answers with the digest-free facts.

Every standard untyped hook and renderer path that works under `FormProvider` works identically under `PreviewFormProvider`, so a renderer such as `@azx-pbc/axiom-web` mounts over a draft with no preview-specific copy of itself. Hosts pass the standard session props (`initialValues`, `overlay`/`access`, `redacted`, `sessionWrites`, `env`, `valueDisplay`, `optionSources`, and the rest) exactly as they do for a deployment. The preview source and producer types withhold both digests: no draft acquires a deployment answer while it is still a draft. `useFormRuleTargets()` reads the handle's `ruleTargets`, so the rule-to-control map a warning dialog links through is the same under a build and a draft.

`sourceHash` and `datasetHash` are the two identities a live session is a session of. A host that recompiles its draft for another locale (a new handle object with the same two identities) gets a session that repaints immediately with the new words and layout, keeping the values entered so far, the wizard step and the assigned row keys. A handle whose `sourceHash` or `datasetHash` moved is a different draft, or the same draft compiled against different tables, and the provider refuses it in place rather than evaluating the host's new rules against the record it holds: mount a new provider (a new key) for that.

A successful `@azx-pbc/axiom-builder` `compilePreview()` handle is structurally this source, so a host hands it straight to the provider and never casts it:

```tsx
import type { ReactElement } from 'react';
import {
  PreviewFormProvider,
  seededIdFactory,
  useFormatMessage,
  useLocaleAttributes,
} from '@azx-pbc/axiom-react';
import type { PreviewSuccess } from '@azx-pbc/axiom-builder';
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
}): ReactElement {
  return (
    <PreviewFormProvider
      key={`${props.preview.sourceHash}:${props.preview.datasetHash}:${props.recordId}`}
      preview={props.preview}
      initialValues={props.record}
      access={props.access}
      idFactory={seededIdFactory(props.preview.sourceHash)}
    >
      <DraftForm locale={props.locale} />
    </PreviewFormProvider>
  );
}
```

The declaration array `useFormFields()` answers is the handle's own `fields`, and the session's messages, locale resolution and layout come from the handle's `formatMessage`, `resolveLocale` and `evaluateLayout`, so the painted draft is the document the author is editing rather than a last-good build. Pass the author session's access projection as shown; omitting every access source intentionally paints a read-only form. The key opens a fresh session when the draft, the tables it was compiled against, or the record changes, not when the preview locale does (a recompile for another language repaints the open session in place), and the seeded factory supplies assigned-row ids. When reopening a saved record, pass its `rowManifest` too so existing assigned-row keys replay, and use a different `idFactory` seed from the one that minted those keys so an appended row cannot collide with them.

## Localized messages and value formatting

`useMessage(key, params?)` and `useFormatMessage(locale?, formatValue?)` format compiled ICU MF1 messages using bundled CLDR cardinal plural rules with zero `Intl` calls. `useMessage` throws on unknown keys (for schema-authored keys), while `useFormatMessage` falls back to returning the key string (safe for dynamic labels from async option loaders).

Canonical scalars interpolate directly. For structured values like money, dates, instants, timeslots, or percentages, pass a `formatValue(name, value, descriptor)` callback:

```tsx
const format = useFormatMessage('en', (name, value, kind) =>
  kind === 'date' ? formatDate(String(value)) : kind === 'money' ? formatMoney(value) : undefined,
);
format('record.due', { when: { value: '2026-03-01', descriptor: 'date' } });
```

### Dirty tracking, access sources, and error display

`useFormState().dirtyFields` lists every field whose value differs from the initial record (including both a modified row field and its parent array). Computed fields and access changes that reveal previously hidden values do not mark fields dirty. Unreadable fields report `dirty: false` and `initialValue: undefined`.

Pass either `overlay` (`{ accessVersion, defaultAccess, allowMaskedRead?, rules[] }`) or a pre-resolved `access` array to `FormProvider`, never both (passing both fails at typecheck and throws `AccessSourceError` with `ACCESS_SOURCE_INVALID` at runtime). Any unmentioned field defaults to `read_only`.

`showErrors` (`'touched' | 'always' | 'submit'`, default `'touched'`) controls when evaluated errors become visible in `visibleErrors` and `showError`; rule evaluation always runs live. Duplicate `row-key` errors show immediately under every policy.

`ready` differs from `errors`/`isValid`: `ready` becomes `false` whenever a `required` rule is `undetermined` (for example, on a server-redacted field), while `errors` and `missingRequiredFields` include only decided `missing` failures so users are not blamed for server-withheld data.

Row fields take wire-typed row keys: `useField('f_row_value', 'row_1')`. Integer `1` and string `"1"` are distinct bindings (`[IDENT-4.1.3]`).

`handleSubmit(onValid, onInvalid?, options?)` returns a `Promise<void>`, coalesces concurrent clicks, touches only blocking fields, checks the engine's `verdict`, and passes the `onHide: "exclude"` submission projection to `onValid`. If a signature covers a withheld value (`SIGNATURE_COVER_EXCLUDED`), the promise rejects and resets `isSubmitting`; pass `options.onExportRefused` to receive that refusal as an `AxiomError` and resolve instead, so an export refusal never reads like a throwing handler (only the export is guarded: a throw or rejection from `onValid` or `onInvalid` still rejects). Either way the refusal is announced in the summary: `verdictStated` turns `true` and `verdictSequence` increments on every refused submit, and `verdictStated` returns to `false` when a later submit reaches `onValid`, on the next committed user value or structural write, or on `reset()`, without clearing during submit's own touched or submitting snapshot transitions. When `verdict` is `BLOCKED`, `onInvalid(errors, blockers)` receives the blocking reasons; when `UNDETERMINED`, `onInvalid` receives empty lists and `useFormState().undeterminedChecks` lists the open checks. Prefer `handleSubmit` over the deprecated `submitHandler` thunk.

## React Hook Form parity

Teams migrating from `react-hook-form` can use this table to see what matches and what works differently:

| Behaviour                         | Axiom                                                                                                                                             | `react-hook-form`                                                                    | Verdict                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Validation modes                  | `showErrors`: `touched` (default), `always`, `submit`. Evaluation is live under every policy.                                                     | `mode` / `reValidateMode` decide when validation runs.                               | Diverges: display-only policy; evaluation is always live.                          |
| Per-field errors                  | `useField().errors`: tagged array (`kind`, `messageKey`, `status`, `blocking`).                                                                   | `errors.field`: `{ type, message }`.                                                 | Diverges: typed error objects with message keys.                                   |
| Summary errors                    | `useFormState().errors`: form-level blocking list, including screen reasons.                                                                      | `formState.errors`: every field's error.                                             | Diverges: per-field errors stay on each field hook.                                |
| `isDirty` / `dirtyFields`         | Same meaning; `dirtyFields` is a `bindingKey[]` in declaration order.                                                                             | `dirtyFields` is a nested object keyed by name.                                      | Matches, using an array shape.                                                     |
| `touchedFields`                   | Same meaning; `bindingKey[]`; blurring a non-writable field is a no-op.                                                                           | Nested object keyed by name.                                                         | Matches, using an array shape.                                                     |
| `isValid`                         | No decided blocking field error and no blocking gate. Narrower than `verdict`.                                                                    | No errors from the last validation.                                                  | Diverges: gate submissions on `verdict`.                                           |
| `isSubmitted` / `submitCount`     | Same meaning: whether submit was attempted and how many times.                                                                                    | Same.                                                                                | Matches.                                                                           |
| `isSubmitting`                    | True while a submission is in flight; extra calls coalesce.                                                                                       | Same.                                                                                | Matches.                                                                           |
| `isSubmitSuccessful`              | True after `onValid` completes; cleared on the next attempt or `reset()`.                                                                         | Same.                                                                                | Matches.                                                                           |
| `reset()` / `reset(values)`       | Restores initial values or sets a new baseline; clears dirty, touched, submit counters, and errors.                                               | Same, plus `keep*` options.                                                          | Matches, without `keep*` options.                                                  |
| `getValues()`                     | Copies the full committed record, including hidden and `write_only` values. Use `exportSubmission()` for transport.                               | Current form values.                                                                 | Matches, with one canonical record per session.                                    |
| `setValue`                        | Always evaluates live, compares against baseline for dirty, and does not touch. Field hook throws on invalid write; form handle returns a result. | `shouldValidate` / `shouldDirty` / `shouldTouch` flags.                              | Diverges: single consistent behavior, no flags.                                    |
| `handleSubmit(onValid,onInvalid)` | Runs `onValid` only on `SUBMIT`, coalesces concurrent calls, and returns `Promise<void>`.                                                         | Returns an event handler function.                                                   | Diverges: returns a promise directly (`submitHandler` wraps it in a thunk).        |
| `onInvalid` on an undecided form  | Called with empty lists; inspect `undeterminedChecks` for pending items.                                                                          | Not called while async validation is pending.                                        | Diverges: `verdict` and `undeterminedChecks` represent undecided state explicitly. |
| Focus first error / `setFocus`    | Headless (no DOM). Read `firstErrorBindingKey` and focus `a11y.controlId` in your UI.                                                             | `setFocus(name)` and automatic focus on failed submit.                               | Diverges: your UI owns DOM focus.                                                  |
| Arrays                            | `append`, `insert`, `remove(rowKey)`, `move`, `moveRow`, `replace`. Row keys and errors follow reorders.                                          | `append`, `prepend`, `insert`, `remove(index)`, `swap`, `move`, `replace`, `update`. | Matches, using row keys instead of index-only removal.                             |
| Deferred server check             | Non-blocking `deferred` error plus `hasDeferredChecks`; `a11y.busy` is true only during submit.                                                   | Async validator awaited before `onValid`.                                            | Diverges: server-tier checks settle on the backend during submit.                  |

Why these behaviors differ:

- **`handleSubmit` returns a `Promise<void>`**: Returning the promise lets you `await` submission directly in async handlers (or call `void form.handleSubmit(save)` in `onClick`). Use `submitHandler` only if you need a pre-bound callback.
- **Validation is always live**: The runtime recomputes the form on every change so `invalid` and `isValid` are never stale. `showErrors` controls only when errors appear in the UI.
- **Structured errors**: Validation rules, missing required fields, gates, and screens carry different metadata and localize via message keys instead of hardcoded English strings.
- **`verdict` is the submission gate**: A record-level rule or undecided check can block submission even when no individual control has a visible error (`isValid === true`).
- **`setValue` has no skip flags**: Skipping evaluation or dirty checks would let UI state drift from the underlying record.
- **No built-in `setFocus`**: Because `@azx-pbc/axiom-react` runs on both Web and React Native with zero DOM imports, your app (or `@azx-pbc/axiom-web`) focuses `firstErrorBindingKey` via `a11y.controlId`. Note that a blocking field might be disabled by an `enabled` rule; Axiom still surfaces it as a blocker so design errors are visible.
- **Keyed array operations**: `remove(rowKey)` prevents index-shift bugs during reorders. `prepend` is `insert(0, value)`, `swap` is two `move` calls, and `update` is `remove` plus `insert`.
- **Deferred checks hand off to the server**: Server-tier rules report `deferred` locally and run authoritatively on your backend during submission. If a required check is `undetermined`, `verdict` is `UNDETERMINED` and `onValid` does not run.

## Text direction

`useDirection(locale?)` resolves the locale through the schema's message catalogue and returns `'ltr'` or `'rtl'` from the runtime's bundled CLDR script map (`directionOf`). Explicit script subtags override language defaults (`ar` and `he` are `'rtl'`, `ar-Latn` is `'ltr'`, `en-Arab` is `'rtl'`).

Apply `dir` and `lang` directly to your form wrapper so multiple forms on one page can use different directions without mutating `document`:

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

Changing `locale` re-renders the wrapper without remounting `FormProvider` or losing entered values.

## Client hooks and backend security

Client hooks and props (`overlay`, `access`, `redacted`, `sessionWrites`, `maskedDisplay`) keep the UI consistent with user permissions. Because users control their browser or device, `visible`, `readOnly`, `disabled`, `WriteRefusedError`, and `useFormState().ready` are UI state, not backend enforcement. Always redact restricted fields before sending records to clients and re-evaluate submissions with server-side authority on write (`[ACCESS-7.1.1]` to `[ACCESS-7.1.6]`).

## Errors and limits

Misconfigured calls fail fast with explicit errors:

- Calling a hook outside `FormProvider`, referencing an unknown `fieldId`, omitting a `rowKey` on an array item field, or passing a `rowKey` to a non-array field throws at runtime.
- Swapping the `compiled` schema prop on a mounted `FormProvider` throws. Remount with a new `key` instead.
- `field.setValue` throws `WriteRefusedError` with `ACCESS_DENIED`, `DISABLED`, `ROW_UNADDRESSABLE`, or `INVALID_VALUE` (with the boundary parse error attached as `cause`). Use `useBufferedInput` for partial text drafts like `"1."`. Duplicate natural row keys are the one exception: `setValue` returns without throwing, keeps the prior valid value, and surfaces an immediate non-blocking `row-key` error until fixed or reset.
- Calling `useAsyncOptions` on a field without a `host` option source, `useFieldArray` on a non-array field, or `useLayoutNode`/`useSection` on an unknown id throws.
- `useWizard().setStepId` throws for undeclared step ids. Setting a declared but hidden step reconciles automatically to the nearest visible step.
- Malformed pages from an option loader (missing `items`, missing `labelKey`, invalid `nextCursor`, or a `meta` that is not a record) populate `list.error`.
- Handle methods (`form.setValue`, `form.setNull`, `form.removeValue`, `form.batch`) return tagged result objects instead of throwing.
- Access fails closed: any field omitted from `overlay` or `access` resolves to `read_only`.

## Environment

Requires React 19. Publishes `react-native`, `browser`, and default export conditions and implements `getServerSnapshot` for SSR. Has zero `react-dom`, `react-native`, DOM, or compiler imports (`compiler -> runtime <- react`).

All hooks and components are React Compiler compatible: renders are pure, props and state are immutable, refs are untouched during render, and no nested components or hooks are created dynamically.

## Links

- [Root README](https://github.com/AZX-PBC-OSS/axiom/blob/main/README.md)
- [Access semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/access-v1.md), [rules](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/rules-v1.md), and [session engine contract](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/engine-v1.md)
- [Web example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/web): reference renderer over CLI-compiled fixtures
- [React Native example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/mobile-rn-expo)
