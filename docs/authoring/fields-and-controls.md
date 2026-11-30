# Fields and controls

A field states two things about what the person sees and what the record holds: a `primitive`,
which is the kind of value, and — where the primitive admits one — a `control`, which is the
affordance a renderer offers. A control is semantic: it names a text box, a chooser, or a capture
rather than a specific UI library component, and it implies no validation, formatting, or range on
its own. The metaschema closes both vocabularies and the compiler pairs them, so a control a
primitive does not admit is a compile error rather than a hint a renderer ignores.

## The matrix

| `primitive`     | Controls it admits                                                                                 | What the record holds                                   |
| --------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `string`        | `text`, `textarea`, `email`, `phone`, `url`, `password`, `select`, `radio`, `checkbox`, `combobox` | text                                                    |
| `boolean`       | `checkbox`, `switch`, `radio`, `select`                                                            | `true` or `false`                                       |
| `integer`       | `integer`, `slider`, `select`, `radio`, `combobox`, `rating`, `likert`, `percentage`               | a safe integer                                          |
| `decimal`       | `decimal`, `slider`, `percentage`                                                                  | canonical decimal text such as `"1.5"`                  |
| `money`         | `money`                                                                                            | `{ minor, currency, scale }`                            |
| `quantity`      | `quantity`                                                                                         | `{ value, unit }` with the declared unit domain         |
| `date`          | `date`                                                                                             | civil-date text, `YYYY-MM-DD`                           |
| `instant`       | `datetime`                                                                                         | instant text in UTC, three fractional digits            |
| `time`          | `time`                                                                                             | `HH:MM`, or `HH:MM:SS` when seconds are not zero        |
| `duration`      | `duration`, `select`, `radio`, `combobox`                                                          | `{ amount, unit }`                                      |
| `address`       | `address`                                                                                          | `{ line1, line2?, city, region?, postalCode, country }` |
| `coordinate`    | `map`                                                                                              | `{ latitude, longitude, accuracy? }`                    |
| `timeslot`      | `timeslot`                                                                                         | `{ slotId, localDate, start, end }`                     |
| `media_ref`     | `media_capture`                                                                                    | a media record                                          |
| `signature_ref` | `signature_capture`                                                                                | a signature record                                      |
| `array`         | `multiselect`, `rank`, `tags` for a scalar or attachment array                                     | a list                                                  |
| `record`        | none                                                                                               | an object whose members the document declares           |

A `record` states no `control`: its members carry their own. A record array states none either,
because every row renders its members' controls — the list page is
[arrays and row keys](./arrays-and-row-keys.md).

A primitive that admits a control must declare one. Omitting `control` on a `string` field is
refused, and the refusal lists the ten hints it accepts.

`password` is a presentation hint on a `string` field. The value stays a string: a rule reads it,
a report carries it, and the hint only tells the renderer to mask the input and ask the host's
credential manager not to autocomplete it. Axiom stores no secret, hash or credential; if the value
must not be read back, declare the field `write_only` in the host's access answer rather than relying
on the control.

`quantity` is a measured number with a unit. The field states `units` (a non-empty, duplicate-free
list such as `["sqm", "lm", "each"]`) and optionally `scale` (default `0`, the integer quantity).
The value is `{ value, unit }`; arithmetic and comparison require one unit, and a mixed-unit
declaration is a compile error. v1 defines no unit conversion. A renderer paints a number input and
a unit select from the declared list; at `scale: 0` a stepper is the natural control.

`duration` is an integer length of time in one declared `unit` (`"minutes"`, `"hours"`, or
`"seconds"`, defaulting to `"minutes"`). The wire value is `{ amount, unit }`, and arithmetic or
ordering requires matching units (use `duration_minutes` or `duration_seconds` to convert
explicitly). When a `duration` field uses a chooser control (`select`, `radio`, or `combobox`), its
`options` codes are positive safe integers representing amounts in that declared `unit`.

On a device, the React Native adapter writes `datetime`, `duration` and `address` from editable
entries rather than printing them — an instant as UTC text, a duration as an amount in the declared
unit, and an address as `line1, city, postalCode, country` — and a `phone` control takes the plain
text the host stores (`is_phone` remains the optional canonical check). `media_capture` stays
read-only until the host supplies a capture provider.

## One document, four kinds

