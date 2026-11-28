# Publishing: the evidence a rule needs before it ships

A schema can compile and still be unfit to publish. Axiom's publish gate asks a second question:
has every rule been executed on each branch a record can reach? In spreadsheet terms, one sample row
where it fires and one where it does not — evidence, not a flag, and a green compile is no excuse.

Nothing on this page needs a server. The same calls run in a build step, a release job or your API.

## 1. One firing case and one non-firing case per rule

What "fires" means depends on the kind. A case states `expected`, and the gate compares it with what
the rule produced:

| Rule kind                   | It fires when                         | The case's `expected`                                                      |
| --------------------------- | ------------------------------------- | -------------------------------------------------------------------------- |
| `validate`                  | the expression is false               | `FAIL`; a non-firing case is `PASS`                                        |
| `visible`                   | the expression is true (it shows)     | `PASS`; a non-firing case is `FAIL`                                        |
| `required`                  | the expression is true (it is needed) | `PASS`; a non-firing case is `FAIL`                                        |
| `enabled`                   | the expression is true (it is open)   | `PASS`; a non-firing case is `FAIL`                                        |
| `compute`, `defaultCompute` | it produces a value                   | the value it must produce (`"20"`, `null`); a non-firing case is `UNKNOWN` |
| `gate`                      | the gate folds to `FAIL`              | `FAIL`; a non-firing case is `PASS`                                        |
| `screen`                    | it refers or fails the record         | `SCREEN_REFER`/`SCREEN_FAIL`, or `FAIL`; otherwise `SCREEN_PASS`/`PASS`    |

`UNKNOWN` is a case that decided nothing. It is a writer's non-firing case and it is **not** the
non-firing case of any other kind: a `validate`, `gate` or `screen` does not fire by passing, and a
`visible`, `required` or `enabled` rule does not fire by refusing. A case that reported `UNKNOWN`
for one of those kinds earns neither branch, so a rule asserted only `PASS` + `UNKNOWN` is still a
gap. `DEFERRED` proves nothing for every kind: the rule did not run.

A `visible`, `required` or `enabled` case may state `true` or `false` instead of `PASS` or `FAIL`:
`true` is `PASS` and `false` is `FAIL`. A `required: true` declaration compiles to the literal
`true`, so its firing case expects `PASS`; `expected: "FAIL"` on that case reports
`expected FAIL, observed PASS`.

A case is `{ caseId, values, expected }`, and may also state `context`, `redacted`,
`sessionWrites`, `accessOverlay`, `recordDate`, `capabilities` and `tier`: the declared context the
rule reads, the values this device was not given, the targets this session wrote, the overlay it is
read under, the record date a data-bound table resolves against, the capability flags `has_cap`
answers, and the tier. A `server`-tier rule on the `client` tier reports `DEFERRED`, which is not a
pass: state `tier: 'server'` on a case that means to exercise the rule.

A rule MAY embed its cases in `testCases`; an embedded list holds at least one case, and an empty
list is refused. The list is part of the artifact but not of its `ruleHash` or `behaviorHash`: the
hashes name what the rule decides, and a case is evidence about that decision, so a changed case
changes the evidence without renaming the rule the evidence covers.

One branch can be unreachable. A `validate`, `visible`, `required` or `enabled` rule's outcome is
its expression's answer, so `expr: "true"` can only pass and `expr: "false"` can only fail — and the
branch is read from the expression the compiler folded, not from a search for a literal, so
`not false` and `true and true` state one branch exactly as `true` does. A writer whose expression
is constant always produces a value, so its `UNKNOWN` case is the one it cannot state. Publishing
asks for a case on each branch a record can reach, so such a rule needs only the one case it can
state — and a consequence assertion about the field counts: `requiredFields`,
`missingRequiredFields`, `visibleFields`, `hiddenFields` and `disabledFields` credit the one rule
that decided that fact. The per-row `required`, `enabled` and `missingRequired` facts earn the same
credit when they name one rule's row-level decision.

A case is evidence only when it executed. A vector or suite assertion bound to another artifact's
`behaviorHash`, or to a table version the artifact does not pin, is not evidence; a lookup that
could not answer at the pinned version is a `stale_dataset` gap naming the case, never a branch.

