# cost-list

**A list of costs, each stored as an amount in minor units, that adds itself up.**

`f_costs` is an `array` whose `items` is `{ "primitive": "money", "currency": "AUD", "scale": 2 }` —
a typed list of money, not a table of rows. `minItems: 1` makes an empty list a `belowMin` readiness
blocker; `r_total` computes `sum(c in f_costs: c)` and `r_total_matches` checks the stored total.
The wire carries integer minor units; currency and scale are the formatting contract, so the vector's
`6649` minor units is what a host displays as `AUD 66.49`. The host formats; the artifact does not.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
