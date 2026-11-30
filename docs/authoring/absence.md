# Absence: `present`, `absent`, `empty` and `null`

A record can hold five distinct states where a value is expected, and five checks answer differently
about each. This page keeps two questions separate: whether a field has a recorded value at all, and
whether that value has content.

| the record holds          | `present(x)` | `absent(x)` | `empty(x)` | `x == null` | `len(x) == 0` |
| ------------------------- | ------------ | ----------- | ---------- | ----------- | ------------- |
| a value `"hello"`         | true         | false       | false      | false       | false         |
| an empty string `""`      | true         | false       | true       | false       | true          |
| an explicit `null`        | false        | false       | true       | true        | UNKNOWN       |
| a reading never captured  | false        | true        | true       | UNKNOWN     | UNKNOWN       |
| a value the host withheld | false        | false       | DEFERRED   | DEFERRED    | DEFERRED      |

## The three words are not synonyms

- **`present(x)`** asks whether the record carries a non-null member at all. It is `true` for `""`,
  `0`, `false`, and `[]`, because those are values the author recorded. It is `false` for a path the
  record never stated, for an explicit `null`, and for a value the host withheld. It answers
  `false` — a decided value — on a withheld path, because a field this device cannot read is not
  confirmed present.
- **`absent(x)`** is the narrowest test: the record has no such member. It is `false` for `""`, for
  an explicit `null`, and for a withheld value, because each of those is a state the record or the
  access overlay explicitly carries. Only a reading that was never captured is absent.
- **`empty(x)`** asks whether the value has no content. It is `true` for an explicit `null`, for
  a path that was never captured, for empty text `""`, and for an empty list `[]`; `0` and `false`
  are values, so it is `false` for them. A withheld value is unreadable rather than empty, so the
  answer is `DEFERRED`.

`empty(x)` and `len(x) == 0` agree on text and lists; `present(x)` answers the different question
of whether a non-null value exists at all.

## The two value tests

- **`x == null`** is true only for an explicit `null`. A path the record never stated is
  `UNKNOWN`, not `null`: there is no value to compare, and the language does not invent one. A
  withheld value is `DEFERRED`, because the comparison needs a value the host did not send.
- **`len(x) == 0`** is the blank-text and empty-list test. It is `true` for `""` and `[]` and
  `false` for content; on a `null`, an absent path or a withheld value it is `UNKNOWN` or
  `DEFERRED`, because `len` needs a text or list and there is none to measure. It agrees with
  `empty(x)` on text and lists, but it is still the spelling to use when the declaration is known:
  `len` refuses a value of any other domain, while `empty` is total over every domain.

## What to write

- To require _any_ recorded value, including `""`: `present(x)`.
- To require a value the record states, allowing `null`: `not absent(x)`.
- To require content — a non-null value that is not empty text or an empty list: `not empty(x)`.
- To accept only a non-blank string or non-empty list: `len(x) > 0`, once the field is known to
  be present.
- To tell "never captured" from "explicitly cleared": `absent(x)` versus `x == null`; they answer
  `true` on different records and neither implies the other.
- On a withheld value, do not ask the respondent to repair the form: the host withheld it deliberately,
  so every value test is `DEFERRED` and the report says so rather than turning it into `UNKNOWN`.

The language has no `undefined`: absence is already `UNKNOWN` to a value read and `null` is an
explicit value. And `""` is present, so `present(x)` is not the blank test; `empty(x)` and
`len(x) == 0` are.
