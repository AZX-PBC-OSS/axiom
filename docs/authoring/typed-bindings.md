# Typed bindings from a document literal

Axiom's artifact is runtime data: a compiled `CompiledSchema` carries its fields as strings, so an
untyped binding cannot catch a misspelled field id at compile time. `defineDocument` closes that gap
without changing the runtime. It compiles an authored TypeScript literal and returns the same
`CompiledSchema` artifact, carrying the literal's field shape in the type system. The typed React
hooks read that shape while the untyped hooks remain available for runtime-loaded artifacts.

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

`defineDocument` reads the literal through `serializeDocument` and compiles it with the same
restricted-JSON door as every other document. The value it returns **is** the artifact: pass it to
`FormProvider compiled={claim}` exactly as before. If the document does not compile, it throws a
`DefinitionError` carrying the compiler's diagnostics. A definition is authored in source, so the
module cannot stand without it, and failing at import is louder than failing at the first render.

A typed hook also refuses a definition the provider did not compile: the artifact's `schemaId` and
`schemaVersion` must match the definition's, so binding `claim`'s field to a provider rendering
another document (or another version of it) raises an `AxiomError` instead of reading a field that
means something else. Mount the provider with the definition the bindings name.

The `const` type parameter keeps the literal. An inline literal, or a value declared `as const`,
preserves the ids and primitives; a document held as `AuthoringDocument` has already widened them
to `string`, and the derived shape says so rather than inventing precision (every field id of a
non-tuple field list falls back to `string`).

## Typed fields

```tsx
import { useField } from '@azx-pbc/axiom-react';

function Total() {
  // A scalar: no row key exists, so a third argument is a compile error.
  const total = useField(claim, 'f_total');
  return <output>{total.text}</output>;
}

function LineAmount({ rowKey }: { rowKey: string }) {
  // A member of an array holds one value per row, so the row key is required.
  const amount = useField(claim, 'f_line_amount', rowKey);
  return <input value={amount.text} onChange={() => undefined} />;
}
```

The row-key rule is the declaration's, not a naming convention:

| Field                                     | Requirement | Why                                                                                                |
| ----------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------- |
| a top-level scalar or record              | forbidden   | it holds no rows; the runtime refuses a row key with "holds no rows, so a row key cannot name one" |
| an array container (`fields`, or `items`) | optional    | it binds as the whole array, and can also bind one addressed row                                   |
| a member of an array, at any depth        | required    | its value lives once per row; a row-less binding would report an absent value forever              |
| an array declared inside another array    | forbidden   | v1 addresses no nested row, so the runtime would refuse the key rather than bind a container       |

A wrong id, a missing row key on a member, and a stray row key on a scalar are each a compile
error **and** a runtime refusal: the typed hook funnels into the same binding the untyped hook
uses, and the store's `fieldFactsOf` rejects the same three combinations. The typed door does not
add a second check; it moves the refusal to the compiler and leaves the runtime's own answer in
place for JavaScript callers.

## Typed form state and submit

```tsx
import { useForm, useFormState } from '@azx-pbc/axiom-react';

function SubmitBar() {
  const summary = useFormState(claim);
  const handle = useForm(claim);

  // `dirtyFields`, `touchedFields` and `missingRequiredFields` are the definition's binding keys:
  // a declared field id, or a declared field id and a row key.
  const dirty = summary.dirtyFields;

  const submit = (): void => {
    void handle.handleSubmit((values) => {
      // `values` is the definition's record, not `Record<string, unknown>`.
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

`useFormState(def)` deliberately carries no record _value_. It subscribes only to the facts that
change readiness, validity and the counters, so a keystroke that changes a value alone does not
re-render a host reading it. The record type belongs to the submit door, where committed state is
read at the call: `handleSubmit`'s callback and `exportSubmission()` are typed as `RecordOf<Shape>`.
`handleSubmit` performs the submit and returns the `Promise<void>` that settles when it finishes;
the deprecated `submitHandler` returns the same call as a thunk for a handler that must be bound
directly.

## What each primitive infers

The record type comes directly from the wire contracts in `@azx-pbc/axiom-runtime`:

| Primitive       | Record member type       | What is not in the type                                                                                   |
| --------------- | ------------------------ | --------------------------------------------------------------------------------------------------------- |
| `string`        | `string`                 | —                                                                                                         |
| `boolean`       | `boolean`                | —                                                                                                         |
| `integer`       | `number`                 | safe-integer range is a runtime check                                                                     |
| `decimal`       | `DecimalString`          | canonical spelling is branded; the numeric value is not a `number`                                        |
| `money`         | `MoneyValue`             | declared `currency` and `scale` are runtime members, not literal types                                    |
| `date`          | `string`                 | canonical civil-date text (`YYYY-MM-DD`), not a `Date`                                                    |
| `instant`       | `string`                 | canonical UTC instant text (`.sssZ`), not a `Date`                                                        |
| `time`          | `string`                 | canonical clock text (`HH:MM` or `HH:MM:SS`), not a `Date`                                                |
| `duration`      | `DurationValue`          | `{ amount, unit }`; declared `unit` is a runtime check, not a literal type                                |
| `timeslot`      | `TimeslotValue`          | the `start < end` constraint is a runtime check                                                           |
| `address`       | `AddressValue`           | `{ line1, line2?, city, region?, postalCode, country }`; country code format is checked at runtime        |
| `coordinate`    | `CoordinateValue`        | `{ latitude, longitude, accuracy? }`; canonical decimal text and bounds are checked at runtime            |
| `quantity`      | `WireValue`              | degrades to `WireValue` rather than a narrowed shape; declared `units` and `scale` are checked at runtime |
| `media_ref`     | `WireRecord`             | closed member set is validated by the metaschema registry, with no TS interface                           |
| `signature_ref` | `WireRecord`             | closed member set is validated by the metaschema registry, with no TS interface                           |
| `record`        | the declared members     | each member is optional; a record need not carry every field                                              |
| `array`         | `readonly` element array | item count range, row identity, and row order are runtime facts                                           |

Every member is optional and admits `null`: the projection omits a field no input supplied, and
`null` is the authored empty value. An array of records infers its rows structurally; a scalar
array infers its item primitive and admits `null` elements, which the wire reader accepts.

The declared rule ids are carried too, as `RuleIdsOf<typeof claim>`, so a host that names a rule
in its own telemetry does not spell the id a second time.

## What stays untyped

- **Row-key values.** A natural key is data and a host-assigned key is minted at runtime, so the
  type states that a key is required, never which keys exist.
- **The artifact's own runtime checks.** `defineDocument` guarantees the literal compiled at the
  moment it was called; it cannot make a later hand-written `CompiledSchema` carry a shape.
- **The untyped hooks.** `useField(fieldId, rowKey)`, `useFormState()`, and `useFormHandle()` keep
  their signatures and their recorded limit: a row key on a scalar compiles and the runtime refuses
  it. That is intentional for hosts that load compiled artifacts dynamically at runtime.

## Related

- [Adoption limits](../integration/adoption-limits.md) — records the untyped hook row-key limit
  alongside the typed hooks that close it.
- [Getting started](./getting-started.md) — authoring JSON or YAML schemas with `axiom-cli`.
- [Admin Studio](../integration/admin-studio.md) — authoring and managing schemas through the
  builder's authoring store.
