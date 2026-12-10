# Form fixtures

All personal data in this corpus is synthetic: names are fictional, email addresses use
`example.com`, phone numbers use reserved fiction ranges, and no fixture is derived from a real
person, customer or property. See the [corpus README](../README.md).

Forty-three authored fixtures, each one source for all three targets. A fixture directory carries the
authored `schema.json`, the dataset sources it names (`*.csv` with its `declaration.json`, and any
JSON table document), the `axiom`-compiled `artifact.json`, the compiled `dataset.json` where the
fixture declares datasets, the `fixture.json` pins, and the `vector.json` whose report the artifact
answers. The four capability fixtures are read by `examples/engine-node` through
`verifyArtifactHash` + `checkReadiness` before it evaluates anything. `examples/web` and
`examples/mobile-rn-expo` serve the same compiled artifacts.

`request-info` also carries `schema.yaml`, a hand-written YAML spelling of its `schema.json` with
the comments a person needs. It is an authoring witness, not a second source of truth:
`examples/engine-node`'s fixture harness compiles both spellings and requires the same artifact
bytes, so the mirror cannot drift into a document the JSON source does not describe.

The `request-assessment`, `book-visit` and `site-visit` rows are one end-to-end first-adopter
journey — request, schedule, assess — written the way an adopting team would write it. The four
rows before the capability demonstrations are the small forms a first adopter builds before any of
that: a lead form, a booking form, a feedback form, and the product owner's pet branch. All seven
are authoring-surface witnesses rather than corpus-wide capability witnesses, and
`FIRST-ADOPTER-NOTES.md` records the cost the author paid: what had to be written by hand, which
declarations do not exist, and the one shape v1 refuses.

Five further rows close capability gaps the earlier rows did not exercise: a record section
revealed and required by one answer, a page-level gate with a role-scoped access overlay, a
repeating money table with a row-level uniqueness rule, an attachment set with a declared
minimum count, and a project of two retained publications answered at the recorded version.
They are demonstrations of a general capability, not conformance cases for a new clause: each
names in its table row what its vector and artifact prove, and none claims a clause its document
does not exercise. Their vectors are `hand` derivations, because the oracle implements neither
`required_in` nor row-scoped rules and models no access overlay; the harness that evaluated each
document records the body and the oracle replays it.

Six plain examples make the expression language visible in a form: a typed list of money, a typed
list of text, aggregation over rows, row iteration with a condition, a branch, and a decision table.
Each directory's `README.md` names the one operator to look at, and each vector is a `hand`
derivation because its gate folds `required_in` (and `topic-list` and `rate-table` also resolve a
host table).

Four further rows are coverage witnesses rather than journeys: they exist to leave no cell of the
control matrix, the declaration set or the operator families without a document that exercises it.
`preference-profile` pairs every remaining control with its primitive and states the whole governed
annotation set; `derived-worklist` states a computed default beside its override companion at both
scopes and both arms of `enabled`; `quality-checks` carries the string, numeric, aggregate,
presence and money operators; and `assessment-record` captures a close-out record with identity,
an arrival window, a measure table with unit-like and money columns, bounded safety readings, a
pressure pair, a photo minimum, a signature and a stage gate. Their READMEs say which
shape each adds and, for `assessment-record`, what the model cannot express. Like the five
capability rows, every one is a `hand` derivation: the gate folds `required_in`, the oracle models
no lookup store, and a signature binding is not a report fact the oracle derives.

