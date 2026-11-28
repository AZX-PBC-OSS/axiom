# Fields and controls

A field states two things about what the person sees and what the record holds: a `primitive`,
which is the kind of value, and — where the primitive admits one — a `control`, which is the
affordance a renderer offers. A control is semantic. It names a text box, a chooser, a capture, not
a component from a design system, and it implies no validation, formatting or range: that is a
rule's job (`MODEL-3.1.3`). The metaschema closes both vocabularies and the compiler pairs them, so a
control the primitive does not admit is a compile error rather than a hint a renderer ignores
(`MODEL-3.1.4`).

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

`select`, `radio` and `combobox` are admitted on `string`, `integer` and `boolean`. Declare where the
codes come from: `options` in the document, or `optionSource` for a domain the host loads or another
field supplies. The two are mutually exclusive — they are two authorities for one value domain
(`MODEL-3.1.8`).

`rating` and `likert` are the exception that proves the rule: they _require_ `options`, because a star
rating's point count is the declared domain, so a renderer given none has nothing to draw
(`MODEL-3.1.5`).

A `select`, `radio` or `combobox` that states neither member is refused with `INVALID_CONTROL`: a
control that asks a person to choose must name what they may choose from. That includes a boolean
chooser, whose domain is the two codes `"true"` and `"false"`.

A declared option may also state the condition under which it may be chosen, the reason a reader is
told when it may not, and the alternatives that would clear the refusal (`availableWhen`,
`unavailableMessageKey`, `unavailableParams` and `suggests`). `@azx-pbc/axiom-web` paints a
supported choice field with any such answer as a choice list whose refused entries stay focusable
and state their reason;
`FieldProps.unavailableOptions` carries the answer to your own control. A code the record already
holds is never cleared, and a host page's `available: false` is taken as given. The three states and
the whole recipe are in [`configurators.md`](./configurators.md).

`percentage` states that the stored value is already in your `0..100` convention. It neither scales a
fraction by 100 nor range-checks the value; state the bound with `minimum`/`maximum` or a `validate`
rule (`MODEL-3.1.5`).

## What 0.0.1 has no control for

These are gaps in the language, not members you have not found yet. Each row names what exists today.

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

`ascii_match` is anchored and its subset is bounded and backtracking-free (`EXPR-14.1.4`), so the
pattern is a check the engine can run on a device as well as on a server.

A renderer states an empty composite control rather than inventing an answer. An `instant` field's
`datetime` control disables the clock segments until a date is chosen and names the calendar as the
reason; clearing a required member of an `address` or a `coordinate` clears the stored record rather
than leaving the old one behind; and a `slider` with no value pins its thumb at the declared
`minimum` and says it has not been answered yet. These are presentation facts, not rules: the record
still holds `null` until the reader supplies a complete value.

## Where to go next

- [`signature-capture.md`](./signature-capture.md) — `signature_capture` and its mandatory `covers`.
- [`configurators.md`](./configurators.md): conditional options, authored alternatives and the
  confirmation a host shows before it writes.
- [`media-and-attachments.md`](./media-and-attachments.md) — one photo, or a list of them.
- [`dates-and-times.md`](./dates-and-times.md) — `date`, `instant` and `timeslot`.
- [`layout.md`](./layout.md) — where the controls sit on the page.
- [`spec/semantics/model-v1.md`](../../spec/semantics/model-v1.md) §3 — the normative control matrix.
