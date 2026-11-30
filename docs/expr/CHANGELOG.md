# Axiom Expr — changelog

This changelog covers the expression language, not the packages that implement it. Every compiled
artifact carries the `exprVersion` it was compiled for, and that number is what a consumer checks.

## Versioning policy

- **`exprVersion` is a language version.** `1` is the current version.
- **Within a version, only additive changes are allowed**: new built-ins, new diagnostic codes, new
  documentation and new examples. Adding a built-in does not change the result of any existing
  expression, because a name that did not exist could not appear in a compiled artifact.
- **Any change that alters an existing result is a new version.** Tightening a bound, changing a
  rounding default, changing how an undetermined value propagates, or reusing a name for different
  semantics all require `exprVersion: 2`.
- **Old versions stay.** An evaluator for a previous version is retained while artifacts compiled for
  it remain inside the retention window, so a pinned case replays byte-identically.
- **Deprecations are announced one minor release ahead.** A deprecated built-in still resolves under
  its version; it is marked as deprecated in the generated reference with the version in which the
  replacement arrived.
- **The specification is the source of truth.** A change lands in `spec/semantics/expr-v1.md` first,
  with its clause identifier, and then in the implementation and the corpus.

## Unreleased — compiled-form clarification, still `exprVersion: 1`

- The source grammar accepts a set of familiar spellings, each of which is parse-time sugar for a
  node the language already has, so no result changes and no node kind is added: `<>` is `!=`, `=`
  is `==`, `1 < x < 5` is `1 < x and x < 5`, `&&`/`||`/`!`
  are `and`/`or`/`not`, `AND`/`OR`/`NOT` are the connectives at the operator's width, and a closed
  method map (`s.trim()`, `s.startsWith("a")`, `s.length`) is the equivalent call with the
  receiver as its first operand. `print()` emits the canonical form for every one, and re-parsing
  that text yields the same tree.
- `/` is a canonical operator. Two numeric operands divide at the language's 34 significant digits
  with half-even rounding; two money operands of one currency and scale answer the decimal ratio;
  a measured value divided by a unit-less number keeps its unit and rounds half-up at its declared
  scale. `money * money` and `number / money` are refused because the result names no unit. A
  literal zero divisor is `INVALID_CONSTANT_EXPRESSION`; a zero in the record is `ENGINE_ERROR`.
- `%` and `//` are operators, not aliases for `mod_int`/`div_int`, and they follow Python's floor
  pair: `-7 // 2` is `-4` and `-7 % 2` is `1`, with `a == (a // b) * b + a % b` for every integer
  pair. `div_int` and `mod_int` are removed; a document naming one is `UNKNOWN_IDENTIFIER` with
  `a // b` or `a % b` as the repair. `div_round` is removed too: a type carries its own scale, so
  an explicit rounding is `round(a / b, places)`. `round` and `pow` lose their mode and scale
  arguments; `round_up`, `round_down`, `round_even` and `pow(x, y)` carry the behaviour in the
  name.
- Comments are removed from the expression language. An expression is stored as an AST, which
  carries no comment, so a note would disappear at the first structural rewrite. `#` and
  `/* ... */` are now `EXPR_PARSE_ERROR`, and the refusal names `descriptionKey`, the message
  catalogue and the YAML authoring file as the places a note survives. `#` had been introduced
  only as the replacement marker for `//`; with comments gone it is not needed. The language has
  not shipped, so no retained source carries the old spelling.

- A lookup resolution that matched a row but could not decide its verdict now states the rows that
  matched, so the report records the match it observed instead of a query that matched nothing
  (`DATA-4.1.1`, `DATA-4.1.3`). No expression changes result: `UNKNOWN` and `DEFERRED` still
  propagate as before, and the provenance members are report data rather than language values.
- A compiled `literal` node now declares its `domain` (`EXPR-5.1.11`), and the source language gains
  the typed literal forms `decimal "1.5"`, `date "..."`, `instant "..."` and
  `money { "minor": ..., "currency": ..., "scale": ... }` (`EXPR-2.1.4`). Both changes remove an
  ambiguity rather than change a result: the text `"1.5"` and the decimal `1.5` were already two
  values under `EXPR-5.1.10`, and no expression could denote a date, instant or money literal before.