| Fixture | What it proves | Witnessed in `artifact.json` |
| --- | --- | --- |
| `signup` | identity and contact capture, a capability-gated staff field, every validation class, a five-locale catalogue | `r_staff_notes_visible`, `r_budget_positive`, `f_staff_notes`, `f_channels` |
| `scheduling` | a `timeslot` bound to the requested window, a host availability source, an effective-dated service catalogue, a case-pinned price floor, `media_ref[]`, a captured signature | `r_slot_in_window`, `r_service_published`, `r_price_floor`, `f_slot`, `f_photos`, `f_signature` |
| `home-inspection` | the seven-part close-out gate: safety tests and a disabled-control refusal, tagged photos and a recorded position, a signature a later edit invalidates, the prior-visit barrier from context, the effective-dated and case-pinned tables, and the server checks deferring then failing | `r_gate_closeout`, `r_rcbo_enabled`, `r_server_audit`, `f_photos`, `f_signature` |
| `request-info` | a star rating, four- and five-point Likert answers, a freeform list ranked by `optionSource`, a pet branch excluded from the submission with a refusal on a signature-covered target, late-bound identity, and an agent that fills the form | `r_pet_visible`, `r_ranking_within_favourites`, `f_pet_name`, `f_pet_document`, `f_ranking` |
| `request-assessment` | an applicant, a property, a tenure branch that reveals the landlord fields, an appliance array whose every row must be complete, a progressive access-notes section, and a gate that folds the step requirements | `r_gate_request`, `r_landlord_visible`, `r_f_appliance_year_required`, `f_garage_appliances`, `f_access_notes` |
| `book-visit` | a host-loaded timeslot keyed by the requested window, the slot-inside-window rule, a capability-gated dispatch field, and a computed days-until-visit | `r_gate_scheduled`, `r_slot_in_window`, `r_installer_visible`, `f_slot`, `f_days_until_visit` |
| `site-visit` | per-measure eligibility computed from a decision table, a same-unit total (square metres) that must equal the square-metre rows, and a gate that cannot pass while any measure is undecided | `r_gate_assessment`, `r_eligible`, `r_total_matches`, `f_measures`, `f_total_area_sqm` |
| `lead-form` | name, email and phone, a declared source, consent that must be true, a money budget range, and progressive discovery — the referrer appears only for a referral and the budget note only under the threshold | `r_referrer_visible`, `r_budget_note_visible`, `r_consent_true`, `f_source`, `f_referrer`, `f_budget_note` |
| `booking-form` | a host-loaded timeslot keyed by the requested date, a slot-inside-window rule, a computed days-until-booking, a per-guest array with a declared dietary multiselect, and capacity read from a decision table | `r_slot_in_window`, `r_days_until_booking`, `r_capacity`, `f_slot`, `f_guests` |
| `feedback-form` | a 1–5 rating, declared topics, a bounded freeform comment, a low rating that requires a comment, and a contact email revealed only on consent | `r_low_rating_comment`, `r_contact_visible`, `r_contact_email_required`, `f_comment`, `f_contact_email` |
| `pet-branch` | the pet case: a closed multiselect of declared kinds with an `other` option and a conditional text field revealed by `"other" in f_pet_kinds`, excluded from the submission when it is not revealed | `r_f_pet_other_visible`, `r_f_pet_other_required`, `f_pet_kinds`, `f_pet_other` |
| `intake-request` | a public intake with a record section revealed by the request kind, both of its answers required only while it is revealed, a document-level exclude policy, and a consent checkbox that gates submit | `r_f_site_access_visible`, `r_consent_true`, `f_site_access`, `f_consent` |
| `case-review` | a two-step review form with a gate bound to each step, a supervisor section granted only by the host's access overlay, and a review gate that is out of force — `active: false` — for a caseworker | `r_gate_case`, `r_gate_review`, `f_supervisor_decision`, `f_supervisor_note` |
| `quote-lines` | a repeating table with a per-row computed money total, an array-scoped uniqueness rule on the line code, and a computed quote total that must equal the lines; `duplicate.vector.json` repeats one code and fails | `r_line_total`, `r_line_codes_unique`, `r_total`, `f_lines`, `f_total` |
| `site-evidence` | a single cover attachment, a captured instant, and a supporting attachment array that declares `minItems: 1`; `vector.json` clears the minimum with one photo, and `empty.vector.json`'s report fails the gate-visible count rule while readiness separately states a `belowMin` blocker | `r_photos_count`, `f_cover_photo`, `f_photos`, `f_captured_at` |
| `project` | one case document retained at two publications: `version-2/` adds a required close consent the in-flight draft does not carry, so the same values pass under version 1 and fail under version 2 | `r_gate_case`, `f_case_ref` |
| `cost-list` | a typed list of money: `items` declares `money` in AUD at scale 2, `minItems: 1` holds the count, and `sum(c in f_costs: c)` computes the total | `r_total`, `r_total_matches`, `f_costs`, `f_total` |
| `topic-list` | a typed list of text with a closed option domain, `in_set` against the published set table, and `count_distinct` for the number of different entries | `r_labels_known`, `r_labels_unique`, `r_distinct_count`, `f_labels` |
| `row-totals` | aggregation over rows: `sum` over a decimal column, `count_where` over a boolean column, and a reconcile rule for the stored total | `r_amount_total`, `r_approved_rows`, `r_total_reconciles`, `f_rows` |
| `row-checks` | iteration with a condition: `all(i in f_items: i.f_item_ready == true)` drives the gate; `blocked.vector.json` has one row not ready | `r_all_ready`, `r_gate_items`, `f_items` |
| `branching-form` | a record section and an instruction-only page revealed by `visibleWhen`; `vector.json` hides the branch and `shown.vector.json` shows it | `r_f_follow_up_visible`, `r_gate_request`, `f_follow_up` |
| `rate-table` | a two-key decision table: `decide_keys` selects the rate and the report's `lookups` names the table version, digest and matched row | `r_rate`, `r_rate_in_range`, `f_rate` |
| `preference-profile` | every control hint a primitive admits — including the chooser and percentage hints only one primitive carries — the seven governed annotation keys, `minLength`/`maxLength`, and typed scalar arrays of integer, decimal and date | `f_display_name`, `f_notify`, `f_weight`, `r_gate_profile` |
| `derived-worklist` | a computed default at field and row scope with its override companion, both arms of the `enabled` rule (record and item), civil-date and instant arithmetic, and a gate that folds step-scoped rules | `r_default_note`, `r_note_enabled`, `r_owner_enabled`, `r_gate_worklist`, `f_items` |
| `quality-checks` | string shape and normalisation, numeric parsing, rounding and division, list aggregates and presence predicates, money spelling, and civil-date arithmetic | `r_reference_prefix`, `r_min_score`, `r_any_check`, `r_currency`, `f_scores` |
| `assessment-record` | the close-out shape in one document: intake identity, an arrival window, a measure table whose unit and money columns resolve from a host lookup, bounded safety readings, a pressure pair, a declared photo minimum, a signature binding computed values, and a stage gate | `r_gate_closeout`, `r_measure_total`, `r_signature_valid`, `f_measures`, `f_photos` |
| `password-entry` | the presentation-only `password` control on a `string`: the value is a string, the `validate` rule reads it as one, and the compiled control changes no wire shape | `r_secret_length`, `f_secret`, `f_label` |
| `barcode-entry` | the semantic `barcode` control on a `string`: manual entry is the baseline, the field declares no symbology, and the code format is the `ascii_match` validate rule a scan must also satisfy | `r_asset_code_shape`, `f_asset_code`, `f_asset_name` |
| `photo-constraints` | declared media constraints on a single capture and on a media array: `accept`, `minBytes` and `maxBytes` compile onto the field, a compliant capture passes, and the runtime folds a refused capture into readiness | `f_photo`, `f_evidence`, `r_f_photo_required` |
| `quantity-measures` | a `quantity` column with a declared unit domain and scale, a measure table, and a total that sums only the square-metre rows; a mixed-unit operation is a compile refusal | `r_total_sqm`, `f_measures`, `f_total_sqm` |
| `slider-range` | a `slider` on an integer and on a decimal with `minimum`, `maximum` and `step` copied onto the compiled field, a `date` and an `instant` whose bounds travel for a native input, and the same bounds compiled as validate rules | `r_f_score_minimum`, `r_f_score_maximum`, `f_score`, `f_weight` |
| `time-window` | a local `time` with a declared bound and `minutes_between` over two captured clock readings | `r_span`, `f_open`, `f_close` |
| `duration-wait` | a `duration` with a declared unit, a closed set of positive amounts, and the explicit minute and second conversions | `r_minutes`, `r_seconds`, `f_wait` |
| `address-capture` | a structural `address`: non-empty required members, an upper-case alpha-2 country, no unknown member, and an intrinsic member read | `r_country`, `r_same`, `f_home` |
| `coordinate-capture` | a `coordinate` with ranged decimal latitude and longitude, an optional accuracy, and intrinsic member reads | `r_lat`, `r_acc`, `f_here` |
| `pet-enrolment` | `rowsFrom` deriving the pet rows from an integer count and, in a second document, from a `string[]` length; a gate over the row members, a conditional freeform, and a rowCount mismatch as a blocking fact | `r_gate_pets`, `r_other_filled`, `f_pets`, `f_pet_count` |
| `record-lookups` | four lookups on one record: a host-loaded `optionSource` keyed by the region, `in_set` against a published set with its date, a two-key `decide_keys` against an effective-dated table, a fee computed from a money rate and a quantity, a `defaultCompute` note, a summary card, and a server-tier check the device defers; `server.vector.json` decides it, `rejected.vector.json` refuses an unpublished code, and `successor.json` records the later rate-table version at the later as-of | `r_code_published`, `r_rate`, `r_fee`, `r_service_approved`, `f_service`, `f_code`, `f_hours` |
| `validation-playground` | every validation class in one short form: a required score with both scalar bounds, a quantity bound pair, an `ascii_match` reference shape, an `in_set` against the published category table, a `between` date window, and an array-scoped uniqueness rule; one passing vector and four that fail exactly one rule each | `r_f_score_maximum`, `r_code_shape`, `r_line_codes_unique`, `r_window_in_range`, `r_gate_playground`, `f_score` |
| `bug-report` | a bug report with declaration-derived required and length rules, a natural-keyed step array, a version shape, and a wizard of three sections; `vector.json` is a major-severity record whose every rule passes, and `blocker-impact.vector.json` is the blocker record whose `r_blocker_impact` failure offers two authored alternatives — lower the severity, or extend the actual result with the missing user impact — evaluated against the held record only when the rule decides FAIL | `r_blocker_impact`, `r_f_title_min_length`, `f_severity`, `f_environment`, `f_steps` |
| `laptop` | a laptop configurator: a subtotal computed from four priced parts, a host-loaded state domain, an illustrative tax table keyed by the first three digits of the ZIP code and resolved through `lookup` against `context.record_date`, two carrier shipping methods that are unavailable for Hawaii and Alaska with their own reason sentences, a shipping cost derived from the chosen code, a tax charged on the subtotal only, a total that is the subtotal plus the shipping cost plus the tax, a five-digit rule that refuses a ZIP whose characters are not all digits, and a block rule that fails while a carrier method is held for those states and offers pickup; one vector each for California at 7.25 percent, Texas at 8.25 percent with expedited shipping, Oregon resolving a zero rate, a ZIP prefix with no table row, and Hawaii holding the standard method | `r_subtotal`, `r_tax_rate`, `r_tax`, `r_total`, `r_zip_five_digits`, `r_zip_in_table`, `r_shipping_serves_state`, `f_state`, `f_shipping`, `f_tax`, `f_total` |
| `car` | a car configurator: a price computed from the trim and the wheels, 21 inch wheels available only with the Sport trim, and a block rule that fails while they are held with another trim and offers the three authored alternatives: switch to Sport, choose the 19 inch wheels, or choose those wheels and leave a note for the dealer to fit them; `masked.vector.json` is the same record under an overlay that masks the note, so the alternative that writes that note is omitted whole | `r_price`, `r_wheels_need_sport`, `f_trim`, `f_wheels`, `f_delivery_note`, `f_price` |
| `home-upgrade` | a grant application: a boolean grant option available only for a heat pump in a household below the high income band, whose blocker offers the one alternative that clears it, a computed grant amount, a client rule that asks for the heat pump and offers to switch the heating, a server-tier eligibility rule that decides the band and that the device defers, a natural-keyed array of quoted works, a row rule on the grant's cap that offers to remove the offending row through the symbolic `current` key the report resolves, and an array rule that fails when the grant is claimed without a heat pump quote and offers to append the row as concrete values | `r_grant`, `r_grant_eligibility`, `r_grant_needs_heat_pump`, `r_work_cap`, `r_heat_pump_quoted`, `f_subsidy`, `f_works`, `f_grant` |
| `access-handover` | a record the backend partly holds: a required client name the server redacts, a required case reference the overlay masks, a required triage note it stores write-only, a capability-gated staff section whose `visibleWhen` reads `has_cap`, a summary the respondent must write, a client rule that reads the masked reference and is therefore skipped by the access answer, and a server-tier eligibility rule the device defers; the one vector is the referrer's view, where the summary is still empty | `r_case_ref_format`, `r_eligibility`, `f_client_name`, `f_case_ref`, `f_triage_note`, `f_summary` |

