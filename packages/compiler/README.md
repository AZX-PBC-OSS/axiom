# @azx-pbc/axiom-compiler

Compiles an Axiom schema document into the artifact `@azx-pbc/axiom-runtime` evaluates. It owns
closed-metaschema validation (a JSON Schema metaschema that refuses unknown members), the Expr v1
parser and static type checker, the International Components for Unicode (ICU) MessageFormat 1
(MF1) message compiler, dataset compilation from JSON or CSV, and the `axiom-cli` command line.
Compilation is not evaluation: `compile()` never runs a rule. The explicit scenario APIs replay
records through the runtime, and no library path touches the filesystem, the clock or the host's
locale data — reading a document from disk belongs to the CLI. The package depends on
`@azx-pbc/axiom-runtime`; the runtime and the React bindings do not depend on it, so a client ships
the compiled artifact and never this package.

## Install

```sh
pnpm add @azx-pbc/axiom-compiler
# or: npm install @azx-pbc/axiom-compiler
```

The manifest states Node `>=24`. The library entry is browser-safe; only the `axiom-cli` binary
reads files. The CSV reader (`papaparse`) publishes separate Node and browser builds via its
`"browser"` field, so bundlers that honor `browser` (Vite, esbuild, webpack, or Rollup's
node-resolve with `browser: true`) resolve the browser build with no Node built-ins. If you use
Rollup with `browser: false`, set `browser: true` or alias `stream` to an empty module.

## Quickstart

`compile()` takes the schema document as **restricted JSON text**, not a parsed object;
`compileYaml()` takes the same document written as YAML, and both reach one artifact. The artifact
is JSON either way, and the format is the caller's choice of spelling, not a second contract.

```ts
import { compile } from '@azx-pbc/axiom-compiler';

const result = compile(`{
  "schemaId": "example_note",
  "schemaVersion": 1,
  "exprVersion": 1,
  "fields": [{ "fieldId": "f_note", "primitive": "string", "control": "text" }]
}`);

if (result.ok) {
  console.log(result.schema.schemaId, result.declaredEvidence.gaps.length);
} else {
  for (const diagnostic of result.diagnostics) {
    console.error(diagnostic.code, diagnostic.path, diagnostic.detail);
  }
}
```

A refusal returns every reason found, not the first. One diagnostic names its code — for example
`UNKNOWN_IDENTIFIER` at path `$.rules[0].expr`, with the detail `f_notes is not a declared field or
context root; did you mean f_note?` and the suggestion `f_note`.

`checkSchema(text)` answers validity alone (`{ ok: true, schemaId, schemaVersion }` or the
diagnostics); `compile()` also builds the artifact, its dependency graph (`deps`) and the evidence
its embedded vectors declare (`declaredEvidence`).

## CLI

`@azx-pbc/axiom-compiler` provides the `axiom-cli` binary for checking, compiling, testing, and
diffing schemas in local development and CI:

```sh
# Validate a JSON or YAML schema without writing an artifact
pnpm exec axiom-cli check schema.json

# Compile a server or client artifact
pnpm exec axiom-cli compile schema.json --out artifact.json
pnpm exec axiom-cli compile schema.json --target client --out artifact.client.json

# Run embedded test cases and optional JSON/CSV scenario suites for publish readiness
pnpm exec axiom-cli test schema.json --suite scenarios.json --out publish-report.json

# Diff two revisions to see behavior changes and required migrations
pnpm exec axiom-cli diff published.json draft.json
```

> **Note:** Always run `pnpm exec axiom-cli` (or `npx --no-install axiom-cli`) after installing
> `@azx-pbc/axiom-compiler`. Running bare `npx axiom-cli` without the package installed resolves an
> unrelated third-party `axiom-cli` package from npm.

