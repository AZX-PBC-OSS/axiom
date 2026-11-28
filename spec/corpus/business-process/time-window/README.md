# Time window

A `time` is a local clock reading, `MODEL-2.1.23`: 24-hour `HH:MM` (or `HH:MM:SS` when the seconds
are not zero), no date and no zone. `f_open` declares a bound, which compiles to the same
`r_<fieldId>_minimum`/`r_<fieldId>_maximum` rules a date bound does and travels on the compiled field
as a presentation hint. `r_span` computes `minutes_between(f_open, f_close)`: whole minutes from the
first to the second, `to - from` and not wrapped, because a time names no day to cross.

The vector is a `hand` derivation. Its witness moves `f_open` to `23:00`, which changes the
computed interval and flips the report's outcome projection.