Every `schema.json` also declares the page `layout` both clients render — sections, groups, a
wizard for `home-inspection`, callouts, summary cards and the declared locales' chrome messages. The
layout is presentation only: it never enters `values`, evaluation or `reportHash`, so the committed
vectors are unaffected by it. Both clients walk it through `renderLayout`; the structural property
test holds that the tree depends on the closed layout and control unions, never on an identifier.

## What a fixture is named for

Every control `$defs.field` names in `spec/metaschema/schema.v1.json` and every layout kind
`$defs.layoutNode` names has a committed fixture somewhere under `spec/corpus`, and
`pnpm corpus:manifest:check` holds that claim: it reads the closed vocabularies from the
metaschema and the witness from each committed `schema.json`, so a control or layout kind added to
the format without a form that exercises it fails the gate. The same check holds every directory
here to a complete fixture — the authored source, the compiled artifact, the pins and the vector,
with `dataset.json` exactly where the pin declares a compiled dataset.
Fixture directory names describe the shape they exercise — `row-totals`, `slider-range`,
`photo-constraints` — rather than a consumer's process: the corpus is a proof set for a general form
engine, not a catalogue of one customer's work.

## Historical vector keys

`spec/corpus/manifest.json` registers this directory's 27 form vectors under ids beginning
`workflow.`. Those ids are historical keys kept for the seal: `spec/release/expr-v1-answers.json` is
add-only and a vector id is the key an answer is sealed against, so a plain rename reads as a
removed answer rather than the same answer under a new name. One id has since been renamed to
remove customer vocabulary: the seal key moved with it and the answer digest is unchanged, which
`test/corpus/corpus-honesty.test.ts` holds. The prefix is not an engine capability — every fixture
here is a form, and a new vector is registered under the form-shaped id it describes.

