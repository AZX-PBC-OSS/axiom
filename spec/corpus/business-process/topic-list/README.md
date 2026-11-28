# topic-list

**A list of text labels from a fixed vocabulary, checked against a published set and counted.**

`f_labels` is an `array` whose `items` is `{ "primitive": "string" }` and whose `options` are the
closed domain (`welcome`, `follow_up`, `urgent`, `resolved`). `r_labels_known` applies
`in_set(t_topic_codes, l)` to every entry through `all(...)`, and `r_distinct_count` computes
`count_distinct(f_labels)`; `r_labels_unique` proves the distinct count equals the list length. The
set table is a dataset, so the report's `lookups` names the table version, digest and tested value.
The options and the set table are two statements of one domain; the compiler does not cross-check
them (see `FIRST-ADOPTER-NOTES.md`, finding 6).

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset topic-codes.v1.json --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile-dataset topic-codes.v1.json --out dataset.json
```
