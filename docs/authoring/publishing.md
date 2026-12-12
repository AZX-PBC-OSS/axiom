# Publishing: the evidence a rule needs before it ships

Compiling cleanly is only the first check before shipping a schema. Axiom's publish gate asks a
second question: has every rule been tested on every outcome branch a record can reach? Think of it
like testing a spreadsheet formula with at least one row where it triggers and one row where it
does not.

Everything on this page runs locally without a server. You can run the exact same checks in a local
build script, CI job, or backend publish endpoint.

## 1. One firing case and one non-firing case per rule

What counts as "firing" depends on the rule kind. Each test case specifies `expected`, and the
publish gate compares it to the evaluated outcome:

| Rule kind                   | Fires when                        | Expected values                                                                         |
| --------------------------- | --------------------------------- | --------------------------------------------------------------------------------------- |
| `validate`                  | The expression is `false`         | `FAIL` (firing) and `PASS` (non-firing)                                                 |
| `visible`                   | The expression is `true` (shown)  | `PASS` (firing) and `FAIL` (non-firing)                                                 |
| `required`                  | The expression is `true` (needed) | `PASS` (firing) and `FAIL` (non-firing)                                                 |
| `enabled`                   | The expression is `true` (open)   | `PASS` (firing) and `FAIL` (non-firing)                                                 |
| `compute`, `defaultCompute` | Produces a concrete value         | The expected output value (such as `"20"` or `null`), and `UNKNOWN` (non-firing)        |
| `gate`                      | The gate evaluates to `FAIL`      | `FAIL` (firing) and `PASS` (non-firing)                                                 |
| `screen`                    | Refers or fails the record        | `SCREEN_REFER`, `SCREEN_FAIL`, or `FAIL` (firing); `SCREEN_PASS` or `PASS` (non-firing) |

`UNKNOWN` represents an undecided result. It counts as the non-firing branch for `compute` and
`defaultCompute` rules, and it earns no coverage credit for `validate`, `visible`, `required`,
`enabled`, `gate`, or `screen` rules. A rule covered only by `PASS` and `UNKNOWN` still has an
uncovered branch. `DEFERRED` never counts as coverage for any rule kind because the rule did not
execute.

For `visible`, `required`, and `enabled` rules, you can write `true` or `false` instead of `PASS`
or `FAIL` (`true` maps to `PASS`, `false` maps to `FAIL`). A static `required: true` field
declaration compiles to the constant expression `true`, so its firing case expects `PASS`; expecting
`FAIL` produces `expected FAIL, observed PASS`.

Each test case has the shape `{ caseId, values, expected }` and accepts optional overrides:
`context` (declared context values), `redacted` (fields withheld from the device), `sessionWrites`
(targets written during the session), `accessOverlay` (access rules), `recordDate` (as-of date for
data-bound tables), `capabilities` (flags for `has_cap`), and `tier` (`client` or `server`). On the
`client` tier, a `server`-tier rule returns `DEFERRED`, so set `tier: "server"` on cases meant to
exercise server rules.

Rules can embed cases directly in `testCases` (non-empty arrays only; an empty `testCases: []`
fails compilation). Embedded test cases travel inside the compiled artifact without affecting
`ruleHash` or `behaviorHash`, so adding or updating test cases changes test evidence while keeping
the rule's behaviour identity stable.

Some rules have only one reachable branch. A `validate`, `visible`, `required`, or `enabled` rule
whose folded expression is constant `true` can only pass (including folded forms like `not false`
and `true and true`), and constant `false` can only fail. Similarly, a `compute` rule with a
constant expression always produces a value and can never return `UNKNOWN`. The publish gate only
requires cases for reachable branches. Consequence assertions in a scenario suite (`requiredFields`,
`missingRequiredFields`, `visibleFields`, `hiddenFields`, `disabledFields`, and row-level
`required`, `enabled`, and `missingRequired`) also credit the single rule responsible for that
decision.