## Regenerating

Both commands are drift gates when run without arguments: they recompile or re-answer, and exit
non-zero if a committed file is stale.

```sh
pnpm --dir examples/engine-node run fixtures   # recompile through the axiom CLI, byte-compare
pnpm --dir examples/engine-node run vectors    # re-answer each vector from its artifact
pnpm --dir examples/engine-node run e2e        # prove every claim and print the four reports
```

An authored change is applied in two steps. `--write` keeps the command line's output instead of
pointing it at a scratch directory:

```sh
pnpm --dir examples/engine-node run fixtures -- --write   # compile into the fixture directories, re-pin fixture.json
pnpm --dir examples/engine-node run vectors -- --write    # re-answer every vector from the new artifact
```

`fixtures --write` overwrites `artifact.json`, the successor artifact where a fixture declares one,
and the compiled `dataset.json` where the fixture declares datasets. It then writes
`artifactSha256` from the artifact's bytes, `artifactCanonicalSha256` from the artifact's canonical
restricted JSON, and the successor's digest into `fixture.json`. `vectors --write` answers each
authored request from that newly compiled artifact, so it must run second. Review both diffs, then
re-run the oracle:

```sh
python3 spec/corpus/tools/compute_golden_hash.py
```

The three host-bound fixtures (`signup`, `scheduling` and `home-inspection`) are recorded in
`spec/corpus/manifest.json` as `hand` derivations, because a report that resolves a host table or a
row-scoped rule is outside what the independent oracle models; the oracle replays each committed
derivation and verifies its digest. `request-info` is derived independently in Python. The three
first-adopter fixtures are also `hand`: two carry row-scoped rules and one reads a capability flag
and a host store, and `FIRST-ADOPTER-NOTES.md` states which fact excluded each. The five new
capability demonstrations are `hand` for one of three stated reasons: their gate folds
`required_in`, which the oracle does not implement (`intake-request`, `site-evidence`, and both
`project` vectors); they carry row-scoped rules (`quote-lines`, both vectors); or the report
resolves a host access overlay the oracle does not model (`case-review`, both vectors).

