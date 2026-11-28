# rate-table

**A rate looked up from a published table by two answers, with the matched row recorded.**

`r_rate` computes `decide_keys(t_rate_card, [f_band, f_region]).rate`. The table is a
`decision_table` with two key columns (`band`, `region`) and one output (`rate`), so `decide_keys` is
the honest shape: it names the key vector directly and applies the table's `UNIQUE` hit policy. A
one-key table would use `lookup` instead. The report's `lookups` entry names the table id, version,
digest, the two-part key and the matched `rowId`, so the provenance of the chosen rate is visible.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset rate-card.v1.json --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile-dataset rate-card.v1.json --out dataset.json
```
