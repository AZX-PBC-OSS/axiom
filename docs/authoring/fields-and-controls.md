# Fields and controls

Every field declares two core properties:

- `primitive`: the data type stored in the record.
- `control`: the UI widget hint rendered for the user (required for every primitive that supports controls).

Controls describe intent (such as a multiline text box, a dropdown chooser, or a capture widget) independently of any UI framework. A control does not add validation, formatting, or range limits on its own. Both vocabularies are fixed by the metaschema, and the compiler validates every `(primitive, control)` pair at compile time. Pairing a primitive with an unsupported control produces a compile error.

## The matrix

| `primitive`     | Supported controls                                                                                            | Stored JSON format                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `string`        | `text`, `textarea`, `email`, `phone`, `url`, `password`, `barcode`, `select`, `radio`, `checkbox`, `combobox` | String                                                   |
| `boolean`       | `checkbox`, `switch`, `radio`, `select`                                                                       | `true` or `false`                                        |
| `integer`       | `integer`, `slider`, `select`, `radio`, `combobox`, `rating`, `likert`, `percentage`                          | Safe integer                                             |
| `decimal`       | `decimal`, `slider`, `percentage`                                                                             | Canonical decimal string such as `"1.5"`                 |
| `money`         | `money`                                                                                                       | `{ minor, currency, scale }`                             |
| `quantity`      | `quantity`                                                                                                    | `{ value, unit }` with a unit from the declared list     |
| `date`          | `date`                                                                                                        | Civil date string, `YYYY-MM-DD`                          |
| `instant`       | `datetime`                                                                                                    | UTC timestamp string with three fractional digits        |
| `time`          | `time`                                                                                                        | `HH:MM`, or `HH:MM:SS` when seconds are non-zero         |
| `duration`      | `duration`, `select`, `radio`, `combobox`                                                                     | `{ amount, unit }`                                       |
| `address`       | `address`                                                                                                     | `{ line1, line2?, city, region?, postalCode?, country }` |
| `coordinate`    | `map`                                                                                                         | `{ latitude, longitude, accuracy? }`                     |
| `timeslot`      | `timeslot`                                                                                                    | `{ slotId, localDate, start, end }`                      |
| `media_ref`     | `media_capture`                                                                                               | Media reference object                                   |
| `signature_ref` | `signature_capture`                                                                                           | Signature reference object                               |
| `array`         | `multiselect`, `rank`, `tags` (for scalar or attachment arrays)                                               | Array                                                    |
| `record`        | None                                                                                                          | Object containing its declared child fields              |

A `record` field has no `control` property because each of its nested fields declares its own control. Record arrays also omit `control` because each row renders the controls of its member fields. See [Arrays and row keys](./arrays-and-row-keys.md) for working with arrays.

Every primitive that supports controls must declare one. For example, omitting `control` on a `string` field fails compilation with an error listing the valid string controls.

### Notes on specific controls and primitives

- **`password`:** a display hint on a `string` field. The underlying value remains a normal string: rules can read it and evaluation reports include it. The hint instructs the renderer to mask typed characters and disable browser autocomplete. Axiom does not hash or store secrets. If a field's value must not be read back after submission, mark it `write_only` in your server's access overlay.
- **`barcode`:** a display hint on a `string` field for a scanned or typed code such as a serial number. The hint is purely semantic: the value stays a plain string, no platform symbology (QR, EAN, Code 128) is declared, and no format validation is added. Constrain the code's shape with a `validate` rule (for example, `matches(f_code, "^[0-9]{13}$")`). Renderers keep manual keyboard entry available on editable barcode bindings and add a scan affordance only when the app provides the optional `HostActions.scanBarcode` callback.
- **`quantity`:** a numeric measurement paired with a unit. Declare `units` as a non-empty list without duplicates (such as `["sqm", "lm", "each"]`) and optionally `scale` (defaults to `0` for integer quantities). Stored values have the shape `{ value, unit }`. Arithmetic and comparisons require matching units, and mixing units causes a compile error (v1 does not perform automatic unit conversion). Renderers display a number input alongside a unit selector; when `scale` is `0`, a stepper works well.
- **`duration`:** an integer length of time in a single declared `unit` (`"minutes"`, `"hours"`, or `"seconds"`, defaulting to `"minutes"`). Stored values use `{ amount, unit }`. Arithmetic and comparisons require matching units; call `duration_minutes` or `duration_seconds` to convert explicitly. When a `duration` field uses a chooser control (`select`, `radio`, or `combobox`), its `options` codes must be positive safe integers in that declared `unit`.
- **Mobile (`@azx-pbc/axiom-native`):** `datetime`, `duration`, and `address` render as editable inputs (UTC text for instants, an amount in the declared unit for durations, and all six address members for addresses). `phone` accepts plain text as stored by your app (use `is_phone` in a rule if you want format validation). `media_capture` stays read-only until your app supplies a capture provider.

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