## Regenerating the first-adopter fixtures

`examples/engine-node` names the four capability fixtures and does not know these three, so
`test/first-adopter-fixtures.test.ts` is their drift gate. It recompiles each `schema.json` and
byte-compares `artifact.json`, canonical-compares `dataset.json`, verifies both `fixture.json`
digests, checks table readiness, and re-answers `vector.json` from the compiled artifact and its
store. A stale file fails there with the bytes to commit. The compile commands it runs are:

```sh
cd spec/corpus/business-process/site-visit
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset measure-policy.v1.json --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile-dataset \
  measure-policy.v1.json --out dataset.json
```

## Regenerating the capability demonstrations

The nine capability and coverage fixtures are compiled by the same CLI and re-answered by the same
runtime, but no `examples/engine-node` harness names them. `test/corpus/authored-source.test.ts`
recompiles every `schema.json` against its committed `artifact.json`,
`test/corpus/vector-parity.test.ts` re-answers every vector through the runtime and replays every
`hand` derivation, `test/form-coverage.test.ts` holds the shapes four of those rows describe
(`request-info`, `scheduling`, `home-inspection`, `signup`), and `pnpm corpus:manifest:check` holds
the fixture set and the vocabulary it witnesses. The compile step for one fixture is:

```sh
cd spec/corpus/business-process/quote-lines
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```

