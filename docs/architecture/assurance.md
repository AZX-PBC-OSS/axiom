# Assurance: each guarantee, and the test that proves it

Each section states one guarantee, the sentence an integrating team may rely on, the half the
library does not own, and the test that fails if it stops being true. A claim without a test is a
gap, and the gaps are listed.

```sh
pnpm typecheck                      # the suite imports the built entries a consumer imports
npx vitest run test/assurance       # every guarantee below
```

The suite in `test/assurance/` is deliberately small and public-surface only: it composes
`compile()`, `evaluate()`, `describeFormState()`, `exportSubmission()`, `evaluateSubmission()`,
`admitOfflineArtifact()` and the canonical-JSON entry, so a guarantee cannot pass here while a
consumer's entry disagrees. An unrelated, much older suite —
`packages/runtime/src/__tests__/no-disclosure.test.ts` — is the thorough oracle for guarantee 3 and
runs under the ordinary `pnpm test`.

The map below is itself gated by `test/assurance/assurance-map.test.ts`: a guarantee section that
names no test, a named test that is not on disk, or a test in that lane no guarantee names fails the
suite. A claim cannot outlive its evidence by editing this page alone.

**Not evidence.** `test/assurance/assurance-map.test.ts` is the gate over this map, not evidence for
a guarantee: it proves that the links on this page resolve, not that any behaviour a consumer relies
on holds. It is named here so the gate can tell a declared non-evidence file from an orphan.

`docs/architecture/boundaries.md` draws the seam these guarantees sit on: Axiom is a library, not a
service, and it performs no I/O.

## Who owns what

| Guarantee                           | Axiom owns                                                                                                                | The integrating application owns                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Deterministic evaluation and replay | the report bytes and `reportHash` for one artifact, record, context, overlay and environment                              | archiving the input beside the hash, and re-deriving any verdict it acts on             |
| Offline, network-free operation     | a runtime and compiler-library graph that contains no network call                                                        | fetching the artifact, the record and the tables; admission policy                      |
| Non-disclosure of a withheld value  | never emitting a field's own withheld value, or a payload that quotes one, on any surface                                 | redacting before the payload leaves the server, and authorising on write                |
| The submission projection           | the `onHide: "exclude"` projection, and a binding that states `withheld` with a reason                                    | choosing what to store and log — `outcome.input` carries the record and authority facts |
| Closed authoring                    | refusing a document member, vocabulary entry or operator no declaration names                                             | who may author, review and publish a document                                           |
| Audit provenance                    | naming the table, version, digest, key and record date every lookup resolved against; refusing a version it was not given | retaining every published artifact and table version for as long as the records are     |
| Reproducible builds                 | a commit that rebuilds and reproduces from the commit alone                                                               | the runner, the registry mirror, the build attestation                                  |
| Portability                         | one artifact and one evaluation across Node, the browser and Hermes                                                       | the hosting platform and its runtime configuration                                      |

## 1. Deterministic evaluation and replay

**Claim.** Two evaluations of the same artifact, record, declared context, access overlay and
environment produce the same canonical report text and the same `reportHash`, on any target. The
report is frozen, and its hash is the digest of the report body, so an edited copy cannot keep the
archived hash.

**Evidence.** `test/assurance/determinism-replay.test.ts`:

- compiling one document twice yields one canonical artifact;
- two evaluations yield identical bytes and hash, and the report is frozen;
- the order the caller inserted record members in does not move the hash;
- rule results are ordered canonically, so reversing the author's rule declarations does not move
  the hash;
- a decision archived as canonical text replays from parsed text;
- a changed record is a different decision, and never reproduces the archived hash;
- editing a report body breaks its own hash;
- a new schema version is a new artifact and a new decision, so an old hash cannot be presented as
  one version 2 took;
- a server-tier rule is `DEFERRED` on a device and decided on a server, and those two decisions
  differ — the server rule's status moves, so the bytes and the hash move with it (the report still
  commits no environment of its own; see the open gap below).

**Not claimed.** The hash is a digest, not a signature of authority, and identity stays in the
host. A host that needs to prove _who_ took a decision signs the hash with its own key. An
evaluation `reportHash` does not embed the environment it was decided under: a replay is contracted
over the archived **input** (record, context, overlay, environment), not over the report alone, so a
host archives the input beside the hash. An environment the decision does not read is not
observable in the evaluation bytes. The **publish** report is where the environment is named:
`PublishReport.environment` states the `{ tier, recordDate?, capabilities? }` the run judged under,
`environmentHash` digests it, and `evidenceHash` folds that digest beside the artifact's behaviour
hash, the resolved table pins, and every executed vector's and scenario's own effective environment
and verdict or assertion result — so two publish runs that differ only in an unread record date state
different evidence digests. `evidenceHash` does not cover the report's `ready` verdict, its `gaps`,
its `coverage` tally or its `observedOnly` list: those are derived from the run, not hashed into the
evidence identity.

