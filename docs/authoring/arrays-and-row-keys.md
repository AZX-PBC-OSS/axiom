# Arrays and row keys

An array is a list of rows. Two shapes exist and they are mutually exclusive (`MODEL-2.1.11`):

- `fields` — a record array, where every row is an object of declared members.
- `items` — a scalar or attachment array, where every row is one value: a string, an integer, a
  decimal, money, a date, or a media reference.

A row key is what names a row. It is not the row's business identity and it is not its position.

## Identity follows the domain

`MODEL-4.1.1` states the whole rule:

| Array                                                       | `rowKey`                                         |
| ----------------------------------------------------------- | ------------------------------------------------ |
| record array (`fields`)                                     | mandatory                                        |
| scalar or attachment array with `options` or `optionSource` | forbidden — identity is the canonical item value |
| scalar or attachment array with no value domain             | `{ "mode": "assigned" }` mandatory               |

A record array names either a declared member as its natural key, or the host as its assigner:

```json
{ "mode": "natural", "fieldId": "f_line_code" }
```

```json
{ "mode": "assigned" }
```

A natural key must be a `string` or `integer` member of the item declaration and must not itself be
computed (`MODEL-4.1.2`). An assigned array asks the host for one identifier per row when the session
opens; a host that supplies no identifier factory is refused with `ID_FACTORY_REQUIRED`
(`IDENT-2.1.7`).

A row key is an answer about identity, not about the record's data: values stay plain, and no
`_rowId` or other runtime member is written into `values` (`MODEL-4.1.3`). The submitted rows are
exactly the rows, in order.

## The fragment

```axiom-schema
{
  "schema": {
    "schemaId": "s_line_rows",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_lines",
        "primitive": "array",
        "rowKey": { "mode": "assigned" },
        "fields": [
          { "fieldId": "f_line_code", "primitive": "string", "control": "text" },
          { "fieldId": "f_line_qty", "primitive": "integer", "control": "integer" }
        ]
      }
    ],
    "messages": {
      "validate.codes_unique": { "en": "Each line code appears once." }
    },
    "rules": [
      {
        "ruleId": "r_codes_unique",
        "kind": "validate",
        "scope": "array",
        "fieldId": "f_lines",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.codes_unique",
        "expr": "is_unique(f_lines, f_line_code)"
      }
    ]
  },
  "input": {
    "values": {
      "f_lines": [
        { "f_line_code": "A-1", "f_line_qty": 2 },
        { "f_line_code": "A-1", "f_line_qty": 5 }
      ]
    }
  },
  "env": { "tier": "client" },
  "expect": {
    "status": "FAIL",
    "rules": { "r_codes_unique": "FAIL" },
    "submission": {
      "f_lines": [
        { "f_line_code": "A-1", "f_line_qty": 2 },
        { "f_line_code": "A-1", "f_line_qty": 5 }
      ]
    }
  }
}
```

Three things to notice:

- The rule's `scope` is `array` and its `fieldId` is the array. `is_unique(f_lines, f_line_code)` takes
  a member path, not an expression (`EXPR-10.2.5`); where the key you need is computed, materialise it
  as a member first.
- The identity is `assigned`, so two rows may hold the same `f_line_code` while the array still
  addresses each row. The rule, not the identity, is what states that the code must be unique.
- The submission carries both rows unchanged and no identifiers.

A per-row cell is an `item` rule: `scope: "item"`, `fieldId` naming the array, and `targetFieldId`
naming the member the writer fills. A rule whose `fieldId` names an array declared inside another
array is refused (`RULES-1.1.11`).

## Row identity is not business uniqueness

They answer different questions and fail in different places.

| Concern        | Declared as                                   | Who reports it                          | Failure                                 |
| -------------- | --------------------------------------------- | --------------------------------------- | --------------------------------------- |
| Which row?     | `rowKey` on the array                         | the session's addressing                | a structural write is refused           |
| Is it allowed? | a `validate` rule, typically `is_unique(...)` | the rule result, with your `messageKey` | a `FAIL` the person can read and repair |

The two mechanisms interact, and that is the trap:

- A duplicate that arrives as **stored data** is not refused. A natural-key duplicate is data the
  record carries: the session opens it, and an item-scoped rule answers once per offending row with a
  `ROW_IDENTITY` diagnostic naming the array and the key (`IDENT-2.1.9`). Your `is_unique` rule fails
  as well.
- A **structural change** that would create one — appending, inserting, or moving a row onto an
  existing key — is refused as `ROW_KEY_DUPLICATE` (`IDENT-2.1.8`). The write does not land, and your
  rule's sentence is never the thing the person sees.

So if the same member is both the row's identity and its business key, an interactive form refuses the
duplicate before the rule can explain it. When the rule's message is what the person must read, give
the rows `assigned` identity and validate a separate business member. `assigned` also lets that
business member stay blank or repeated while the person is still typing, which is what an interactive
add-row needs.

The stateless `evaluate()` path runs no session identity, so a submitted record with a duplicate is
judged by the rules alone. That is why the rule still matters: it is the answer the server gives.

## Repeating a declared count

An array may state `rowsFrom`, an integer expression whose value is the expected number of rows
(`MODEL-2.1.22`):

```json
{
  "fieldId": "f_pets",
  "primitive": "array",
  "rowKey": { "mode": "assigned" },
  "rowsFrom": "f_pet_count",
  "fields": [{ "fieldId": "f_name", "primitive": "string", "control": "text" }]
}
```

`rowsFrom` may name an integer field (`f_pet_count`), a list's length (`len(f_pet_names)`), an
arithmetic count (`f_adults + f_children`), or a count aggregate
(`count_where(r in f_rooms: r.occupied)`). It is a decided fact, not a rule: a difference between
the expression's value and the array's length blocks the submission verdict and folds into
`evaluateReadiness()`, naming the array, the source and both numbers. It does not move
`report.status`, which folds rule results only. An absent source is undetermined; a negative or
over-1000 count is a named refusal. The engine never creates or removes a row — the host renders a
stepper or an add/remove control from the same fact and reconciles the list to the expected count.

## What the reference renderer draws

A record array becomes a repeating record: one control per declared member, plus the natural key's
`fieldId` when the host needs it to start a new row. Rows are added and removed as structure, not as
value writes — an adapter must give a new row the identity the array keys by.

A scalar or attachment array with a declared domain becomes a multiple selection; a freeform list of
strings becomes comma-separated text; a list of structured values such as media references has no text
spelling and is painted read-only. Keep containers one level deep: a member that is itself a record
or array compiles and evaluates, but the reference renderer refuses to paint it.

## Related

- [`media-and-attachments.md`](./media-and-attachments.md) — the canonical assigned array.
- [`layout.md`](./layout.md) — placing the array with one `field` node.
- [`docs/integration/host-a-form.md`](../integration/host-a-form.md) §2 — rows, buffers and loaded
  options in a host.
