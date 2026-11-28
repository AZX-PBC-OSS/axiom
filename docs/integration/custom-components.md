# Custom components — bring your own design system

Axiom's React package is headless. It renders nothing, ships no component and imports no stylesheet.
A host mounts one `FormProvider`, binds a field with `useField`, and paints the states the binding
reports with its own components. The same layer runs on React 19 Web and React Native.

This guide is the adapter recipe. [`examples/mantine`](../../examples/mantine) is the executable
proof: a Vite + React 19 page that renders a committed artifact with Mantine 9, imports no Axiom
renderer and no Axiom CSS, and drives every step below through the Mantine markup in a jsdom suite.
Read the code beside this page; the two are meant to be read together.

The code fences here are plain because they import a component library that the guide's
packed-consumer lane does not install. The extracted, typechecked fences live in
[`host-a-form.md`](./host-a-form.md); this guide points at a real compiled example instead of
pretending a library's components compile against the packages alone.

The reference adapter in `@azx-pbc/axiom-web` is a DOM implementation of this recipe, not a second
contract. Its `RenderedForm` takes a `width` prop — `'measure'` (the default, 46 rem centred),
`'fill'` (the container up to 72 rem), `'narrow'` (a 390 px phone column) or a number of rem — and
writes it as `data-width` on the `.ax-form` root. The host's own components can ignore the prop;
the class and the token scale are the adapter's, and nothing in `@azx-pbc/axiom-react` reads them.

`RenderedForm`/`LayoutTree` also take `components?: Partial<Record<Control | 'signature' | 'media',
ControlComponent>>`. A slot is called with `{ controlId, descriptionId, errorId, field, value,
setValue, error, required, disabled, readOnly, locale, options, constraints }`; `constraints`
carries the compiled `minimum`, `maximum`, `step`, `units`, `accept`, `maxBytes`, `scale` and
`currency`. The adapter still paints the label, hint and failure, so the slot must apply
`controlId` and the error/description ids itself. A missing slot falls back to the reference
control — the same mechanism a Mantine `DateInput` or a company widget uses, with no design-system
dependency in the library.

## 1. Mount one session

`FormProvider` owns the engine for one open form. It takes the compiled artifact, the record the
session opens with, and one access source. Access is fail-closed: a field neither shape mentions
resolves to `read_only`, so a form you mean to be editable names its editable fields.

```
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

COMPILED is not a cast. The committed JSON arrives as `unknown` and crosses the runtime's own
boundary:

```
import { readArtifact } from '@azx-pbc/axiom-runtime';
import artifactDocument from './fixtures/mantine.artifact.json';

const admission = readArtifact(artifactDocument);
if (!admission.ok) {
  throw new Error(`${admission.refusal.path}: ${admission.refusal.detail}`);
}
export const COMPILED = admission.artifact;
```

`valueDisplay` is the host's text for a value no control edits — a boolean, a list, a money amount.
Without it the library renders a boolean and a list as empty text, because their canonical wire
spellings are not display text. Give it a stable identity. `idPrefix` makes the form's element ids
readable; `useIdPrefix()` reads the same value back for the host's own structural ids.

Import your design system's CSS, never Axiom's:

```
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
```

## 2. One field, one control

`useField(fieldId, rowKey?)` is the whole per-field API. It returns the declaration, the display
text, the wire value, the ids, the a11y facts, the revealed failures and the setters. It subscribes
to that binding alone, so typing in one control does not repaint another.

The artifact's `control` hint chooses the affordance. It is a semantic hint, never a component
name, so the host owns the mapping:

| Declared hint                               | Mantine component              | Write                                         |
| ------------------------------------------- | ------------------------------ | --------------------------------------------- |
| `text`, `email`, `phone`, `url`, `password` | TextInput                      | `setValue(event.currentTarget.value)`         |
| `textarea`                                  | Textarea                       | the same string write                         |
| `integer`                                   | NumberInput                    | the number, or `setNull()` for an empty entry |
| `decimal`, `money`, `percentage`            | TextInput + `useBufferedInput` | the buffer's canonical wire spelling          |
| `select`, `combobox`                        | Select                         | the option's code, converted to the primitive |
| `multiselect`                               | MultiSelect                    | the selected codes as a string array          |
| `checkbox`                                  | Checkbox                       | `event.currentTarget.checked`                 |
| `switch`                                    | Switch                         | the same boolean                              |
| `radio`                                     | Radio.Group + Radio            | the selected code                             |
| `date`                                      | DateInput                      | the canonical `YYYY-MM-DD` string, or null    |
| `datetime`                                  | a host date-time control       | the canonical UTC instant                     |
| `media_capture`                             | FileInput                      | the `media_ref` the host builds               |
| `signature_capture`                         | Button                         | a `system` batch operation                    |

The example paints a hint it does not implement (`rank`, `tags`, `rating`, `timeslot` and the
money family) as its static value rather than offering a write the wire would refuse. That is a
capability limit of the example, not of the binding.

### The exact props to spread

Mantine's Input wrapper is the shape many kits share: an `id`, a label, a description, an error and
a control. The binding already owns the ids and the state, so the adapter forwards them rather than
letting the kit mint its own:

```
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
  onChange={(event) => field.setValue(event.currentTarget.value)}
