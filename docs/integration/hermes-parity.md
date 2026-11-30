# Proving your own document on the device engine

Axiom targets Hermes V1 (the JavaScript engine bundled with React Native 0.88.1), which differs
from the Node V8 runtime used by `pnpm test`. Running the Hermes corpus bundle on Node (with and
without ICU locale data) confirms that the bundle is self-contained and host-independent, while
actually running it on Hermes requires compiling and executing the C++ engine built from React
Native's pinned tag.

This guide explains how to run your own document's embedded `testCases` on Hermes and interpret the
results. The commands match the `hermes-v1-parity` job in
[`ci.yml`](../../.github/workflows/ci.yml), passing your document with `--from`.

## 1. How the parity check works

`tools/build-hermes-corpus.ts` accepts one or more `--from <document-or-directory>` flags and an
`--out <bundle.js>` path:

1. Compiles each document with `target: 'client'`.
2. Runs its embedded `testCases` on Node using the compiler runner (failing the build if any case
   fails).
3. Bundles the compiled client artifacts, passing cases, and their expected `reportHash` values
   into a single self-contained IIFE JavaScript file alongside the repository's built-in golden
   corpus.
4. `tools/hermes-ci.sh` compiles that bundle to Hermes bytecode with the pinned Hermes engine, runs
   it, and asserts that stdout is byte-identical to Node's stdout.

Your documents are added on top of the repository's golden corpus, expression examples, and schema
patterns; nothing from the built-in suite is removed.

## 2. Running the commands

Run these commands from the repository root after building the workspace packages:

```sh
pnpm install --frozen-lockfile
pnpm typecheck

pnpm exec tsx tools/build-hermes-corpus.ts --from path/to/your-form.json --out dist/adopter-corpus.js
node dist/adopter-corpus.js
tools/hermes-ci.sh dist/adopter-corpus.js
```

The bundle builder prints a summary showing the repository corpus counts followed by your adopted
cases:

```text
dist/adopter-corpus.js: <bytes> bytes, <n> golden vectors, ..., 2 adopted cases from 1 document
```

### `--from` and `--out` behavior

- `--from` can be repeated. Duplicate references to the same document are compiled once.
- Passing a file compiles that document. Passing a directory compiles every `.json`, `.yaml`, and
  `.yml` file directly inside it in code-point order. The scan is non-recursive so subdirectories
  containing compiled artifacts or datasets are skipped.
- `--out` must point to a `.js` file inside the repository. It defaults to `dist/hermes-corpus.js`;
  choose a separate filename so you do not overwrite the repository's default bundle.

### Linux requirement and Hermes caching

`tools/hermes-ci.sh` builds Hermes from source using the Ubuntu toolchain and exits with an error on
non-Linux systems. Run it on a Linux machine, container, or CI runner (such as `ubuntu-latest`).

The script reads the pinned `hermes-compiler` version directly from
`examples/mobile-rn-expo/node_modules/react-native/package.json` (currently `hermes-v260318099.0.5`),
builds that exact tag, and caches the compiled engine under `~/.hermes-build` (override with
`HERMES_CACHE_DIR`). On a cold run, it installs build prerequisites via `apt-get`. Once `cmake`,
`ninja`, `clang`, and `python3` are installed, set `HERMES_SKIP_DEPS=1` to skip `apt-get` (missing
tools fail immediately with a clear error).

## 3. What runs on the device

Only client-tier test cases are included in the bundle, because client artifacts replace server-tier
rules with deferred stubs containing no expressions.

- Cases targeting rules with `evaluateOn: 'client'` are bundled together with their record values,
  environment, and build-time `reportHash`.
- Cases targeting server-tier rules are omitted. If a document has no client-tier cases, the build
  fails with:

  ```text
  adopted document <label> declares no test case a client artifact carries; a server-tier rule's cases do not travel to the device
  ```

- Any case declaring `tier: "server"` fails immediately because the bundle executes a client
  artifact:

  ```text
  adopted document <label> rule `<ruleId>` case <n> declares tier "server", but the bundle runs a client artifact on the device; a case the device cannot decide belongs on the server artifact
  ```

- Cases that omit `tier` default to `client`.

Rule expectations (`PASS`, `FAIL`, `true`, `false`) are checked at build time on Node. On the device
engine, the bundle performs a stronger check: it re-evaluates each case and verifies that the
canonical report bytes hash to the exact `reportHash` recorded during the build.

## 4. Client rules that read pinned datasets

