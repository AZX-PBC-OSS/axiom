# Proving your own document on the device engine

Axiom ships to Hermes V1, the engine React Native 0.88.1 builds, and that engine is not the one
`pnpm test` runs on. The suite executes the Hermes corpus bundle on Node — once with the locale
database, once without — and that proves the artifact is self-contained and its bytes do not depend
on the host. It does not prove Hermes, because a C++ engine built from a React Native tag is the
only thing that can.

This page is how a host runs its own document's embedded cases on that engine, and how to read the
result. The repository does exactly this in the `hermes-v1-parity` job of
[`ci.yml`](../../.github/workflows/ci.yml); the commands below are the same ones, with `--from`
naming your document instead of only the committed corpus.

## 1. The seam, in one paragraph

`tools/build-hermes-corpus.ts` accepts `--from <document-or-directory>` (repeatable) and
`--out <bundle.js>`. Each adopted document is compiled with `target: 'client'`, its embedded
`testCases` are executed with the compiler's own runner, a case that does not hold refuses the
build, and the cases that did hold are carried into a single-file IIFE bundle together with the
compiled client artifact and the report hash each case produced. `tools/hermes-ci.sh` then compiles
that bundle to Hermes bytecode with the pinned engine and requires its stdout to be byte-identical
to Node's.

The bundle is additive: it also carries the repository's golden corpus, expression examples and
documented schema patterns. Adopting one document does not trim that proof down; it adds your cases
to it.

## 2. The commands

Run from the repository root. The first two steps are the ordinary build, because the bundle is
assembled from the entry points the packages publish:

```sh
pnpm install --frozen-lockfile
pnpm typecheck

pnpm exec tsx tools/build-hermes-corpus.ts --from path/to/your-form.json --out dist/adopter-corpus.js
node dist/adopter-corpus.js
tools/hermes-ci.sh dist/adopter-corpus.js
```

The build prints what it carried, so the number of adopted cases is visible before the engine runs.
The counts before the comma are the repository's own corpus; the tail is yours:

```text
dist/adopter-corpus.js: <bytes> bytes, <n> golden vectors, ..., 2 adopted cases from 1 document
```

`--from` rules:

- It may be repeated: every source is read, and a document named by two sources is compiled once.
- A source is either one authoring document or a directory. A directory means every `.json`, `.yaml`
  or `.yml` file directly inside it, in code-point order. The walk is not recursive, because the
  directory an adopter uses may also hold compiled artifacts and tables, and a nested walk would
  compile those as documents.
- `--out` must name a `.js` file inside the repository. It defaults to `dist/hermes-corpus.js`;
  name a different file so your proof does not overwrite the repository's committed bundle.

The last command is Linux-only by design. `tools/hermes-ci.sh` builds Hermes from source with the
Ubuntu toolchain and stops with a named refusal on any other system, so run it on a Linux host, a
Linux container or a CI runner — the repository's job uses `ubuntu-latest`. The script reads the
`hermes-compiler` version from the installed React Native manifest
(`examples/mobile-rn-expo/node_modules/react-native/package.json`), builds that exact tag, and
caches it under `~/.hermes-build` (override with the HERMES_CACHE_DIR environment variable). At
this writing the pinned tag is `hermes-v260318099.0.5`; the script reads the manifest rather than
this page, so the engine cannot drift away from the one a device runs.

The first run compiles the engine and installs its build dependencies through `apt-get`. If those
dependencies are already installed, set `HERMES_SKIP_DEPS=1` to skip the install — but not before:
the script refuses a missing `cmake`, `ninja`, `clang` or `python3` by name rather than letting
CMake fail pages later.

## 3. What travels to the device

Only client-tier cases, because only client-tier rules exist on the device.

A client artifact replaces every server-tier rule with a deferred stub: the authored expression is
not in the artifact, so there is nothing on the device to evaluate. The seam follows that fact
rather than working around it:

- A case on a rule whose `evaluateOn` is `client` travels. Its record, its environment and the
  report hash the build computed for it are carried in the bundle.
- A case on a server-tier rule does not travel. A document whose only cases are server-tier is
  refused with:

  ```text
  adopted document <label> declares no test case a client artifact carries; a server-tier rule's cases do not travel to the device
  ```

- A case that explicitly declares `tier: "server"` is refused before that, because the bundle runs
  a client artifact:

  ```text
  adopted document <label> rule `<ruleId>` case <n> declares tier "server", but the bundle runs a client artifact on the device; a case the device cannot decide belongs on the server artifact
  ```

- A case that omits `tier` is read as the device's, `client`.

The expectation a case states (`PASS`, `FAIL`, `true`, `false`) is judged at build time and is not
carried. What the device checks is stronger than a restated expectation: it re-evaluates the same
record in the same environment and requires the report's canonical bytes to hash to the value the
build recorded. That is why a held case is evidence about the engine, not a printout of a value
somebody wrote down.

## 4. A client rule that reads a pinned table

A `datasetRef` names a table and the version it is pinned to; it does not carry the table's kind,
columns or rows. The compiler therefore needs the table's compiled declaration at compile time,
for every table a client-tier rule reads — the output of `compileDataset`, passed as
`options.datasets` when calling the compiler library, or `--dataset` on `axiom-cli compile`,
`check` and `test`. Without it the compile refuses rather than checking the expression against no
schema:

```text
DATASET_DECLARATION_MISSING $.rules[11].expr: this expression reads table `t_slot_capacity`, which the document's `datasets` member pins but no compiled declaration describes; pass that declaration with `--dataset <file>` on `check`, `compile` or `test`, or `options.datasets` to `compile()`
```

