# @azx-pbc/axiom-compiler

Compiles Axiom schema documents into the static JSON artifacts that `@azx-pbc/axiom-runtime` evaluates. It includes strict metaschema validation (rejecting unknown properties), the Expr v1 parser and static type checker, the ICU MessageFormat 1 (MF1) message compiler, JSON/CSV dataset compilation, scenario runners, and the `axiom-cli` command-line tool.

Compilation never runs rules. Scenario APIs replay test records through the runtime explicitly, and no library export accesses the filesystem, system clock, or platform locale data. File I/O lives exclusively in `axiom-cli`. This package depends on `@azx-pbc/axiom-runtime`; neither the runtime nor React packages depend on it, so keep `@azx-pbc/axiom-compiler` out of client bundles.

## Install

```sh
pnpm add @azx-pbc/axiom-compiler
# or: npm install @azx-pbc/axiom-compiler
```

Tooling and the CLI require Node `>=24`. The library entry point is browser-safe, and only the `axiom-cli` binary reads files. The CSV parser (`papaparse`) ships separate Node and browser builds via its `"browser"` field, so bundlers that respect `"browser"` (Vite, esbuild, webpack, or Rollup's node-resolve with `browser: true`) bundle cleanly without Node built-ins. If you use Rollup with `browser: false`, enable `browser: true` or alias `stream` to an empty module.

## Quickstart

Pass restricted JSON text to `compile()`, or YAML text to `compileYaml()`. Both produce the exact same JSON artifact:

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

When compilation fails, `result.diagnostics` lists every error found so you can fix them in one pass. Each diagnostic includes a code, JSON path, explanation, and suggestion where applicable. For example, `UNKNOWN_IDENTIFIER` at `$.rules[0].expr` prints `f_notes is not a declared field or context root; did you mean f_note?` with `suggestions: ['f_note']`.

Use `checkSchema(text)` when you only need a validity check (`{ ok: true, schemaId, schemaVersion }` or diagnostics). Use `compile()` to also generate the compiled artifact, dependency graph (`deps`), and declared coverage report (`declaredEvidence`).

## CLI

`@azx-pbc/axiom-compiler` provides the `axiom-cli` binary for checking, compiling, testing, and diffing schemas locally and in CI:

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

> **Note:** Always run `pnpm exec axiom-cli` (or `npx --no-install axiom-cli`) after installing `@azx-pbc/axiom-compiler`. Running bare `npx axiom-cli` without the package installed resolves an unrelated third-party `axiom-cli` package from npm.

The CLI provides `check`, `compile`, `compile-dataset`, `test`, `diff`, and `explain-deps`. Every command that reports schema diagnostics (`check`, `compile`, `test`, `diff`, and `explain-deps`) accepts `--max-diagnostics=N|all` (default 200); `compile-dataset` does not. Exit codes are `0` on success, `1` on validation, compile, test, or publish-readiness failure, and `2` on a usage error, an unreadable file, bytes that are not valid UTF-8, an input read over its declared byte limit (`CSV_BOUNDS`, `DATASET_BOUNDS`, or `INPUT_BOUNDS`), or a file that cannot be written.

## Public surface

This package exposes one public entry point (`.`) and the `axiom-cli` binary. It also exports `@azx-pbc/axiom-compiler/testing` for internal repository tests; that subpath has no stability guarantee.

| Purpose                | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compile and check      | `compile`, `compileYaml`, `compileDocument`, `documentFormatOf`, `compileInspected`, `inspectSchemaDocument`, `inspectYamlDocument`, `checkSchema`, `closedShapeErrors`, `isEmptyDraftFields`, `compileExpr`, `parseExpr`, `printExpr`, `canonicalLocale`, `isLocaleTag`, `LOCALE_TAG_PATTERN`, `parseDocumentPath`, `compileOverlay`                                                                                                                                            |
| JSON Schema projection | `projectJsonSchema`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Publish evidence       | `verifyPublishReadiness`, `publishReport`, `classifyArtifactDiff`                                                                                                                                                                                                                                                                                                                                                                                                                |
| Datasets               | `compileDataset`, `compileDatasetInstallation`, `diffDatasets`, `narrowCsvDatasetDeclaration`                                                                                                                                                                                                                                                                                                                                                                                    |
| Scenario suites        | `parseScenarioSuite`, `runScenarioSuite`, `captureScenario`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Scenario matrices      | `parseScenarioCsv`, `exportScenarioCsv`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Reference tables       | `CONTROLS_BY_PRIMITIVE`, `OPTION_BOUND_CONTROLS`, `controlsFor`, `requiresControl`, `LAYOUT_KINDS`, `LAYOUT_MEMBERS`, `LAYOUT_TONES`                                                                                                                                                                                                                                                                                                                                             |
| Locale completeness    | `missingTranslations`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Layout structure       | `layoutShapeErrors`, `layoutShapeContext`, `readLayout`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Types: compile result  | `CompileResult`, `CompileSuccess`, `CompileFailure`, `CompileOptions`, `CompileCapabilities`, `Inspection`, `InspectionScope`, `Tier`, `DeclaredEvidence`, `PublishReadiness`, `PublishGap`, `PublishGapKind`, `DocumentFormat`, `IngestedDocument`, `OverlaySource`, `CompileOverlayOptions`, `OverlayCompileResult`, `OverlayCompileSuccess`                                                                                                                                   |
| Types: publish         | `PublishVerification`, `PublishVerificationOptions`, `PublishReport`, `PublishEnvironment`, `CommittedEnvironment`, `RuleCoverage`, `ObservedOnly`, `EmbeddedVector`, `VectorVerdict`, `BranchRefusal`, `DeclaredGap`, `DeclaredGapKind`, `ArtifactDiff`                                                                                                                                                                                                                         |
| Types: diagnostics     | `SchemaCheck`, `SchemaDiagnostic`, `SchemaDiagnosticCode`, `CapabilityReason`, `LayoutShapeReason`, `TranslationGap`, `LayoutShapeContext`, `ExprDiagnostic`, `ExprDiagnosticCode`                                                                                                                                                                                                                                                                                               |
| Types: expressions     | `CompileExprResult`, `ParseExprResult`, `PrintResult`, `PrintRefusal`, `DocumentPathParse`                                                                                                                                                                                                                                                                                                                                                                                       |
| Types: datasets        | `DatasetSource`, `CsvDatasetDeclaration`, `CompiledDataset`, `CompiledDatasetDeclaration`, `DatasetCompileResult`, `DatasetDiagnostic`, `DatasetDiagnosticCode`, `DatasetInstallationResult`, `DatasetDiff`, `DatasetDiffResult`, `DeclarationNarrowing`                                                                                                                                                                                                                         |
| Types: scenario suites | `ScenarioSuiteDocument`, `ScenarioSuiteParse`, `Scenario`, `ScenarioAssertion`, `ScenarioEnvironment`, `DeclaredEnvironment`, `ScenarioSuiteReport`, `ScenarioResult`, `ResolvedAssertion`, `AssertionTarget`, `AssertionCredit`, `CoverageSubject`, `CreditRefusal`, `UnassertedObservation`, `ScenarioDiagnostic`, `ScenarioDiagnosticCode`, `RowFact`, `ScenarioSuiteOptions`, `CaptureOptions`, `CaptureResult`, `CaptureTarget`, `CapturedObservation`, `ScenarioCsvExport` |
| Types: layout          | `RawLayoutNode`, `RawLayoutReadout`                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Revision analysis also exports `revisionRequirements` and `mergeRevisionMigrations`, along with the `RevisionMigration` and `RevisionRequirements` types next to `ArtifactDiff`.

`CONTROLS_BY_PRIMITIVE` lists the valid control hints for each primitive. `LAYOUT_KINDS` lists the 10 supported layout node types, `LAYOUT_MEMBERS` lists every allowed layout property, and `LAYOUT_TONES` lists the supported callout tones.

## Layout validation and staged inspection

`readLayout` extracts the raw layout tree from a validated schema, and `layoutShapeErrors` validates it. It checks nesting rules, valid `visibleWhen` placement on sections and steps, unique interactive fields, `colSpan` bounds, wizard placement, and gate/section-anchor references. Errors come back as `LAYOUT_STRUCTURE` diagnostics at `$.layout...` paths with typed `LayoutShapeReason` codes, so authoring UIs can react programmatically without parsing error text.

`closedShapeErrors(document)` runs metaschema validation by itself, and `missingTranslations(document)` checks `(locales, messages)` completeness. `parseDocumentPath(path)` parses a diagnostic path like `$.rules[0].expr` back into structured segments (`$`, `.name`, `[n]`, `["name"]`) and fails with the exact offset if the path is malformed.

For editors that inspect layout before compiling, call `inspectSchemaDocument(source)` (or `inspectYamlDocument(source)` for YAML) to run ingestion and schema checks once, then pass the frozen, sealed result to `compileInspected(inspection)` to finish compilation without parsing the document a second time. When inspection fails, it returns both the compile diagnostics and the raw metaschema errors.

Both take an optional scope. `'artifact'`, the default, stops at every closed-shape reason, because the semantic passes cannot read a tree the metaschema refused. `'draft'` is the authoring store's reading: its opening state declares no field, so the document-level `fields` `minItems` reason (`isEmptyDraftFields`) is reported and the walk continues, and a started draft is refused for what it says rather than for being unfinished. Any other shape reason still stops both.

A `'draft'` refusal also carries the tree the walk read, as `tree`: present whenever ingestion succeeded, absent when the text could not be ingested, and absent from the `'artifact'` reading, whose refusal is the compile's own. It is not acceptance: `ok` and the sealed marker still decide that, and returning a refusal to `compileInspected` still produces that refusal. The tree exists so a caller that admits a refused draft as the draft it is narrows the exact tree this walk inspected instead of parsing the text again.

`CompileOptions` accepts `target` (`'server'` by default, or `'client'`, which replaces every server-tier rule with a `DEFERRED` stub), `datasets` (compiled declarations for tables referenced by the schema), `allowRegex`, `producerVersion`, and `capabilities`.

`capabilities` (`CompileCapabilities`) restricts what a document may declare: `primitives` (admitted for fields, array items and context roots; omitted admits all), `controls` (admitted control hints; omitted admits all), `allowOptionSources` (default `true`), and `allowDatasets` (default `true`). An empty `primitives` or `controls` list admits none. The policy is validated against `PRIMITIVES` and `CONTROLS`: an unknown name returns `SCHEMA_INVALID` at `$`, and a declaration outside the policy returns `CAPABILITY_REFUSED` with `capabilityReason` (`primitive`, `control`, `option_source`, or `dataset`) at the declaration path before expression, message and layout compilation. Every compile entry point applies the same policy.

## JSON Schema projection

`projectJsonSchema(compiled)` emits a deterministic JSON Schema Draft 2020-12 document describing the structural wire shape **plus static authoring constraints** for a complete, non-withheld submission:

- **Wire shapes and cleared values**: every field property and scalar/attachment array item admits `null` (the cleared wire value) via `anyOf: [schema, { type: 'null' }]`, while record-array rows remain non-null objects whose properties admit `null`. Integer wire sites default `minimum`/`maximum` to `Number.MIN_SAFE_INTEGER` and `Number.MAX_SAFE_INTEGER` unless a tighter bound is declared. Value-identity scalar/attachment arrays omit `uniqueItems` because Axiom's wire contract admits repeated `null` cleared entries (`media_ref.tags` retains `uniqueItems: true` on its non-null string elements).
- **Static authoring constraints**: includes unconditional `required` fields (excluding conditionally visible fields, plus natural row keys), closed-option `enum` lists, decimal `maxScale` patterns, and static bounds (`minLength`/`maxLength`, integer-only `minimum`/`maximum`, `minItems`/`maxItems`, `minBytes`/`maxBytes`).
- **Not a permissive export validator**: the runtime wire reader and `tryExportSubmission` admit partial/draft exports, unanswered fields, fields withheld or omitted by access controls, redaction, `writableOnly`, an undetermined sole `compute`, or visibility rules, and rule-violating drafts. Those runtime-valid exports can fail the projected static authoring constraints.
- **Runtime-only exclusions**: dynamic rules (`requiredWhen`, `visibleWhen`, cross-field validations, host/field `optionSource`), non-integer value bounds (`minimum`/`maximum` on `decimal`, `money`, `quantity`, `date`, `time`, and `instant`), `media_ref.accept` filters, `signature_ref.covers` target checks, calendar date validity when Draft 2020-12 `format` assertion is disabled (the projected `date` pattern validates `YYYY-MM-DD` syntax only), non-null value-identity duplicate checks, and intra-value invariants Draft 2020-12 does not express (timeslot endpoint ordering and coordinate range bounds) remain runtime evaluator concerns.

## Schema overlays and revision diffs

`compileOverlay(base, overlays, options?)` merges a base schema with an ordered array of `{ overlayId, source }` JSON overlays and compiles the result in one pass (`[EVOL-4.1.1]`). Overlays apply in order (`base`, `overlays[0]`, `overlays[1]`, and so on), so later layers can reference declarations added by earlier ones.

Overlays compose additively and fail explicitly on conflicts:

- New fields append cleanly. Existing fields merge property by property: core domain settings (`primitive`, `currency`, `scale`, `items`, `rowKey`, `optionSource`, `covers`) must match, option lists can only add codes, and bounds can only tighten.
- Rule ids and table ids cannot be redeclared.
- Messages, context roots, and datasets merge by key and fail on conflicting values.
- Layout nodes append in order.
- `schemaId` must match the base, and each overlay's `schemaVersion` is recorded in the composition metadata.
- `removeFields` and `renameFields` fail for any field declared in an earlier layer to protect retained signatures (`[EVOL-4.1.2]`, `[EVOL-3.1.2]`). To hide an existing field in an overlay, add a `visible` rule instead.

When at least one overlay is applied, the compiled artifact includes `composition: { baseVersion, overlays }`, which the runtime copies into `EvaluationReport.composition` so `behaviorHash` and `reportHash` reflect the exact active layers (`[EVOL-4.1.4]`). Passing an empty overlay array returns the base artifact untouched.

`classifyArtifactDiff(published, draft, behaviours?)` compares two compiled artifacts by `ruleId` and `fieldId` and sets `behaviorChanged` from `artifactBehaviour`. Presentation changes (`layout`, message text, and `testCases`) do not count as behavior changes. Nested fields are tracked by `fieldId` so moving a field across layout containers does not break continuity (`EVOL-2.1.1`). If you pass precomputed `behaviours`, they must match the two artifacts or the call throws.

`revisionRequirements(before, after, transforms?)` reports what data migrations a version upgrade needs. Passing a hop-local transform map clears `requires-upcaster` and `requires-mapping` items for covered fields, while identity, context, and measurement reviews remain listed.

## Scenario suites and CSV matrices

A scenario suite (`spec/metaschema/scenarios.v1.json`) defines whole-form test cases: input values, evaluation environment, and expected assertions. `parseScenarioSuite(text)` validates the document structure before running any rules and returns `{ ok: true, suite }` or `{ ok: false, diagnostics }`.

`runScenarioSuite(compiled, suite, options?)` executes a parsed suite against a compiled artifact. Each scenario runs one `evaluateForm` pass and checks assertions against the resulting report, access state, and projection. Failed scenarios run an additional `explain()` trace for debugging. The suite report binds every assertion to the artifact's behavior hash and resolved dataset versions. If a suite references undeclared rules, fields, gate items, or tables, it fails upfront with `status: 'invalid'`.

Coverage credit (`coverageEligible`) requires a passing assertion executed on the rule itself (such as an explicit rule or gate-item assertion, a computed value, or an unambiguous field/row effect). Passing checks that cannot prove branch coverage (such as unasserted firings, `ENGINE_ERROR`, overridden `defaultCompute` values, fields hidden by access overlays, item rules over empty arrays, or deferred server rules) report why they earned no credit.

`captureScenario(compiled, input, env, { scenarioId, description?, targets })` builds a single-scenario suite directly from a live evaluation of `(compiled, input, env)`. Any target that holds but cannot earn branch credit is still recorded and listed in `observedOnly` with its `CreditRefusal` reason.

### CSV scenario matrices

`parseScenarioCsv(text, compiled)` imports test cases from a flat CSV file using the compiled schema to type-check every cell. Supported columns are `caseId`, `tier`, `recordDate`, `value.<fieldId>`, `context.<rootPath>`, `expect.rule.<ruleId>`, `expect.gate.<ruleId>.<itemId>`, `expect.computed.<fieldId>`, and `expect.hidden.<fieldId>`. Unknown, duplicate, or case-insensitively duplicate headers and mismatched row widths fail validation.

CSV cells use strict typing without coercion:

- Empty `value.` or `context.` cells mean the field is omitted; empty `expect.` cells omit that assertion; empty `caseId`, `tier`, or `recordDate` cells fail.
- Literal `null` maps to JSON `null`.
- String values must be quoted JSON strings (so `""`, `"null"`, and `"001"` stay distinct).
- Booleans are `true` or `false`.
- Integers, decimals, dates, and instants use canonical syntax (`1.50`, `01`, `-0`, `1e3`, and `+1` are rejected).
- Expectations use `outcome:PASS|FAIL|UNKNOWN|DEFERRED`, `screen:SCREEN_PASS|SCREEN_FAIL|SCREEN_REFER`, or `value:<typed cell>`. `expect.hidden.<fieldId>` takes `true` or `false`. Per-row item values require a JSON suite.

Scenario CSV matrices enforce hard bounds (`CSV_BOUNDS`): 8 MiB UTF-8 input, 1,000 data rows, 256 columns, and 64 KiB per decoded cell. Complex types that do not fit a flat grid (nested records, arrays, `money`, `media_ref`, `signature_ref`, `timeslot`, redactions, capabilities, access overlays, and row-key assertions) fail with a diagnostic pointing you to JSON scenario suites.

Supporting dataset compilation (`compileDataset`, `compileDatasetInstallation`, and `axiom-cli`) enforces unified bounds across both CSV (`CSV_BOUNDS`) and JSON (`DATASET_BOUNDS`) documents: 16 MiB UTF-8 input, 50,000 data rows (or `set` `values` entries), 256 logical columns (including reserved `rowId` and `outcome` columns), and 64 KiB UTF-8 per scalar string cell. The runtime reads the same four numbers from the frozen `DATASET_LIMITS` contract on `@azx-pbc/axiom-runtime/lookup`, keeping its JSON text reader on the same numeric contract as the compiler's JSON front-end.

`exportScenarioCsv(suite, compiled)` writes the deterministic inverse with CRLF line endings, fixed column order, and a leading `'` to neutralize spreadsheet formulas on raw cells. `parseScenarioCsv` strips that prefix on raw numeric cells so values like `-5` round-trip cleanly, while quoted JSON strings like `"=1+1"` stay intact. Suites containing features a CSV cannot represent fail with `{ ok: false, diagnostics }`.

## Diagnostics, printing, and publish readiness

`compile()`, `parseExpr()`, and `compileExpr()` return `{ ok: false, diagnostics }` for invalid input instead of throwing. Each `SchemaDiagnostic` includes `code`, `path` (such as `$.rules[0].expr`, with `$` for the root), and `detail`, plus optional fields like `keyword`, `schemaPath`, `instancePath`, `offset`, `suggestions`, `expected`, `messageKey`, `locale`, and `capabilityReason`.

`printExpr()` formats an Expr v1 AST back into canonical source text and re-parses it to verify structural round-trip fidelity. If canonical output exceeds the 4,000-token budget, it retries with shorter faithful literals (like `1.5` instead of `decimal "1.5"`). If a tree has no valid source representation, it returns `{ ok: false, reason, detail }` with a `PrintRefusal` code:

- `root_comprehension`: A comprehension appears outside an aggregate call. Wrap it inside the aggregate.
- `singleton_connective`: An `and`, `or`, or `??` node has fewer than two operands. Supply both operands or unwrap the single operand.
- `unsupported_literal_domain`: A `media_ref`, `signature_ref`, `timeslot`, `record`, or `array` literal has no source syntax. Read these from fields.
- `reserved_path_segment`: A path segment collides with a reserved keyword. Rename the field.
- `printed_budget_exceeded`: No round-trippable form fits the 4,000-token limit. Split the logic into intermediate rules.
- `self_check_failed`: The tree exceeds AST/nesting limits, contains invalid domain values (such as a non-canonical decimal or impossible date), or has a malformed node shape. Check `detail` for the exact cause.

**Schema diagnostic codes**: `JSON_INGEST_ERROR`, `YAML_INGEST_ERROR`, `SCHEMA_INVALID`, `DUPLICATE_IDENTIFIER`, `DUPLICATE_WRITER`, `CYCLE_DETECTED`, `INVALID_ROW_KEY`, `INVALID_CONTROL`, `INVALID_RULE_SCOPE`, `SIGNATURE_COVERAGE`, `INVALID_TEST_VALUE`, `UNRESOLVED_MESSAGE_KEY`, `MESSAGE_LOCALE`, `DATASET_DECLARATION_MISSING`, `MESSAGE_COMPILE_ERROR`, `MESSAGE_BINDING`, `UNKNOWN_OPTION`, `PRIMARY_SELECTION`, `LAYOUT_STRUCTURE`, `OVERLAY_REFUSED`, `CAPABILITY_REFUSED`, plus the expression diagnostic codes below.

`PRIMARY_SELECTION` fires at `$.primaryGateId` or `$.primaryScreenId` when a schema declares gates or screens without setting a valid primary id.

**Expression diagnostic codes**: `EXPR_PARSE_ERROR`, `TYPE_MISMATCH`, `UNKNOWN_IDENTIFIER`, `MONEY_ARITHMETIC`, `PATTERN_UNSUPPORTED`, `COST_BUDGET_EXCEEDED`, `TABLE_NOT_DECLARED`, `INVALID_CONSTANT_EXPRESSION`, `RULE_REFERENCE`.

**Compiler limits**: At most 4,000 source tokens, 4,000 AST nodes, and 32 nesting levels per expression. Plural branches are validated against the bundled CLDR category lists for all 225 supported locales.

### Publish readiness (`verifyPublishReadiness`)

Under `spec/semantics/rules-v1.md` (`RULES-3.1.2`), a schema is ready to publish only when every rule has executed test evidence covering each reachable branch. Constant rules (`not false`, `true and true`, or constant computed rules) require only their reachable branch. Because `compile()` does not execute rules, it returns `declaredEvidence` (gaps in embedded `testCases`) without a `ready` flag.

`verifyPublishReadiness(compiled, { suites?, datasets?, environment? })` executes embedded `testCases` and all supplied `ScenarioSuiteDocument` files under the baseline environment (overridden per case where specified) and computes `ready`, `gaps`, `coverage`, `observedOnly`, `behaviorHash`, `environment`, `environmentHash`, `evidenceHash`, `datasetHashes`, and full execution transcripts (`vectors` and `suites`). Failures produce typed `PublishGap` entries (including `stale_dataset`, `client_artifact`, and `conflicting_environment`).

`publishReport` returns the canonical storable summary without verbose transcripts. It commits the normalized `environment` and per-case effective environments into `evidenceHash`. Compilation, scenario readers, suite runners, and publish verification default to `DEFAULT_EVIDENCE_TIER` (`'server'`), while local runtime evaluation defaults to `DEFAULT_EVALUATION_TIER` (`'client'`). Because a stored publish report is an unauthenticated JSON file, always re-run `verifyPublishReadiness` in your release pipeline against the artifact you deploy.

### CLI details for `test` and `diff`

`axiom-cli test <schema.json|schema.yaml>` compiles the schema for the server tier and runs its embedded test cases along with any repeatable `--suite <file>` (`.json` or `.csv`), `--dataset`, and `--declaration` arguments. By default (`--coverage=require`), any coverage gap exits `1`; pass `--coverage=report` to print gaps and exit `0` as long as all executed assertions and dataset bindings pass. Pass `--out <file>` to write the canonical JSON publish report, or `--out -` to write JSON to stdout and human output to stderr (with terminal control characters escaped for safety).

`axiom-cli diff` compares two versions of a schema or a dataset table statically without executing rules, enforcing a uniform 16 MiB input ceiling (`INPUT_BOUNDS`, exit `2`) per document across files and standard input (`-`). For schemas, it labels its summary as **declared evidence** and **declared vectors** and prints required data migrations (`requires-...` lines and `unpairable rows`) using `revisionRequirements`.

## Environment

The library entry runs cleanly in browsers and build tools with zero filesystem, clock, or `Intl` access. Node built-ins are used only in `axiom-cli`, which requires Node `>=24`. Plural validation uses the same bundled CLDR registry as `@azx-pbc/axiom-runtime`.

Runtime dependencies: `@azx-pbc/axiom-runtime`, `@cfworker/json-schema` (MIT), `@messageformat/parser` (MIT), `yaml` (ISC), `papaparse` (MIT), and `leven` (MIT).

## Links

- [Root README](https://github.com/AZX-PBC-OSS/axiom/blob/main/README.md)
- [Model semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/model-v1.md), [expression semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/expr-v1.md), [dataset semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/datasets-v1.md)
- [Expression guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/guide.md), [cookbook](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/cookbook.md), [diagnostics catalogue](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/diagnostics.md)
- [Node example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/engine-node): compile, evaluate, and hash a corpus record
