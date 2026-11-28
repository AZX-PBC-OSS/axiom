# Typed bindings from a document literal

Axiom's artifact is runtime data: a compiled `CompiledSchema` states its fields as strings, so an
untyped binding cannot tell a typo from a declaration. `defineDocument` closes that gap without
moving the runtime. It compiles an authored literal and returns the same artifact the compiler
always produced, with the literal's shape carried in the type alone. The typed React bindings read
that shape; the untyped doors are unchanged.

The executable copy of every claim on this page is
[`test/types/typed-bindings.test.tsx`](../../test/types/typed-bindings.test.tsx), which runs in
`pnpm test` and whose `@ts-expect-error` pins fail `pnpm typecheck` if a type widens.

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

The record type comes from the wire contracts, not from a second field table. `z.infer`-level
precision is claimed only where the contract states it.

| Primitive       | Record member type       | What is not in the type                                                          |
| --------------- | ------------------------ | -------------------------------------------------------------------------------- |
| `string`        | `string`                 | nothing beyond the primitive                                                     |
| `boolean`       | `boolean`                | —                                                                                |
| `integer`       | `number`                 | safe-integer range is a runtime check                                            |
| `decimal`       | `DecimalString`          | canonical spelling is the brand; the numeric value is not a `number`             |
| `money`         | `MoneyValue`             | the declared `currency`/`scale` are runtime members, not literal members         |
| `date`          | `string`                 | it is canonical civil-date text, not a `Date`                                    |
| `instant`       | `string`                 | it is canonical UTC instant text, not a `Date`                                   |
| `timeslot`      | `TimeslotValue`          | the `start < end` clause is a runtime check                                      |
| `media_ref`     | `WireRecord`             | the closed member set is the generated metaschema registry, with no TS interface |
| `signature_ref` | `WireRecord`             | as above                                                                         |
| `record`        | the declared members     | each member is optional; a record need not carry every field                     |
| `array`         | `readonly` element array | item count range, row identity and row order are runtime facts                   |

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
- **The untyped doors.** `useField(fieldId, rowKey)`, `useFormState()` and `useFormHandle()` keep
  their signatures and their recorded limit: a row key on a scalar compiles and the runtime refuses
  it. That is deliberate, for a host that holds a runtime artifact string and names no types.

## Related

- [`docs/integration/adoption-limits.md`](../integration/adoption-limits.md) records the untyped
  door's row-key limit beside the typed door that closes it.
- [`docs/authoring/getting-started.md`](getting-started.md) authors a document through the
  authoring store instead of a literal.
