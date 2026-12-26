# Custom components: bring your own design system

`@azx-pbc/axiom-react` is completely headless. It renders no HTML or native views and includes no CSS. You mount a `FormProvider`, bind each field with `useField`, and connect its state to your own component library. The same hooks work on both React 19 Web and React Native.

This guide walks through building a design-system adapter step by step. You can explore a complete, runnable Vite + React 19 implementation in the [Mantine example](../../examples/mantine), which renders a compiled Axiom artifact with Mantine 9 and imports zero Axiom UI or CSS.

If you prefer to start from Axiom's reference web renderer (`@azx-pbc/axiom-web`) and swap in only a few custom widgets, `RenderedForm` and `LayoutTree` support that too:

- `RenderedForm` accepts a `width` prop: `'measure'` (default, centered 46 rem column), `'fill'` (full container up to 72 rem), `'narrow'` (390 px mobile column), or a custom number in rem. It sets `data-width` on `.ax-form` for `@azx-pbc/axiom-web`'s stylesheet; your own headless adapters do not need to read it.
- `RenderedForm` and `LayoutTree` accept `components?: Partial<Record<Control | 'signature' | 'media', ControlComponent>>`. Each custom slot receives `{ controlId, descriptionId, errorId, field, value, setValue, trySetValue, error, required, disabled, readOnly, mayWrite, locale, options, constraints }` (where `constraints` contains `minimum`, `maximum`, `step`, `units`, `accept`, `minBytes`, `maxBytes`, `scale`, and `currency`). The wrapper still renders the label, description, and error message, so your slot only needs to attach `controlId`, `descriptionId`, and `errorId`. Any control you omit falls back to the built-in component, letting you plug in a Mantine `DateInput` or internal widget cleanly.

## 1. Mount a form session

`FormProvider` manages the form engine for one open session. Pass the compiled artifact, the initial field values, and an access policy (`access` or `overlay`). Access fails closed: any field omitted from your access policy defaults to `read_only`, so explicitly grant `read_write` to editable fields.

```tsx no-extract
import { MantineProvider } from '@mantine/core';
import { FormProvider } from '@azx-pbc/axiom-react';
import { COMPILED, EDITABLE, INITIAL_VALUES, VALUE_DISPLAY } from './artifact';
import { MantineForm } from './MantineForm';

export function App() {
  return (
    <MantineProvider>
      <FormProvider
        compiled={COMPILED}
        initialValues={INITIAL_VALUES}
        access={EDITABLE}
        valueDisplay={VALUE_DISPLAY}
        idPrefix="mantine-example"
      >
        <MantineForm />
      </FormProvider>
    </MantineProvider>
  );
}
```

Validate imported or fetched artifact JSON with `readArtifact` instead of casting it with TypeScript:

```ts no-extract
import { readArtifact } from '@azx-pbc/axiom-runtime';
import artifactDocument from './fixtures/mantine.artifact.json';

const admission = readArtifact(artifactDocument);
if (!admission.ok) {
  throw new Error(`${admission.refusal.path}: ${admission.refusal.detail}`);
}
export const COMPILED = admission.artifact;
```

Provide a stable `valueDisplay` formatter to convert non-text values (booleans, lists, money) into localized display text when rendered read-only; without it, booleans and lists render as empty strings. Set `idPrefix` for readable, deterministic element IDs, and call `useIdPrefix()` if your layout needs the same prefix for custom elements.

Import only your design system's stylesheets:

```ts no-extract
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
```

## 2. Map fields to controls

`useField(fieldId, rowKey?)` gives you everything a control needs: the field descriptor, display string (`text`), wire value (`value`), DOM IDs, accessibility attributes, revealed validation errors, and setters. Each `useField` call subscribes only to its own binding, so typing in one field does not re-render siblings.

A field's `control` property is a semantic UI hint that your adapter maps to your component library:

