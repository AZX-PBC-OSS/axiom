# Versioning and compatibility

Axiom has five independent version numbers, and a host needs all five to know what a stored
artifact means. This page states what each one covers, what a patch, minor and major may change,
and what a host must keep to answer a dispute years later.

The short rule: **package semver versions the code, `exprVersion` versions the language,
`schemaVersion` versions the author's document, an overlay's `schemaVersion` versions that layer,
and `tableVersion` versions the data.** They move for different reasons and a host must pin each
one.

## What each version covers

| Version         | Where it lives                                                          | Owner              | What it means                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------- | ----------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package semver  | `packages/*/package.json`, the tag                                      | release-please     | The code in all eight packages. One version, published as a set.                                                                                                                                                                                                                                                                                                                              |
| `exprVersion`   | The compiled artifact and every `CompiledExpression`                    | this repository    | The expression language's semantics. `1` today; `2` is a semantic change (`EXPR-1.1.4`).                                                                                                                                                                                                                                                                                                      |
| `schemaVersion` | The authored document and the compiled artifact                         | the author         | The author's edition: values, validation and computed behaviour (`EVOL-1.1.1`).                                                                                                                                                                                                                                                                                                               |
| Overlay edition | An overlay document's `schemaVersion`, and the artifact's `composition` | the overlay author | The layer's own edition. The artifact and every report list each applied overlay in order, so a dispute can name the configuration (`EVOL-4.1.4`).                                                                                                                                                                                                                                            |
| `tableVersion`  | A dataset document and the artifact's `datasets[]` pin                  | the dataset author | The table's edition. The pin also carries the table's canonical SHA-256 (`DATA-1.1.2`, `DATA-4.1.6`).                                                                                                                                                                                                                                                                                         |
| Artifact digest | Host-supplied, checked by `verifyArtifactHash` / `admitOfflineArtifact` | the publisher      | The exact canonical bytes a device admits. `behaviorHash` and `reportHash` are the same idea inside a report (`CANON-3.x`).                                                                                                                                                                                                                                                                   |
| Producer stamp  | The compiled artifact's `producerVersion`                               | the compiler       | The Axiom release whose compiler wrote the bytes. `compile()` stamps the release it was built as and `axiom-cli compile` stamps through it; a caller that must keep bytes version-independent passes `producerVersion: null` (`--producer-version none` on the command line). A runtime older than the stamp refuses the artifact by name rather than reading only the members it recognises. |

The compiled artifact also carries `behaviorHash` over its behaviour-relevant members and each
report carries `reportHash`. Those are identities, not inputs an author writes.

The artifact is closed. The compiler's metaschema refuses an unknown root member, and
`readArtifact` / the evaluation receipt refuse one too: a member a later release added to change
a decision must not be silently ignored by an older runtime. The producer stamp is what makes
that refusal specific — a runtime older than the artifact's producer says so, with both versions,
before a rule runs.

The stamp is the compiler's, not the author's: `compile()` writes `AXIOM_VERSION`, the release it
was built as, and `axiom-cli compile` writes the same member through the same door. A caller that
needs bytes which measure behaviour rather than release identity opts out explicitly —
`compile(document, { producerVersion: null })`, or `--producer-version none` on the command line.
The fixture builder uses that opt-out so the committed corpus artifacts stay reproducible across
releases that change no behaviour; those bytes are what every corpus gate compares a fresh
compile against. The member is optional because an artifact that predates the stamp, or one
deliberately built version-independent, carries none — a runtime treats an absent stamp as "older
than me" and admits it.

## What may change at each level

### Package semver

Before `1.0.0`, `release-please` is configured with `bump-patch-for-minor-pre-major: true`: a
feature publishes a **patch**, and a breaking change publishes a **minor**. After `1.0.0` the usual
meaning applies. A release is always all eight packages at one version — the release PR's
`extra-files` and `tools/release-preflight.ts` enforce the lockstep. Upgrade every package together;
a mixed set is refused at release, and an artifact carries the compiler's `producerVersion` so an
older runtime refuses a newer artifact by name rather than reading the members it recognises.

- **Patch (pre-1.0):** fixes, and features that add names or diagnostics without changing an
  existing answer.
- **Minor (pre-1.0):** a breaking change to an exported API or to the language. A release that
  carries `exprVersion: 2` is a breaking change, so it must not be a patch.
- **Major (pre-1.0):** not produced by release-please; the first `1.0.0` is a deliberate decision.

### `exprVersion`

`exprVersion` changes only when a previously valid expression, on previously valid input, would
produce a different result (`EXPR-1.1.4`). Within v1 only additive changes are allowed: a new
built-in, a new diagnostic code, a new warning. A built-in may be **deprecated** — the compiler
warns, the runtime still answers, the docs mark it — but not removed from v1.

### `schemaVersion`

