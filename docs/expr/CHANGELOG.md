# Axiom Expr Changelog

This changelog tracks changes to the Axiom Expr language specification. Every compiled schema artifact includes an `exprVersion` field identifying the language version it targets.

## Versioning policy

- **`exprVersion` is a language version.** `1` is the current version.
- **Additive changes stay within the same version:** new built-in functions, new diagnostic codes, documentation updates, and new test examples. Because new names cannot appear in previously compiled artifacts, additive changes preserve existing evaluation results.
- **Behavior-changing updates require a new version.** Tightening bounds, changing rounding rules, altering undetermined propagation, or changing an existing built-in's semantics requires `exprVersion: 2`.
- **Previous evaluators remain available.** Evaluators for older versions stay in the runtime throughout the artifact retention window so historical records replay identically.
- **Deprecations are announced one minor release ahead.** Deprecated built-ins continue working under their language version and display a deprecation notice in the reference documentation.
- **Specification first.** Language changes are documented in `spec/semantics/expr-v1.md` with a normative clause ID before implementation and corpus vectors land.

## Unreleased (pre-1.0.0 refinements, `exprVersion: 1`)

- **Familiar syntax shorthands:** The parser accepts common operator shorthands that lower directly to existing AST nodes without changing evaluation semantics: `<>` -> `!=`, `=` -> `==`, chained comparisons (`1 < x < 5` -> `1 < x and x < 5`), `&&`/`||`/`!` -> `and`/`or`/`not`, `AND`/`OR`/`NOT` -> `and`/`or`/`not`, and common string/list methods (`s.trim()`, `s.startsWith("a")`, `s.length`) -> equivalent built-in calls. `print()` emits canonical syntax that round-trips to the same AST.
- **Division and modulo operators:** `/` is now a canonical operator dividing numbers to 34 significant digits (half-even), dividing matching money values into a decimal ratio, and scaling measured values by plain numbers (half-up at declared scale). `money * money` and `number / money` fail at compile time. Literal division by zero raises `INVALID_CONSTANT_EXPRESSION`; runtime division by zero raises `ENGINE_ERROR`. `%` and `//` follow Python floor semantics (`-7 // 2 == -4`, `-7 % 2 == 1`, satisfying `a == (a // b) * b + a % b`). `div_int`, `mod_int`, and `div_round` were removed; use `//`, `%`, and `round(a / b, places)`. `round` and `pow` dropped mode/scale parameters in favor of `round_up`, `round_down`, `round_even`, and `pow(x, y)`.
- **Comments removed from expressions:** Because compiled artifacts store only ASTs, inline comments (`#` and `/* ... */`) now raise `EXPR_PARSE_ERROR`. Document rules in `descriptionKey`, message catalogs, or YAML comments.
- **Lookup provenance on undecided matches:** Lookup resolutions that match rows before reaching an undetermined verdict now record the matched rows in `lookupProvenance` (`DATA-4.1.1`, `DATA-4.1.3`). Expression results and `UNKNOWN`/`DEFERRED` propagation are unchanged.
- **Typed literals and explicit literal domains:** Compiled `literal` AST nodes include an explicit `domain` (`EXPR-5.1.11`), and the source grammar adds typed literals (`decimal "1.5"`, `date "..."`, `instant "..."`, and `money { "minor": ..., "currency": ..., "scale": ... }`) (`EXPR-2.1.4`).
- **Comprehension binders:** Compiled comprehension `binder` nodes store only `name` (`EXPR-6.1.8`). The unused optional `index` property was removed because `$i` provides the loop index directly.
- **Four-valued lattice for `all` and `any`:** `all` and `any` now combine element outcomes using the four-valued lattice (`EXPR-8.1.2`, `EXPR-8.1.3`), matching `and`/`or`, preserving De Morgan's laws, and short-circuiting on deciding elements (`EXPR-9.1.1`). The value-aggregate rule (`EXPR-10.2.3`) applies to `sum`, `count_where`, `count_distinct`, `min`, and `max`.
- **Unified blocking classification:** `report.status` and `no_blocking(kind)` share one blocking rule: `FAIL` on `visible`, `required`, or `enabled` rules indicates a branch outcome and does not block (`RULES-1.1.5`, `RULES-1.1.9`, `EXPR-15.1.7`). The `workflow.request-info` corpus vector hash updated from `1ef1f67f...` to `f4dfc2ca...`. Gate `UNDETERMINED` diagnostics inherit the gate's effective severity (`RULES-2.1.2`).
- **`null` propagation:** `null` operands propagate as `UNKNOWN` through arithmetic, comparisons, value aggregates, and value built-ins instead of raising `ENGINE_ERROR` (`EXPR-5.1.12`, `EXPR-10.2.3`). Equality retains explicit `null` handling (`EXPR-6.1.3`).
- **New built-in functions:** Added `trim` (`EXPR-7.2.2`), `empty` (`EXPR-7.2.3`), `is_email` (`EXPR-7.2.4`), `is_phone` (`EXPR-7.2.5`), `is_url` (`EXPR-7.2.6`), `to_decimal` (`EXPR-7.2.7`), `to_string` (`EXPR-7.2.8`), `parse_integer` (`EXPR-7.2.9`), `parse_decimal` (`EXPR-7.2.10`), `money_currency` (`EXPR-7.2.11`), `money_scale` (`EXPR-7.2.12`), and `sum` over money lists (`EXPR-7.2.13`).
- **`is_unique` and list equality:** `is_unique` supports both `is_unique(xs)` and `is_unique(xs, key)` (`EXPR-10.2.5`) with deterministic precedence (`UNKNOWN > DEFERRED > false > true`). `in`, `contains`, and `is_unique` apply consistent value equality across computed lists and list literals (`EXPR-10.1.1`, `EXPR-10.2.5`).
- **`decide_keys` and `in_set` as-of dates:** Added `decide_keys(table, keys, asOf?)` (`EXPR-15.1.3`) for composite-key decision table queries, and added optional `asOf` support to `in_set` (`EXPR-15.1.1`).
- **Structured field members and built-in context roots:** Added typed member access on `money`, `media_ref`, and `signature_ref` fields (`EXPR-6.1.13`). `context.record_date` and `context.schema_version` are built-in context roots (`CTX-1.2.1`).
- **Full lookup provenance and strict version pinning:** `lookupProvenance` logs every hit, miss, set check, and failure with table version, digest, and canonical key (`DATA-4.1.1`). Dataset lookups require exact `tableVersion` matches (`DATA-4.1.4`).
- **Multi-field visibility, `onHide`, and item-scope validation:** `visible` and `enabled` rules accept `fieldIds` (`RULES-1.1.4`, `RULES-2.1.4`). Added `onHide` (`preserve` or `exclude`) included in `behaviorHash` (`RULES-2.1.10`, `RULES-5.1.2`, `CANON-6.1.5`). Exporting a signature while excluding a covered field emits `SIGNATURE_COVER_EXCLUDED`. Item-scoped `visible`, `gate`, and `screen` rules fail at compile time with `INVALID_RULE_SCOPE` (`RULES-1.1.10`).
- **Mandatory signature coverage and unified digest:** `signature_capture` requires an explicit `covers` list included in `behaviorHash` (`CANON-4.1.1`, `IDENT-4.1.1`, `CANON-3.1.2`). `digest(coveredTargets, schemaVersion)` and `signature_ref.dataHash` share the exact same binding format (`CANON-4.1.1`, `EXPR-15.1.6`), verified against retained schema versions by `verifySignature()` (`CANON-4.1.3`, `EVOL-2.1.9`). Mismatched coverage lists fail at compile time with `SIGNATURE_COVERAGE`.
- **Cleaner compute report entries:** Removed redundant `undetermined`/`deferred` flags from `compute` and `defaultCompute` rule results in `report.v1.json` (`RULES-2.1.7`, `RULES-2.1.9`).
- **Complete gate override input hashing:** `gateInputHash` binds values, submission projection, context, withheld targets, `recordDate`, and all lookup commitments (`RULES-4.1.1`, `RULES-4.1.3`). `toEvaluationEnv` validates `recordDate` at the JSON boundary.