The CLI ships `check`, `compile`, `compile-dataset`, `test`, `diff`, and `explain-deps`. Every
command that reports schema diagnostics (`check`, `compile`, `test`, `diff`, and `explain-deps`)
accepts `--max-diagnostics=N|all` (default 200); `compile-dataset` does not. Exit codes are `0` on
success, `1` on validation, compile, test, or publish-readiness failure, and `2` on a usage error,
an unreadable file, bytes that are not valid UTF-8, or a file that cannot be written.

## Public surface

One host entry point (`.`), plus the `axiom-cli` binary. (The package also exposes an internal
`@azx-pbc/axiom-compiler/testing` subpath for this repository's own drift and budget tests; it is
not a host API and carries no compatibility guarantee.)

| Purpose                | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compile and check      | `compile`, `compileYaml`, `compileDocument`, `documentFormatOf`, `compileInspected`, `inspectSchemaDocument`, `inspectYamlDocument`, `checkSchema`, `closedShapeErrors`, `compileExpr`, `parseExpr`, `printExpr`, `canonicalLocale`, `isLocaleTag`, `LOCALE_TAG_PATTERN`, `parseDocumentPath`, `compileOverlay`                                                                                                                                                                  |
| Publish evidence       | `verifyPublishReadiness`, `publishReport`, `classifyArtifactDiff`                                                                                                                                                                                                                                                                                                                                                                                                                |
| Datasets               | `compileDataset`, `compileDatasetInstallation`, `diffDatasets`, `narrowCsvDatasetDeclaration`                                                                                                                                                                                                                                                                                                                                                                                    |
| Scenario suites        | `parseScenarioSuite`, `runScenarioSuite`, `captureScenario`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Scenario matrices      | `parseScenarioCsv`, `exportScenarioCsv`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Reference tables       | `CONTROLS_BY_PRIMITIVE`, `OPTION_BOUND_CONTROLS`, `controlsFor`, `requiresControl`, `LAYOUT_KINDS`, `LAYOUT_MEMBERS`, `LAYOUT_TONES`                                                                                                                                                                                                                                                                                                                                             |
| Locale completeness    | `missingTranslations`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Layout structure       | `layoutShapeErrors`, `layoutShapeContext`, `readLayout`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Types: compile result  | `CompileResult`, `CompileSuccess`, `CompileFailure`, `CompileOptions`, `Inspection`, `Tier`, `DeclaredEvidence`, `PublishReadiness`, `PublishGap`, `PublishGapKind`, `DocumentFormat`, `IngestedDocument`, `OverlaySource`, `CompileOverlayOptions`, `OverlayCompileResult`, `OverlayCompileSuccess`                                                                                                                                                                             |
| Types: publish         | `PublishVerification`, `PublishVerificationOptions`, `PublishReport`, `PublishEnvironment`, `CommittedEnvironment`, `RuleCoverage`, `ObservedOnly`, `EmbeddedVector`, `VectorVerdict`, `BranchRefusal`, `DeclaredGap`, `DeclaredGapKind`, `ArtifactDiff`                                                                                                                                                                                                                         |
| Types: diagnostics     | `SchemaCheck`, `SchemaDiagnostic`, `SchemaDiagnosticCode`, `LayoutShapeReason`, `TranslationGap`, `LayoutShapeContext`, `ExprDiagnostic`, `ExprDiagnosticCode`                                                                                                                                                                                                                                                                                                                   |
| Types: expressions     | `CompileExprResult`, `ParseExprResult`, `PrintResult`, `PrintRefusal`, `DocumentPathParse`                                                                                                                                                                                                                                                                                                                                                                                       |
| Types: datasets        | `DatasetSource`, `CsvDatasetDeclaration`, `CompiledDataset`, `CompiledDatasetDeclaration`, `DatasetCompileResult`, `DatasetDiagnostic`, `DatasetDiagnosticCode`, `DatasetInstallationResult`, `DatasetDiff`, `DatasetDiffResult`, `DeclarationNarrowing`                                                                                                                                                                                                                         |
| Types: scenario suites | `ScenarioSuiteDocument`, `ScenarioSuiteParse`, `Scenario`, `ScenarioAssertion`, `ScenarioEnvironment`, `DeclaredEnvironment`, `ScenarioSuiteReport`, `ScenarioResult`, `ResolvedAssertion`, `AssertionTarget`, `AssertionCredit`, `CoverageSubject`, `CreditRefusal`, `UnassertedObservation`, `ScenarioDiagnostic`, `ScenarioDiagnosticCode`, `RowFact`, `ScenarioSuiteOptions`, `CaptureOptions`, `CaptureResult`, `CaptureTarget`, `CapturedObservation`, `ScenarioCsvExport` |
| Types: layout          | `RawLayoutNode`, `RawLayoutReadout`                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Revision classification also exports `revisionRequirements` and `mergeRevisionMigrations`, with the
`RevisionMigration` and `RevisionRequirements` types beside `ArtifactDiff`.

