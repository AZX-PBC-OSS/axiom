# Absence: `present`, `absent`, `empty` and `null`

A field in an Axiom record can be in one of five distinct states, and each built-in check handles those states differently. The key is keeping two questions separate:

1. Does the record contain a value for this field?
2. Does that value have non-empty content?

| the record holds          | `present(x)` | `absent(x)` | `empty(x)` | `x == null` | `len(x) == 0` |
| ------------------------- | ------------ | ----------- | ---------- | ----------- | ------------- |
| a value `"hello"`         | true         | false       | false      | false       | false         |
| an empty string `""`      | true         | false       | true       | false       | true          |
| an explicit `null`        | false        | false       | true       | true        | UNKNOWN       |
| a reading never captured  | false        | true        | true       | UNKNOWN     | UNKNOWN       |
| a value the host withheld | false        | false       | DEFERRED   | DEFERRED    | DEFERRED      |

## The three words are not synonyms

- **`present(x)`** checks whether the record has a readable, non-null value. It returns `true` for `""`, `0`, `false`, and `[]` because those are explicit values stored on the record. It returns `false` for an omitted field, an explicit `null`, and a withheld (redacted) field. On a withheld field, `present(x)` returns a decided `false` because this device cannot confirm the field is present.
- **`absent(x)`** is the narrowest check: it returns `true` only when the field is completely omitted from the record. It returns `false` for `""`, for an explicit `null`, and for a withheld field.
- **`empty(x)`** checks whether a field lacks content. It returns `true` for an explicit `null`, an omitted field, an empty string `""`, and an empty list `[]`. It returns `false` for `0` and `false` because numbers and booleans count as content. On a withheld field, `empty(x)` returns `DEFERRED` because the client cannot inspect the value.

On strings and arrays, `empty(x)` and `len(x) == 0` agree. `present(x)` checks a separate question: whether any non-null value was recorded at all.

## The two value tests

- **`x == null`** evaluates to `true` only when the record explicitly stores `null`. On an omitted field, it evaluates to `UNKNOWN` because there is no value to compare. On a withheld field, it evaluates to `DEFERRED` because your backend did not send the value to this device.
- **`len(x) == 0`** tests specifically for an empty string `""` or an empty array `[]`. It evaluates to `UNKNOWN` on `null` or an omitted field, and `DEFERRED` on a withheld field. Because `len` only accepts strings and arrays (failing type checks on other primitives), prefer `len(x) == 0` or `len(x) > 0` when you know the field is a present string or list, and use `empty(x)` when you want a check that works on every primitive type.

## What to write

- **Require any recorded non-null value (allowing `""`):** `present(x)`
- **Require the field key to exist in the record (allowing `null`):** `not absent(x)`
- **Require non-empty content (rejects omitted, `null`, `""`, and `[]`):** `not empty(x)`
- **Require a non-empty string or array when the field is known to be present:** `len(x) > 0`
- **Distinguish an omitted field from an explicitly cleared field:** compare `absent(x)` against `x == null`
- **Handle withheld fields:** avoid prompting the user to fix a redacted field. Value checks on withheld fields return `DEFERRED`, allowing the client to hand the check off to the server cleanly.

Axiom has no `undefined` value: reading an omitted field evaluates to `UNKNOWN`, and `null` is an explicit value. Because `""` counts as present, use `empty(x)` or `len(x) == 0` (or a `minLength: 1` field declaration) when you want to reject blank strings.