This seam does not carry a compiled dataset declaration: `--from` and `--out` are its only options,
and the tools-level build function takes no dataset list. A document whose client rule reads a
pinned table is therefore refused at that step, by name, and no bundle is written. That is
deliberate — bundling the run without the declaration would answer from no data and print a pass.

Two honest ways forward today:

- Keep the lookup on the server tier. The client artifact then carries a deferred stub, the table is
  not pinned on the device (a client artifact pins only tables its client rules read), and the
  document's other client cases travel normally. The decision is made where the table lives.
- Prove the table-reading rule on the Node harness with the declaration the compiler needs:
  `pnpm exec axiom-cli test path/to/your-form.json --dataset path/to/table.set.json`. That executes
  the same embedded cases at the same tiers, and it is a sanity check in the sense section 7
  describes — it is not the device engine.

If the lookup genuinely must run on the device, the seam has to learn to carry the declaration;
until it does, this page will not claim it does.

## 5. A prebuilt artifact is not accepted

`--from` never adopts a prebuilt artifact as the thing the device receives. It compiles the source
you name. A device artifact is refused outright, because the closed document contract cannot
express the tier it states:

```text
adopted document <label> did not compile for the device:
  SCHEMA_INVALID $.target: unevaluatedProperties: Property "target" does not match unevaluated properties schema.
```

The tier is a compile option, so no authored document states `target`; the artifact states the tier
it was built for. A server artifact is not a shortcut either. The document contract admits the
compiler's closed AST as an expression, so a server artifact can be read as a document — but the
seam then compiles it with `target: 'client'`, so what the bundle carries is an artifact this build
produced, not the one you brought. Nothing precompiled is reused, and a pin's `sha256` is a fact of
the build rather than of the draft. The build decides the tier, the pins and the hashes, on the
machine that writes the bundle. That is also the limit of the guarantee: a bundle is plain
JavaScript and is not signed, so the hash proves the running engine reproduces the build the bundle
carries, not who produced it.

## 6. Reading a failing result

There are three failure shapes, and they mean different things.

**A case that does not hold at build time.** The compile ran the case on Node before writing the
bundle, and the expectation was false. The build prints the rule, the case and the observed result,
and writes no bundle. Repair the document or the case; nothing reaches the device.

**A hash mismatch.** The bundle carries the hash each held case produced at build time. The device
re-evaluates the record and requires the same hash. A mismatch aborts the run with the case named:

```text
hermes corpus: path/to/your-form.json: case `c_ranked` on `r_ranking_within_favourites` reports 4f6d7b41ac0c480d4d0a3929a689e18469d2d3bc54287de6c012353c2131daed, not the golden 0000000000000000000000000000000000000000000000000000000000000000
```

The hash is over the report's canonical restricted-JSON text, so this is not a formatting
difference. It means the engine that just ran the case produced different report bytes from the
engine that built the bundle, for the same artifact, record and environment. The hash and the
artifact travel in the same file, so a stale build cannot cause this: either the bundle was edited
after it was written, or the running engine genuinely disagrees with the one that produced the
hash. On the Node leg the first explanation is the likely one; on the Hermes leg, with an
unmodified bundle, it is a real engine divergence. Treat it as a portability defect to report, not
as a flake to retry — the whole point of the hash is that the same input has one report.

**A stdout difference with matching hashes.** `tools/hermes-ci.sh` also diffs the complete stdout of
both engines, so a difference outside the hash lines — the canonical ordering of the report, the
line-ending behaviour of `print`, an adopted document's label — fails the lane too. Read the diff:
it names the byte the two hosts disagree about.

A pass means both engines printed identical bytes for every carried case, and the case's report
hash on the device is the one the build computed. That is the claim.

## 7. The Node leg is a sanity check; the Hermes leg is the proof

`node dist/adopter-corpus.js` is worth running, and it is not the device proof. It shows that the
bundle is self-contained, that it runs on the host that built it, and that the hashes it carries are
the hashes its own evaluation produces. It cannot show that Hermes, with its own bytecode compiler,
its own number and string implementations and its own Intl surface, agrees.

`tools/hermes-ci.sh` is the proof. It compiles the bundle to Hermes bytecode, runs it on the exact
tag React Native pins — built with Intl enabled, the way the engine ships — and requires byte
identity with Node. A green run is how an adopter satisfies "the same cases pass on the device": the
device engine evaluated the same artifact and the same records and produced the same report bytes.
A green Node run alone is not that claim, and this repository does not treat it as one. The
repository pins this seam's Node leg in `test/offline/adopter-document.test.ts`: it builds the
bundle for one fixture, runs it, and refuses each thing the device cannot prove.

The lane also probes the engine before spending the corpus run on it: a trivial program must print
`object undefined function function`, which pins that the build took the Intl option and that the
engine's ECMA-402 surface has no plural rules. The runtime reads none of that database — plural
categories come from the carried CLDR data — so the probe exists to keep the lane honest about what
it built, not because the runtime needs it.

## 8. Where the repository runs it

The `hermes-v1-parity` job in `ci.yml` runs on `ubuntu-latest`, after `static-checks` and the
`checks (Node 26)` gate are green, with the engine cache keyed by the tag resolved from the same
React Native manifest. It builds the committed corpus bundle and the client replay bundle, then runs
`tools/hermes-ci.sh` on each. The engine build is the slow part on a cold cache; the cached build
makes subsequent runs compile the bundle only. Your own pipeline can mirror that shape: install,
typecheck, build your bundle, restore `~/.hermes-build` under a key derived from the tag, run the
script.
