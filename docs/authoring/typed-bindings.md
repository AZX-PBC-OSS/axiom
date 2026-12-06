# Typed bindings from a document literal

Because a compiled `CompiledSchema` is runtime JSON data, its field IDs are plain strings. An
untyped React hook call cannot catch a misspelled field ID at TypeScript compile time.
`defineDocument` solves this without changing runtime behaviour: it compiles an authored TypeScript
object literal and returns the exact same `CompiledSchema` artifact while preserving its field
types in TypeScript. Typed React hooks read those types directly, while untyped hooks remain
available for schemas loaded dynamically at runtime.

## The definition

```ts
import { defineDocument } from '@azx-pbc/axiom-builder';

const claim = defineDocument({
  schemaId: 's_claim',
  schemaVersion: 1,
  exprVersion: 1,
  messages: {
    'field.total.label': { en: 'Total' },
    'field.note.label': { en: 'Note' },
    'field.lines.label': { en: 'Lines' },
    'field.line_id.label': { en: 'Line' },
    'field.line_amount.label': { en: 'Amount' },
  },
  fields: [
    {
      fieldId: 'f_total',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      labelKey: 'field.total.label',
    },
    { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note.label' },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      labelKey: 'field.lines.label',
      rowKey: { mode: 'natural', fieldId: 'f_line_id' },
      fields: [
        {
          fieldId: 'f_line_id',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.line_id.label',
        },
        {
          fieldId: 'f_line_amount',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'field.line_amount.label',
        },
      ],
    },
  ],
  layout: [],
});
```

`defineDocument` serialises the literal via `serializeDocument` and compiles it through the
standard restricted-JSON compiler pipeline. The return value **is** the compiled artifact: pass it
directly to `<FormProvider compiled={claim}>`. If compilation fails, `defineDocument` throws a
`DefinitionError` containing the compiler diagnostics, surfacing authoring bugs immediately at
module load time.

Typed hooks also verify that `FormProvider` was mounted with the matching schema: the provider's
`schemaId` and `schemaVersion` must match the definition passed to the hook. Passing a mismatched
definition throws an `AxiomError` to prevent accidentally reading fields from a different schema or
version.

`defineDocument` uses a `const` type parameter to retain literal field IDs and primitives. Pass an
inline object literal (or a value marked `as const`) to keep full type precision. If you pass a
variable typed broadly as `AuthoringDocument`, TypeScript has already widened its field IDs to
`string`, and the inferred shape widens accordingly.

## Typed fields

```tsx
import { useField } from '@azx-pbc/axiom-react';

function Total() {
  // Scalar field: no row key exists, so passing a third argument is a compile error.
  const total = useField(claim, 'f_total');
  return <output>{total.text}</output>;
}

function LineAmount({ rowKey }: { rowKey: string }) {
  // Array member: holds one value per row, so rowKey is required.
  const amount = useField(claim, 'f_line_amount', rowKey);
  return <input value={amount.text} onChange={() => undefined} />;
}
```

Row-key requirements follow each field's schema declaration:

| Field kind                            | `rowKey` argument | Reason                                                                                              |
| ------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------- |
| Top-level scalar or record            | Forbidden         | Holds no rows; at runtime, passing a row key throws `"holds no rows, so a row key cannot name one"` |
| Array container (`fields` or `items`) | Optional          | Binds the entire array when omitted, or addresses a single row when provided                        |
| Member of an array (at any depth)     | Required          | Exists once per row; binding without a row key would always read as absent                          |
| Array nested inside another array     | Forbidden         | v1 does not address nested rows, so runtime lookups reject a key on a nested array                  |

An invalid field ID, a missing row key on an array member, or an unexpected row key on a scalar
causes both a TypeScript compile error **and** a runtime error. Typed hooks delegate to the exact
same binding code as untyped hooks, and the store's `fieldFactsOf` enforces the same checks for
untyped JavaScript callers.

## Typed form state and submit

