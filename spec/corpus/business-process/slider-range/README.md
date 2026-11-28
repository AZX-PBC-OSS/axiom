# Slider range

A `slider` is a number control that paints a value between two bounds, `MODEL-3.1.4`. It is
admitted on `integer` and `decimal` and requires both `minimum` and `maximum`; a slider without
them is a compile refusal at the field's `control`, because there is no track to paint.

The bounds are **presentation hints**, not a second validation path. `f_score` and `f_weight`
each compile the same `r_<fieldId>_minimum` and `r_<fieldId>_maximum` rules a bound without a
slider compiles, and the compiled field also carries `minimum`, `maximum` and (when declared)
`step` so a renderer can set a range input's `min`, `max` and `step`. `behaviorHash` excludes
those three members: an artifact whose renderer paints a bound and one that leaves it to a
number box decide the same record, so they share a behaviour identity.

`step` is optional and positive: a safe integer on an `integer` field, canonical decimal text on
a `decimal` field. It is admitted on both number primitives with or without a slider, because a
stepper and a slider both advance by it; absent means the control's default.

`f_visit_on` and `f_arrive_at` show the same hints on a `date` and an `instant`: their bounds
compile to rules and travel to the renderer for a native `min`/`max`, with no slider involved.

The vector is a `hand` derivation: the independent oracle models no slider, so the body is
recorded and replayed. Its witness raises `f_score` out of range, which flips
`r_f_score_maximum`.