`CONTROLS_BY_PRIMITIVE` states which control hints each primitive admits; `LAYOUT_KINDS` is the
closed ten-kind layout grammar, `LAYOUT_MEMBERS` is every member a layout node may carry, and
`LAYOUT_TONES` is the callout emphasis vocabulary.

## Layout structure

`readLayout` turns a validated document's `layout` into the raw wire tree, and
`layoutShapeErrors` is the one structural verdict over it: the ten-kind containment, valid
`visibleWhen` placement on sections and steps, interactive-field uniqueness, `colSpan` fit, wizard
placement, gate and section-anchor resolution. It returns `LAYOUT_STRUCTURE` diagnostics — never a
throw — at the node's `$.layout...` path, and it is exported so an authoring store gives an editor
the same verdict a compile does. `layoutShapeContext(document)` reads the field ids, section anchors
and gate ids that walk answers against, and each diagnostic states its rule as a
`LayoutShapeReason`, so an editor branches on the refusal instead of reading the prose.

`closedShapeErrors(document)` is the closed metaschema's verdict on its own — the stage a compile
starts with, before any expression is read — and `missingTranslations(document)` is the
`(locales, messages)` completeness walk that the `MESSAGE_LOCALE` refusal is rendered from. Both are
exported so an authoring store refuses and lists exactly what a compile does instead of restating
the contract. `parseDocumentPath(path)` reads one rendered diagnostic `path` (`$.rules[0].expr`)
back into the steps it names — `$`, then `.name`, `[n]` and `["name"]` — and refuses a path that is
not one the renderer produced, at the offset it stopped at, rather than returning a prefix of it.
`inspectSchemaDocument(source)` (or `inspectYamlDocument(source)` for the YAML spelling) is that
same first stage on its own — ingestion, the curated member
checks and the closed metaschema, with the semantic walkers when the shape is admitted — and
`compileInspected(inspection)` finishes a compile from an accepted one without parsing or
validating the authored document again. The accepted arm is sealed and its parsed tree is frozen,
so continuation cannot compile a caller-forged inspection or a tree edited after its checks. Its
failing arm states the compile's diagnostics and, beside them, the closed-shape walk's own reasons
before a curated member check replaced one, so a caller that decides that stage ahead of the compile
reads the same walk instead of repeating it. An authoring store reads the inspection, runs the
layout walk between the two calls, and hands the result back, so one candidate validates its
document once.

`CompileOptions` accepts
`target` (`'server'` default, or `'client'`, which replaces every server-tier rule with a
`DEFERRED` stub) and `datasets` (the compiled declarations of the tables the document names).

`compileOverlay(base, overlays, options?)` composes one base document with an ordered list of
host-named overlays and compiles the result once (`[EVOL-4.1.1]`). Each overlay is
`{ overlayId, source }`: `source` is restricted JSON carrying the composable members of a schema
document, and `overlayId` names the layer in a refusal and in the version report. The order is
base, then `overlays[0]`, then `overlays[1]`, and so on; a later layer sees every declaration an
earlier one added because the composed document is compiled once.