## 2. Embed the cases

One `validate` rule with both branches. The block below is the vector `pnpm docs:check` executes:
it wraps the document as its `schema` member, so the cases are checked rather than described.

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

`compile()` executes nothing, so it states declared evidence rather than a verdict: `declaredEvidence`
has `kind: "declared"` and carries the `gaps` the embedded vectors leave, with the same `kind`,
`path` and `detail` a verification reports. It has no `ready` member, because a case that has not run
and a suite that was not supplied prove nothing; a declared gap is one of `no_evidence`,
`no_firing`, `no_non_firing` or `unreadable_expectation`, never a failed case. `verifyPublishReadiness(compiled,
{ suites?, datasets?, environment? })` is the gate that executes the vectors and the suites and derives
`ready` from what passed.

In the Studio, a form whose host has never published it is the **first edition**: there is no
revision to compare against, and the gate's other answers alone decide whether it publishes. Once a
revision exists, a draft is compared with it, and only a clean or additive change publishes without
a migration.

The document you save as `publish_demo.json` is that block's `schema` member, written out:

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

On the command line the same three steps are `check` (well formed), `compile` (the artifact) and
`test` (the gate that executes the cases):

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

The artifact `compile` writes carries `producerVersion`, the Axiom release whose compiler produced
it; a runtime newer-or-equal admits it, an older one refuses it by name. The stamp is not an
authoring input — a document supplies none. A build that needs version-independent bytes (as the
committed corpus fixtures do) opts out with `--producer-version none`, or
`compile(document, { producerVersion: null })` from the library; see
[versioning](../integration/versioning.md).

Paste the whole `axiom-schema` block into a file instead and `check` refuses the wrapper, because
`schema`, `input`, `env` and `expect` are the harness's members and not the document's:

```
$: SCHEMA_INVALID: this is a publish vector, not a document: its `schema` member is the document — save that member alone as the file to check, because the other members describe the run rather than the form
```

The repair is the `schema` member — the document above.

`environment` is the baseline tier, record date and capability flags the run judges under: the
vectors start from it and each suite inherits it where its own defaults state nothing. A vector
case or a scenario's own `given` may override a member, and that case's result commits the
environment it actually evaluated under (`scenario.environment` on every `ScenarioResult`, and
`environment` on every vector). The report commits the baseline, so declare the environment you
are publishing against rather than leaving a data-bound table or a `has_cap` check to an accidental
absence.

### Rules you did not write

