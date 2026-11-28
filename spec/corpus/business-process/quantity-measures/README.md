# quantity-measures

**A measure table whose amount is a `quantity`, with a total that sums one unit only.**

`f_amount` is a `quantity` in `["sqm", "lm", "each"]` at scale `2`. `r_total_sqm` sums the rows
whose own `unit` is `"sqm"`:

```
sum(r in f_measures: r.f_amount if r.f_amount.unit == "sqm")
```

The other rows stay in the record and take no part in the total, because v1 defines no unit
conversion: an operation over a mixed list is a refusal, not a guess. The vector's rows are 12 sqm,
3 lm and 1 each; the computed total is `{ "value": "12", "unit": "sqm" }`.

## Compared with the integer workaround

Before this primitive, the same shape was an `integer` amount beside a `string` unit, and the total
was `sum(m in f_measures: to_decimal(m.f_quantity) if m.f_unit == "sqm")` (`site-visit`). That
form keeps the number and the unit in two fields, so nothing checks that they belong together; a row
that stored `12` with `unit: "lm"` still sums as 12, and a rule that reads the amount has no unit.
The quantity form carries the unit in the value: a row's amount and unit cannot disagree, the
declaration names the unit domain, and the compiler refuses `f_area + f_length` when the two
declarations share no unit. It is simpler — one field instead of two, one sum instead of a
conversion per row — and safer, because the mixed operation is refused rather than filtered by a
rule the author had to remember.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