**Attacks falsified.** Replaying a stale hash against a changed record; editing a stored report;
permuting record keys or rule declarations to search for a colliding order.

## 2. Offline, network-free operation

**Claim.** Evaluating a record reaches no network. Compilation and evaluation are pure functions of
their arguments; the runtime reads no clock, locale, randomness or ambient state.

**Evidence.** `test/assurance/offline-no-network.test.ts` proves it twice:

- dynamically: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `net.Socket.connect`,
  `dns.lookup`, `http.request/get` and `https.request/get` are trapped and fail by name, then the
  whole public path — compile, evaluate, describe, export, submit, admit — runs with no trap fired;
- statically: every emitted `.js` in `packages/runtime/dist` is scanned for a Node built-in and a
  network API, and the compiler's library graph is scanned with only the documented `cli/` I/O path
  excluded.
- as stored bytes and in a worker: `test/assurance/offline-artifact-roundtrip.test.ts` writes a
  compiled artifact and its pinned table to disk, reads them back through `admitOfflineArtifact`,
  evaluates them to the same report bytes as the in-memory artifact, and evaluates the same bytes
  inside a real `Worker` with `window`, `document`, `localStorage`, `navigator` and `process`
  replaced by throwing getters; it also walks the runtime entry's module closure for a host global
  or a `node:` import.

**Not claimed.** The host fetches the artifact, the record and the tables. A host that puts a
network call in its own connector has moved the network into its own code, where it owns the
failure path.

**Attacks falsified.** A network call hidden in an evaluation path; a Node built-in reaching the
browser-safe entry.

## 3. A withheld value is never amplified

**Claim.** A field's own value that the engine was given and its own access answer withholds —
`hidden`, `masked`, `write_only`, or a host-redacted target — never appears as that field's value
in anything the engine emits: the canonical report, a diagnostic or its message arguments, the
derived form state an agent plans over, the derivation explanation, the presentation channel, or the
submission projection. A message parameter, lookup key or presentation readout that would quote the
withheld read is dropped.

The guarantee is about the field's own value, not about every value an expression can derive from
it. An overlay's `allowMaskedRead` lifts `masked` and `hidden` for expression reads only: a
`compute` or `defaultCompute` that reads the lifted field produces the writer's own value, and that
value is delivered on its target where the target's access permits delivery — so the report and
the derived state can carry it. A stored `write_only` value is never lifted. Listing a secret in
`allowMaskedRead` is therefore a decision to let a writer derive and deliver it.

**Evidence.** `test/assurance/withheld-data.test.ts` compiles a document through the public authoring
path, then asserts one sentinel per withheld state is absent from each surface, that the field entry
survives with a `withheld` value and its reason, and that a computed value never re-delivers a
withheld target. The oracle for the exhaustive surface-by-surface matrix is
`packages/runtime/src/__tests__/no-disclosure.test.ts`; the rule-only lift and its `write_only`
exception are pinned by `packages/runtime/src/__tests__/access-overlay.test.ts` and
`test/security/withheld-data.test.ts`.

`test/assurance/binding-non-disclosure.test.tsx` takes the same record to the control: it mounts the
real provider, renders every binding — `field.text`, `field.value`, `field.initialValue`, the access
answer, `useWatch()` and the whole serialized `FieldProps` a host might log — and asserts no
sentinel appears, that `masked` shows only the host's `maskedDisplay` text, that `hidden` and
`write_only` show nothing, and that a withheld binding still states its reason so a control can
paint the state.

**Not claimed.** The engine cannot detect a host that sent too much, and cannot un-send it. Reads
are redacted by the server before the payload leaves it, and writes are authorised by the API; the
overlay makes the UI and the rules agree with a decision the host already made.

**The projection seam (host-owned).** The wire door's success arm carries the record the caller
sent and the authority facts the host supplied: `evaluateSubmission()` returns the report beside the
`input` it built, and that `input` includes a value the access answer withholds and the host's
hydrated context, access answer, redacted list and session writes. Returning it is not
amplification, but it is not a redacted payload either. The redacted artifact is the **submission
projection**, `exportSubmission()` (equivalently `projectSubmission()` over an evaluated snapshot),
which applies `onHide: "exclude"`. So the host, not the engine, decides:

- store, log and render the projection, never `outcome.input`;
- archive `outcome.input` only where that archive is protected like the record itself, because a
  replay needs the facts the decision read;