A member composes or is refused rather than silently replacing the base. A new `fieldId` is
appended and an existing one is composed member by member: domain and identity members
(`primitive`, `currency`, `scale`, `items`, `rowKey`, `optionSource`, `covers`) must agree, an
option list may only add codes, and a safety bound may only tighten. A rule or table id may not be
redeclared. Messages, context roots and datasets merge by key and refuse a conflicting value;
layout is appended in order; `schemaId` must match and the overlay's own `schemaVersion` is
recorded, never merged. `removeFields` and `renameFields` are refused for any field an earlier
layer publishes — the compiler cannot see a host's retained signatures, so every published
`fieldId` is protected and a refusal names the signature that covers it when the document declares
one (`[EVOL-4.1.2]`, `[EVOL-3.1.2]`). An overlay may still hide a field with a `visible` rule.

A non-empty composition adds `composition: { baseVersion, overlays }` to the artifact, where
`overlays` is `{ overlayId, schemaVersion }` in application order. The runtime copies that member
into `EvaluationReport.composition`, so `behaviorHash` and `reportHash` cover the exact
configuration that produced a decision (`[EVOL-4.1.4]`). An empty overlay list returns exactly the
base artifact: no `composition` member is added, so its bytes and hashes are unchanged.

`classifyArtifactDiff(published, draft, behaviours?)` is the one revision classifier: it names
the rules and field declarations that were added, removed or changed by `ruleId` and `fieldId`,
and states `behaviorChanged` from `artifactBehaviour`. Supplied identities must be the exact
immutable values `artifactBehaviour` derived for those two artifacts; a mismatched or edited
identity throws rather than classifying against a false binding. Presentation — `layout`, message
text, a rule's
`testCases` — never reads as a behaviour change, and `axiom-cli diff` prints from this answer rather
than deriving a classification of its own. A nested member is named by its `fieldId`, because that
identity outlives the path a layout change moves it to (`EVOL-2.1.1`).

`revisionRequirements(before, after, transforms?)` states what one hop still asks of recorded values.
The optional hop-local transform map discharges `requires-upcaster` and `requires-mapping` for each
field it names; identity, archived-context and measurement requirements remain outstanding. The CLI
passes no transforms because a pair of documents carries no host migration catalogue.

### Scenario suites

A scenario suite is a closed document (`spec/metaschema/scenarios.v1.json`) that states whole-form
cases: the record, the environment it is judged in, and the assertions its evaluation must satisfy.
`parseScenarioSuite(text)` reads one and returns `{ ok: true, suite }` or
`{ ok: false, diagnostics }` with a code, a path and a detail per refusal; it never evaluates
anything, so a malformed document fails before a rule runs.

`runScenarioSuite(compiled, suite, options?)` replays a suite against a compiled artifact. Each
scenario's assertions read one `evaluateForm` answer: the report, the access answer and the writer
overlay, and the derived form state and the submission projection read that same answer. A failed
scenario adds a separate `explain()` pass over the same record. The report binds every assertion to
the artifact's behaviour hash and the table versions the run resolved, and it carries no second copy
of the report it judged. `options.behaviour` may supply the exact immutable identity
`artifactBehaviour(compiled)` already derived; another artifact's identity throws before any case
runs. A
suite that names a rule, field, gate item or table the artifact does not declare is refused before
anything runs with `status: 'invalid'`; a failing assertion adds `explain()`'s trace to that
scenario.

Coverage credit (`coverageEligible`) goes only to a passing assertion the device evaluated and the
runner attributed to one rule: an explicit rule or gate-item observation, a computed value, or an
unambiguous field or row consequence. Every other pass — a firing nothing asserted, a rule that raised
`ENGINE_ERROR`, a `defaultCompute` whose value the record overrode, a field hidden by access rather
than by a rule, an item rule over no rows, a server rule the device deferred, or an ergonomic
expectation no one rule owns — names the reason it counts for nothing, so a publisher reads evidence
rather than a green run.

