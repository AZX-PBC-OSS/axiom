# site-visit

A site visit close-out: one row per measure, a per-row eligibility computed from the effective-dated
policy table, and a field-scope area total that must equal the rows it counts.

## The total is a same-unit total

The rows carry `f_quantity` as an `integer` and `f_unit` as one of `sqm`, `lm` or `each`. There is no
quantity-with-unit primitive in the model, so a sum across all three rows would add square metres to
linear metres and to a count. The fixture therefore totals only the rows whose unit is square metres
and names the result for what it is:

| Before | After |
| --- | --- |
| `f_total_quantity`, labelled "Total quantity" | `f_total_area_sqm`, labelled "Total area recorded (sqm)" |
| `sum0(m in f_measures: to_decimal(m.f_quantity))` | `sum0(m in f_measures: to_decimal(m.f_quantity) if m.f_unit == "sqm")` |
| the vector's 24 sqm, 4 lm and 1 each total `29` | the vector's 24 sqm total `24` |

The vector keeps all three rows, because eligibility is decided for each of them; only the total
narrows to the square-metre rows. The verify rule uses the same filtered expression, and the gate
folds it.

**The expressible form and the model change.** A same-unit total is the honest shape v1 can state.
A `quantity { value, unit }` primitive, with addition admitted only over equal units, would let one
total span a unit-homogeneous set without the author spelling the filter; v1 has no such primitive,
and this fixture does not invent one. The filter is the author's statement that the total counts
square metres, and a row in another unit is excluded by declaration rather than by convention.

## Files

- `schema.json` — the authored document; compile with the policy table.
- `measure-policy.v1.json` → `dataset.json` — the effective-dated decision table.
- `artifact.json` — the CLI's compiled output.
- `fixture.json` — the artifact's raw-byte and canonical digests.
- `vector.json` — the request and the report the runtime answers. The report's
  `r_total_area_sqm` is `24` and `r_total_matches` is `PASS`.
- `nested-measures.readable.json` and `nested-measures.refused.json` — the probes
  `test/first-adopter-fixtures.test.ts` uses for the nested-array limitation; they are evidence,
  not a second fixture.

The vector is a `hand` derivation: the oracle models no host lookup store and refuses row-scoped
rules.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset measure-policy.v1.json --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile-dataset \
  measure-policy.v1.json --out dataset.json
```