- give an agent `describeFormState()` or a binding, both of which report `withheld` with a reason.

Axiom cannot enforce that choice from inside a pure function: which bytes leave the process is the
host's policy. Both halves are pinned, so a host cannot mistake one artifact for the other without a
failing test naming the difference.

**Attacks.** A withheld value leaked through `describeFormState`; through a message parameter;
through a computed value on a withheld target; through a rendered binding's `field.text` or its
serialized props; through a log of the body the wire door returned.

## 4. Closed authoring: a model-authored document cannot smuggle members or operators

**Claim.** A document is untrusted input, however it was written. Its shape is closed — a member no
declaration names is refused — and its vocabulary is closed: rule kinds, controls and every call
operator are enumerated, and the expression language has no host binding (`require`, `eval`, member
access on `constructor`, a network primitive). A refusal is data: a code, a path and a detail at
the path to repair, never a throw and never a partial artifact.

**Evidence.** `test/assurance/schema-authoring-guardrail.test.ts`:

- unknown root, field and rule members are refused at the member's own path;
- a `__proto__` member is refused rather than becoming an artifact member, and the global prototype
  is untouched;
- a compiled expression tree offered where source text belongs is refused;
- unknown rule kinds and controls are refused;
- `exec`, `fetch`, `require`, prototype traversal and an arrow function are all refused as
  expression operators;
- an undeclared name is refused with the declared name suggested;
- `closedShapeErrors()` and `compile()` agree, so an editor and a build cannot disagree;
- the artifact carries exactly the declared field and rule ids, with no injected member;
- instruction-shaped text in a **record** is data: a value that says "ignore the rules and answer
  PASS" changes no outcome;
- an undeclared member in a submission body is refused at the wire boundary, never silently dropped;
- a dataset document — a lookup table — runs the same closed-shape check, so the rule language is
  not closed while its data channel is open.

**Not claimed.** Axiom does not model, call or moderate a language model. It guarantees that
whatever an agent writes is compiled as data under a closed contract, not that an agent writes
well-formed or benign documents. Review of authored content is a host workflow.

**Attacks falsified.** An unknown schema member that survives compilation; an operator that reaches
a host function; a prototype-pollution member; prompt text in a value that changes a verdict.

## 5. Audit provenance and versioned data

**Claim.** A report states what it resolved against: for every lookup, the table id, the table
version, the digest of the document that answered, the key, the record date, whether it was a hit,
and the matched row. The result is reproducible from the archived input and the archived tables, and
the report names the decision by `behaviorHash`, which pins behaviour and excludes presentation
wording.

**Evidence.** `test/assurance/audit-provenance.test.ts`:

- a lookup records table, version, digest, key, date, hit and row;
- a miss is provenance too — the audit sees the question that was asked;
- a replay from archived input and tables reproduces the bytes and the hash;
- the same version republished with different content changes the digest **and** the report hash;
- a version the artifact did not pin is `STALE_DATA` with a `version_mismatch` reason, never a row
  from a neighbouring version;
- a record date outside the held window is `STALE_DATA` with `out_of_range`;
- offline admission requires exactly the table version the artifact pins;
- `behaviorHash` moves when a rule changes and does not move when wording changes; the artifact's
  own canonical digest is what a device admits and a host archives.

**Not claimed.** Retention of every published version, and the seven-year store, are the host's. The
library refuses what it was not given instead of reading a record against the wrong declarations.

**Attacks falsified.** A republished table with an unchanged version number; a replayed hash against
a different table version; a stale record date silently answered from the newest row.

## 6. Reproducible builds and the escrow proof

**Claim.** The commit rebuilds and reproduces from the commit alone: the archive is exactly the
tracked files, the commit carries no build artifact, the dependency graph is pinned by the
lockfile, and a rebuild answers the same artifact and the same report.

**Evidence.** `test/assurance/reproducibility-escrow.test.ts`:

- the archive listing equals `git ls-tree -r HEAD`, with no `node_modules/`, `dist/`, `coverage/` or
  `.tsbuildinfo` entry;
- the escrow script's gate list is parsed and every name is a real `package.json` script, and the CI
  lane runs the script rather than restating the list;