A test case counts as evidence only when it executes cleanly against the current artifact. Cases
tied to a different `behaviorHash` or an unpinned dataset version do not count. If a dataset lookup
cannot resolve at the pinned version, the gate reports a `stale_dataset` gap for that case.

## 2. Embed the cases

Here is a complete schema with one `validate` rule covering both its firing and non-firing
branches. Save it as `publish_demo.json`:

```json
{
  "schemaId": "publish_demo",
  "schemaVersion": 1,
  "exprVersion": 1,
  "messages": {
    "validate.total_limit": { "en": "The total must be 1000 or less." }
  },
  "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
  "rules": [
    {
      "ruleId": "r_total_limit",
      "kind": "validate",
      "scope": "field",
      "fieldId": "f_total",
      "severity": "block",
      "evaluateOn": "client",
      "messageKey": "validate.total_limit",
      "expr": "f_total <= decimal \"1000\"",
      "testCases": [
        { "caseId": "c_over_limit", "values": { "f_total": "1200" }, "expected": "FAIL" },
        { "caseId": "c_within_limit", "values": { "f_total": "10" }, "expected": "PASS" }
      ]
    }
  ]
}
```

From the command line, validate the schema (`check`), emit the compiled artifact (`compile`), and
run the embedded cases to produce a publish report (`test`):

```sh
pnpm exec axiom-cli check publish_demo.json
pnpm exec axiom-cli compile publish_demo.json --out publish_demo.artifact.json
pnpm exec axiom-cli test publish_demo.json --out publish-report.json
```

```
publish_demo.json: valid (schemaId publish_demo, schemaVersion 1)
wrote publish_demo.artifact.json
publish_demo.json: 2 cases, 2 passed, 0 failed
wrote publish-report.json
```

The artifact emitted by `compile` includes `producerVersion`, identifying the Axiom release that
built it. Runtimes of the same or newer version load it normally, while older runtimes reject it
with a clear version error. If your build requires version-independent output bytes, pass
`--producer-version none` or `compile(document, { producerVersion: null })`. See
[Versioning](../integration/versioning.md).

Because `compile()` performs static checks without executing expressions, its `declaredEvidence`
result (`kind: "declared"`) lists structural coverage gaps (`no_evidence`, `no_firing`,
`no_non_firing`, or `unreadable_expectation`) using the same `kind`, `path`, and `detail` fields as
verification, with no `ready` boolean. Call `verifyPublishReadiness(compiled, { suites?, datasets?,
environment? })` to execute the cases and suites and compute `ready`.

In Admin Studio, the initial publish of a form is its **first edition**: with no prior published
revision to diff against, the publish gate alone decides readiness. Once published, subsequent
drafts are compared against the previous revision, and only clean or additive changes publish
without a migration.

Here is the same `publish_demo` document wrapped in a full evaluation vector (`schema`, `input`,
`env`, and `expect`) showing that it compiles and passes when `f_total` is `"10"`:

```axiom-schema
{
  "schema": {
    "schemaId": "publish_demo",
    "schemaVersion": 1,
    "exprVersion": 1,
    "messages": {
      "validate.total_limit": { "en": "The total must be 1000 or less." }
    },
    "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
    "rules": [
      {
        "ruleId": "r_total_limit",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_total",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.total_limit",
        "expr": "f_total <= decimal \"1000\"",
        "testCases": [
          { "caseId": "c_over_limit", "values": { "f_total": "1200" }, "expected": "FAIL" },
          { "caseId": "c_within_limit", "values": { "f_total": "10" }, "expected": "PASS" }
        ]
      }
    ]
  },
  "input": { "values": { "f_total": "10" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS", "rules": { "r_total_limit": "PASS" } }
}
```

When passing a file to `axiom-cli check` or `compile`, save only the inner `schema` object shown at
the top of this section. Passing the outer evaluation wrapper (`schema`, `input`, `env`, `expect`)
fails with a helpful diagnostic:

```
$: SCHEMA_INVALID: this is a publish vector, not a document: its `schema` member is the document; save that member alone as the file to check, because the other members describe the run rather than the form
```

