# Duration wait

A `duration` is `{ amount, unit }`, `MODEL-2.1.24`: a whole number of minutes, hours or seconds at
least zero. `f_wait` declares `unit: "minutes"` and a closed set of positive amounts, so the `select`
control offers 15, 30 and 90 minutes and every captured value must name minutes. `r_minutes` and
`r_seconds` are the explicit conversions; v1 performs no implicit one, so mixing a minutes value with
an hours value is a compile error when the declarations prove it and an `ENGINE_ERROR` when the
values do.

The vector is a `hand` derivation. Its witness changes the amount to 30, which moves both computed
conversions.
