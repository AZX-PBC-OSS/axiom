# record-lookups

A form that validates against a published list, loads its choices late, prices from an effective-dated table and computes its totals — with one decision deferred to the server.

The four lookups share one record. `f_region` is a closed select; `f_service` is a host-loaded
select whose domain depends on it (`optionSource: { kind: "host", sourceId: "services",
dependsOn: ["f_region"] }`). `f_code` is checked with `in_set(t_codes, f_code, date "2026-06-01")`
against a published set. `f_rate` is `decide_keys(t_rates, [f_region, f_band], date "2026-03-01").rate`
against an effective-dated decision table. `f_fee` is the rate times the hours recorded, and
`r_service_approved` is the one rule the device cannot decide.

## Files

- `schema.json` — the authored document; `datasets` pins `t_rates` at version 1.
- `codes.v1.json` — the published job-code set, data-bound and dated.
- `services.v1.json` — the behaviour-bound approved-service set the server rule reads.
- `rates.v1.json`, `rates.v2.json` → `dataset.json` — the two publications of `t_rates`, with
  adjacent windows `[2026-01-01, 2026-07-01)` and `[2026-07-01, 2027-01-01)`.
- `artifact.json` — the CLI's compiled output for the version-1 publication.
- `schema.v2.json` → `artifact.v2.json` — the later publication, which pins `t_rates` at version 2
  and quotes `date "2026-08-01"`. It is retained evidence, not a second fixture.
- `fixture.json` — the artifact byte and canonical digests, and the successor's.
- `vector.json` — the device answer: the server rule is `DEFERRED`, so the report is `DEFERRED`.
- `server.vector.json` — the same record on the server tier: the deferred rule decides and the report is
  `PASS`.
- `rejected.vector.json` — the same record with `f_code = "JOB-900"`: `r_code_published` is `FAIL`,
  `r_gate_quote` is `FAIL`, and the report is `FAIL`.
- `successor.json` — the version-2 publication's answer for the same record at the later date.

```sh
node ../../../../packages/compiler/dist/cli.js compile-dataset \
  codes.v1.json services.v1.json rates.v1.json rates.v2.json --out dataset.json
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset codes.v1.json --dataset services.v1.json \
  --dataset rates.v1.json --dataset rates.v2.json \
  --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile schema.v2.json \
  --dataset codes.v1.json --dataset services.v1.json \
  --dataset rates.v1.json --dataset rates.v2.json \
  --producer-version none --out artifact.v2.json
```

## The rate is a decision row, and the digest is in `lookups`

`t_rates` has key columns `region` and `band` and one money output `rate`. The report's `lookups`
entry names the table, the version the call resolved, the document digest, the as-of date and the
matched `rowId`. The device vector resolves

```
t_rates  version 1  asOf 2026-03-01  key ["metro", "priority"]
row_metro_priority  rate 180.00  fee 540.00
```

and `successor.json` resolves

```
t_rates  version 2  asOf 2026-08-01  key ["metro", "priority"]
row_metro_priority_h2  rate 210.00  fee 630.00
```

**One artifact admits one version of one table.** The compiled artifact pins `t_rates` at the
version its document declares (`ARTIFACT.datasets[].tableVersion`), and the runtime refuses a
resolution that selects another version with `STALE_DATA` / `version_mismatch` rather than
falling back (`DATA-4.1.4`). Effective dating therefore selects among the versions a catalog
holds, and a later *publication* is a new authored document — here `schema.v2.json` — that pins
the later version. Keeping both versions in `dataset.json` is what makes the two publications
answerable from one store; it does not let the version-1 artifact quote the version-2 rate, and
`record-lookups.test.ts` asserts that boundary with `resolveDatasetPins`.

## Calculated fields

- `r_rate` writes `f_rate` (money, AUD, scale 2) from the decision row.
- `r_fee` writes `f_fee` as `money_from_minor(money_minor(f_rate) * f_hours.value, "AUD", 2,
  "half_up")`. `f_hours` is a `quantity` with the unit domain `["hour"]` (`MODEL-2.1.21`); its
  `.value` member is the unit-less decimal the multiplication needs. There is no
  money-times-quantity operator in v1; this fixture retains the explicit minor-unit conversion,
  exactly as `assessment-record` writes it. `money * number` is also defined and rounds the result
  to the money's declared scale with `half_up` (`EXPR-12.1.8`).
- `r_default_note` is a `defaultCompute` that seeds `f_contact_note` while `f_note_override` is
  empty.
- The `summary_card` reads out `f_rate` and `f_fee` beside the fields.

The `r_fee` report entry lists `f_hours`, `f_rate` and — because the read walk reports every path
segment — `value`. `value` is an intrinsic member of the quantity, not a declared field, so the
provenance list carries a name no field declares. The computation and its value are correct; the
extra name is the current read-walk behaviour for an intrinsic member path.

## Late options

`f_service` has no `options`: its domain is the host's. `record-lookups.test.ts` builds the small
in-memory map a host would keep and keys it by the field's declared dependency:

```ts
const SERVICES_BY_REGION = {
  metro: ['boiler_service', 'heat_pump_service'],
  regional: ['solar_check'],
};
```

The test reads `dependsOn` from the compiled field, calls the map with `f_region`, passes the
result as `optionDomains` keyed by `fieldKey({ fieldId: 'f_service' })`, and asserts that a
selection the loaded domain offers is eligible while one it does not offer is reported as
`invalidValue` without the value being wiped.

## The tiers

`r_service_approved` is a `validate` rule with `evaluateOn: "server"` and the expression
`in_set(t_approved_services, f_service)`. At `tier: "client"` the engine reports the rule and its
gate item `DEFERRED`, with one `DEFERRED_SERVER_CHECK` diagnostic; at `tier: "server"` the same
record passes and the lookup is recorded. The two vectors are otherwise identical.