- The compiled artifact format is therefore stricter about a slot that previously carried no
  information. No artifact has been published at this version, so no retained artifact needs an
  upcaster; once 1.0.0 ships, a format change like this one would need a version of its own.
- A compiled comprehension `binder` carries its declared `name` and nothing else (`EXPR-6.1.8`). The
  optional `index` member is removed: the source grammar declares no index syntax, so no expression
  could state one and no compiled binder ever recorded one, and `$i` reads the element's position in
  the loop rather than a name the binder carries. As with the `literal` `domain` above, this removes
  a slot that carried no information, and no artifact published at this version needs an upcaster.
- `all`/`any` fold their element outcomes with the four-outcome lattice of `EXPR-8.1.2`/`EXPR-8.1.3`
  instead of the value-aggregate rule in `EXPR-10.2.3`, which is now scoped to `sum`,
  `count_where`, `count_distinct`, `min` and `max`. This makes `all`/`any` obey De Morgan and agrees with the `and`/`or` connectives.
  The fold stops at the element that decides it, as `and`/`or` do (`EXPR-9.1.1`): an element that
  raises `ENGINE_ERROR` after the fold is decided is never reached, while the same raising element
  first makes the aggregate `UNKNOWN`. That changes a result for a comprehension whose predicate
  can raise, and it is part of version 1 for the reason the next entry states.
- `report.status` and `no_blocking(kind)` now fold one classification: a `visible`, `required` or
  `enabled` `FAIL` states a branch and blocks nothing (`RULES-1.1.5`), and `no_blocking` classifies
  each result rather than asking whether a folded aggregate is `PASS`. This changes a v1 result. The
  previous text of `EXPR-15.1.7` said `no_blocking(kind)` "returns `true` only when every rule of that
  kind whose effective severity is `block` is `PASS`; a `block` rule that is `UNKNOWN`, `DEFERRED` or
  `FAIL` makes it `false`", and the signature table row read "`false` unless each `block`-severity rule
  passes"; the clause now says an `UNKNOWN`, `DEFERRED` or blocking `FAIL` makes it `false` while a
  branch `FAIL` leaves it `true` (`RULES-1.1.5`, `RULES-1.1.9`). The same ruling makes the `visible`
  `FAIL` stop folding into `report.status`, and its one corpus vector,
  `workflow.request-info`, moves from `1ef1f67f…` to `f4dfc2ca…`; no other vector's hash moved. A
  gate's own `UNDETERMINED` cause now carries the gate's effective severity, so a `warn` or `info`
  gate reports it without folding and `report.status` agrees with `no_blocking("gate")` about it
  (`RULES-2.1.2`). Both are result-changing, so `EXPR-1.1.4` would make them `exprVersion: 2`; they
  are part of version 1 on the same standing as the `all`/`any` correction above — no `1.0.0` artifact
  has shipped, so no retained artifact replays differently.
- A `null` operand now lifts to `UNKNOWN` through arithmetic, ordering, the value aggregates and every
  built-in that transforms or tests a value, instead of raising `ENGINE_ERROR` or answering a decided
  value (`EXPR-5.1.12`, `EXPR-10.2.3`). A blank reading previously raised a spurious `ENGINE_ERROR`
  diagnostic on the rule; `not (f_reading + 1 > 5)` now stays `UNKNOWN` with no diagnostic, so a
  negated safety check can neither pass nor fault on a reading nobody made. Equality keeps its
  defined `null` behaviour (`EXPR-6.1.3`).
- New built-ins: `trim` (`EXPR-7.2.2`), `empty` (`EXPR-7.2.3`), `is_email` (`EXPR-7.2.4`), `is_phone`
  (`EXPR-7.2.5`), `is_url` (`EXPR-7.2.6`), `to_decimal` (`EXPR-7.2.7`), `to_string` (`EXPR-7.2.8`),
  `parse_integer` (`EXPR-7.2.9`), `parse_decimal` (`EXPR-7.2.10`), `money_currency` (`EXPR-7.2.11`),
  `money_scale` (`EXPR-7.2.12`), and `sum` over a money list (`EXPR-7.2.13`). A name that did not
  exist before cannot appear in an artifact, so the additions change no existing expression's result.