| Schema `control`                            | Mantine component                | How to write values                                            |
| ------------------------------------------- | -------------------------------- | -------------------------------------------------------------- |
| `text`, `email`, `phone`, `url`, `password` | TextInput                        | Call `setNull()` when empty, else `setValue(next)`             |
| `barcode`                                   | TextInput + optional scan button | Write the typed or decoded string through the same binding     |
| `textarea`                                  | Textarea                         | Call `setNull()` when empty, else `setValue(next)`             |
| `integer`                                   | NumberInput                      | Pass the integer, or call `setNull()` when cleared             |
| `decimal`, `money`, `percentage`            | TextInput + `useBufferedInput`   | Commit the buffer's canonical decimal string                   |
| `select`, `combobox`                        | Select                           | Pass the selected option code coerced to the field's primitive |
| `multiselect`                               | MultiSelect                      | Pass the selected option codes as a string array               |
| `checkbox`                                  | Checkbox                         | `event.currentTarget.checked`                                  |
| `switch`                                    | Switch                           | `event.currentTarget.checked`                                  |
| `radio`                                     | Radio.Group + Radio              | Pass the selected option code                                  |
| `date`                                      | DateInput                        | Pass a `YYYY-MM-DD` string or `null`                           |
| `datetime`                                  | Custom date-time control         | Pass a canonical UTC instant string                            |
| `media_capture`                             | FileInput                        | Write the `media_ref` object created by your upload handler    |
| `signature_capture`                         | Button                           | Commit via `form.batch` with `origin: 'system'`                |

For any control type your adapter has not implemented yet (for instance, `rank`, `tags`, `rating`, or `timeslot` in the Mantine example), render `field.text` as static text so users are never shown an input that writes an invalid format.

### Wire accessibility props cleanly