/>;
```

Three details make the difference between a form that looks right and one a screen reader can use:

- **`id` is `a11y.controlId`, never `bindingKey`.** The binding key is the session's cache key and a
  natural row key may contain spaces; the control id is the encoded, session-scoped HTML id. The
  label's `htmlFor` and every `aria-describedby` name it.
- **Override the wrapper's description and error ids.** Mantine reads the wrapper's ids into the
  control's `aria-describedby`. Without the `descriptionProps`/`errorProps` overrides it generates
  its own and `field.a11y.descriptionId`/`errorId` point at nothing — the dangling IDREF the binding
  exists to prevent.
- **`field.showError`, not `field.invalid`.** `invalid` is the engine's fact; `showError` is the
  session's reveal policy. Paint `error` only when `showError` is true, and set
  `aria-invalid={field.a11y.invalid}` so the control and its sentence agree.
- **`required` is the HTML attribute.** It is useful to a browser's own affordances, but a native
  `<form>` will refuse the submit before Axiom sees it. The example puts `noValidate` on its form
  and owns the verdict; do the same if you set `required` on controls.

For a checkbox or a switch the kit often has no asterisk prop; render the marker yourself inside
the label and keep `aria-required` on the input. For a radio group, Mantine's group wrapper has no
`aria-*` passthrough, so the example passes `withAsterisk` and relies on the group's own label; a
kit that forwards props to its fieldset can do better.

### Errors, help and required state

The artifact states a `messageKey` for a `validate`, `deferred`, `gate` or `screen` failure. A
`required`, `cardinality`, `invalid-value`, `access` or `row-key` failure states the fact and no
sentence: the host writes those in its own locale. The example's `errorSentence`/`blockerSentence`
helpers in `src/host-copy.ts` are the whole catalogue.

`field.visibleErrors` is the list to render, already filtered by the session's reveal policy
(`showErrors: 'touched'` by default). `field.errors` is the engine's full fact list and may hold a
failure the user has not been asked about yet. `field.showError` is true when one of the revealed
errors blocks or is a refused entry.

A masked value is not an input: render `field.maskedText` as static text, with a phrase that says
the value is withheld. The placeholder and the announcement are two different facts.

### A static value

A control without a write is still labelled and still described. Render the value as an `output`
and keep the relations:

```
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

`mayWrite` is the one affordance answer. It is false for a `read_only` access, a value a writer
owns, a `signature_ref`, and a binding a failed `enabled` rule stops. A text input is the one
exception: when the false answer is exactly `read_only` it may stay focusable and copyable with
`readOnly`. Every other false answer paints static text (or a disabled control).

## 3. Rows

`useFieldArray(fieldId)` reports the committed row identities and the structural operations the
access answer permits. A member control binds its own field with the row's key:

```
const rows = useFieldArray(node.fieldId);
const row = rows.rows[0];

<MantineControl fieldId="f_row_quantity" rowKey={row.rowKey} />;
```