`required: true`, `requiredWhen`, `visibleWhen`, `minimum`, `maximum`, `minLength` and `maxLength`
are field declarations, and each compiles to a rule with a deterministic name:
`r_<fieldId>_required`, `r_<fieldId>_visible`, `r_<fieldId>_minimum`, `r_<fieldId>_maximum`,
`r_<fieldId>_min_length` and `r_<fieldId>_max_length`. A `requiredWhen` states the same
`r_<fieldId>_required` as `required: true`, so a field declares one of the two, never both.
`required` and `requiredWhen` ask whether a value is present, and `''` is a value present on the
record; [rules and validation](./rules-and-validation.md#declarations-that-compile-to-rules) gives
the `minLength: 1` and `validate` recipes that refuse blank text.

Those rules are part of the artifact and part of this gate, so each needs the same two branches —
and the cases sit beside the declaration that produces the rule:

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

Each `<member>TestCases` list is admitted only with the member it evidences, and the compiler
copies it onto the synthesized rule as that rule's own `testCases`. The author never meets the id:
the artifact has one evidence place, and the declaration and the hand-written rule with the same
cases are the same artifact bytes. The six evidence members are `requiredTestCases` (with
`required: true` or `requiredWhen`), `visibleWhenTestCases`, `minimumTestCases`,
`maximumTestCases`, `minLengthTestCases` and `maxLengthTestCases`. `minItems` and `maxItems` state a
decided fact rather than a rule (`MODEL-2.1.17`), so they carry no evidence member.

A gap therefore names the field and the member, not only an id the author cannot see:

```
expense_claim.json: $.fields[2].minLengthTestCases: not ready to publish: field `f_note` declares `minLength`, which compiles to rule `r_f_note_min_length`, and that rule has no embedded vector and no scenario assertion; requires one firing and one non-firing case to publish (a validate rule fires FAIL) — write it in `minLengthTestCases` beside `minLength`
```

A constant declaration (`required: true` compiles to the literal `true`) has one reachable branch, so
it needs the one case it can state, exactly as the reachability rule in §1 says. A scenario suite
may still carry the evidence, or add to it: the two sets are unioned (§1), so a rule is satisfied by
its declaration's cases, by a suite assertion, or by both. The
[getting-started page's publish section](./getting-started.md#publish-the-gate-that-says-ready) has
a worked declaration and a worked suite.

### A worked compute case

A writer's case states the value the rule must produce. A money value is the whole wire object
`{ minor, currency, scale }`, not a number. A non-firing case is `UNKNOWN`, and it must come from
an input the writer cannot decide: an empty numeric list is a decided zero for `sum`, so a line with no
price is the input that proves the `UNKNOWN` branch.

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

`compile()` reports the cases as declared evidence. `verifyPublishReadiness(compiled.schema)` runs
them and credits `r_total` on both branches. A writer whose expression is constant produces a value
on every record, so its only reachable branch is the firing one.

## 3. A scenario suite for what a vector cannot carry

A vector evaluates one rule against one record. A suite evaluates whole records and asserts several
rules, screens and readiness together — the shape an integration test wants. It is a closed
document (`spec/metaschema/scenarios.v1.json`), and every scenario states its own record:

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

A suite that names a rule, field, gate item or table the artifact does not declare is refused before
anything runs, with `status: 'invalid'`; a failed assertion adds the failing rule's `explain()` trace
to that scenario. Save the block above as `publish_demo.suite.json` beside the document: §4 passes it
with `--suite`. Only a passing assertion the device evaluated and the runner attributed to one
rule earns coverage credit — an explicit rule or gate-item observation, a computed value or an
unambiguous consequence. An unasserted firing, a `DEFERRED` check, an overridden `defaultCompute`, a
case that decided neither branch (`undecided`) or a field hidden by access is reported under
`observedOnly` with the reason it counts for nothing. A scenario judged under a table that could not
answer at the artifact's pinned version carries that table in its result (`stale`), and the
verification states a `stale_dataset` gap naming the scenario.

A suite starts on the server tier by default, because that is the artifact publishing evidence is
executed against. The runtime model exports two defaults because there are two doors: local
evaluation uses `DEFAULT_EVALUATION_TIER` (`client`) and fails closed, so a server rule on a device
reports `DEFERRED` with `DEFERRED_SERVER_CHECK`; compilation, the vector and scenario readers, the
suite runner and the publish verifier use `DEFAULT_EVIDENCE_TIER` (`server`): compilation picks the
artifact's target, and the readers, runner and verifier execute the evidence it declares. A server host that means to decide those rules states `tier: 'server'`; an
explicit value wins on either door. A scenario's own `given` may override the tier, record date or
capability set, and both the suite report and that scenario's result state the environment each
actually uses; a report never labels a decision with a member the run did not use.

Two suites in one run must agree about the environment they declare: a run states one baseline
environment, so two different record dates, tiers or capability sets are a `conflicting_environment`
gap rather than a precedence question. A per-scenario override is not a contradiction: it is
committed in that scenario's result and folded into `evidenceHash`.

A **client artifact** is not one this gate can verify. `compile(document, { target: 'client' })`
replaces every `server` rule with a deferred stub and drops the embedded cases, so
`verifyPublishReadiness` refuses the artifact with a `client_artifact` gap before running anything:
verify the server artifact the same document compiles to.

A team that keeps its cases in a spreadsheet writes the same suite as a flat matrix and names the
`.csv` file instead of the JSON one (save the one below as `publish_demo.matrix.csv`). The columns
are locked, one row is one scenario, and a cell is read by its field's declared primitive — never
coerced. This matrix states the same two scenarios as the suite above, as a spreadsheet would hold
them:

```csv
caseId,value.f_total,expect.rule.r_total_limit
s_over_limit,1200,outcome:FAIL
s_within_limit,10,outcome:PASS
```

`caseId` is the scenario id; `tier` and `recordDate` state the environment; `value.<fieldId>` and
`context.<rootPath>` state the record; `expect.rule.<ruleId>` takes `outcome:PASS|FAIL|UNKNOWN|DEFERRED`,
`screen:SCREEN_PASS|SCREEN_FAIL|SCREEN_REFER` or `value:<typed cell>` (a record writer's value — an
item rule writes one value per row, and a matrix states no rows); `expect.gate.<ruleId>.<itemId>`
takes an outcome; `expect.computed.<fieldId>` takes `value:<typed cell>`; and
`expect.hidden.<fieldId>` takes `true` for hidden and `false` for visible. An empty value cell is
absent and an empty expectation cell asserts nothing; an empty `caseId`, `tier` or `recordDate`
cell is refused. The exact text `null` is the wire null. A
text value is a JSON string literal (so a spreadsheet holds `"Ada"` and the file carries it quoted),
which is why `""`, `"null"` and `"001"` stay distinct. Numbers, dates and instants are their one
canonical spelling: `1.50`, `01`, `-0`, `1e3` and `+1` are refused with the row and column.

The matrix is bounded at 8 MiB of text, 1,000 rows, 256 columns and 64 KiB per cell, and the shapes
a grid cannot carry — a nested record, an array, money, an attachment, a timeslot, a redaction, a
capability or a row-key assertion — are refused with a JSON suite named as the alternative. The
dataset CSV reader applies the same shared bounds from `packages/compiler/src/csv/limits.ts` and the
same `CSV_BOUNDS` refusal, naming the row, column or byte offset.
`exportScenarioCsv` writes the inverse deterministically, neutralising a cell a spreadsheet would
read as a formula; a text value is a JSON string literal, so its contents survive the round trip
unchanged.

## 4. Run the gate

`axiom-cli test` is the same gate on a terminal: it compiles the document, runs the embedded vectors and
every `--suite` you name, and exits `1` on a gap (`--coverage=require`, the default) or `0`
(`--coverage=report`, which prints the gaps but still fails on an executed assertion or a table
binding that did not hold).

Install the compiler first (`pnpm add -D @azx-pbc/axiom-compiler`), then run its `axiom-cli` binary
through the package manager from the project that depends on it: `pnpm exec axiom-cli` (or
`npm exec axiom-cli`, `yarn axiom-cli`). The compiler is not on the public registry yet — the
install answers `404` today — so these commands are run inside a checkout of this repository,
where `pnpm install` links the binary.

Never run `npx axiom-cli`, and never run `npx axiom`. Neither name is a package this project
publishes: both are unscoped packages on the public registry, and `axiom-cli@0.1.24` — published
from an unrelated repository — installs a binary named `axiom`. `npx axiom-cli` would fetch and
execute that third-party code under a name that looks like this compiler's. Install the scoped
package and invoke `axiom-cli` through the package manager that installed it.

```sh
# The release gate: every rule has every branch it can take, and the report is stored beside it.
pnpm exec axiom-cli test publish_demo.json --suite publish_demo.suite.json --out publish-report.json

# The same gate over a spreadsheet matrix, with no drift in the runner or the verdict.
pnpm exec axiom-cli test publish_demo.json --suite publish_demo.matrix.csv --out publish-report.json

# A report on an unfinished document: print the gaps, do not fail the build on coverage alone.
pnpm exec axiom-cli test publish_demo.json --coverage=report

# To a pipeline rather than a file: the report on stdout, the human lines on stderr.
pnpm exec axiom-cli test publish_demo.json --out -
```

The first of those prints, on the document and suite from §§2–3:

```
publish_demo.suite.json: 2 assertions, 2 passed, 0 failed (suite passed)
publish_demo.json: 2 cases, 2 passed, 0 failed
wrote publish-report.json
```

and exits `0`. A gap instead reads like the line in §2's "Rules you did not write", and exits `1`.

`--out <file>` writes the publish report as restricted-JCS canonical JSON, so two runs that decided
the same thing write the same bytes. It carries `ready`, `coverage` (per rule: `attempts`, `firing`,
`nonFiring`), `observedOnly`, `behaviorHash`, `datasetHashes`, the committed baseline `environment`
and three digests: `environmentHash` over that baseline, and `evidenceHash` over the artifact's
behaviour hash, the baseline, every executed vector's and scenario's own effective environment, the
resolved pins, and each case's verdict or assertion result. `evidenceHash` does not cover `ready`,
`gaps`, `coverage` or `observedOnly`. A report that is not ready also carries `gaps`. Two runs whose
evidence differs —
another suite, another table version, another record date even one no rule read — carry different
`evidenceHash`, so an archived report names the evidence it rests on rather than only the artifact.
A scenario that overrode the baseline moves the digest too, so its result and the evidence identity
agree about the environment it used. `--out -` writes it to standard output and moves
the human lines to stderr; a stream is a terminal, so the code points a terminal acts on arrive as
their JSON escapes rather than as the bytes a file holds.

That file is an **unauthenticated proposal**. It records what one run decided, and nothing verifies
who wrote it: editing `ready` to `true` changes the file and nothing else. The digests do not sign
it; they let a reader recompute what the run claims it judged (`environmentHash` is the canonical
hash of `environment`) and see a value that was edited beside its digest. No exported API takes a
report as an input, so a gate cannot be talked into a verdict by one.

## 5. What the server re-derives

The publish report is evidence about an artifact, not an authorisation for a submission:

- `ready` names what this run executed. Your API **re-derives** it — `verifyPublishReadiness` or
  `axiom-cli test` — over the exact artifact it will serve, with its own tables, suites and environment,
  and treats a differing `behaviorHash`, `datasetHashes` or `environmentHash` as a reason to
  re-evaluate rather than a stale pass. Comparing the stored report instead of re-deriving it is not
  a gate: the file is unauthenticated.
- The report binds each rule's credit to the artifact's `behaviorHash`, to the environment each
  case actually judged under and to the table versions it resolved. A stored report hands its
  baseline `environment` back as the replay's `environment` option, the suite the replay runs
  re-derives each scenario's own environment, and `environmentHash` plus `evidenceHash` are the
  digests that prove the two runs are the same environment. Store them beside the artifact's
  canonical digest, and "which evidence covered which artifact, in which environment" stays
  answerable years later.
- A gap is the work: `no_evidence`, `no_firing`, `no_non_firing`, a failed case, a refused suite, a
  table a case read that could not answer (`stale_dataset`), a client artifact this gate cannot run
  (`client_artifact`), or suites that declare one environment twice (`conflicting_environment`). Do
  not publish around a gap by editing the report.
- A client answer — a `reportHash`, a gate verdict, a submission projection, a publish report — is a
  proposal. The server decides what it acts on (`[ACCESS-7.1.4]`).

## Accepted gaps in the reference preview

The Studio preview renders the sample record's controls and the computed view they produce, but
it does not state which sample answers produced that view. The author sees the answers they just
entered and the totals beneath them; there is no separate record summary. This is a host
presentation gap, not a publish-gate gap: the evidence a draft is proved by is unchanged. A host
that wants that provenance would add a collapsible record summary above the preview — the field
labels and the values used, with computed reads beneath them — without changing the artifact or
the gate.

## Where to read next

- [`packages/compiler/README.md`](../../packages/compiler/README.md) — `verifyPublishReadiness`,
  `publishReport`, `parseScenarioSuite`, `runScenarioSuite` and `captureScenario`.
- [`docs/llms.txt`](../llms.txt) — the generated publish contract: the case members, the firing
  table and the readiness verdict.
- [`spec/semantics/rules-v1.md`](../../spec/semantics/rules-v1.md) §3 — the normative publish
  clauses (`RULES-3.1.1`–`RULES-3.1.3`).
- [`docs/integration/offline-artifacts.md`](../integration/offline-artifacts.md) — the artifact and
  table readiness a device proves before it evaluates.