Most component libraries (like Mantine's Input wrapper) manage their own label, description, and error slots. Forward Axiom's generated IDs to your component so label associations and `aria-describedby` always match:

```tsx no-extract
const controlId = field.a11y.controlId;
const label = requiredLabel(node.label, field.a11y.required);

<TextInput
  id={controlId}
  label={label}
  required={field.a11y.required}
  withAsterisk={field.a11y.required}
  disabled={field.disabled}
  aria-required={field.a11y.required}
  aria-invalid={field.a11y.invalid}
  description={node.description}
  {...(field.a11y.descriptionId === undefined
    ? {}
    : { descriptionProps: { id: field.a11y.descriptionId } })}
  error={errorSentence} // only when field.showError
  {...(errorSentence === undefined ? {} : { errorProps: { id: field.a11y.errorId } })}
  value={field.text}
  onChange={(event) => {
    const next = event.currentTarget.value;
    if (next === '') field.setNull();
    else field.setValue(next);
  }}
/>;
```

Four details keep screen readers and keyboard navigation working reliably:

- **Use `field.a11y.controlId` for `id`, never `bindingKey`.** `bindingKey` is an internal cache key that can include spaces from natural row keys. `a11y.controlId` is always a valid, session-scoped HTML ID.
- **Pass Axiom's description and error IDs to your kit's slots.** Mantine automatically generates internal IDs for descriptions and errors unless you pass `descriptionProps` and `errorProps`. Forwarding `a11y.descriptionId` and `a11y.errorId` prevents dangling `aria-describedby` references.
- **Gate error display on `field.showError`.** `field.invalid` reflects raw engine evaluation, while `field.showError` applies the session's `showErrors` policy (`'touched'` by default). Display the error message only when `field.showError` is `true`, and pass `aria-invalid={field.a11y.invalid}` so the control state matches.
- **Add `noValidate` to `<form>` if you set HTML `required`.** Native browser constraint validation blocks form submission before Axiom can evaluate rules and render your error summary. Adding `noValidate` lets Axiom own validation while keeping the HTML attribute for assistive technology.

Some controls (such as checkboxes and switches) lack an asterisk prop in certain UI kits; include the required indicator directly in the label and keep `aria-required` on the input. For radio groups, pass `withAsterisk` or forward `aria-required` to the group's fieldset when your kit supports it.

### Errors, help text, and masked values

Axiom provides a `messageKey` for `validate`, `deferred`, `gate`, and `screen` failures. Structural errors (`required`, `cardinality`, `invalid-value`, `access`, and `row-key`) return typed metadata without built-in English copy, so your app formats them in the user's locale. See `errorSentence` and `blockerSentence` in the Mantine example's `src/host-copy.ts` for a complete implementation.

Always render `field.visibleErrors` (which respects `showErrors`), while keeping in mind that `field.errors` contains all evaluated errors regardless of reveal policy. `field.showError` is `true` when at least one revealed error is blocking or results from a rejected write.

When a field is masked (`field.maskedText !== undefined`), render `field.maskedText` as static text alongside a screen-reader-accessible explanation that the value is withheld. Never render an editable input for a masked field.

### Read-only and static fields

Non-editable fields still need labels, descriptions, and error associations. Render them using an `<output>` element (or your design system's wrapper around `<output>`):

```tsx no-extract
<Input.Wrapper
  id={field.a11y.controlId}
  label={label}
  description={node.description}
  descriptionProps={{ id: field.a11y.descriptionId }}
  error={errorSentence}
  errorProps={{ id: field.a11y.errorId }}
>
  <Text
    component="output"
    id={field.a11y.controlId}
    aria-required={field.a11y.required}
    aria-invalid={field.a11y.invalid}
    aria-describedby={field.showError ? field.a11y.errorId : field.a11y.descriptionId}
  >
    {field.text}
  </Text>
</Input.Wrapper>;
```

Use `field.mayWrite` to decide whether a user can edit a field. It is `false` for `read_only` access, computed fields, `signature_ref` fields, and fields disabled by an `enabled` rule. Text inputs are the one case where a `read_only` field may remain a focusable `<input readOnly>` so users can select and copy text; in all other non-writable cases, render static text or a disabled control.

## 3. Repeating rows

Use `useFieldArray(fieldId)` to read the current rows and check which structural mutations (`append`, `insert`, `remove`, `move`) are allowed. Bind each cell inside a row to its own child `fieldId` along with `row.rowKey`:

```tsx no-extract
const rows = useFieldArray(node.fieldId);
const row = rows.rows[0];

<MantineControl fieldId="f_row_quantity" rowKey={row.rowKey} />;
```

Always bind the child member's `fieldId`, since binding the parent array's `fieldId` returns the entire array value.

Use `row.renderKey` as the React `key` prop for each rendered row, never the array index and never `row.bindingKey`. `renderKey` names the row's mounted lifetime: it stays put across a reorder and across an in-place edit of the row's own key, so React keeps the row, its controls and their focus. `bindingKey` is the row's committed address — editing a natural key rewrites it on every keystroke, and keying on it remounts the row mid-typing.

When appending a row to a natural-keyed array, include a unique value for the natural key field along with any default child fields:

```ts no-extract
const payload = {
  [node.naturalKey]: freeNaturalKey(rows.rows),
  f_row_quantity: 1,
};

const outcome = rows.tryAppend(payload);
if (outcome.outcome === 'refused') {
  setRefusal(outcome.code);
}
```

Use `rows.mutations.append`, `rows.mutations.remove`, and `rows.mutations.move` to enable or disable your row action buttons. Each structural method also has a non-throwing `try` sibling (`tryAppend`, `tryInsert`, `tryRemove`, `tryMove`, `tryMoveRow`, `tryReplace`) that returns the engine outcome instead of throwing, so a custom control can branch on `{ outcome: 'refused', code, fieldId }`, keep an invalid item value as `{ outcome: 'refused', code: 'INVALID_VALUE', origin: 'user', fieldId }`, or notice a write staged by `onWriteProposed` as `{ outcome: 'queued' }` before `form.applyProposal`. Note that an empty array (`[]`) counts as a present value for `required`; to require at least one row, set `minItems` in the schema and display a localized message when `field.countViolation` or a `cardinality` blocker is present.

## 4. Layout, wizards, and submission

Combine `useLayout()`, `useFields()`, and `useFormatMessage()` with `renderLayout` to get a ready-to-render tree of sections, groups, wizard steps, and field placements:

```ts no-extract
const layout = useLayout();
const fields = useFields();
const format = useFormatMessage();
const nodes = renderLayout({ layout, fields, translate: format });
```

Map each node kind to your own layout primitives. For example, the Mantine example renders `section` as a Paper with a SimpleGrid, `summary_card` as a Card with a Table, and `error_summary` as an Alert. `renderLayout` already filters out hidden nodes based on visibility rules and access overlays, so you do not need to recompute visibility.

For multi-step forms, `useWizard()` tracks the current step and visible step IDs, while `useStep(stepId)` returns that step's blockers and readiness (useful for step status badges).

Always gate final submission on `useFormState().verdict`:

- **SUBMIT**: No local blockers or open checks remain. You can send the payload to your API.
- **BLOCKED**: One or more blocking rules or required fields failed; inspect `summary.blockers` and field errors.
- **UNDETERMINED**: No rule explicitly failed, but at least one blocking check could not be evaluated; inspect `summary.undeterminedChecks`.

`handleSubmit(onValid, onInvalid)` invokes `onValid` only for `SUBMIT` and `onInvalid` for `BLOCKED` and `UNDETERMINED`. Always check `verdict` instead of the deprecated `ready` boolean. A good UX pattern is showing the form-level blocker summary only after the user attempts to submit.

## 5. Signatures and media uploads

Signatures and media attachments involve host-managed workflows (signing ceremonies, file uploads, and blob storage), so they follow dedicated write patterns.

### Signature capture

`field.mayWrite` is always `false` for `signature_ref` fields because user-origin writes are blocked by the runtime. Read the declared `covers` field list from the field descriptor, compute the digest with `signatureBinding`, and commit the `signature_ref` object through `form.batch` with `origin: 'system'`:

```ts no-extract
import { signatureBinding } from '@azx-pbc/axiom-runtime';

const covers = declaration.covers ?? [];
const values = form.getValues();
const signature = {
  id: 'sig_1',
  mediaRefId: 'media_sig_1',
  signerRole: 'RESPONDENT',
  signedAt: new Date().toISOString(),
  schemaVersion: schema.schemaVersion,
  coveredTargets: covers.map((fieldId) => ({ fieldId })),
  dataHash: signatureBinding(
    covers.map((fieldId) => ({ target: { fieldId }, value: values[fieldId] ?? null })),
    schema.schemaVersion,
  ),
  status: 'CAPTURED',
};

form.batch([{ kind: 'value', ref: { fieldId }, value: signature, origin: 'system' }]);
```

In production, your signing service signs the exact values displayed to the user. Because both your signer and Axiom's verifier use `signatureBinding`, signatures remain verifiable years later against the same byte digest.

### Media capture

Axiom never reads files or uploads blobs. Your component opens a file picker or camera, hashes the file bytes with `sha256HexOfBytes`, uploads or queues the file in your own storage, and writes the resulting `media_ref` object to the field:

```ts no-extract
import { sha256HexOfBytes } from '@azx-pbc/axiom-runtime';

const bytes = new Uint8Array(await file.arrayBuffer());
const sha256 = sha256HexOfBytes(bytes);
const reference = {
  id: `media_${sha256.slice(0, 16)}`,
  sha256,
  mime: file.type === '' ? 'application/octet-stream' : file.type,
  byteSize: file.size,
  capturedAt: new Date().toISOString(),
  tags: [],
  status: 'CAPTURED',
};

field.setValue(reference);
```

Your application owns upload transport, retention, malware scanning, and preview URL resolution. For multi-file `media_ref[]` fields, append each new reference to the existing array so Axiom's `minItems` and `maxItems` cardinality checks apply automatically.

### Host-owned resumable and background uploads

`HostActions.captureMedia` and `MediaCaptureProps.store` are foreground hooks whose abort lifetimes end when the control or panel leaves or the session resets (see [Media and attachments: foreground capture vs host-owned resumable uploads](../authoring/media-and-attachments.md#foreground-capture-vs-host-owned-resumable-uploads) for each hook's exact abort contract). When uploads must survive wizard step navigation or run resumable transfers in the background, compose three host-owned pieces around `<FormProvider>`:

1. **Host `UploadManager`:** Owns selected files, resumable transport (such as tus or multipart upload), pause/resume/retry, cancellation, and orphan cleanup. Raw bytes and pending transfer state stay in this manager and never enter Axiom field values or `FormSummary`; only closed `media_ref` records cross into the form session.
2. **Custom media slot:** On `RenderedForm` or `LayoutTree`, `ControlComponents.media` is a fallback consulted only for scalar `media_ref` fields (`node.declaration.primitive === 'media_ref'`) when no specific `components[node.control]` (such as `components.media_capture`) is set. An attachment array (`media_ref[]`) has `primitive: 'array'` and is customized through its declared control slot (`components[node.control]`, such as `components.tags`, `components.multiselect`, or `components.rank`), or built as a headless media control with `useField`. Instead of awaiting upload completion inside `captureMedia`, enqueue the picked file in `UploadManager` with the target binding (`fieldId` and, for row-scoped fields, `rowKey`) and render live host transfer status beside committed `media_ref` values.
3. **Always-mounted cross-step bridge and tray:** Mount a lightweight sibling component directly inside `<FormProvider>` using `useFormHandle()` (or its alias `useForm()`), or pass `handleRef` to `<FormProvider>` to drive commits from a parent controller. Because this bridge stays mounted while wizard steps mount and unmount, completed uploads commit their `media_ref` records immediately without depending on the originating control.

Follow four rules when committing asynchronous upload completions into the session:

- **Safe array appends (never append to a stale render-time array):** Concurrent uploads or user edits can update a `media_ref[]` list before an upload settles.
  - For a **top-level addressable `media_ref[]` field**, commit through a structural append (`useFieldArray(fieldId).append(reference)` or `form.batch([{ kind: 'append', fieldId, value: reference, origin: 'user' }])`) so concurrent writes survive and existing row identities remain intact.
  - For a **row-bound `media_ref[]` field** (inside a repeating record row, which `useFieldArray` does not address), read the latest committed list at completion time via `form.getField(fieldId, rowKey)` and write `[...current, reference]` in the same synchronous turn with no `await` between read and write (or re-read before writing, or stage through `form.propose(...)` and `form.applyProposal(...)` so a concurrent mutation fails closed with `STALE_BASIS`).
  - **Refuse withheld or unanswerable lists:** If `state.value.kind === 'withheld'` (masked, redacted, or an already-populated `write_only` container), if `form.getField(fieldId, rowKey)` throws because the row or binding no longer exists, or if `!state.enabled` or `!state.visible`, refuse the commit rather than overwriting server-held attachments with `[reference]`.
- **Natural-key identity and removed rows:** Keep `row.renderKey` strictly as the React `key` prop; never pass `renderKey` to engine APIs or persist it as an upload target. Always address reads and writes by `row.rowKey`. While a control remains mounted across an in-place natural-key rename, Axiom's stable binding writers (`field.setValue` and `field.trySetValue`) follow the renamed row automatically. Once an upload outlives the control across wizard steps, a natural-key row can be renamed or deleted before completion: use `rowKey: { mode: "assigned" }` in the schema when rows need immutable IDs across edits, and fail closed whenever a recorded `rowKey` no longer resolves in `form.getField(fieldId, rowKey)`, surfacing the orphaned upload in your host tray instead of writing to another row.
- **Reset and teardown generation guards:** Assign each attachment of `UploadManager` to a form session a monotonic generation token. Detach or increment that generation **before** calling `form.reset(...)` and inside the bridge's `useEffect` cleanup on `<FormProvider>` unmount. Cancel or ignore completions from detached generations so an in-flight upload from an earlier record or draft can never commit into the reset or replacement session.
- **Accessible host UI and localized copy:** Render upload progress, pause/resume, retry, and cancel actions in your own components using your own localized copy catalogue. Use semantic `<button type="button">` elements with clear accessible names, give each `<progress>` (or `role="progressbar"` with `aria-valuenow`, `aria-valuemin`, and `aria-valuemax`) an accessible name via `aria-label` or `aria-labelledby`, keep progress bars outside any polite `role="status"` / `aria-live="polite"` region so incremental percentage ticks do not flood screen readers, reserve `role="status"` / `aria-live="polite"` for transfer milestones, and use `role="alert"` for failed uploads or removed-row notices.

Pair this bridge with a pre-`handleSubmit` admission seal so submissions never race pending uploads; see [Host a form: sealing host uploads before handleSubmit](./host-a-form.md#sealing-host-uploads-before-handlesubmit). Surviving full page reloads or app process restarts requires durable host storage outside an in-memory manager (see [Media and attachments](../authoring/media-and-attachments.md#foreground-capture-vs-host-owned-resumable-uploads)).

## 6. What your application owns

Because Axiom performs no I/O, your application owns:

- Fetching and caching compiled artifacts, records, and user access policies.
- Authentication, authorization, and server-side write enforcement.
- Persistence, draft autosave, optimistic concurrency, and conflict resolution.
- Signing services, file pickers, blob uploads, storage, and preview URLs.
- Submission HTTP requests, server-side re-evaluation, and API error display.
- Localized UI copy, `valueDisplay`, focus management, and document text direction (`dir` and `lang`).
- Final submission acceptance (a client `SUBMIT` verdict is a proposal that your server verifies).

Treat `FormProvider`'s internal engine as ephemeral UI state: persist your record JSON and API responses instead of trying to serialize the session engine.

## 7. Common pitfalls to avoid

**1. Using uncontrolled inputs (`defaultValue`).** Uncontrolled inputs fall out of sync as soon as `reset()`, an access change, or a computed rule updates the field. Always bind `value` to `field.text` and write edits through `setValue`. Controlled inputs also ensure that a rejected write immediately snaps back to the committed value.

**2. Calling `String(field.value)` directly.** `field.value` holds the raw wire union, where money is an object, multi-selects are arrays, and empty fields are `null` or `undefined`. Use `field.text` for string display, or `useFieldValue` when your custom control needs the typed domain value (money, timeslot, record, or media reference). When `field.mayWrite` is `false` (computed totals, signatures, masked fields), render static text instead of an editable control.

**3. Keying repeating rows by array index or by `bindingKey`.** All rows in an array share the same child `fieldId` values, distinguished only by `rowKey`. Always use `row.renderKey` as the React `key` and pass `row.rowKey` to every child control. Using the array index causes React to reuse DOM state for the wrong row after deletions, keying on `bindingKey` remounts a row on every keystroke of its own natural key, and omitting the natural key when calling `rows.append()` causes the engine to reject the row.

## 8. Testing your adapter

Test custom adapters through rendered UI behavior instead of reaching into internal store state: query inputs by ARIA role and accessible label, simulate user typing and selection through your design system components, and assert on error messages, visibility toggles, row counts, and submit verdicts.

If you run tests in jsdom, stub browser layout APIs that your component library requires (such as media queries, resize observers, or font loading) while keeping `FormProvider` and your compiled artifact real. Pair your unit tests with a production bundler build (such as `vite build`) to verify clean TypeScript compilation and bundling.

## 9. Five integration seams to plan for

When wrapping a third-party UI library, account for these five details early:

- **Wire both `descriptionId` and `errorId`:** `useField` exposes `a11y.descriptionId` and `a11y.errorId` separately. Pass them to your kit's description and error props (such as Mantine's `descriptionProps` and `errorProps`) so `aria-describedby` always points to real DOM elements.
- **Convert kit values to wire values:** Third-party widgets often emit kit-specific types (formatted date strings, `number | string` from number inputs, or arrays of strings). Read structured state with `useFieldValue` and convert back to the field's declared `primitive` before calling `setValue`.
- **Buffer partial numeric input:** Writing on every keystroke breaks intermediate values like `12.` or `-`. Wrap `decimal`, `money`, and `percentage` text inputs with `useBufferedInput` so partial text remains visible until a valid number can be committed.
- **Commit signatures with `origin: 'system'`:** `signature_ref` fields always report `mayWrite: false` and reject `user` writes. Compute the digest with `signatureBinding` from `@azx-pbc/axiom-runtime` and commit via `form.batch` with `origin: 'system'`.
- **Keep media files outside the form value:** Handle file picking, `sha256HexOfBytes` hashing, uploading, and preview URLs in your own code, storing only the `media_ref` object in Axiom.