- `is_unique` takes one argument or two: `is_unique(xs)` covers the elements themselves and
  `is_unique(xs, key)` one member of each (`EXPR-10.2.5`). Its outcome is a fold over the whole list
  with `UNKNOWN > DEFERRED > false > true` precedence, so it no longer depends on where a duplicate
  sits relative to an element the device cannot read. `in`, `contains` and `is_unique`'s key apply
  the equality rule to a list an expression computed exactly as to a list literal (`EXPR-10.1.1`,
  `EXPR-10.2.5`), so `1 in if(c, [decimal "1"], [])` is `true`.
- New built-in `decide_keys(table, keys, asOf?)` (`EXPR-15.1.3`): a decision table probed with the key
  vector named directly, one value per key column, because the language has no record literal with
  which to build a `decide` input record. `in_set` gains the optional `asOf` of the other table
  built-ins (`EXPR-15.1.1`): an explicit date overrides the host's record date for that call, and a
  `behavior`-bound set ignores both.
- A `money`, `media_ref` or `signature_ref` value's members are readable (`EXPR-6.1.13`):
  `f_fee.currency`, `f_photo.geo.lat` and `f_sig.schemaVersion` type-check against the member's own
  domain, and an undeclared member is `UNKNOWN_IDENTIFIER`. `context.record_date` and
  `context.schema_version` are readable without declaration (`CTX-1.2.1`); a schema that declares
  either is refused.
- `lookupProvenance` widens from a hit log to the record of every resolution (`DATA-4.1.1`): a hit, a
  miss and a set test each state the table version, its digest, the canonical key and whether the
  query matched, and a table that could not resolve records `{ tableId, reason }`. A `datasetRef`
  states the `tableVersion` it was compiled against, and resolution refuses a store serving any
  other one — older or newer — rather than falling back to what the store holds (`DATA-4.1.4`).
- One `visible` or `enabled` rule may decide several fields: `fieldIds` names them, duplicate-free,
  emitted in code-point order, and a rule naming a container decides everything that container
  declares (`RULES-1.1.4`, `RULES-2.1.4`). `onHide` is `preserve` or `exclude`, declared once at the
  document root or overridden per field, and it joins `behaviorHash` (`RULES-2.1.10`, `RULES-5.1.2`),
  so the submission projection can drop a hidden value while a live draft keeps it (`CANON-6.1.5`).
  Exporting a `signature_ref` while withholding one of its covered targets is the new
  `SIGNATURE_COVER_EXCLUDED` (`CANON-6.1.5`), an additive diagnostic code. An artifact that authored
  `onHide` hashes differently than it did before this entry; that invalidates a recorded gate
  override rather than reviving one, and no `1.0.0` artifact has shipped. An `item`-scoped `visible`
  rule is refused at compile with `INVALID_RULE_SCOPE` (`RULES-1.1.10`): this version answers
  visibility per declaration, so a per-row hiding verdict had no consumer — and under
  `onHide: "exclude"` a value the author withheld from a row would still have been exported. The same
  check now enforces the clause's existing prohibition on `item`-scoped `gate` and `screen` rules,
  which until now failed only at evaluation time.
- A `signature_capture` field declares the targets its signature binds, as an ordered `covers` list of
  `fieldId`s (`CANON-4.1.1`, `IDENT-4.1.1`). The list is mandatory: a capture that declares none is
  refused by the closed metaschema, because a signature is only as strong as the coverage it declares.
  The `digest(...)` that verifies the signature must bind
  the same list in the same order, and the compiler refuses a document where they differ with the new
  `SIGNATURE_COVERAGE` schema diagnostic; a target the document does not declare, the signature field
  itself and an empty list are refused too. Coverage joins `behaviorHash` (`CANON-3.1.2`,
  `RULES-5.1.2`): two artifacts that sign different values are two behaviours. An artifact that
  authored `covers` hashes differently than it did before this entry, which invalidates a recorded
  gate override rather than reviving one, and no `1.0.0` artifact has shipped.
