# Dates, instants and bookable slots

Three primitives, three different questions. Pick by what you are asking, not by what a date picker
looks like.

| You are asking                       | `primitive` | Wire spelling                                   | Control    |
| ------------------------------------ | ----------- | ----------------------------------------------- | ---------- |
| Which day was it?                    | `date`      | `YYYY-MM-DD`, no time, no zone                  | `date`     |
| Which moment was it, everywhere?     | `instant`   | `YYYY-MM-DDTHH:mm:ss.sssZ`, UTC, three decimals | `datetime` |
| Which time slot did the person book? | `timeslot`  | `{ slotId, localDate, start, end }`             | `timeslot` |

Two rules apply to all three: the value is canonical text or a closed object, never a JSON number or
a host date object, and comparison is chronological because the spelling sorts.

## A date

`date` is a civil date: a day on a calendar, with no time and no zone (`MODEL-2.1.6`). It is the right
type for a due date, a visit date, a birth date — anything where "the day" is the fact. `minimum` and
`maximum` are written as dates and compile to a `validate` rule.

The record's own date is the host's: `context.record_date` is a civil date the environment supplies,
and it is never derived from an instant (`MODEL-2.1.6`). That is what makes "days until due" a
deterministic computation rather than a clock read.

## An instant

`instant` is a moment in UTC with exactly three fractional digits — `2026-11-24T08:30:00.000Z` — so
one instant has exactly one spelling and therefore one hash (`MODEL-2.1.7`). `minimum` and `maximum`
are written as instants; `minutes_between(a, b)` measures between two of them.

An instant is not a civil date. If you need "the local day the capture happened", keep a `date` member
beside it rather than slicing the instant text: slicing a UTC instant is wrong for half the world, and
Axiom carries no timezone database to do it correctly. `civil_date(t)` reads the UTC date part
explicitly when a UTC day is the question; it does not read a local day, and `start_of_day(t)` keeps
the instant at that day's UTC midnight.

## A bookable slot

`timeslot` is not a time of day. It is one option a person can book:

```json
{
  "slotId": "slot_17",
  "localDate": "2026-09-05",
  "start": "2026-09-05T09:00:00.000Z",
  "end": "2026-09-05T11:00:00.000Z"
}
```

`start` and `end` are instants and `start < end` is enforced at the wire boundary. `localDate` is the
service-local civil date of `start`, and it is a host commitment: with no timezone database, Axiom
cannot verify it, so a rule that cares compares `f_slot.localDate` against a declared window rather
than re-deriving a local day. `slotId` is the host-owned option identity.

A `timeslot` field usually declares `optionSource`, not `options`: availability is loaded, keyed by
the fields it depends on.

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

The instants are stored as written and the computed integer is a number, because `days_between`
returns whole days. `f_days_left` is a writer's target, so a renderer paints it read-only: the value
is the engine's, not the person's.

## What is read-only in the reference host

| Control    | Reference host                                     |
| ---------- | -------------------------------------------------- |
| `date`     | An editable date entry                             |
| `datetime` | Read-only: the reference host has no instant entry |
| `timeslot` | A chooser fed by the field's `optionSource`        |

An `instant` field is therefore fillable only where the host writes it — a capture action, a clock
read at submit, or a server-supplied value. The model and the wire accept an instant; the shipped
renderer does not collect one.

## What does not exist

A date-time input: the model and the wire accept `instant`, but the shipped renderer does not collect
one — an instant field is written by a capture action, a clock read at submit, or a server-supplied
value. `time` and `duration` are primitives with controls of their own; the control each one admits
is in [`fields-and-controls.md`](./fields-and-controls.md#the-matrix).

## Related

- [`docs/authoring/getting-started.md`](./getting-started.md) — how a date travels through a message;
  the engine renders canonical text and leaves formatting to the host's display port.
- [`spec/semantics/model-v1.md`](../../spec/semantics/model-v1.md) §2.1 — the wire clauses.