`captureScenario(compiled, input, env, { scenarioId, description?, targets })` writes a
one-scenario suite from a record that was actually evaluated. It takes no report argument: the
report is derived from the same triple the suite replays, so evidence minted here cannot belong to
an evaluation that did not happen. The targets are explicit. A capture is a recording, not a publish
claim: a target whose observation holds but earns no coverage credit is written down with the value
the run produced and reported in `observedOnly` with its `CreditRefusal` (a deferred rule, a
version-mismatched lookup, an overridden default), so the replay keeps the same decision and report
hash while the assertion counts for no branch. Only a target the artifact does not declare, one that
produced no result, or a suite that asserts nothing at all is refused.

#### Scenario matrices

`parseScenarioCsv(text, compiled)` reads the same cases from a flat spreadsheet matrix and returns
`{ ok: true, suite }` or `{ ok: false, diagnostics }` with a code, a path that names the CSV row and
column, and a detail. The artifact is an argument because a cell's primitive is the field's
declaration. The header families are locked: `caseId`, `tier`, `recordDate`, `value.<fieldId>`,
`context.<rootPath>`, `expect.rule.<ruleId>`, `expect.gate.<ruleId>.<itemId>`,
`expect.computed.<fieldId>` and `expect.hidden.<fieldId>`. An unknown, duplicate or
case-insensitively duplicate header, and a row that does not match the header width, are refused.

The cell grammar never coerces: an empty `value.`/`context.` cell is _absent_, an empty `expect.`
cell states no assertion, and an empty structural `caseId`, `tier` or `recordDate` cell is refused.
The exact text `null` is the wire null. A text value is a JSON string
literal, so `""`, `"null"` and `"001"` are three different strings; a boolean is `true` or `false`;
an integer, decimal, date and instant are their one canonical spelling (`1.50`, `01`, `-0`, `1e3`
and `+1` are refused). An expectation is tagged: `outcome:PASS|FAIL|UNKNOWN|DEFERRED`,
`screen:SCREEN_PASS|SCREEN_FAIL|SCREEN_REFER`, or `value:<typed cell>`; a gate item states an
outcome and a computed field a value, and `expect.hidden.<fieldId>` takes `true` to assert the field
hidden and `false` to assert it visible. A `value:` cell is a record writer's value: an item rule
writes one value per row, and a matrix states no rows, so that assertion is JSON-only. Every row states a unique `caseId` and at least one
assertion.

A matrix is bounded: 8 MiB of UTF-8 input, 1,000 data rows, 256 columns and 64 KiB per decoded
cell, each refused with `CSV_BOUNDS`. The dataset CSV reader applies the same four bounds and
refuses a table file that exceeds one with `CSV_BOUNDS`, naming the row, column or byte offset. The
shapes a grid cannot carry — a nested record, an array,
`money`, `media_ref`, `signature_ref`, `timeslot`, a redaction, a capability, an access overlay, a
table exposure, a row-key assertion and the expectation kinds with no column — are refused with the
JSON suite named as the alternative.

`exportScenarioCsv(suite, compiled)` writes the deterministic inverse: CRLF line endings, one fixed
family order, and a leading `'` on any raw cell a spreadsheet would read as a formula. When one row
states a client tier, the export states `server` explicitly on every other row; a record date only
some scenarios state has no lossless column and is refused. `parseScenarioCsv`
removes exactly that prefix from a raw numeric cell, so `-5` round-trips; a text value is a JSON
string literal, which a spreadsheet already reads as text, so its contents are never rewritten and
`=1+1` re-imports as the string `=1+1`. A suite carrying a fact the grid has no column for is
refused rather than written lossily, so `exportScenarioCsv` returns `{ ok: true, text }` or
`{ ok: false, diagnostics }`.