- `digest(coveredTargets, schemaVersion)` and `signature_ref.dataHash` are now one value
  (`CANON-4.1.1`, `EXPR-15.1.6`): the field carries the binding digest `digest(...)` returns instead of
  the inner values-only hash. The canonical object's member name is unchanged, so an existing
  `digest(...)` result stays byte-identical. The sanctioned verifier
  `digest([...], context.schema_version) == f_signature.dataHash` therefore passes on a valid signature
  and fails on an edited value, a changed target list or another schema version, and
  `verifySignature()` recomputes the same bytes for a record evaluated at the version its signature
  records. Verification also fails closed on a stored coverage that is not exactly the declared
  `covers` list, and on a signature whose recorded version the catalogue of retained published
  versions does not hold (`CANON-4.1.3`). A signature recorded at an earlier version the catalogue
  _does_ hold verifies against that version's declarations, which the rule cannot re-derive: a rule
  reads the values the current artifact evaluates, so the two answer different questions about a
  record whose signature predates it (`EVOL-2.1.9`). No artifact has been published at this version,
  so no stored signature needs re-signing.
- A `compute` or `defaultCompute` rule's report result no longer carries `undetermined`/`deferred`
  flags: `kind` and `status` already state the fact, so a consumer derives it instead of reading a
  duplicate that could disagree (`RULES-2.1.7`, `RULES-2.1.9`). `report.v1.json` no longer admits
  them.
- A recorded gate override's `inputHash` now binds everything the gate judged (`RULES-4.1.1`): the
  value tree, the submission projection, the context, the sorted withheld targets, the host record
  date and every resolved table commitment — hits and misses alike, including a set-membership test.
  Changing any of them invalidates the approval (`RULES-4.1.3`), so an override recorded against one
  state can no longer be replayed against another. `gateInputHash` therefore takes the compiled
  artifact, the input, the environment and the report, because the projection it binds is the one
  that evaluation resolved. A document whose signature would travel without a value it binds now
  reaches the caller as its own `SIGNATURE_COVER_EXCLUDED` refusal instead of being reported as a
  record the engine could not read. `recordDate` is admitted and canonically validated at the JSON
  request boundary (`toEvaluationEnv`), so a host supplies it through the same door as every other
  environment member.

This entry records changes made before `1.0.0` was published. `EXPR-1.1.4` governs changes to a
published version; no `1.0.0` artifact has shipped, so the result-changing `all`/`any` correction is
part of the version's definition rather than a `v2` change. Once `1.0.0` ships, the same change would
require `exprVersion: 2`.

### Documentation in this release

Every one of these is a documentation addition: no expression result and no artifact byte changes,
so `exprVersion` stays `1`.

- The pages carry a second executable fence, opened with `axiom-schema`, that states a whole document
  — the schema, the record, the environment and the report members the example claims — instead of
  one expression. `pnpm docs:check` compiles and evaluates every block and compares what it produced
  with what the block declares, so a pattern that needs `visible`, `onHide`, a gate, a screen, a
  computed value, a dataset or a layout is now checked rather than illustrated. The corpus commits
  each block to `spec/corpus/expr/doc-examples.json` under `schemaVectors`.
- `docs/llms.txt` is generated from the metaschema, the control matrix, the built-in registry and the
  diagnostic catalogue: the smallest document that compiles (itself an executed `axiom-schema`
  block), the identifier grammar, the contracts and controls the vocabulary admits, the call
  operators and built-in signatures, the problem codes, the publish contract and the compile loop.
  It is drift-checked byte for byte and bounded by one declared size ceiling.
- `spec/metaschema/authoring.llm.json` is the authored-only projection of the published schema: the
  same contract with string-only expression and message entries and every definition only the
  compiled form reached pruned away. It is generated by `pnpm metaschema:gen` and compared byte for
  byte by `pnpm metaschema:check`.
- The guide gains "Reading a report", "Locales and catalogues" and "Computed values"; the cookbook
  gains schema-vector patterns for hiding a field, several gates and a screen, the scale, slot,
  ranking and layout declarations, tables with as-of resolution and `$it` member reads, and the
  `?? 0` anti-pattern beside its correction.