A `datasetRef` specifies a table ID and version, not its schema or rows. When compiling client-tier
rules that query a pinned table, the compiler requires the compiled dataset declaration (from
`compileDataset`, passed via `options.datasets` or `--dataset` on `axiom-cli`). Without it,
compilation fails:

```text
DATASET_DECLARATION_MISSING $.rules[11].expr: this expression reads table `t_slot_capacity`, which the document's `datasets` member pins but no compiled declaration describes; pass that declaration with `--dataset <file>` on `check`, `compile` or `test`, or `options.datasets` to `compile()`
```

`tools/build-hermes-corpus.ts` currently accepts only `--from` and `--out` and does not accept
dataset declarations, so documents with client-tier dataset lookups fail at build time without
writing a bundle.

Two supported workflows today:

- **Move the dataset lookup to the server tier.** The client artifact replaces the rule with a
  deferred stub and omits the table pin, letting all other client-tier test cases run on Hermes.
- **Test dataset-reading rules on Node with `axiom-cli`:**
  `pnpm exec axiom-cli test path/to/your-form.json --dataset path/to/table.set.json`. This runs the
  same embedded cases on Node (note that this does not exercise the Hermes engine).

## 5. Source documents only (no prebuilt artifacts)

`--from` compiles authored source documents and does not accept prebuilt client artifacts. Passing a
compiled client artifact fails schema validation because `target` is a compile option, not an
authored document property:

```text
adopted document <label> did not compile for the device:
  SCHEMA_INVALID $.target: unevaluatedProperties: Property "target" does not match unevaluated properties schema.
```

Passing a server artifact also does not skip compilation: although its AST parses as a valid
document, the builder recompiles it with `target: 'client'` from scratch, generating fresh pins and
hashes. Because the output bundle is unsigned JavaScript, matching hashes prove runtime parity
between Node and Hermes for that bundle (not provenance of who generated the file).

## 6. Interpreting failures

Failures fall into three categories:

1. **Build-time test failure:** A case failed its declared expectation on Node before bundling. The
   builder prints the rule ID, case ID, and actual result, and writes no bundle. Fix the document or
   test case and re-run.
2. **Runtime `reportHash` mismatch:** Hermes re-evaluated a case and produced different canonical
   report bytes than Node produced during bundling:

   ```text
   hermes corpus: path/to/your-form.json: case `c_ranked` on `r_ranking_within_favourites` reports 4f6d7b41ac0c480d4d0a3929a689e18469d2d3bc54287de6c012353c2131daed, not the golden 0000000000000000000000000000000000000000000000000000000000000000
   ```

   Because the artifact and expected hash travel in the same bundle, a mismatch on an unmodified
   bundle running under Hermes indicates a real JS engine divergence. Report it as a portability bug
   instead of retrying.
3. **Stdout diff with matching hashes:** `tools/hermes-ci.sh` diffs the entire stdout output between
   Node and Hermes. Differences in line endings, formatting, or labels fail the check and appear
   directly in the diff.

A passing run proves that Node and Hermes produced byte-identical stdout and matching canonical
report hashes for every bundled case.

## 7. Node sanity check vs. Hermes verification

Running `node dist/adopter-corpus.js` verifies that the bundle is self-contained and internally
consistent on Node (also tested in `test/offline/adopter-document.test.ts`), but it does not prove
compatibility with Hermes's bytecode compiler, numeric/string primitives, or ECMA-402 surface.

`tools/hermes-ci.sh` provides the device-engine proof by compiling to Hermes bytecode and executing
on React Native's exact Hermes tag (built with `Intl` enabled). Before running the corpus, the
script probes Hermes with a small snippet expecting `object undefined function function` to confirm
the build configuration (`Intl` enabled, without `Intl.PluralRules`). Axiom's runtime does not rely
on host `Intl.PluralRules` (it uses bundled CLDR plural data), and the probe confirms the CI engine
matches the device build.

## 8. Running in CI

In `.github/workflows/ci.yml`, the `hermes-v1-parity` job runs on `ubuntu-latest` after
`static-checks` and `checks (Node 26)` pass. It caches `~/.hermes-build` keyed by the React Native
Hermes tag, builds the corpus and client replay bundles, and runs `tools/hermes-ci.sh` on both.

To mirror this in your own CI pipeline: install dependencies, run `pnpm typecheck`, build your
bundle with `tools/build-hermes-corpus.ts`, restore `~/.hermes-build` keyed by the pinned Hermes
tag, and run `tools/hermes-ci.sh`.