The author advances it on every published change to values, validation or computed behaviour
(`EVOL-1.1.1`). A layout or message-text-only edit may publish without a bump. The authoring
store's publish diff refuses a behaviour change that does not advance the edition; a direct
`compile()` of a hand-edited document does not, so a host that bypasses the builder owns that check.

### `tableVersion`

The table author advances it whenever a key, output or outcome changes (`DATA-1.1.2`). The artifact
pins `tableId`, `tableVersion` and the table document's SHA-256; a host that holds different bytes
under the same version is refused at admission (`DATA-4.1.2`, `DATA-4.1.6`), and a missing pinned
version evaluates to `UNKNOWN` with `STALE_DATA` (`EXPR-15.1.5`).

### Overlay editions

A layered configuration is one base document plus an ordered set of overlays (`EVOL-4.1.1`). Each
overlay is a host-named layer carrying its own `schemaVersion`; the base keeps its own edition as
the artifact's `schemaVersion`. A compiled artifact that applied overlays carries

`composition: { baseVersion, overlays: [{ overlayId, schemaVersion }] }`

with the overlays in application order. The runtime copies that member into every evaluation report
as `composition`, where `reportHash` covers it. Replaying the same artifact, record and environment
therefore reproduces both the answer and the configuration that produced it. An artifact compiled
with no overlays has no `composition` member and keeps the bytes and hashes it had before layered
compilation existed.

`compileOverlay` composes rather than replaces: a later overlay adds fields, rules, messages,
options, layout, context roots and tables to the earlier layers. A field an earlier layer publishes
cannot be removed or renamed by an overlay (`EVOL-4.1.2`, `EVOL-3.1.2`); a refusal names the field,
the overlay and any signature field that covers it. A field domain cannot be narrowed in a way that
would refuse a value recorded earlier, and a safety bound cannot be widened.

### Spec clauses

`EXPR-…`, `ACCESS-…`, `EVOL-…`, `DATA-…` and `CANON-…` identifiers are permanent. A clause may be
added; an identifier is never reused for different semantics. `spec/__tests__` proves every clause
id is unique within its document and every cross-reference resolves.

## The v1 answer lock

`spec/corpus/**/vector.json` carries an `"expectedReport"` member produced by the tooling. If a
future change altered v1 semantics, regenerating the vectors would move the conformance evidence
with the behaviour. `spec/release/expr-v1-answers.json` prevents that: it is a frozen copy of every
answer that shipped in v1, keyed by `"vectorId"`, checked in separately from the corpus.

- `pnpm expr-lock:check` (a release gate) fails when a sealed answer changes or a sealed vector
  disappears. It does **not** fail when a vector is added — additive evidence is permitted.
- `pnpm expr-lock:seal` adds new vectors and **refuses to rewrite an existing answer**. That
  one-way rule is the lock: a semantic change must be `exprVersion: 2`, not a reseal. There is no
  override flag; deleting the lock file to get a green gate is a reviewed decision, not a repair.
- The release preflight runs the same check before the first upload, and `pnpm expr-lock:check`
  runs in the escrow proof.

The shape is a frozen copy rather than a digest because the preflight must run on an unbuilt
checkout; comparing the reports needs no canonicaliser and shows the reviewer the answer that
moved.

### The pre-release corrections