Because no `1.0.0` artifact has been published yet, these pre-release refinements remain under `exprVersion: 1`. Once `1.0.0` ships, behavior-changing updates require `exprVersion: 2` (`EXPR-1.1.4`).

### Documentation additions

- Added executable `axiom-schema` code blocks checked by `pnpm docs:check` and committed to `spec/corpus/expr/doc-examples.json`.
- Added generated `docs/llms.txt` built from the metaschema, control matrix, built-in registry, and diagnostic catalog, checked byte-for-byte against a 40 KiB ceiling.
- Added `spec/metaschema/authoring.llm.json` generated by `pnpm metaschema:gen` and checked by `pnpm metaschema:check`.
- Expanded guides and cookbooks with report reading, locales, computed values, multi-gate/screen workflows, dataset lookups, and `?? 0` pitfalls.
- Generated a categorized built-in reference index covering all supported built-ins, combining registry-generated pages with hand-authored pages for language-level built-ins.
- Linked every diagnostic in `docs/expr/diagnostics.md` to its defining clause in §18 of `spec/semantics/expr-v1.md` and added `ROW_IDENTITY` to `EXPR-18.1.1`.
- Added `from-spreadsheets.md` translating common spreadsheet formulas into Expr v1 rules.

## 1.0.0 (current)

