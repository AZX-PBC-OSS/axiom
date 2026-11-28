# assessment-record

**A completed site-visit record: identity, an arrival window, a measure table with unit-like and money columns, bounded safety readings, a pressure pair, photos, a signature and a stage gate.**

The document is the combination an assessment programme needs, in one artifact. Intake captures
identity and contact; `f_arrival_window` is a `timeslot` keyed by the visit date. `f_measures` is a
repeating table whose rows carry a code, a quantity, a unit and a money cost: the unit and unit cost
are computed per row from `t_measure_cost` with `lookup`, and `f_line_total` converts minor units
before `f_measure_total` sums the rows. `f_safety` holds bounded readings, and `f_readings` is a
conditional record that reveals a pressure pair and computes their change. `f_photos` declares
`minItems: 1`, `f_signature` covers the occupant, the computed total and the stage, and
`r_signature_valid` recomputes the binding with `digest`. `r_gate_closeout` folds the step rules,
the photo minimum, the signature and the closed stage.

What the model cannot express: **quantity-with-unit**. There is no primitive that binds an amount
to a unit, so `f_quantity` is an `integer` and `f_unit` a separate `string`; nothing makes the unit
agree with the code, and a consumer that needs `40 sqm` must join the two columns itself. The same
gap is why the unit cost is money and the multiplication is written as
`money_from_minor(money_minor(cost) * quantity, ...)` rather than a money-times-quantity operator.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset measure-cost.v1.json --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile-dataset \
  measure-cost.v1.json --out dataset.json
```