The lock was first sealed in the commit that introduced the corpus fixtures, and it moved several
times before the first release, while nothing had shipped. Twenty moves are recorded in the
seal's `rebaselines` array, each with the old hash, the new hash and the reason. They fall into
three families: a rule the guarded-bounds change rewrote across the corpus, fixtures that gained an
access entry or a rule while the demo was being finished, and the engine-error diagnostics that
gained the value-free cause and the operation that raised it in `params`. The first seal also copied five
`workflow.*` answers that no committed artifact produces (`workflow.*` is a historical key spelling
kept because a vector id is the seal's key, not an engine concept): `workflow.request-assessment` names
`r_landlord_name_required` where its artifact registers `r_f_landlord_name_required`,
the vector now registered as `workflow.site-visit` names `r_assessment_required` where its artifact
registers `r_f_assessment_ref_required`, `workflow.pet-branch` names `r_pet_kinds_required` where its artifact
registers `r_f_pet_kinds_required`, and `workflow.feedback-form` and `workflow.lead-form` carry rule
hashes the committed artifacts do not emit. Those five entries were draft bytes: nothing in the
repository or its history produces them, so the seal never recorded a shipped answer.

Before that release — and only there — the five entries were replaced with the `expectedReport`
each committed vector carries. `test/corpus/vector-parity.test.ts` proves the committed answers are
the ones `evaluate()` reproduces from the committed artifacts, and
`test/release/answer-lock-provenance.test.ts` proves every sealed answer names only rules the
artifact registered for its vector declares; `pnpm expr-lock:check` applies the same rule-id check,
so a seal naming a rule set no artifact has is refused by vector and rule id.

From the first release onward the lock is add-only. `pnpm expr-lock:seal` adds vectors and refuses to
rewrite an existing answer. A change to the meaning of a sealed answer is a new `exprVersion`, never
a rebaseline: the rebaseline door exists for the pre-release window only, and every entry it wrote
carries the two hashes and the reason so a reviewer can see what moved and decide whether it was
right.

## What a host pins and keeps

Pin exact package versions (not ranges) in the application that evaluates stored artifacts, and
keep a copy of each artifact it admitted. For an audit trail, keep:

1. **The artifact bytes** exactly as compiled, plus the **canonical digest** the host admitted
   (`admitOfflineArtifact`'s `expectedSha256`).
2. **The table bytes** at each pinned `(tableId, tableVersion)`, plus the `sha256` the artifact
   pins. A version without its bytes cannot be re-evaluated.
3. **The report** the decision produced: it carries `schemaVersion`, `exprVersion`, `behaviorHash`
   and `reportHash`, which together name the artifact, the language and the answer. A layered
   configuration also appears in `composition`, so the report names the base and every overlay
   edition even after the artifact is archived.
4. **The package versions** that produced and evaluated it. `exprVersion: 1` says the language; it
   does not say which patch of the runtime ran.

An upgrade is safe when the host can still evaluate the old artifact under the old `exprVersion`
and the old tables. Upgrading a package must not rewrite stored artifact bytes; compile a new
`schemaVersion` instead and keep the old one retained (`EVOL-1.1.3`).

## Retention

`EXPR-1.1.4` requires a v1 evaluator while a v1 artifact remains in retention.
`spec/release/expr-retention.json` records the version, the evaluator path, the receipt that
guards it, and the test that proves it. `test/retention/expr-version-retention.test.ts` proves a
sealed v1 artifact still evaluates and that this build refuses a v2 artifact with the supported
version named. `spec/release/retained/v1/` holds the frozen artifact this repository must keep
evaluating: a declaration, a compute, a decision-table lookup, a row array and a gate, with the
canonical report bytes it produced. `test/retention/retained-artifact.test.ts` compares those
bytes; moving them is a compatibility break, not a reason to regenerate the file. When
`exprVersion: 2` lands, the runtime dispatches on `exprVersion`, the v1 evaluator stays in place,
and the ledger gains the v2 entry; no entry is deleted until no host retains an artifact that
states it.

## What is mechanically checked

The policy above is only as strong as the gates behind it. Each guarantee names the file that
holds the fact and the command that fails when it drifts:

| Guarantee                                                                             | Evidence                                                                                | Gate                                          |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------- |
| One package version, and `AXIOM_VERSION` equals it                                    | `.release-please-manifest.json`, the eight manifests, `packages/runtime/src/version.ts` | `test/retention/version-lockstep.test.ts`     |
| The release has a changelog entry                                                     | `CHANGELOG.md`                                                                          | `test/retention/version-lockstep.test.ts`     |
| The published grammar is the parser's grammar                                         | `spec/grammar/expr-v1.ebnf`                                                             | `test/dsl/grammar-lock.test.ts`               |
| Every name v1 answers is registered, and no other name is                             | `spec/release/expr-retention.json`                                                      | `test/retention/builtin-surface.test.ts`      |
| Every built-in has sealed evidence, and its documented examples execute               | `spec/corpus/manifest.json`, `spec/release/expr-v1-answers.json`                        | `test/retention/builtin-coverage.test.ts`     |
| `evaluate` chooses by `exprVersion`, and a v1 artifact is never routed to a later arm | `packages/runtime/src/eval/evaluate.ts`                                                 | `test/retention/version-dispatch.test.ts`     |
| A stored report, its seal and its dataset pin are still readable                      | `spec/release/retained/v1/`                                                             | `test/retention/stored-data-survival.test.ts` |
| A sealed answer may not move                                                          | `spec/release/expr-v1-answers.json`                                                     | `pnpm expr-lock:check`                        |

The frozen grammar is published at `spec/grammar/expr-v1.ebnf`. Its structural productions are
the parser's own rules, and each built-in has one production whose width is compared with the
type checker's arity table; a built-in added without a production fails the suite. The register
in `expr-retention.json` records the whole v1 name surface — `current`, `deprecated` with a
replacement, and `removed` with a replacement — and the suite compares the union with
`EXPR_OPERATORS`, so a name cannot appear or disappear without the register moving.

## See also

- [`spec/semantics/expr-v1.md`](../../spec/semantics/expr-v1.md) — the language and `EXPR-1.1.4`.
- [`spec/semantics/evolution-v1.md`](../../spec/semantics/evolution-v1.md) — `schemaVersion`, upcasters, deprecation.
- [`spec/semantics/datasets-v1.md`](../../spec/semantics/datasets-v1.md) — `tableVersion` and pins.
- [`docs/release.md`](../release.md) — the release PR, tag and preflight.
- [`offline-artifacts.md`](./offline-artifacts.md) — artifact admission and the seven-year record.