`--producer-version none` matches the rest of the corpus, whose artifacts were compiled before the
producer stamp existed; the corpus gate recompiles through the library, whose release is unavailable
to the test process, so a stamped artifact would differ on that member alone. `project` has a second
compiled publication in `project/version-2/`, compiled the same way from its own `schema.json`.

Each `vector.json` is regenerated by evaluating its authored request against the newly compiled
artifact and committing the report the runtime returns; `fixture.json` takes the SHA-256 of the
artifact bytes and of its canonical restricted JSON, and `project/fixture.json` pins the version-2
pair under `successor`.

### The three configurator documents

`laptop`, `car` and `home-upgrade` are one family: the smallest documents an adopting team writes
when a choice changes what another choice may offer and what it costs. Each vector is a `hand`
derivation, because the oracle models no host lookup store, no rule alternatives and no row-scoped
rule.

The `access-handover` record is the other side of the same story: a document whose values the server
does not all deliver. Its vector is a `python` derivation, because the oracle resolves the same
access answer and redaction, so it derives the report rather than replaying it, and it records the
four states apart: the client name is `redacted` (the server holds it), the case reference is
`masked`, the triage note is a stored `write_only`, and the staff section is hidden because the
capability the layout's `visibleWhen` reads is not granted. `r_case_ref_format` reads the masked
reference, so the access answer skips it instead of reporting a failure, and `r_eligibility` is the
server's to decide.

A cleared control is not an answered one, and a withheld one is not a cleared one. Both carrier
conditions read `not (f_state in ["HI", "AK"])`, not two `!=` comparisons: membership reads a decided
value, so a state the record holds as `null` — what a clearing write leaves — answers undetermined
like an absent one, instead of making both carriers look available for a destination nobody chose.
The rules that report a held value open with `absent(x) or x == null` for the same reason, and not
with `not present(x)`: presence is `false` for a redacted path, so negating it would decide `PASS`
exactly where the device was not given the answer the rule needs. With `absent`, a cleared method or
trim leaves the empty choice to `required`, a redacted one defers, and a masked one is undetermined.
The car's wheels rule carries the matching guard.

The `laptop` tax table is illustrative and keyed by the first three digits of the ZIP code. The
prefix is read with `substring(f_zip, 0, 3)` and resolved with
`lookup(t_zip_tax_rates, [substring(f_zip, 0, 3)], context.record_date).rate`, so a rate is never
presented as authoritative tax data. Tax is charged on the subtotal only and shipping is not taxed.
A zero rate and a missing row are different answers and the vectors keep them apart: `oregon`
resolves `0` from the `972` row and reports a zero tax with a total, while `unknown-zip` resolves no
row, so the rate, the tax and the total are `null` and `r_zip_in_table` fails naming the code in its
`params`. The total is computed from the tax, so a missing row can never read as a zero-tax total.
A ZIP is five digits, not merely five characters: `r_zip_five_digits` reads
`ascii_match(f_zip, "^[0-9]{5}$")` behind a length test, so a short code gets the length message once
rather than from two rules, and an empty code is answered by that rule instead of being reported as a
table miss.

