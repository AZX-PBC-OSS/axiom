# row-checks

**One condition tested against every row, with one vector where all rows pass and one where one fails.**

`r_all_ready` is `all(i in f_items: i.f_item_ready == true)`; the hard gate folds it with
`rule_ok("r_all_ready")`. `vector.json` has three ready rows and passes; `blocked.vector.json` has the
same rows with `I2` not ready, so the rule fails and the gate blocks. The two reports differ exactly
in `r_all_ready` and its gate item.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