## Errors and limits

A compile never throws for a bad document; it returns `{ ok: false, diagnostics }`. Each
`SchemaDiagnostic` carries `code`, `path` (for example `$.rules[0].expr`; `$` is the whole
document) and `detail`, plus, where they apply, `keyword`, `schemaPath`, `instancePath`, `offset`,
`suggestions`, `expected`, `messageKey` and `locale`. `parseExpr()` returns `{ ok: false,
diagnostics }` instead of throwing; `compileExpr()` likewise. `printExpr()` is the inverse of
`parseExpr()`: it returns the canonical source of a tree after re-parsing that source and comparing
the two structurally, so a successful print always reads back as the same AST, and a tree with no
source form returns `{ ok: false, reason, detail }` with `reason` drawn from the closed
`PrintRefusal` union rather than a lossy spelling. When the canonical spelling would overrun the
4000-token source budget, the printer retries with the shortest spelling of each literal that reads
back as the same value (an untyped `1.5` for `decimal "1.5"`), and refuses as
`printed_budget_exceeded` only when no faithful spelling fits.

Schema codes: `JSON_INGEST_ERROR`, `YAML_INGEST_ERROR`, `SCHEMA_INVALID`, `DUPLICATE_IDENTIFIER`, `DUPLICATE_WRITER`,
`CYCLE_DETECTED`, `INVALID_ROW_KEY`, `INVALID_CONTROL`, `INVALID_RULE_SCOPE`, `SIGNATURE_COVERAGE`,
`INVALID_TEST_VALUE`, `UNRESOLVED_MESSAGE_KEY`, `MESSAGE_LOCALE`, `DATASET_DECLARATION_MISSING`,
`MESSAGE_COMPILE_ERROR`, `MESSAGE_BINDING`, `RULE_REFERENCE`, `PRIMARY_SELECTION`,
`LAYOUT_STRUCTURE`, and every
expression code.

`PRIMARY_SELECTION` is the one refusal for a section's designation: a document that declares a gate
and states no `primaryGateId`, or one whose `primaryGateId` names no declared gate, is refused at
`$.primaryGateId`, and the same holds for screens at `$.primaryScreenId`.

Expression codes: `EXPR_PARSE_ERROR`, `TYPE_MISMATCH`, `UNKNOWN_IDENTIFIER`, `MONEY_ARITHMETIC`,
`PATTERN_UNSUPPORTED`, `COST_BUDGET_EXCEEDED`, `TABLE_NOT_DECLARED`.

Print refusals: the closed `PrintRefusal` union `printExpr()` answers with. Each names a tree no
Expr v1 source spells, so the repair is to the tree, not to the printer:

- `root_comprehension` — a comprehension sits somewhere other than an aggregate's argument list,
  the only position the grammar gives it a production in. Wrap it in the aggregate it belongs to.
- `singleton_connective` — an `and`, `or` or `??` node carries fewer than two operands, and the
  grammar has no form below two. State both operands, or replace the node with its single operand.
- `unsupported_literal_domain` — a `media_ref`, `signature_ref`, `timeslot`, `record` or `array`
  literal, none of which has a literal syntax. Such a value is a field's, not a rule's.
- `reserved_path_segment` — a path segment is one of the twelve reserved words, so the text would
  read back as the keyword rather than as the path. Rename the field the segment came from.
- `printed_budget_exceeded` — no spelling of the tree that reads back as the same AST fits the
  4000-token source budget. A decimal is written `decimal "1.5"` (two tokens) except when the
  printer has to fall back to the one-token `1.5`; a value with no fractional part cannot take the
  shorter form, because `1` would be an integer. Split the expression into named intermediate rules
  so each stays inside the budget.
- `self_check_failed` — the tree is outside the expression node or nesting budget, holds a value
  its domain cannot carry (a non-canonical decimal, an impossible date, a lone surrogate, a
  negative zero), has a malformed shape (a hole or missing operand list, an unknown node kind, a
  binder with no name), or spells text the parser reads as a different tree. The `detail` names
  which.