Availability is not a report fact (`RULES-7.1.2`), so no vector here states it. What the vectors
state is the rule side of the same document: `hawaii` holds the standard carrier method and
`r_shipping_serves_state` fails with its pickup alternative, `car` holds the 21 inch wheels with the
Base trim and `r_wheels_need_sport` fails with its three alternatives, and `home-upgrade` fails both
of its quoted-work rules on one record. The appended row states the standard quoted cost the scheme
assumes for the heat pump, because the record carries no price for a work nobody has quoted yet;
the row it adds is therefore a complete row that passes the cap rule rather than a placeholder the
next rule would reject.

The chosen-unavailable blocker, the undetermined
availability verdict and the post-apply clearance are not report facts; the corpus leaves their
proof to the runtime and host suites over these same artifacts.

`masked.vector.json` is the access case: the document declares three alternatives and the overlay
masks one field the dealer alternative writes, so that whole alternative is omitted and the report
states two. An omitted alternative leaves no
stub, because a disabled stub is still an answer about a value the reader may not see
(`RULES-6.1.3`).

An option's alternatives are a menu offered for one held code, and a suggestion belongs on the
failure it clears (`RULES-6.1.1`). The grant's availability is the conjunction the scheme states —
a heat pump in a household below the high income band — so its blocker offers the one write that
always clears it, dropping the claim; two independent conditions cannot both be answered by one
write, and an alternative that wrote the household's band would clear the blocker by rewriting the
applicant's answer, which is not a repair a host may offer. The heating half, which is the
applicant's to change, travels on `r_grant_needs_heat_pump`: a client rule that offers to switch
the heating and stays quiet where switching cannot help: it passes in the high band, and with no
band chosen it is undetermined, because the band decides whether the advice applies at all. Applying
it clears the rule and the blocker together. The band is decided by
`r_grant_eligibility` on the server, where a means-tested answer belongs: `quoted-works` seals the
device deferring that check and `high-band` seals the server refusing it, with the grant computed in
both.

All four grant rules are guarded on the claim — `f_subsidy != true or (…)` on eligibility,
`… or f_heating == "heat_pump" or f_income_band == "high"` on the heat pump, `… or any(…)` on the
quote, and `… or money_minor($it.f_work_cost) <= 600000` on the cap — because a household that
declined the grant is not refused eligibility for a benefit it said no to, not told to install or
quote what that benefit would have paid for, and not held to a cap the benefit states.
`quoted-works` claims the grant, so its two rule alternatives are offered on a record that needs
them.

### What these five do not claim

- `site-evidence` proves the count twice, on purpose. `minItems: 1` is the declared readiness bound:
  the runtime states `{ kind: 'cardinality', fieldId: 'f_photos', bound: 'minItems', count: 0,
  limit: 1 }` and folds it into a submission blocker naming `f_photos`, and neither fact appears in a
  report. `r_photos_count` is the same minimum stated as a `validate` rule so a gate can fold it;
  `vector.json` pins the cleared case and `empty.vector.json` pins the report failure, and the
  `belowMin` blocker is proved in
  `packages/runtime/src/__tests__/submission-path-invariants.test.ts`. `required` is deliberately not
  used on the array: a stated value of `[]` satisfies `required`, and only `minItems` decides the count.
- `case-review` proves that an overlay is applied, not that a value is confidential. The overlay is
  presentation and consistency, never authorisation (`ACCESS-7.1.1`). The two vectors differ only in
  the section rule: the caseworker's projection omits the section and the review gate reports
  `active: false`; the supervisor's projection names both fields `read_write` and the gate reports
  its item.
- `project` proves that the same values are judged differently by the two retained publications. It
  does not prove a host selected the recorded version; `selectEffectiveSchema` owns that choice and
  `EVOL-5.1.4` states its answer.
- `quote-lines` proves a unique business key with `is_unique`, not that the natural `rowKey` is the
  constraint. When two rows also share the natural key, the row writers become `UNKNOWN` as well;
  `duplicate.vector.json` records both facts rather than attributing the failure to one.
- A signature that a later edit invalidates is not a corpus vector. The binding is verified by
  `verifySignature`, outside report evaluation, and `packages/runtime/src/__tests__/signature-boundaries.test.ts`
  proves that the same covered value edited after signing answers `tampered`.