Key behaviors illustrated by this example:

- **`options` restricts allowed values:** each option pairs a `code` with a localized `labelKey` resolved from `messages`.
- **`money` requires matching `currency` and `scale`:** both the field declaration and the stored value specify `currency` and `scale`. Any mismatch triggers an engine error (`MODEL-2.1.5`) instead of silent conversion.
- **`decimal` values are strings:** Axiom's restricted JSON profile only allows integer JSON numbers, so decimal values are stored as canonical strings like `"1.5"`.
- **Controls do not alter stored values:** submitting a string through `textarea` or `text` produces the exact same record value.

Locale-aware number inputs in `@azx-pbc/axiom-web` parse decimal and grouping separators for the active locale (for example, `1.234,56` in `de` and `1,234.56` in `en`) and write the canonical value to the record. Money inputs also strip pasted currency symbols and reject extra fractional digits beyond `scale` instead of rounding. If the user switches locales while editing, clean values reformat to the new locale's separators while partially typed inputs keep the user's exact keystrokes.

## Choosers need a domain

`select` and `radio` work with `string`, `integer`, `boolean`, and `duration`. `combobox` works with `string`, `integer`, and `duration` (not `boolean`).

Every chooser must declare where its options come from using either `options` (a static list in the schema) or `optionSource` (dynamic options loaded by your app or derived from another field). These two properties are mutually exclusive; declaring both is a compile error.

`rating` and `likert` require a static `options` list so the renderer knows how many points to display.

Using `select`, `radio`, or `combobox` without `options` or `optionSource` fails compilation with `INVALID_CONTROL`. For a `boolean` chooser, option codes are the strings `"true"` and `"false"`. For a `duration` chooser, option codes are positive safe integers in the field's unit.

Options can also declare conditional availability, an explanation when unavailable, a parameter-free explanation for a withheld argument, and suggested fixes (`availableWhen`, `unavailableMessageKey`, `unavailableParams`, `unavailableWithheldMessageKey`, and `suggests`). `@azx-pbc/axiom-web` renders conditional choosers with unavailable options kept focusable alongside their explanation, and exposes the same metadata via `FieldProps.unavailableOptions` for custom controls. Existing record values are kept untouched even if an option becomes unavailable, and `available: false` flags returned by your app's option source are honored as given. See [Configurators](./configurators.md) for the full guide.

`percentage` expects the stored number to already be on your `0..100` scale. It does not multiply decimals by 100 or enforce range bounds automatically; add `minimum`/`maximum` or a `validate` rule when you want range checks.

## What v1 has no control for

These are deliberate scope limits in v1:

| Goal                              | Supported alternative                                                          | Recommended pattern                                |
| --------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------- |
| Rich text in a heading or callout | Plain localized text only; messages do not support bold text, links, or breaks | Write one message per sentence, or use `sop_block` |

`record` is the other primitive with no control of its own: declare nested `fields`, and assign a control to each nested field.

A `time` field validates its own format automatically. If you maintain a legacy `string` field that must hold a 24-hour clock value, validate it with `ascii_match`:

```axiom
expr: ascii_match("14:05", "([01][0-9]|2[0-3]):[0-5][0-9]")
expect: true
```

`ascii_match` is anchored across the entire string and uses a bounded, non-backtracking regex subset, making it safe to run on both client devices and servers.

### Empty states for composite controls

Renderers display explicit empty states for composite controls instead of synthesizing placeholder values:

- A `datetime` control (`instant`) disables its clock segments until the user picks a date and displays a note explaining why.
- Clearing a required sub-field of an `address` or `coordinate` clears the entire stored object so stale partial data is not left behind.
- An unanswered `slider` positions its thumb at the declared `minimum` while clearly indicating that no value has been entered yet.

These behaviors only affect presentation; the underlying record keeps `null` until the user enters a complete value.

## Where to go next

- [Signature capture](./signature-capture.md): `signature_capture` and its required `covers` list.
- [Configurators](./configurators.md): conditional options, suggested fixes, and staged write confirmations.
- [Media and attachments](./media-and-attachments.md): single captures and attachment lists.
- [Dates and times](./dates-and-times.md): `date`, `time`, `instant`, `duration`, and `timeslot`.
- [Layout](./layout.md): organizing controls into sections, steps, and summary cards.
- [Model specification](../../spec/semantics/model-v1.md) §3: the normative control matrix.