Limits, from the shipped source: one expression may carry at most 4000 source tokens, at most
4000 abstract syntax tree nodes and at most 32 levels of nesting. Plural branches are checked
against the vendored Common Locale Data Repository (CLDR) category lists for the 225 locales the
runtime renders.

Readiness is a verdict about the artifact, not a reason to refuse it, and there is exactly one
rule behind it (`spec/semantics/rules-v1.md` `RULES-3.1.2`): every rule needs executed evidence of
one case on each branch its expression can reach. For a `validate`, `visible`, `required` or
`enabled` rule, an expression that folds to one constant leaves only one branch — `not false` and
`true and true` relax it exactly as a literal does — and a writer whose expression is constant can
never state its `UNKNOWN` case; every other rule still needs firing and non-firing evidence.
`UNKNOWN` is a writer's non-firing case and proves nothing for any other kind. `compile()` executes
nothing, so it states `declaredEvidence` instead of a verdict: `kind: 'declared'` and the `gaps` its
embedded `testCases` leave, with the same `kind`, `path` and `detail` a verification reports. There
is no `ready` member, because a case that has not run and a suite that was not supplied prove
nothing; a rule whose vectors are omitted or cover a single reachable branch shows a gap even when a
scenario suite would cover it.

`verifyPublishReadiness(compiled, { suites?, datasets?, environment? })` is the gate that runs the
evidence, and the only entry that states `ready`. It replays the embedded vectors and every supplied
`ScenarioSuiteDocument` against the artifact, under the declared baseline environment (tier, record
date, capabilities) with each case's own members winning, counts only a passing assertion the runner
credited (`coverageEligible`), and returns
`PublishReadiness` plus what it rests on: `behaviorHash`, `environment`, `environmentHash`,
`evidenceHash`, `datasetHashes`, `coverage`, `observedOnly`, and the `vectors`/`suites` a terminal
prints. A failed vector or assertion, a refused suite, a rule with no firing or no non-firing
evidence, a lookup that could not answer at the pinned version (`stale_dataset`), a device artifact
whose server rules are stubs (`client_artifact`) or suites that declare one environment twice
(`conflicting_environment`) is a `PublishGap` with its own `kind`, `path` and `detail`;
`observedOnly` carries what the run saw that grants no credit — an unasserted firing, a deferred,
overridden or undecided rule — as a hint, never as proof. No caller-supplied summary is a parameter:
nothing is evidence unless this call executed it. `publishReport` is the stored form of that answer,
without the transcript a terminal reads, and it is a proposal: no exported entry accepts a stored
report, so a gate re-runs this one rather than comparing the file.

The report commits the environment each decision was taken in. `environment` is the normalized
baseline `{ tier, recordDate?, capabilities? }` the run declared, `environmentHash` is its canonical
digest, and every `ScenarioResult` and executed `EmbeddedVector` states its own effective
environment after the case's `given`/case members overrode that baseline. `evidenceHash` folds the
baseline and every one of those effective environments in with the artifact's behaviour hash, the
pins and each case's verdict or assertion result, so two runs that differ only in a member no rule
read — a record date no table resolved against — are two decisions taken in two environments and
state different digests. It does not cover `ready`, `gaps`, `coverage` or `observedOnly`. `tier` always
has an effective value, and the door decides which one: local evaluation defaults to
`DEFAULT_EVALUATION_TIER` (`client`) and fails closed, while compilation, the vector/scenario
readers, the suite runner and this verifier default to `DEFAULT_EVIDENCE_TIER` (`server`)
(`RULES-3.1.2`): the compile door picks the artifact's target, and the readers, runner and verifier
execute the evidence it declares. Both constants live in
`@azx-pbc/axiom-runtime`; an explicit `tier` wins on either door. A stored report hands its
`environment` back to the replay's `environment` option, and an environment edited beside a stored
digest no longer matches it.

