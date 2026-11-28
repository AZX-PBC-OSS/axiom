# row-totals

**A table of rows whose total and approved count are computed from the rows.**

`f_rows` is a record array with `f_amount` (decimal) and `f_approved` (boolean) columns.
`r_amount_total` computes `sum(r in f_rows: r.f_amount)`, `r_approved_rows` computes
`count_where(r in f_rows: r.f_approved == true)`, and `r_total_reconciles` proves the stored total
equals the row sum. The vector's three rows add to `23.5`, two of them are approved, and the report
carries both computed values beside the rows that produced them.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