- The reference index is generated from the closed built-in set and groups every built-in by
  category. Every built-in in the closed set now has a reference page — pure value built-ins
  generated from the runtime registry, and language-level built-ins (`all`, `any`, `present`,
  `absent`, `is_relevant`, `count_where`, `count_distinct`, `is_unique`, `min`, `max`, `map`,
  `filter`, `in_set`, `lookup`, `decide_keys`, `digest`, `member`, `keys`, `values`, `has_cap`,
  `rule_ok` and `no_blocking`) documented on authored pages with executable `axiom-schema` examples.
- Every entry in the diagnostics catalogue names the clause that defines it, read from §18 of
  `spec/semantics/expr-v1.md` and checked by `pnpm docs:check`; the catalogue previously printed an
  empty "Defined by" for every code. `EXPR-18.1.1` now lists `ROW_IDENTITY`, and the statement that
  `lookup`'s result shape is "like `decide`" names `decide_keys`, which is the built-in that exists.
- A new page, `from-spreadsheets.md`, translates the five rules a spreadsheet author writes first —
  a conditional required field, a percentage uplift with rounding, an eligibility lookup, a list
  total and a cross-field check — with the diagnostic a wrong reflex produces.

## 1.0.0 — current

The normative definition of Axiom Expr v1: `spec/semantics/expr-v1.md`, the closed metaschemas in
`spec/metaschema/`, the decision record in `docs/adr/0001-axiom-expr-not-cel.md`, and this
documentation set.

Language surface defined at this version:

- Values: `string`, `boolean`, `integer`, `decimal`, `money`, `date`, `instant`, `media_ref`,
  `signature_ref`, `record`, `array`, plus the two undetermined sentinels `UNKNOWN` and `DEFERRED`.
- Connectives and comparison: `and`, `or`, `not`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`.
- Arithmetic: `+` (numbers and strings), `-`, `*`, `/` (true division), `//` (floor division),
  `%` (floor remainder), and `**`/`^` stored as `pow(a, b)`.
- Conditionals and coalescing: lazy `if`, `??` over explicit `null` and absent only.
- Presence: `present`, `absent`, `is_relevant`.
- Lists and aggregates: list literals, named binders, `$it`/`$i`/`$prev`/`$next`, `all`, `any`,
  `contains`, `len`, `is_unique`, `sum`, `count_where`, `count_distinct`, `min`, `max`.
- Numerics: `round`, `round_up`, `round_down`, `round_even`, `floor`, `ceil`, `pow`.
- Money: `money_minor`, `money_from_minor`, `money_currency`, `money_scale`, `+`/`-` over one
  spelling, a unit-less number or a quantity as a multiplier, and `money / money` as a decimal
  ratio; a `money "5000.00" "AUD"` literal and `to_string(money)` read its canonical text.
- Dates and instants: `add_days`, `add_months`, `days_between`, `months_between`, `minutes_between`.
- Strings: `starts_with`, `ends_with`, `lower`, `upper`, `ascii_match` (bounded ASCII subset).
- Tables and evidence: `in_set`, `lookup`, `decide_keys`, `digest`, `has_cap`.
- Gates: `rule_ok`, `no_blocking`.

Implemented so far: the whole evaluator. The lexer, parser and static checker, the 4×4 outcome
lattice, lazy `if`, `??`, the presence built-ins, list comprehensions and every aggregate, the exact
decimal and money helpers, the civil-date and instant arithmetic, `digest`, `has_cap`, the dataset
built-ins, the gate-only `rule_ok`/`no_blocking`, the compiled ICU MF1 renderer, and the stateless
`evaluate()`/`evaluateGate()`/`evaluateExpr()`/`explain()` entry points. The reference covers every
built-in in the closed set: pure value built-ins are generated from the runtime registry, while
context-dependent and language-level built-ins carry authored reference pages verified by executable
`axiom-schema` examples.

Documentation examples in this release use the two-line `expr:`/`expect:` vocabulary when one
expression and one result state the point, and the `axiom-schema` fence when the claim is about a
whole document. Both fences are executed by `pnpm docs:check`; a `text` block is prose about a shape
rather than a claim, and is never extracted.