```tsx
import { useForm, useFormState } from '@azx-pbc/axiom-react';

function SubmitBar() {
  const summary = useFormState(claim);
  const handle = useForm(claim);

  // `dirtyFields`, `touchedFields`, and `missingRequiredFields` are typed to this
  // schema's binding keys (a declared field ID, or a field ID paired with a row key).
  const dirty = summary.dirtyFields;

  const submit = (): void => {
    void handle.handleSubmit((values) => {
      // `values` is typed to this schema's record shape instead of `Record<string, unknown>`.
      console.log(values.f_total);
    });
  };

  return (
    <button type="submit" onClick={() => submit()} disabled={summary.verdict !== 'SUBMIT'}>
      {dirty.length}
    </button>
  );
}
```

`useFormState(def)` intentionally omits raw field values. It subscribes only to readiness,
validity, and summary counters so individual keystrokes that leave readiness unchanged do not
re-render submit bars or headers. Typed record values live on the submit APIs: both the
`handleSubmit` callback and `exportSubmission()` return `RecordOf<Shape>`. `handleSubmit` executes
submission immediately and returns a `Promise<void>`; the deprecated `submitHandler` wraps the same
call in a thunk for handlers that expect a callback function directly.

## What each primitive infers

Inferred record member types map directly to the types exported by `@azx-pbc/axiom-runtime`:

| Primitive       | Inferred TypeScript type | Runtime-only details                                                                                |
| --------------- | ------------------------ | --------------------------------------------------------------------------------------------------- |
| `string`        | `string`                 | -                                                                                                   |
| `boolean`       | `boolean`                | -                                                                                                   |
| `integer`       | `number`                 | Safe-integer bounds are checked at runtime                                                          |
| `decimal`       | `DecimalString`          | Branded canonical decimal string                                                                    |
| `money`         | `MoneyValue`             | Declared `currency` and `scale` are runtime properties, widened from literal types                  |
| `date`          | `string`                 | Canonical civil-date string (`YYYY-MM-DD`)                                                          |
| `instant`       | `string`                 | Canonical UTC timestamp string (`.sssZ`)                                                            |
| `time`          | `string`                 | Canonical wall-clock string (`HH:MM` or `HH:MM:SS`)                                                 |
| `duration`      | `DurationValue`          | `{ amount, unit }`; declared `unit` is checked at runtime                                           |
| `timeslot`      | `TimeslotValue`          | `start < end` ordering is checked at runtime                                                        |
| `address`       | `AddressValue`           | `{ line1, line2?, city, region?, postalCode?, country }`; country code format is checked at runtime |
| `coordinate`    | `CoordinateValue`        | `{ latitude, longitude, accuracy? }`; decimal formatting and bounds are checked at runtime          |
| `quantity`      | `WireValue`              | Uses `WireValue`; declared `units` and `scale` are checked at runtime                               |
| `media_ref`     | `WireRecord`             | Validated by the metaschema registry (no dedicated TypeScript interface)                            |
| `signature_ref` | `WireRecord`             | Validated by the metaschema registry (no dedicated TypeScript interface)                            |
| `record`        | Declared member object   | Every member is optional; partial records are valid                                                 |
| `array`         | `readonly` element array | Item-count limits, row keys, and row order are checked at runtime                                   |

Every member property is optional and allows `null`: omitted inputs are absent from the submission,
while `null` represents an explicit empty value. Record arrays infer structured row objects, and
scalar arrays infer their item primitive plus `null` elements.

Rule IDs are also inferred via `RuleIdsOf<typeof claim>`, letting you reference rule IDs in
telemetry or analytics without duplicating string literals.

## What stays untyped

- **Row-key values:** Natural keys come from user data and assigned keys are generated at runtime.
  TypeScript enforces whether a `rowKey` argument is required, while the specific key values remain
  runtime strings.
- **Hand-constructed artifacts:** `defineDocument` guarantees type alignment for the schema it
  compiles; it cannot attach inferred field types to an arbitrary `CompiledSchema` constructed
  elsewhere.
- **Untyped hooks:** `useField(fieldId, rowKey)`, `useFormState()`, and `useFormHandle()` retain
  their original untyped signatures so apps that load compiled schemas dynamically at runtime keep
  working. Passing a row key to a scalar field compiles under the untyped hook and throws at
  runtime.

## Related

- [Adoption limits](../integration/adoption-limits.md): how typed hooks close the untyped row-key
  check gap.
- [Getting started](./getting-started.md): authoring JSON or YAML schemas with `axiom-cli`.
- [Admin Studio](../integration/admin-studio.md): editing and managing schemas via the builder's
  authoring store.