```axiom-schema
{
  "schema": {
    "schemaId": "s_controls_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "textarea" },
      {
        "fieldId": "f_priority",
        "primitive": "integer",
        "control": "select",
        "options": [
          { "code": 1, "labelKey": "option.low" },
          { "code": 2, "labelKey": "option.high" }
        ]
      },
      { "fieldId": "f_agree", "primitive": "boolean", "control": "switch" },
      {
        "fieldId": "f_fee",
        "primitive": "money",
        "control": "money",
        "currency": "AUD",
        "scale": 2
      }
    ],
    "messages": {
      "option.low": { "en": "Low" },
      "option.high": { "en": "High" }
    }
  },
  "input": {
    "values": {
      "f_note": "Cracked tile",
      "f_priority": 2,
      "f_agree": true,
      "f_fee": { "minor": "1250", "currency": "AUD", "scale": 2 }
    }
  },
  "env": { "tier": "client" },
  "expect": {
    "status": "PASS",
    "submission": {
      "f_note": "Cracked tile",
      "f_priority": 2,
      "f_agree": true,
      "f_fee": { "minor": "1250", "currency": "AUD", "scale": 2 }
    }
  }
}
```

The block compiles the document and evaluates the record. Four members carry the meaning:

- `options` closes the domain to declared codes. Each option's `labelKey` resolves like any other
  message key, so the dropdown reads in the document's locale.
- A `money` field must state `currency` and `scale`; the money value repeats them, and a disagreement
  between value and declaration is an engine error rather than a silent re-denomination
  (`MODEL-2.1.5`).
- A `decimal` value is text, because restricted JSON has no non-integer number, so a decimal field
  holds `"1.5"` and never `1.5`.
- A control changes no value: the same record submitted through `textarea` and through `text` is the
  same record.

A money or decimal entry reads the decimal and grouping marks of the control's locale — `1.234,56`
in `de`, `1,234.56` in `en` — and writes the canonical value; a money entry also strips a pasted
currency symbol, and a fraction past the declared `scale` is refused rather than rounded. When the
locale changes, a clean entry is re-printed in the new marks and a half-typed one keeps exactly the
text the user typed.

## Choosers need a domain

`select` and `radio` are admitted on `string`, `integer`, `boolean`, and `duration`; `combobox` is
admitted on `string`, `integer`, and `duration` (not `boolean`). Declare where the codes come from:
`options` in the document, or `optionSource` for a domain the host loads or another field supplies.
The two are mutually exclusive — a field cannot declare both.

`rating` and `likert` require `options`, because a star rating or Likert scale draws its point count
directly from the declared domain.

A `select`, `radio`, or `combobox` that declares neither `options` nor `optionSource` is refused
with `INVALID_CONTROL`. That includes a boolean chooser, whose option codes are the strings `"true"`
and `"false"`, and a duration chooser, whose option codes are positive safe integers.

A declared option may also state when it may be chosen, the reason shown when it may not, and
alternatives that clear the refusal (`availableWhen`, `unavailableMessageKey`, `unavailableParams`,
and `suggests`). `@azx-pbc/axiom-web` renders choice fields with conditional availability as a
choice list whose unavailable entries stay focusable and state their reason;
`FieldProps.unavailableOptions` exposes the same data to custom controls. A code the record already
holds is never cleared automatically, and a host page's `available: false` is respected as given.
See [Configurators](./configurators.md) for the full recipe.

`percentage` states that the stored value is already in your `0..100` convention. It neither scales
a fraction by 100 nor range-checks the value; declare bounds with `minimum`/`maximum` or a
`validate` rule.

## What v1 has no control for

These are intentional limits in v1, not missing properties.

| You want                          | What exists                                                                | What to write                                       |
| --------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------- |
| Rich text in a heading or callout | Plain localised text only; the message subset has no bold, links or breaks | One message per sentence, or a `sop_block` per step |

A `record` is the other shape with no control of its own: it declares `fields`, and each member
carries its own control.

A `time` field validates its own spelling. Where a legacy `string` field must hold a clock reading,
a pattern rule still checks it:

```axiom
expr: ascii_match("14:05", "([01][0-9]|2[0-3]):[0-5][0-9]")
expect: true
```

`ascii_match` is anchored and uses a bounded, backtracking-free pattern subset, so it runs safely on
both devices and servers.

A renderer shows an explicit empty state for composite controls rather than inventing a value. An
`instant` field's `datetime` control disables the clock segments until a date is chosen and states
why; clearing a required member of an `address` or `coordinate` clears the stored record rather than
leaving the previous one behind; and an unanswered `slider` positions its thumb at the declared
`minimum` while reporting that no value has been entered. These are presentation behaviours only:
the record keeps `null` until a complete value is entered.

## Where to go next

- [Signature capture](./signature-capture.md) — `signature_capture` and its mandatory `covers` list.
- [Configurators](./configurators.md) — conditional options, authored alternatives, and staged write
  confirmations.
- [Media and attachments](./media-and-attachments.md) — single captures and attachment lists.
- [Dates and times](./dates-and-times.md) — `date`, `time`, `instant`, `duration`, and `timeslot`.
- [Layout](./layout.md) — arranging controls in sections, steps, and summary cards.
- [Model specification](../../spec/semantics/model-v1.md) §3 — the normative control matrix.
