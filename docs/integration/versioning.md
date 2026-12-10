# Versioning and compatibility

Axiom tracks five independent version numbers plus two integrity stamps (`expectedSha256` and
`producerVersion`) to identify what an artifact means and how it was produced. This guide explains
what each version controls, what changes at each release level, and what to archive for multi-year
audits.

**Rule of thumb:** Package semver versions the libraries, `exprVersion` versions the expression
language, `schemaVersion` versions your form document, each overlay's `schemaVersion` versions that
overlay layer, and `tableVersion` versions lookup datasets. Pin all of them independently.

## 1. Version and integrity reference

| Identifier      | Location                                                                      | Owner            | Purpose                                                                                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package semver  | `packages/*/package.json`, git tag                                            | `release-please` | Library code across all eight `@azx-pbc/axiom*` packages, published in lockstep at one version.                                                                                                                                           |
| `exprVersion`   | Compiled artifact and every `CompiledExpression`                              | Axiom            | Expression language semantics (`1` today; `2` is reserved for breaking semantic changes under `EXPR-1.1.4`).                                                                                                                              |
| `schemaVersion` | Authored document and compiled artifact                                       | Schema author    | Author's revision of fields, validations, and computed logic (`EVOL-1.1.1`).                                                                                                                                                              |
| Overlay edition | Overlay document's `schemaVersion` and artifact's `composition`               | Overlay author   | Revision of a layered configuration overlay. Artifacts and reports list applied overlays in order (`EVOL-4.1.4`).                                                                                                                         |
| `tableVersion`  | Dataset document and artifact's `datasets[]` pin                              | Dataset author   | Revision of a lookup table. Pins also include the table's canonical SHA-256 digest (`DATA-1.1.2`, `DATA-4.1.6`).                                                                                                                          |
| Artifact digest | Host-stored SHA-256 verified by `verifyArtifactHash` / `admitOfflineArtifact` | Publisher        | Exact canonical bytes admitted by a device. `behaviorHash` and `reportHash` apply the same principle to reports (`CANON-3.x`).                                                                                                            |
| Producer stamp  | Compiled artifact's `producerVersion`                                         | Compiler         | Axiom release version that compiled the artifact. Set automatically by `compile()` and `axiom-cli compile` (opt out via `producerVersion: null` or `--producer-version none`). Older runtimes reject artifacts stamped by newer releases. |

Compiled artifacts also include `behaviorHash` (covering behavior-affecting members), and reports
include `reportHash`. Both are generated digests, not author-supplied inputs.

### Closed artifacts and `producerVersion`

Artifacts use a closed schema: both the compiler metaschema and runtime receipt validation
(`readArtifact`) reject unknown root properties so an older runtime cannot silently ignore new
features added in a later release.

`compile()` and `axiom-cli compile` stamp `producerVersion` with `AXIOM_VERSION` by default so an
older runtime fails immediately with a clear version mismatch error before executing any rules. If
you need release-independent bytes for behavior-only diffing (such as committed test fixtures), opt
out explicitly with `compile(document, { producerVersion: null })` or `--producer-version none`.
Because `producerVersion` is optional, runtimes admit artifacts without a stamp.

## 2. Change rules by version level

### Package semver

While pre-`1.0.0`, `release-please` runs with `bump-patch-for-minor-pre-major: true`:

- **Patch (pre-1.0):** Bug fixes and additive features (new APIs, built-ins, or diagnostics that do
  not alter existing evaluation results).
- **Minor (pre-1.0):** Breaking changes to exported APIs or language semantics (for example,
  introducing `exprVersion: 2`).
- **Major (pre-1.0):** Reserved for an explicit `1.0.0` release decision.

After `1.0.0`, standard semver applies. All eight packages always release at a single lockstep
version enforced by `release-please`'s `extra-files` configuration and `tools/release-preflight.ts`.
Always upgrade all Axiom packages together.

### `exprVersion`

`exprVersion` increments only when a previously valid expression on previously valid input would
evaluate to a different result (`EXPR-1.1.4`). Within v1, only additive changes are permitted (new
built-ins, diagnostics, or warnings). Built-ins can be deprecated (compiler warns, runtime still
evaluates, docs mark them deprecated) and are never removed from v1.

### `schemaVersion`

Increment `schemaVersion` whenever published field definitions, validation rules, or computed
behavior change (`EVOL-1.1.1`). Pure layout or message-copy edits may publish without bumping
`schemaVersion`. The builder's publish diff enforces this rule automatically; if you call
`compile()` directly on hand-edited documents, enforce version increments in your own CI pipeline.

### `tableVersion`

Increment `tableVersion` whenever table keys, outputs, or outcomes change (`DATA-1.1.2`). Artifacts
pin `(tableId, tableVersion, sha256)`. Holding modified bytes under an existing version fails
admission (`DATA-4.1.2`, `DATA-4.1.6`), and evaluating without a pinned version returns `UNKNOWN`
with `STALE_DATA` (`EXPR-15.1.5`).

### Overlay editions

Layered configurations combine one base document with an ordered list of overlays (`EVOL-4.1.1`).
Each overlay has its own `schemaVersion`, while the base document supplies the artifact's
top-level `schemaVersion`. Compiled artifacts with overlays record:

```text
composition: { baseVersion, overlays: [{ overlayId, schemaVersion }] }
```

The runtime copies `composition` into every evaluation report, where `reportHash` covers it so
replays verify both the outcome and the exact overlay stack. Artifacts compiled without overlays
omit `composition` to preserve existing hashes.

