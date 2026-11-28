# quality-checks

**The string, numeric, aggregate, presence and money operators in one checking record.**

`lower`, `upper` and `trim` normalise; `starts_with`, `ends_with`, `contains` and `ascii_match`
test shape; `parse_integer` and `parse_decimal` read text while `to_string` writes it; `round`,
`pow`, `div_int` and `mod_int` do the arithmetic. `min`, `max` and `any` fold lists under a
declared `minItems`, `empty` and `absent` answer presence, `is_relevant` asks the visibility
question, and `money_currency` and `money_scale` read the money spelling. `days_between` closes
the window.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
