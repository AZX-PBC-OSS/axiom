# Dates, times, instants, durations, and bookable slots

Axiom provides five temporal primitives for five distinct questions. Pick by what the data means,
not by how a picker looks.

| You are asking                       | `primitive` | Wire spelling                                    | Control                                   |
| ------------------------------------ | ----------- | ------------------------------------------------ | ----------------------------------------- |
| Which calendar day was it?           | `date`      | `YYYY-MM-DD`, no time, no zone                   | `date`                                    |
| What time of day was it?             | `time`      | `HH:MM`, or `HH:MM:SS` when seconds are non-zero | `time`                                    |
| Which exact moment was it, globally? | `instant`   | `YYYY-MM-DDTHH:mm:ss.sssZ`, UTC, three decimals  | `datetime`                                |
| How long did it take?                | `duration`  | `{ amount, unit }`                               | `duration`, `select`, `radio`, `combobox` |
| Which time slot did the person book? | `timeslot`  | `{ slotId, localDate, start, end }`              | `timeslot`                                |

All five use canonical text or closed objects — never a JSON floating-point number or a host
`Date` object. Date, time, and instant strings sort chronologically in standard code-point order.

## A civil date (`date`)

`date` is a calendar day with no time and no time zone. Use it for due dates, visit dates, and birth
dates — anything where the day itself is the fact. `minimum` and `maximum` take `YYYY-MM-DD` strings
and compile to validation rules.

The record's own date is supplied by the host as `context.record_date`. It is a civil date, never
derived from an instant, which keeps calculations such as `days_between(context.record_date, f_due)`
deterministic across time zones and replays.

## A time of day (`time`)

`time` is a wall-clock reading with no date and no time zone: `"09:30"`, or `"09:30:45"` when
seconds are non-zero. Zero seconds are omitted in canonical form (`"09:30"`, not `"09:30:00"`). Use
`time` for opening hours, shift start times, or daily reminders.

## An instant (`instant`)

`instant` is a UTC point in time with exactly three fractional digits — for example,
`2026-11-24T08:30:00.000Z` — so each moment has one canonical spelling and one hash. `minimum` and
`maximum` take canonical instant strings, and `minutes_between(a, b)` measures signed whole minutes
between two instants.

An instant is not a civil date. If you also need the local calendar day when an event happened,
store a separate `date` field rather than slicing the UTC string: Axiom carries no time-zone
database to convert UTC to local dates. When a UTC calendar day is what you want, `civil_date(t)`
extracts the UTC date explicitly and `start_of_day(t)` returns the instant at UTC midnight for that
day.

## A duration (`duration`)

`duration` represents an integer length of time in a declared unit: `{ amount, unit }`, where
`unit` is `"seconds"`, `"minutes"`, or `"hours"` (defaulting to `"minutes"` when omitted on the
field declaration).

```json
{
  "fieldId": "f_response_time",
  "primitive": "duration",
  "control": "duration",
  "unit": "minutes"
}
```

Addition (`+`), subtraction (`-`), and ordering require matching units — v1 performs no implicit
conversion between units. To compare or compute across units, convert explicitly with
[`duration_minutes`](../expr/reference/duration_minutes.md) or
[`duration_seconds`](../expr/reference/duration_seconds.md). When a `duration` field uses a chooser
control (`select`, `radio`, or `combobox`), its `options` codes are positive safe integers
representing amounts in the declared `unit`.

## A bookable slot (`timeslot`)

`timeslot` is a specific option a person can book, not a bare time of day:

```json
{
  "slotId": "slot_17",
  "localDate": "2026-09-05",
  "start": "2026-09-05T09:00:00.000Z",
  "end": "2026-09-05T11:00:00.000Z"
}
```

`start` and `end` are canonical UTC instants with `start < end` enforced at the wire boundary.
`localDate` is the service-local civil date of `start` supplied by the host; rules compare
`f_slot.localDate` directly against a window rather than re-deriving a local day. `slotId` is the
host-owned option identifier.

A `timeslot` field usually declares `optionSource` rather than static `options`, so availability is
loaded dynamically for the fields it depends on:

```json
{
  "fieldId": "f_slot",
  "primitive": "timeslot",
  "control": "timeslot",
  "optionSource": {
    "kind": "host",
    "sourceId": "s_installer_availability",
    "dependsOn": ["f_visit_window_start", "f_visit_window_end"]
  }
}
```

## The fragment

```axiom-schema
{
  "schema": {
    "schemaId": "s_dated_note",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_due", "primitive": "date", "control": "date" },
      { "fieldId": "f_recorded_at", "primitive": "instant", "control": "datetime" },
      { "fieldId": "f_days_left", "primitive": "integer", "control": "integer" }
    ],
    "rules": [
      {
        "ruleId": "r_days_left",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_days_left",
        "evaluateOn": "client",
        "expr": "days_between(context.record_date, f_due)"
      }
    ]
  },
  "input": {
    "values": { "f_due": "2026-12-01", "f_recorded_at": "2026-11-24T08:30:00.000Z" }
  },
  "env": { "tier": "client", "recordDate": "2026-11-24" },
  "expect": {
    "status": "PASS",
    "submission": {
      "f_due": "2026-12-01",
      "f_recorded_at": "2026-11-24T08:30:00.000Z",
      "f_days_left": 7
    }
  }
}
```

The instant is stored verbatim and `days_between` writes a whole number of days to `f_days_left`.
Because `f_days_left` is the target of a `compute` rule, renderers display it read-only.

## Shipped controls on web and mobile

All five temporal primitives have editable controls in both `@azx-pbc/axiom-web` and
`@azx-pbc/axiom-native`:

| Control    | `@azx-pbc/axiom-web`                                                                                                                                       | `@azx-pbc/axiom-native`                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `date`     | Editable `DatePicker` writing canonical `YYYY-MM-DD`                                                                                                       | Editable date entry                                              |
| `time`     | Editable `TimeSegments` writing `HH:MM` (or `HH:MM:SS`)                                                                                                    | Editable time entry                                              |
| `datetime` | Editable `DatePicker` + `TimeSegments` converting local date and clock time to canonical UTC `.sssZ` (clock segments stay disabled until a date is chosen) | Editable UTC instant entry                                       |
| `duration` | Numeric amount input in the field's declared `unit` (or chooser when using `select`, `radio`, or `combobox`)                                               | Numeric amount input in the field's declared `unit` (or chooser) |
| `timeslot` | Slot chooser populated by the field's `optionSource`                                                                                                       | Slot chooser populated by the field's `optionSource`             |

## Related

- [Fields and controls](./fields-and-controls.md#the-matrix) — full primitive-to-control matrix.
- [Getting started](./getting-started.md) — formatting dates and instants in localised messages.
- [Model specification](../../spec/semantics/model-v1.md) §2.1 — normative wire formats.