`compileOverlay()` is strictly additive: overlays can add fields, rules, messages, options, layout
nodes, context roots, and datasets, and cannot remove or rename fields published by earlier layers
(`EVOL-4.1.2`, `EVOL-3.1.2`), narrow field domains incompatibly, or widen safety bounds.

### Specification clause IDs

Clause identifiers (`EXPR-…`, `ACCESS-…`, `EVOL-…`, `DATA-…`, `CANON-…`) are permanent and never
reused for different semantics. `spec/__tests__` verifies uniqueness and cross-reference integrity.

## 3. The v1 answer lock

Each test vector in `spec/corpus/**/vector.json` stores an `expectedReport`. To prevent accidental
semantic drift from being masked by regenerating vectors, `spec/release/expr-v1-answers.json` stores
a separate, frozen snapshot of every shipped v1 answer keyed by `vectorId`:

- `pnpm expr-lock:check` (run during release preflight and escrow checks) fails if any sealed answer
  changes or disappears, while allowing newly added vectors.
- `pnpm expr-lock:seal` appends new vectors and **never overwrites existing answers**. There is
  no override flag; changing an existing v1 answer requires introducing `exprVersion: 2`.

Storing full report snapshots instead of hashes lets preflight run on an unbuilt checkout and shows
exact diffs when an answer moves.

### Pre-release rebaselines

Adjustments made before the first published release were recorded in the lock file's `rebaselines`
array with before/after hashes and rationales. From the first release onward, the v1 lock is
strictly append-only.

## 4. What your application should pin and archive

Pin exact Axiom package versions (avoid semver ranges) in services that evaluate stored artifacts.
For multi-year auditability, archive four items per decision:

1. **Compiled artifact bytes and canonical SHA-256** (`expectedSha256` passed to
   `admitOfflineArtifact`).
2. **Dataset bytes** for every pinned `(tableId, tableVersion)` along with its pinned `sha256`.
3. **Evaluation report**, which contains `schemaVersion`, `exprVersion`, `behaviorHash`,
   `reportHash`, and (for layered builds) `composition`.
4. **Axiom package version** used to compile and evaluate the decision (since `exprVersion: 1`
   identifies the language semantics, not the runtime patch release).

When upgrading Axiom packages, do not overwrite archived artifacts. Compile new revisions under an
incremented `schemaVersion` and retain earlier artifacts (`EVOL-1.1.3`).

## 5. Multi-version retention

`EXPR-1.1.4` requires keeping a v1 evaluator as long as any v1 artifact remains in retention.
`spec/release/expr-retention.json` tracks supported expression versions, evaluator paths, receipts,
and verification suites:

- `test/retention/expr-version-retention.test.ts` verifies that sealed v1 artifacts still evaluate
  and that unsupported v2 artifacts fail cleanly with the supported version listed.
- `spec/release/retained/v1/` holds a frozen v1 artifact (with declarations, computed fields,
  decision-table lookups, array rows, and gates) alongside its expected canonical report bytes,
  checked by `test/retention/retained-artifact.test.ts`.

When `exprVersion: 2` ships, the runtime will dispatch on `exprVersion` while keeping the v1
evaluator intact.

## 6. Automated compatibility gates

| Guarantee                                                                       | Source of truth                                                                                    | Automated gate                                |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Single lockstep package version matching `AXIOM_VERSION`                        | `.release-please-manifest.json`, all eight `package.json` files, `packages/runtime/src/version.ts` | `tools/release-preflight.ts`                  |
| Release has a `CHANGELOG.md` entry                                              | `CHANGELOG.md`                                                                                     | `tools/release-preflight.ts`                  |
| Published grammar matches parser implementation                                 | `spec/grammar/expr-v1.ebnf`                                                                        | `test/dsl/grammar-lock.test.ts`               |
| Every v1 built-in is registered and matches `EXPR_OPERATORS`                    | `spec/release/expr-retention.json`                                                                 | `test/retention/builtin-surface.test.ts`      |
| Every built-in has sealed corpus coverage and executable doc examples           | `spec/corpus/manifest.json`, `spec/release/expr-v1-answers.json`                                   | `test/retention/builtin-coverage.test.ts`     |
| `evaluate()` dispatches by `exprVersion` without routing v1 to newer arms       | `packages/runtime/src/eval/evaluate.ts`                                                            | `test/retention/version-dispatch.test.ts`     |
| Retained v1 reports, seals, and dataset pins remain readable and byte-identical | `spec/release/retained/v1/`                                                                        | `test/retention/stored-data-survival.test.ts` |
| Sealed v1 corpus answers never change                                           | `spec/release/expr-v1-answers.json`                                                                | `pnpm expr-lock:check`                        |

The frozen grammar in `spec/grammar/expr-v1.ebnf` mirrors the parser's structural productions and
checks every built-in's arity against the type checker. `spec/release/expr-retention.json` records
all `current`, `deprecated`, and `removed` v1 built-in names and verifies them against
`EXPR_OPERATORS`.

## See also

- [Expression language semantics](../../spec/semantics/expr-v1.md): expression language contract and
  `EXPR-1.1.4`.
- [Evolution semantics](../../spec/semantics/evolution-v1.md): `schemaVersion`, upcasters, and
  deprecation.
- [Dataset semantics](../../spec/semantics/datasets-v1.md): `tableVersion` and digest pins.
- [Release process](../release.md): release PRs, tags, and preflight checks.
- [Offline artifacts and seven-year records](./offline-artifacts.md): offline admission and
  long-term archiving.
