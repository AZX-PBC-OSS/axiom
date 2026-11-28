# Capability example documents

One directory per capability. Each carries the authored `schema.json`, the compiled
`artifact.json`, the vector whose `expectedReport` the runtime must answer, and — where the
document reads a table — the dataset source and a `fixture.json` that pins its digest.

The suite in [`test/examples`](../../../test/examples) compiles each `schema.json`, proves the
committed `artifact.json` byte for byte, evaluates the vector through the public doors and
asserts the report, the readiness verdict, the blockers and every computed value. The
Storybook stories under `examples/storybook/src/capabilities/ExampleDocuments.stories.tsx`
compile the same `schema.json` and seed the form with the same vector, so the form a reviewer
clicks and the report the suite proves cannot drift.

| Directory              | The case it proves                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branching`            | A wizard page's section appears only inside the branch, so both follow-up fields leave the screen when the switch is off.                            |
| `conditional-field`    | A field is visible only while its condition holds; the same value does not block while the field is hidden, even though the rule still folds `FAIL`. |
| `conditional-required` | A field is required only while another answer is set; the unsatisfied case leaves the same empty field unrequired.                                   |
| `array-records`        | Two rows, a row-scoped minimum failing on one row only, and the natural row key surviving a reorder.                                                 |
| `computed-field`       | A row total and a grand total; removing a member makes both `UNKNOWN` with a `null` value, never `FAIL` and never a substituted zero.                |
| `access`               | The same record under two access answers: `read_only` is projected and writable is false; `masked` never reaches the report.                         |
| `deferred-check`       | A server-tier rule is `DEFERRED` at the device (`SUBMIT` with a handoff) and decides at the host (`BLOCKED`).                                        |
| `context`              | A host-supplied root decides a condition; absent, the same record is `UNKNOWN` and readiness is `UNDETERMINED`.                                      |
| `localisation`         | One plural message in English and Spanish, asserted in both the singular and the plural.                                                             |
| `tax-and-totals`       | A record whose ZIP resolves an effective-dated tax rate from a pinned lookup, with exact subtotal, tax and total.                                    |

## The tax and totals worked example

`tax-and-totals` is the full worked example. It demonstrates a record whose answer depends on
data the author did not hard-code into a rule.

- `f_postal_code` is the only input the lookup reads.
- `t_tax_rates` is a `data`-bound `lookup` table with two published versions:
  version 1 is effective `[2026-01-01, 2026-07-01)` at 8%, version 2 is effective
  `[2026-07-01, 2027-01-01)` at 12%. `tax-rates.v1.json` and `tax-rates.v2.json` are the
  compiler's input; `dataset.json` is the same documents as the envelope a host installs.
- `schema.json` pins `t_tax_rates` version 1. `schema.v2.json` is the same document against
  version 2, and `artifact.v2.json` is its compiled artifact.
- `r_tax_rate` is `lookup(t_tax_rates, [f_postal_code], context.record_date).rate`. The record
  date is the host's, never a clock: the vector supplies `2026-03-15`, so the 8% row applies.
- `r_subtotal = sum(l in f_line_items: l.f_line_total)`, `r_tax = subtotal × rate`,
  `r_total = subtotal + tax`, all in `AUD` money.
- `r_tax_source` is a computed sentence naming the table and the as-of date, and `f_tax_rate`
  is `read_only` in the vector's access answer.
- An unknown ZIP makes the lookup miss: `r_tax_rate`, `r_tax` and `r_total` are `UNKNOWN` with
  `null` values, and `r_tax_known` blocks with the sentence
  _"We do not have a tax rate for postal code {postalCode}. Check the postal code, or contact
  support with the reference."_ The readiness verdict is `UNDETERMINED`, not `SUBMIT`.
- The vector's exact values are:

  | Line        | Quantity | Unit price | Line total |
  | ----------- | -------- | ---------- | ---------- |
  | Design work | 2        | 12.50      | 25.00      |
  | Hosting     | 1        | 10.00      | 10.00      |

  Subtotal **35.00**, tax at 8% **2.80**, total **37.80**. Against version 2 at 12% the tax is
  4.20 and the total 39.20. Every amount is a money value in minor units; no float enters the
  sum.

## Building the example in the Studio

The steps a person takes in `examples/studio`, and what the publish gate says at each step.
The Studio can pin a table and build against it, but it does not author a table's rows,
columns or effective window — see "Where the Studio stops" below.

1. **Create the draft.** Add a `text` field `f_invoice_ref`, required. Add a `text` field
   `f_postal_code`, required, with the help text that the rate resolves from it and the record
   date.
2. **Add the rows.** Add an `array` field `f_line_items`, natural row key `f_item_code`, with
   members `f_item_code` (text), `f_description` (text, required), `f_quantity` (integer,
   minimum 1, required), `f_unit_price` (money, `AUD`, scale 2, required) and `f_line_total`
   (money, `AUD`, scale 2).
3. **Add the totals.** Add `f_subtotal`, `f_tax_rate` (decimal), `f_tax_source` (text), `f_tax`
   and `f_total` (money, `AUD`, scale 2). In the rule editor:
   - item compute on `f_line_items.f_line_total`:
     `money_from_minor(to_decimal($it.f_quantity) * money_minor($it.f_unit_price), "AUD", 2, "half_up")`;
   - field compute `f_subtotal`: `sum(l in f_line_items: l.f_line_total)`;
   - field compute `f_tax_rate`:
     `lookup(t_tax_rates, [f_postal_code], context.record_date).rate`;
   - field compute `f_tax_source`:
     `if(f_tax_rate > decimal "0", "t_tax_rates as of " + to_string(context.record_date), null)`;
   - field compute `f_tax`:
     `money_from_minor(money_minor(f_subtotal) * f_tax_rate, "AUD", 2, "half_up")`;
   - field compute `f_total`: `f_subtotal + f_tax`.
4. **Add the blocking sentence.** Add a `block`-severity `validate` rule on `f_tax_rate` with
   expression `f_tax_rate > decimal "0"`, parameter `postalCode` bound to `f_postal_code`, and
   the text above. A ZIP the table does not hold leaves the rate undecided, so the rule is
   `UNKNOWN` and readiness says `UNDETERMINED` with this rule named — the record is undecided,
   not wrong.
5. **Pin the table.** Add the dataset pin `{ tableId: "t_tax_rates", tableVersion: 1 }`
   (the Studio's command is `pinDataset`). The host supplies the authored table documents for
   version 1 and, when it publishes the successor, version 2.
6. **Publish gate.** With the table documents supplied:
   - the build succeeds and the Tables step reports the pin bound (the artifact's
     `datasets[]` entry carries `tableId`, `tableVersion` and `sha256`);
   - the evidence run executes the draft's cases with the host's store installed, so a case
     whose record date falls outside the table's window is `STALE_DATA` rather than a silently
     adjacent version;
   - the review diff refuses a change to a published behaviour at the old `schemaVersion`, so
     the rate moving from 8% to 12% is an edition advance (`setSchemaVersion`), not an edit;
   - without the table document the build refuses with `DATASET_DECLARATION_MISSING`, naming
     `t_tax_rates` and the pin;
   - with a document at the pinned version whose canonical digest differs, the build refuses
     the digest mismatch (`STALE_DATA` / the offline admission refusal), naming the table, the
     version and both digests.
7. **Publish, then host.** The host publishes the compiled artifact with the pinned table
   documents and serves the form with a `MemoryLookupStore` (or its own `LookupPort`) built
   from them and the record date on the environment. A record date outside
   `[effectiveFrom, effectiveTo)` is `STALE_DATA`; it is never dated from a clock.

### Where the Studio stops

The Studio's Tables surface binds and pins tables the host supplies; it does not edit a
dataset document. There is no command in `@azx-pbc/axiom-builder` that adds a column, a row or
an effective window, and `pinDataset` records only `{ tableId, tableVersion }`. Concretely:

- the administrator pins `t_tax_rates` and sees whether the pin is bound;
- the host must supply the table document itself — the columns, the rows, `hitPolicy`,
  `effectiveFrom` and `effectiveTo` — as the JSON that `compileDataset` accepts, plus the
  document's canonical digest for the offline gate;
- the host must keep versions append-only: a new window is a new `tableVersion`, never an edit
  of a published one, because a report records the version and digest it resolved against;
- the host must supply the same documents at evaluate time, so the store answers from the
  versions the artifact pinned and a same-version republish is refused rather than resolved.

Until the Studio grows a dataset editor, that is the boundary: **the Studio authors the form
and its pin, the host authors and serves the table.**
