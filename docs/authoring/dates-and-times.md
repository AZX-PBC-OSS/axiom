# Dates, times, instants, durations, and bookable slots

Axiom provides five temporal primitives for five distinct kinds of data. Choose the primitive that matches the meaning of the value you are storing:

| Question you are recording       | `primitive` | JSON format                                      | Control                                   |
| -------------------------------- | ----------- | ------------------------------------------------ | ----------------------------------------- |
| Which calendar day?              | `date`      | `YYYY-MM-DD` (no time, no time zone)             | `date`                                    |
| What time of day?                | `time`      | `HH:MM`, or `HH:MM:SS` when seconds are non-zero | `time`                                    |
| Which exact global moment?       | `instant`   | `YYYY-MM-DDTHH:mm:ss.sssZ` (UTC, 3 decimals)     | `datetime`                                |
| How long did it take?            | `duration`  | `{ amount, unit }`                               | `duration`, `select`, `radio`, `combobox` |
| Which scheduled slot was chosen? | `timeslot`  | `{ slotId, localDate, start, end }`              | `timeslot`                                |

All five primitives use canonical strings or structured JSON objects (no floating-point timestamps or JavaScript `Date` objects). `date`, `time`, and `instant` strings sort chronologically in standard code-point order.

## A civil date (`date`)

`date` stores a calendar day with no clock time and no time zone. Use it for due dates, visit dates, and birth dates. `minimum` and `maximum` accept `YYYY-MM-DD` strings and compile to validation rules.

Your app supplies the record's own reference date via `context.record_date`. Because `context.record_date` is a civil date (independent of time-zone conversion), expressions like `days_between(context.record_date, f_due)` always produce the same result across devices, time zones, and replays.

## A time of day (`time`)

`time` stores a wall-clock time with no date and no time zone: `"09:30"`, or `"09:30:45"` when seconds are non-zero. Canonical format omits `:00` seconds (`"09:30"`). Use `time` for opening hours, shift start times, or daily reminders.

## An instant (`instant`)

`instant` stores an exact UTC timestamp with three fractional millisecond digits, such as `2026-11-24T08:30:00.000Z`, guaranteeing one canonical format and one hash per moment. `minimum` and `maximum` accept canonical instant strings, and `minutes_between(a, b)` calculates signed whole minutes between two instants.

An `instant` does not include a local time zone, and Axiom does not bundle a time-zone database. If you also need the local calendar day when an event occurred, store a separate `date` field alongside the `instant`. When you specifically want the UTC calendar day, use `civil_date(t)` to extract the UTC `date` or `start_of_day(t)` to get UTC midnight for that day.

## A duration (`duration`)

`duration` stores an integer length of time in a single declared unit: `{ amount, unit }`, where `unit` is `"seconds"`, `"minutes"`, or `"hours"` (defaults to `"minutes"` when omitted on the field).

```json
{
  "fieldId": "f_response_time",
  "primitive": "duration",
  "control": "duration",
  "unit": "minutes"
}
```

Addition (`+`), subtraction (`-`), and ordering require matching units, because v1 does not convert units implicitly. To compare or combine durations with different units, convert explicitly with [`duration_minutes`](../expr/reference/duration_minutes.md) or [`duration_seconds`](../expr/reference/duration_seconds.md). When a `duration` field uses a chooser control (`select`, `radio`, or `combobox`), its `options` codes must be positive safe integers in the field's declared `unit`.

## A bookable slot (`timeslot`)

`timeslot` represents a specific scheduled slot that a user can select:

```json
{
  "slotId": "slot_17",
  "localDate": "2026-09-05",
  "start": "2026-09-05T09:00:00.000Z",
  "end": "2026-09-05T11:00:00.000Z"
}
```

- `start` and `end`: canonical UTC instants validated to satisfy `start < end`.
- `localDate`: the service-local civil date of `start` supplied by your backend, so rules can compare `f_slot.localDate` directly against a date window.
- `slotId`: your backend's unique slot identifier.

Because slot availability changes dynamically, a `timeslot` field typically declares `optionSource` linked to the fields that determine availability:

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

In this example, `f_recorded_at` passes through unchanged and `days_between` computes `7` into `f_days_left`. Because `f_days_left` is computed by a rule, renderers display it read-only.

## Shipped controls on web and mobile

All five temporal primitives ship with editable controls in both `@azx-pbc/axiom-web` and `@azx-pbc/axiom-native`:

| Control    | `@azx-pbc/axiom-web`                                                                                                                                       | `@azx-pbc/axiom-native`                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `date`     | Editable `DatePicker` writing canonical `YYYY-MM-DD`                                                                                                       | Editable date entry                                              |
| `time`     | Editable `TimeSegments` writing `HH:MM` (or `HH:MM:SS`)                                                                                                    | Editable time entry                                              |
| `datetime` | Editable `DatePicker` + `TimeSegments` converting local date and clock time to canonical UTC `.sssZ` (clock segments stay disabled until a date is chosen) | Editable UTC instant entry                                       |
| `duration` | Numeric amount input in the field's declared `unit` (or chooser when using `select`, `radio`, or `combobox`)                                               | Numeric amount input in the field's declared `unit` (or chooser) |
| `timeslot` | Slot chooser populated by the field's `optionSource`                                                                                                       | Slot chooser populated by the field's `optionSource`             |

## Related

- [Fields and controls](./fields-and-controls.md#the-matrix): full primitive-to-control matrix.
- [Getting started](./getting-started.md): formatting dates and instants in localized messages.
- [Model specification](../../spec/semantics/model-v1.md) §2.1: normative JSON formats.