Do not bind the array's `fieldId` for a member; that hands the control the whole row record.

`rows.rows` carries `rowKey` and `bindingKey`. The `key` of the rendered row is `bindingKey` —
never the array index. `bindingKey` is stable while the row exists, so a removal moves the DOM
node rather than repainting one row's value into another.

Adding a row is a host write with the host's payload. A natural-keyed array must carry its row key
and any starter values the host wants:

```
const payload = {
  [node.naturalKey]: freeNaturalKey(rows.rows),
  f_row_quantity: 1,
};

try {
  rows.append(payload);
} catch (error) {
  setRefusal(error instanceof Error ? error.message : 'The record refused the new row.');
}
```

`rows.mutations.append`/`remove`/`move` state what the committed access and `enabled` answer permit.
An empty array is a present value; a `required` rule is satisfied by `[]`. A minimum row count is
the declaration's `minItems`, and the field reports `countViolation` and a `cardinality` blocker —
the host writes the sentence.

## 4. Layout, steps and submit

The artifact also carries the presentation channel. `useLayout()` reports the folded tree,
`useFields()` the declarations, and `renderLayout({ layout, fields, translate })` turns both into
the nodes a host paints. `useFormatMessage()` is the host's translate function for the artifact's
own catalogue:

```
const layout = useLayout();
const fields = useFields();
const format = useFormatMessage();
const nodes = renderLayout({ layout, fields, translate: format });
```

Paint the nodes with your own containers. The example maps a `section` to a Mantine paper and a
simple grid, a `summary_card` to a card and a table, and an `error_summary` to an alert. It never
re-derives visibility: `renderLayout` already folded the visibility and access answers.

A wizard's cursor is host state. `useWizard()` reports the visible step ids and the current step;
`useStep(stepId)` reports that step's own blockers and whether the page may be left. The example
paints the current step and uses the step's readiness for a badge, not as a second submit gate.

The one submit answer is `useFormState().verdict`:

- **SUBMIT** — nothing this device can see blocks or leaves undecided. Call the host API.
- **BLOCKED** — the reasons are in `summary.blockers` (and the controls' revealed errors).
- **UNDETERMINED** — nothing decided is wrong, but a block check could not be decided;
  `summary.undeterminedChecks` names the open question.

`handleSubmit(onValid, onInvalid)` calls `onValid` only for **SUBMIT**, and `onInvalid` for the other
two. Gate on the verdict, not on the deprecated `ready` flag. The example renders the blocker list
only after a submission has been attempted, so an empty required field is a question rather than an
accusation before the user has tried.

## 5. Signature and media actions

Two host-domain controls cannot be written as user writes.

### Signature

`mayWrite` is false for a `signature_ref` whatever the access answer says: the signature is the
host's ceremony, not a user edit. The binding reports the current signature, and the declaration's
`covers` list names the fields it binds. The host computes the digest and writes the value as a
`system` operation:

```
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

A real signer service signs the record as the page shows it; the example computes the same binding
locally so the button is honest without an upload service. `signatureBinding` is the runtime's one
implementation of the digest, so a seven-year-old signature verifies against the same bytes.

### Media

The library never opens, uploads or stores a file. The file picker is the host's: read the bytes,
compute the closed `media_ref`, and write the reference. The runtime exports
`sha256HexOfBytes` so a host can derive the digest without a second hash implementation.

```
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

Upload, storage, retention, virus scanning and the URL a later reader resolves are the host's.
A `media_ref[]` field appends the reference to the existing list instead of replacing it; the
declared `minItems`/`maxItems` then produce the `cardinality` facts the form reports.

## 6. What the host owns

Axiom performs no I/O. The host owns:

- fetching and caching the artifact and the record, and the access answer for the principal;
- authentication, authorisation and every write decision on the server;
- persistence, drafts, optimistic concurrency and conflict resolution;
- the signer, the file picker, upload, storage and the URL a media reference later resolves;
- submission transport, server validation and the error surface it returns;
- the locale catalogue, `valueDisplay`, focus management, document direction and every word in
  the UI;
- the decision to submit. A local SUBMIT is a proposal; the server re-derives it.

The provider's session is UI state. Do not persist its engine; persist the record and the round-trip
results your API already owns.

## 7. Three things that go wrong

**1. An uncontrolled input.** Binding `defaultValue` instead of `value` looks fine on the first
render and then stops agreeing with the record. A `reset()`, an access change, a computed value or a
second render of the same draft leaves the input showing text the binding no longer holds. Bind
`value` to `field.text` and write every change through `setValue`. The controlled input is also what
makes a refused write visible immediately, instead of the control showing a value the record
rejected.

**2. Reading `value` when a writer owns it.** `field.value` is the wire union: a money amount is an
object, a list is an array, and an absent value is `undefined` or `null`. Use `field.text` for the
display text a control shows. When a writer owns the value — a computed total, a signature, a
masked or hidden value — `mayWrite` is false; do not offer an input. Use `useFieldValue` when the
adapter needs the tagged domain (money, timeslot, record, reference) rather than a display string.
Writing String(field.value) into a text box is how `[object Object]` reaches production.

**3. Losing row keys.** Two rows of one array share every member `fieldId`; the row key is the only
distinction. Key the DOM by `row.bindingKey`, not by the index, and pass `row.rowKey` to every
member control. An index key paints row two's value into row one after a removal, and a natural-key
append that omits the key is refused by the engine — correctly, because a row without an identity is
not a row.

## 8. Testing the adapter

A design-system adapter is tested through the markup the kit paints, not through the store. The
example's jsdom suite queries by role and accessible name, types into the Mantine input, and
asserts the record panel, the summary readout, the failure sentence, the visibility change, the row
count and the submit verdict. It never reaches for a private counter.

jsdom has no layout engine and no font-loading set. Mantine asks for a media-query list, a resize
observer and `document.fonts` on mount, so the suite states minimal implementations in a
`beforeAll` before the first render. That is test scaffolding for the platform boundary, not a
double for anything Axiom owns. If your kit asks for another browser API, the same rule applies:
provide the platform fact, not a fake form.

The example runs `vite build` as a second proof: the adapter must compile in the same production
mode the host ships, not only under the test transform.

## 9. Findings: what the hooks did not cover

Every item the example must prove was expressible with the hooks. The seams below are host code by
design, and are the places an adapter author should budget time:

- **The combined `aria-describedby` is the kit's job.** The binding states `a11y.descriptionId` and
  `a11y.errorId`, not the string that names both. Mantine lets the host override the wrapper's
  description and error ids, so the example forwards them. A kit with no such escape hatch will
  generate its own and the binding's ids go unused; the relations still resolve, but the host loses
  the ability to point at the binding's elements. This is a UI-kit seam, not a missing hook.
- **A component library's value is not the wire value.** Mantine's date control returns a display
  string, its number control returns `number | string`, and its multi-select returns an array of
  codes. The adapter must map each back to the declaration's primitive. `useFieldValue` gives the
  tagged domain for the read side; the write side is the host's `switch` over the declaration.
- **A partial decimal entry needs a buffer.** A plain NumberInput writes on every keystroke, so a
  half-typed `12.` is either refused or loses the decimal point. The library's answer is
  `useBufferedInput`, which keeps the partial text and writes only a complete entry. The example
  maps `integer` to NumberInput and leaves the money/decimal family static; a host that needs them
  should use the buffer rather than a raw NumberInput.
- **A signature is a `system` operation.** `mayWrite` is false for a `signature_ref`, and
  `setValue` refuses the write. The host must use `form.batch` with `origin: 'system'` and compute
  the binding with `signatureBinding`. There is no dedicated `sign()` method on the binding; the
  ceremony is host code, and the example's button is the smallest version of it.
- **Media is a reference, not a value the library can produce.** The picker, the bytes, the digest,
  the upload and the storage are all host concerns; the binding's only job is to accept the closed
  `media_ref` and report the count constraints.

Each of these is stated again where it bites, in the sections above. If your kit can spread a
wrapper's `descriptionProps`/`errorProps` and reads a controlled value, the recipe is one adapter
file and no library change.
