# validation-playground

A playground where every validation is meant to fail: each field says the rule in words, and the report names the rule that fired.

Every field carries a `labelKey` and a `descriptionKey`, so the rendered form and the committed
report agree about what the rule is. The score is the showcase: entering `8` produces a report whose
`r_f_score_maximum` result is `FAIL`, whose gate item `g_score_max` names that rule, and whose
message names the bound (`at most 7`).

## Fields and rules

| Field | Description | Rule ids and compiled expressions |
| --- | --- | --- |
| `f_score` — “Score” | “Enter a number from 3 to 7.” | `r_f_score_required` (`true`), `r_f_score_minimum` (`f_score >= 3`), `r_f_score_maximum` (`f_score <= 7`) |
| `f_quantity` — “Quantity” | “Enter an amount from 3 to 7.” | `r_f_quantity_minimum` (`f_quantity >= 3`), `r_f_quantity_maximum` (`f_quantity <= 7`) |
| `f_code` — “Reference code” | “Enter exactly three capital letters, for example ABC.” | `r_code_shape` (`ascii_match(f_code, "[A-Z]{3}")`) |
| `f_choice` — “Category” | “Choose one of the published categories: alpha, beta, or gamma.” | `r_choice_published` (`in_set(t_category_codes, f_choice)`) |
| `f_window` — “Start date” | “Choose a date from 2026-01-01 to 2026-12-31.” | `r_window_in_range` (`between(f_window, date "2026-01-01", date "2026-12-31")`) |
| `f_lines` — “Lines” | “Add at least one line. Every line code in the table must be different.” | `r_line_codes_unique` (`is_unique(f_lines, f_line_code)`) |

The score’s `required` declaration and the two scalar bounds compile to the deterministic rules
`r_f_score_required`, `r_f_score_minimum` and `r_f_score_maximum`; the quantity’s bounds compile to
`r_f_quantity_minimum` and `r_f_quantity_maximum`. The hand-written rules carry `params` so their
report states the operand (`code`, `choice`, `start`). The generated bound rules carry no `params`:
the message names the bound and the compiled expression holds both operands.

`r_gate_playground` is a hard record gate with one item per rule. `g_required` folds
`required_in("step_values")`; every other item is exactly `rule_ok("<ruleId>")`, so the gate report
and the rule report name the same rule id. The summary card reads back the score, quantity and start
date and lists the line table.

## Vectors

All five vectors run at `tier: "client"` against the published set table in `category-codes.v1.json`
(compiled to `dataset.json`). Their `expectedReport` is the runtime’s answer, recorded with the
table installed.

| Vector | Input that changes | Outcome | Failing rule id | `reportHash` |
| --- | --- | --- | --- | --- |
| `vector.json` (`passing`) | score `5`, quantity `4.5`, code `ABC`, choice `beta`, date `2026-06-15`, one line | `PASS` | — | `a28d364a2a0e9631c7eaa0b3262b716eb6b193620889c95f4e6c0c2d1ab22992` |
| `score-high.vector.json` | score `8` | `FAIL` | `r_f_score_maximum` | `15c97b11f7c0e47ede4f2141acb1946fc36c385e23aef115b185248f63fc099a` |
| `code-bad.vector.json` | code `abc` | `FAIL` | `r_code_shape` | `fab0133e8399870ca6cefac9641cd3a70ad4d0dd305ed52b45b0234a8e5cef46` |
| `duplicate-line.vector.json` | two lines with code `L1` | `FAIL` | `r_line_codes_unique` | `3efd3a360fdb1055444cf1f07128cc1fe8dee73927122c58a862a5b2130cde0a` |
| `date-out.vector.json` | start date `2027-01-05` | `FAIL` | `r_window_in_range` | `f49093ce990b278c61b0fff3a61507faed2cdf19f343adaa0a98e0d8d837cacf` |

In every failing vector the gate also reports `FAIL`, and the corresponding gate item names the same
rule id. The duplicate and date vectors change no other rule’s outcome; the score and code vectors
likewise leave every other rule `PASS`.

## Compiling and pinning

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset category-codes.v1.json --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile-dataset category-codes.v1.json --out dataset.json
```

`fixture.json` pins the artifact’s raw SHA-256 (`artifactSha256`) and its canonical digest
(`artifactCanonicalSha256`). Every vector is registered in `spec/corpus/manifest.json` as a `hand`
derivation: the oracle replays the committed body’s canonical text, while the runtime that holds
`t_category_codes` records the report. `pnpm expr-lock:seal` adds the five answers to the release
lock without rewriting an existing one.