Normative baseline for Axiom Expr v1: `spec/semantics/expr-v1.md`, metaschemas in `spec/metaschema/`, ADR [`0001-axiom-expr-not-cel.md`](../adr/0001-axiom-expr-not-cel.md), and the Expr reference documentation.

Language surface:

- **Values:** `string`, `boolean`, `integer`, `decimal`, `money`, `date`, `instant`, `media_ref`, `signature_ref`, `record`, `array`, plus undetermined sentinels `UNKNOWN` and `DEFERRED`.
- **Logic and comparisons:** `and`, `or`, `not`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`.
- **Arithmetic:** `+` (numbers and strings), `-`, `*`, `/` (true division), `//` (floor division), `%` (floor remainder), and `**`/`^` (`pow(a, b)`).
- **Conditionals and coalescing:** lazy `if`, `??` (replaces only `null` or omitted values).
- **Presence:** `present`, `absent`, `is_relevant`.
- **Lists and aggregates:** list literals, named binders, `$it`/`$i`/`$prev`/`$next`, `all`, `any`, `contains`, `len`, `is_unique`, `sum`, `count_where`, `count_distinct`, `min`, `max`.
- **Numeric functions:** `round`, `round_up`, `round_down`, `round_even`, `floor`, `ceil`, `pow`.
- **Money:** `money_minor`, `money_from_minor`, `money_currency`, `money_scale`, `+`/`-` for matching currencies and scales, scaling by unitless numbers or quantities, `money / money` decimal ratios, `money "5000.00" "AUD"` literals, and `to_string(money)`.
- **Dates and instants:** `add_days`, `add_months`, `days_between`, `months_between`, `minutes_between`.
- **Strings:** `starts_with`, `ends_with`, `lower`, `upper`, `ascii_match` (bounded ASCII regex subset).
- **Tables and integrity:** `in_set`, `lookup`, `decide_keys`, `digest`, `has_cap`.
- **Gates:** `rule_ok`, `no_blocking`.

All components are implemented in `@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-runtime`: lexer, parser, static checker, four-valued logic lattice, comprehensions, exact decimal/money math, civil-date/instant arithmetic, datasets, gate queries, compiled ICU MessageFormat 1 rendering, and the stateless `evaluate()`, `evaluateGate()`, `evaluateExpr()`, and `explain()` entry points.

Executable examples use `expr:`/`expect:` blocks for single expressions and `axiom-schema` blocks for full document evaluation, both verified by `pnpm docs:check`.