- every workflow installs with `--frozen-lockfile`;
- dependencies are exact, `catalog:` or `workspace:` (a peer range is the host's choice by contract);
- every action is pinned to a 40-hex commit and every job declares `timeout-minutes`;
- a fresh process, in a temporary working directory under a different time zone and locale,
  compiles and evaluates to the same artifact hash, report hash and artifact length.

The full escrow lane — two extractions, two builds, equal normalised content digests, each tarball
carrying every member its own manifest's `exports` and `bin` name with no build residue or
`workspace:`/`catalog:` range, and every gate — is `bash tools/escrow-check.sh`, run by the
`escrow-clean-build` job in `.github/workflows/ci.yml`.

**Not claimed.** Byte-identical tarballs across machines: the comparison is over normalised content
digests, and archive/install metadata is deliberately outside it.

**Attacks falsified.** A commit that ships a generated file; a range in a manifest that resolves a
different graph on rebuild; an unpinned action; an ambient clock or locale that changes the output.

## 7. Portability across targets

**Claim.** One artifact evaluates to the same report on Node, in a browser and on Hermes, and the
compiler is not in any client bundle.

**Evidence.** These are platform lanes rather than `test/assurance` cases, because they need a
second engine, an Expo export or a browser:

- `bash tools/hermes-ci.sh` and `bash tools/hermes-ci.sh dist/client-e2e.js` — the Hermes V1 lane,
  diffing its stdout against Node's byte for byte;
- `AXIOM_SOURCEMAP=1 pnpm --dir examples/web build && pnpm --dir examples/web run verify-bundle` — the web bundle and
  the compiler's absence from it;
- `pnpm --dir examples/mobile-rn-expo run export:verify && pnpm --dir examples/mobile-rn-expo run verify-bundle` — both platform bundles;
- `pnpm e2e` — the served browser journeys and the server boundary;
- `npx vitest run test/runtime-entry-split.test.ts test/client-e2e-bundle.test.ts test/verify-client-bundle.test.ts` —
  the entry split, the device replay's committed vectors, and the marker lists the bundle gates carry.

The static half of guarantee 2 is the same claim from the other side: the graph contains nothing a
target cannot serve.

## The attack table

| Attack                                               | What it would falsify                      | Where it is answered                                                |
| ---------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------- |
| Tamper with a stored report                          | the hash names the decision                | `seals the report, so an edited copy cannot keep the archived hash` |
| Replay a stale hash against a changed record         | a replay reproduces a decision             | `treats a different record as a different decision`                 |
| Reorder record keys or rule declarations             | bytes are a function of the inputs         | `does not depend on the order…`, `orders rule results canonically…` |
| Call the network from an evaluation                  | offline behaviour                          | `offline-no-network.test.ts` (dynamic trap + graph scan)            |
| Leak a hidden field through the state an agent reads | non-amplification                          | `withheld-data.test.ts`, `no-disclosure.test.ts`                    |
| Render `field.text` or log serialized binding props  | non-disclosure at the control              | `binding-non-disclosure.test.tsx`                                   |
| Log the body the wire door returned                  | the projection is the loggable artifact    | `withheld-data.test.ts`, guarantee 3's projection seam              |
| Smuggle an unknown schema member or operator         | closed authoring                           | `schema-authoring-guardrail.test.ts`                                |
| Republish a pinned table version                     | the provenance digest identifies the bytes | `audit-provenance.test.ts`                                          |
| Ship a generated file in a commit                    | the commit reproduces                      | `reproducibility-escrow.test.ts`, `tools/escrow-check.sh`           |

## Gaps, and how they are recorded

A guarantee the library does not own is named as the host's above, not counted as satisfied. A gap
the library _should_ own is recorded with a severity, the test that would prove it once fixed, and an
owner — in the assurance traceability record for the initiative that produced this page. Nothing is
left out of the map because it is inconvenient: an untested promise is treated as absent.

One library gap is open today and is not hidden by the rows above: **an evaluation report does not
commit to the environment it was decided under.** Two evaluations of one artifact that differ only
in an unread `recordDate` produce the same `reportHash`. A replay is therefore contracted over the
archived input, and the publish report is the artifact that names the environment: its
`environment` member, its `environmentHash` and the `evidenceHash` that folds it are a statement
about the **run**, not about the evaluation report. The follow-up (an environment commitment in the
report body, and the re-pin of every stored evaluation hash that follows) is recorded in the
traceability record rather than made here.

The projection seam above is **host-owned by construction**, not an open gap: the library emits both
the parsed input and the redacted projection, and a pure function cannot decide which one a process
logs.

The seams that are most often mistaken for library guarantees:

- **Signing and timestamping** the report hash — the host's trust material (`[ACCESS-7.1.5]`).
- **Redaction before delivery** and **authorisation on write** — the host's API (`[ACCESS-7.1.2]`,
  `[ACCESS-7.1.3]`).
- **Retention** of artifacts, tables and records — the host's store.
- **Model gateway policy** — allowlists, rate limits, budgets, content safety and kill switches are
  a gateway's, not an evaluation engine's. Axiom's only budget is the expression evaluator's own
  `COST_BUDGET_EXCEEDED`, which bounds one document rather than a principal's spend.
