# quote-lines

A quote with a repeating line table.

- `f_lines` is a record array whose natural `rowKey` is `f_line_code`.
- `r_line_total` is an item-scoped `compute`: `quantity × unit price`, produced as `money` through
  `money_from_minor(..., "AUD", 2, "half_up")`, so every row states its own formatted amount.
- `r_line_codes_unique` is an array-scoped `validate` over `is_unique(f_lines, f_line_code)`: a
  business key may not repeat even when the row key spells it.
- `r_total` computes the quote total as `sum` over the money column, and `r_total_matches` requires
  the stated total to equal that sum. The gate folds the required step, the uniqueness rule and the
  total rule.

`vector.json` is the passing quote. `duplicate.vector.json` repeats `L1`: the uniqueness rule fails
and the item writers whose row identity is now ambiguous report `UNKNOWN`. The second vector is a
demonstration of the failure, not a second happy path.

Both vectors are `hand` derivations because the oracle refuses row-scoped rules.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
