# derived-worklist

**A computed default that yields to its override companion at field and row scope, both arms of `enabled`, derived dates and instants, and a gate that folds the rules a step places.**

`r_default_note` writes a `defaultCompute` string and keeps the stored value while
`f_note_override` is active; `r_item_default` does the same for each row's `f_item_default`
against the sibling `f_item_default_override`. `r_note_enabled` is the record-scoped `enabled`
rule that decides one field, and `r_owner_enabled` is the item-scoped one that disables each
row's owner while the row is blocked. `add_months`, `add_days`, `add_minutes`,
`months_between` and `minutes_between` derive and check the dates, and the soft gate folds
`required_in`, `rule_ok_in`, `no_blocking` and `no_blocking_in`.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