The `environment` option sets the baseline tier, record date, and capability flags for the run.
Embedded vectors start from this baseline, and suites inherit any fields they omit. Individual
cases or scenarios can override fields in `given`, and each result records the exact effective
environment it used (`scenario.environment` on each `ScenarioResult`, and `environment` on each
vector). Always pass an explicit baseline `environment` when publishing schemas that use
data-bound tables or `has_cap` checks.

### Rules you did not write

Field declarations such as `required: true`, `requiredWhen`, `visibleWhen`, `minimum`, `maximum`,
`minLength`, and `maxLength` compile into generated rules with predictable IDs:
`r_<fieldId>_required`, `r_<fieldId>_visible`, `r_<fieldId>_minimum`, `r_<fieldId>_maximum`,
`r_<fieldId>_min_length`, and `r_<fieldId>_max_length`. Because `required: true` and `requiredWhen`
both compile to `r_<fieldId>_required`, declare at most one of them on a field. Remember that
`required` and `requiredWhen` test presence (so `""` satisfies them); see
[Rules and validation](./rules-and-validation.md#declarations-that-compile-to-rules) for
`minLength: 1` and `validate` recipes that reject blank text.

These generated rules participate in the publish gate just like explicit rules. Attach their test
cases directly beside the field declaration:

```json
{
  "fieldId": "f_note",
  "primitive": "string",
  "control": "textarea",
  "minLength": 2,
  "minLengthMessageKey": "validate.note.short",
  "minLengthTestCases": [
    { "caseId": "c_short", "values": { "f_note": "a" }, "expected": "FAIL" },
    { "caseId": "c_long", "values": { "f_note": "ab" }, "expected": "PASS" }
  ]
}
```

Each `<member>TestCases` array is only valid when its corresponding declaration is present, and the
compiler copies it onto the generated rule's `testCases`. The six supported properties are
`requiredTestCases` (for `required: true` or `requiredWhen`), `visibleWhenTestCases`,
`minimumTestCases`, `maximumTestCases`, `minLengthTestCases`, and `maxLengthTestCases`. Because
`minItems` and `maxItems` are structural cardinality checks instead of rules, they do not take test
case arrays.

When a generated rule is missing coverage, the diagnostic points directly to the field property:

```
expense_claim.json: $.fields[2].minLengthTestCases: not ready to publish: field `f_note` declares `minLength`, which compiles to rule `r_f_note_min_length`, and that rule has no embedded vector and no scenario assertion; requires one firing and one non-firing case to publish (a validate rule fires FAIL): write it in `minLengthTestCases` beside `minLength`
```

A constant declaration like `required: true` has only one reachable branch and needs just one
passing case. You can also supply evidence in an external scenario suite: embedded cases and suite
assertions are unioned, so either (or both) can satisfy a rule's coverage. See
[Getting started: Publish](./getting-started.md#publish-the-gate-that-says-ready) for a worked
example.

### A worked compute case

A test case for a `compute` rule specifies the exact output value. For money fields, write the full
JSON object `{ minor, currency, scale }`. The non-firing branch is `UNKNOWN`, produced by an input
that prevents the calculation from completing. Because `sum([])` evaluates to `0` for numeric
lists, an item row with a missing price is the right input to trigger `UNKNOWN`:

```axiom-schema
{
  "schema": {
    "schemaId": "publish_compute_demo",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_items",
        "primitive": "array",
        "rowKey": { "mode": "assigned" },
        "fields": [
          { "fieldId": "f_item_desc", "primitive": "string", "control": "text" },
          { "fieldId": "f_item_qty", "primitive": "integer", "control": "integer" },
          {
            "fieldId": "f_item_price",
            "primitive": "money",
            "control": "money",
            "currency": "AUD",
            "scale": 2
          }
        ]
      },
      { "fieldId": "f_total", "primitive": "money", "control": "money", "currency": "AUD", "scale": 2 }
    ],
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_total",
        "evaluateOn": "client",
        "expr": "money_from_minor(sum(r in f_items: money_minor(r.f_item_price) * to_decimal(r.f_item_qty)), \"AUD\", 2, \"half_up\")",
        "testCases": [
          {
            "caseId": "c_one_line",
            "values": {
              "f_items": [
                {
                  "f_item_desc": "Glazing",
                  "f_item_qty": 2,
                  "f_item_price": { "minor": "1000", "currency": "AUD", "scale": 2 }
                }
              ]
            },
            "expected": { "minor": "2000", "currency": "AUD", "scale": 2 }
          },
          {
            "caseId": "c_price_missing",
            "values": { "f_items": [{ "f_item_desc": "Glazing", "f_item_qty": 2 }] },
            "expected": "UNKNOWN"
          }
        ]
      }
    ],
    "messages": {}
  },
  "input": {
    "values": {
      "f_items": [
        {
          "f_item_desc": "Glazing",
          "f_item_qty": 2,
          "f_item_price": { "minor": "1000", "currency": "AUD", "scale": 2 }
        }
      ]
    }
  },
  "env": { "tier": "server" },
  "expect": { "status": "PASS", "rules": { "r_total": "PASS" } }
}
```

`compile()` lists these cases under `declaredEvidence`, and `verifyPublishReadiness(compiled.schema)`
executes them and credits `r_total` for both branches. A `compute` rule with a constant expression
always produces a value and only requires a firing case.

## 3. A scenario suite for what a vector cannot carry

Embedded `testCases` test one rule at a time. A scenario suite evaluates complete records and
asserts multiple rules, screens, gates, and readiness outcomes together, making it ideal for
integration-style verification. Suites conform to `spec/metaschema/scenarios.v1.json`:

```json
{
  "suiteVersion": 1,
  "description": "The two branches of r_total_limit on whole records.",
  "scenarios": [
    {
      "scenarioId": "s_over_limit",
      "given": { "values": { "f_total": "1200" } },
      "expect": { "rules": [{ "ruleId": "r_total_limit", "outcome": "FAIL" }] }
    },
    {
      "scenarioId": "s_within_limit",
      "given": { "values": { "f_total": "10" } },
      "expect": { "rules": [{ "ruleId": "r_total_limit", "outcome": "PASS" }] }
    }
  ]
}
```

Any suite that references an undeclared rule, field, gate item, or dataset fails immediately with
`status: 'invalid'` before execution begins. When an assertion fails, the scenario result includes
the failing rule's `explain()` trace. Save the suite above as `publish_demo.suite.json` to pass it
to `--suite` in section 4.

Only passing assertions that actually executed and map unambiguously to a single rule earn coverage
credit (explicit rule or gate-item outcomes, computed values, or unambiguous field consequences).
Unasserted rule firings, `DEFERRED` checks, overridden `defaultCompute` outputs, undecided outcomes,
and fields hidden by access control are listed under `observedOnly` along with why they earned no
credit. If a scenario reads a dataset that cannot resolve at the pinned version, the scenario marks
that table as `stale` and verification adds a `stale_dataset` gap.

Scenario suites run on the `server` tier by default because publish verification targets the server
artifact. The runtime defines two tier constants for its two entry points:

- `DEFAULT_EVALUATION_TIER` (`client`): used by local evaluation (`evaluate()`), failing closed so
  server-only rules report `DEFERRED` with `DEFERRED_SERVER_CHECK`.
- `DEFAULT_EVIDENCE_TIER` (`server`): used by compilation, vector and scenario readers, the suite
  runner, and `verifyPublishReadiness()`.

An explicit `tier` option overrides the default on either entry point. Individual scenarios can
override `tier`, `recordDate`, or `capabilities` in `given`, and both the suite report and each
scenario result record the exact effective environment used.

When passing multiple suites in one verification run, their baseline environments must match.
Conflicting baseline `recordDate`, `tier`, or `capabilities` values produce a
`conflicting_environment` gap. Per-scenario overrides in `given` do not conflict; each override is
recorded in that scenario's result and hashed into `evidenceHash`.

You cannot run `verifyPublishReadiness` on a **client artifact** (`compile(document, { target:
'client' })`). Client artifacts replace `server` rules with `DEFERRED` stubs and strip embedded
test cases, so verification immediately reports a `client_artifact` gap. Always verify the server
artifact built from the same document.

### Spreadsheet CSV scenario matrices

If your team maintains test cases in spreadsheets, you can pass a `.csv` matrix to `--suite`
instead of JSON (save the example below as `publish_demo.matrix.csv`). Each row is one scenario,
columns follow a fixed naming convention, and every cell is parsed strictly according to its
declared primitive with no implicit type coercion:

```csv
caseId,value.f_total,expect.rule.r_total_limit
s_over_limit,1200,outcome:FAIL
s_within_limit,10,outcome:PASS
```

Supported columns:

- `caseId`: scenario ID (required, non-empty).
- `tier`, `recordDate`: environment overrides (non-empty when the column is present).
- `value.<fieldId>`, `context.<rootPath>`: input values and context fields.
- `expect.rule.<ruleId>`: `outcome:PASS|FAIL|UNKNOWN|DEFERRED`,
  `screen:SCREEN_PASS|SCREEN_FAIL|SCREEN_REFER`, or `value:<typed cell>` (for record-level computed
  values; item-scoped rules are not supported in flat CSV matrices).
- `expect.gate.<ruleId>.<itemId>`: expected gate item outcome.
- `expect.computed.<fieldId>`: `value:<typed cell>`.
- `expect.hidden.<fieldId>`: `true` (hidden) or `false` (visible).

An empty value cell means the field is omitted; an empty expectation cell asserts nothing. Write
literal `null` for JSON null. String values use JSON string quotes (for example `"Ada"`), keeping
`""`, `"null"`, and `"001"` unambiguous. Numbers, dates, and instants must use canonical format:
values such as `1.50`, `01`, `-0`, `1e3`, and `+1` fail with the exact row and column.

CSV scenario matrices are capped at 8 MiB, 1,000 rows, 256 columns, and 64 KiB per cell (`CSV_BOUNDS`). Complex shapes that do not fit a flat grid (nested records, arrays, money, attachments, timeslots, redactions, capabilities, or row-key assertions) are rejected with guidance to use a JSON suite. Supporting datasets compiled through `@azx-pbc/axiom-compiler` or `axiom-cli` enforce unified limits across both CSV (`CSV_BOUNDS`) and JSON (`DATASET_BOUNDS`): 16 MiB UTF-8 input, 50,000 rows or `set` entries, 256 logical columns, and 64 KiB UTF-8 per cell. The runtime reader `parseLookupTableDocument` on `@azx-pbc/axiom-runtime` applies those same four `DATASET_LIMITS` bounds when a browser or Hermes host reads dataset text. `MemoryLookupStore` bounds a document you already hold as a value by the same row, entry, column and cell ceilings, and measures no input bytes of its own. Use `exportScenarioCsv` to export scenarios deterministically; it neutralises spreadsheet formula prefixes and quotes string values so they round-trip cleanly.

## 4. Run the gate

`axiom-cli test` runs the full publish gate: it compiles your document, executes embedded vectors
and any `--suite` files, and exits `1` on any gap (`--coverage=require`, the default). Passing
`--coverage=report` prints coverage gaps and exits `0` as long as no executed assertion or dataset
binding fails.

Install `@azx-pbc/axiom-compiler` as a devDependency (`pnpm add -D @azx-pbc/axiom-compiler` or
`npm install -D @azx-pbc/axiom-compiler`), then run `axiom-cli` through your package manager
(`pnpm exec axiom-cli`, `npm exec axiom-cli`, or `yarn axiom-cli`).

!!! danger "Do not run `npx axiom-cli` or `npx axiom`"
Neither unscoped name is published by this project. On npm, `axiom-cli@0.1.24` belongs to an
unrelated repository and installs a binary named `axiom`. Always install
`@azx-pbc/axiom-compiler` and invoke `axiom-cli` through your package manager (`pnpm exec`,
`npm exec`, or `yarn`).

```sh
# The release gate: every rule has every branch it can take, and the report is stored beside it.
pnpm exec axiom-cli test publish_demo.json --suite publish_demo.suite.json --out publish-report.json

# The same gate over a spreadsheet matrix, with no drift in the runner or the verdict.
pnpm exec axiom-cli test publish_demo.json --suite publish_demo.matrix.csv --out publish-report.json

# A report on an unfinished document: print the gaps, do not fail the build on coverage alone.
pnpm exec axiom-cli test publish_demo.json --coverage=report

# Write the report to stdout and send human-readable status lines to stderr.
pnpm exec axiom-cli test publish_demo.json --out -
```

Running the first command against the document and suite from sections 2 and 3 prints:

```
publish_demo.suite.json: 2 assertions, 2 passed, 0 failed (suite passed)
publish_demo.json: 2 cases, 2 passed, 0 failed
wrote publish-report.json
```

and exits `0`. Any missing branch prints a gap diagnostic (as shown in section 2) and exits `1`.

`--out <file>` writes the publish report as canonical restricted-JCS JSON, so identical runs emit
identical bytes. The report includes:

- `ready`: boolean publish verdict;
- `coverage`: per-rule `attempts`, `firing`, and `nonFiring` counts;
- `observedOnly`: outcomes that executed without earning coverage credit;
- `gaps`: present whenever `ready` is `false`;
- `behaviorHash`, `datasetHashes`, and the baseline `environment`;
- `environmentHash`: canonical digest of `environment`;
- `evidenceHash`: digest covering `behaviorHash`, the baseline environment, each executed vector's
  and scenario's effective environment, resolved dataset pins, and every case verdict or assertion
  result (`evidenceHash` excludes `ready`, `gaps`, `coverage`, and `observedOnly`).

Changing any suite, dataset version, baseline record date, or per-scenario environment override
changes `evidenceHash`, tying each archived report to the exact evidence behind it. Passing
`--out -` writes the JSON report to stdout (with terminal control characters escaped) and sends
human-readable status lines to stderr.

Treat the report file as an **unauthenticated proposal**. Nothing signs the JSON file, so anyone
could edit `"ready": true` on disk. The digests let a verifier detect tampering by recomputing the
hashes, and no Axiom API accepts a publish report JSON file as proof of readiness.

## 5. What the server re-derives

A publish report documents what a test run observed; it does not authorise a schema or a user
submission on its own:

- **Re-derive readiness on the server:** Your publish API should run `verifyPublishReadiness` (or
  `axiom-cli test`) directly over the exact artifact it intends to serve, using its own datasets,
  suites, and environment. If `behaviorHash`, `datasetHashes`, or `environmentHash` differs from a
  stored report, re-evaluate instead of trusting a cached result.
- **Keep replayable audit digests:** Store `behaviorHash`, `datasetHashes`, `environment`,
  `environmentHash`, and `evidenceHash` alongside the artifact's canonical digest. During a future
  audit, pass the stored `environment` back into verification and compare `environmentHash` and
  `evidenceHash` to confirm the evidence matches the original publish run.
- **Fix gaps at the source:** Address every gap (`no_evidence`, `no_firing`, `no_non_firing`,
  failed cases, invalid suites, `stale_dataset`, `client_artifact`, or `conflicting_environment`)
  by adding cases or fixing inputs instead of editing the output report.
- **Re-evaluate client submissions server-side:** Client-produced `reportHash` values, gate
  verdicts, submission projections, and publish reports are all untrusted inputs. Always re-run
  evaluation on the server before accepting a submission.

## Where to read next

- [Compiler package README](../../packages/compiler/README.md): API reference for
  `verifyPublishReadiness`, `publishReport`, `parseScenarioSuite`, `runScenarioSuite`, and
  `captureScenario`.
- [Authoring contract reference](../llms.txt): case properties, firing table, and readiness
  verdicts.
- [Rules specification](../../spec/semantics/rules-v1.md) §3: normative publish-gate rules.
- [Offline artifacts](../integration/offline-artifacts.md): artifact and dataset readiness checks
  on offline devices.