The CLI ships `axiom-cli check`, `compile`, `compile-dataset`, `test`, `diff` and `explain-deps`.
Every command that reports schema diagnostics (`check`, `compile`, `test`, `diff` and `explain-deps`)
accepts `--max-diagnostics=N|all` (default 200); `compile-dataset` does not. It exits `0` on
success, `1` when the document is invalid, the compile failed, a case failed or the schema is not
ready to publish, and `2` on a usage error, an unreadable file, bytes that are not valid UTF-8, or
a file that cannot be written.

`axiom-cli test <schema.json|schema.yaml>` executes the schema's embedded vectors. `--suite <file>` adds a scenario
suite — a JSON suite document, or a flat scenario matrix when the path ends in `.csv` — and may be
repeated; `--dataset` and `--declaration` supply the tables both read.
`--coverage=require` (the default) exits `1` on any gap, while `--coverage=report` prints the gaps
and exits `0` unless an executed assertion or the table binding failed. `--out <file>` writes the
publish report — `ready`, `gaps`, `coverage`, `observedOnly`, `behaviorHash`, `environment`,
`environmentHash`, `evidenceHash`, `datasetHashes` — as restricted-JCS canonical JSON, so two runs
that decided the same thing write the same bytes. Failed
vectors state one gap per rule and a suite with failed claims states one gap however many failed, so
the gaps stay bounded by the artifact's rules and the suites the run named; the per-claim detail is
the capped terminal output and the `vectors`/`suites` transcript `verifyPublishReadiness` returns. `--out -` writes that
report to stdout and moves the human lines to stderr; a stream is a terminal, so the code points a
terminal acts on reach it as their JSON escapes rather than as the bytes a file holds. The stored
report is an unauthenticated proposal: nothing verifies its author, so a gate re-derives the verdict
by running the gate again over the artifact it serves instead of comparing the file. `axiom-cli test`
compiles its input for the server tier and cannot be handed a device artifact; one that reaches
`verifyPublishReadiness` is refused with `client_artifact` before any case runs.

`axiom-cli diff` labels what it compares as **declared evidence** and **declared vectors**: two compiled
documents, neither of which executed a rule. It never prints a publish verdict. It does print the
migration a revision needs of the values recorded under the one it replaces — one `requires-…` line
per kind, naming the field ids, context roots or tables — and the declarations whose row scope the
revision changes (`unpairable rows`), from the same `revisionRequirements` the builder's revision
diff reads. A summary that named only the declarations that moved would leave a publisher to
discover the transformation it must write, or the value it has to place again.

## Environment

The library entry is safe in a browser preview and in a build step: no filesystem, clock or
`Intl`. Node built-ins appear only in the `axiom-cli` binary, which requires Node `>=24`. The
package carries the same vendored CLDR registry as the runtime, so a plural branch is checked
against the categories that will actually select it.

Its runtime dependencies are `@azx-pbc/axiom-runtime`, `@cfworker/json-schema` (MIT, closed
metaschema validation), `@messageformat/parser` (MIT, ICU MF1 parsing), `yaml` (ISC, YAML authoring
front door), `papaparse` (MIT, zero transitive dependencies, RFC 4180 CSV parsing for dataset tables
and scenario matrices), and `leven` (MIT, zero transitive dependencies, bounded edit-distance
suggestions for unknown identifiers).

## Links

- [Root README](https://github.com/AZX-PBC-OSS/axiom/blob/main/README.md)
- [Model semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/model-v1.md), [expression semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/expr-v1.md), [dataset semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/datasets-v1.md)
- [Expression guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/guide.md), [cookbook](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/cookbook.md), [diagnostics catalogue](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/diagnostics.md)
- [Node example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/engine-node) — compile, evaluate and hash one corpus record
