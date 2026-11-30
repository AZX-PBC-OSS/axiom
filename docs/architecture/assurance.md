# Assurance: guarantees and test evidence

Each section below specifies one guarantee Axiom provides, the boundaries your application owns, and the automated tests that fail if the guarantee breaks. Untested claims are tracked explicitly as open gaps.

```sh
pnpm typecheck                      # suites import the built public exports
npx vitest run test/assurance       # run all assurance checks below
```

The `test/assurance/` suite imports only public APIs (`compile()`, `evaluate()`, `describeFormState()`, `exportSubmission()`, `evaluateSubmission()`, `admitOfflineArtifact()`, and canonical JSON helpers) so tests validate the exact surface your app uses. Exhaustive internal non-disclosure checks live in `packages/runtime/src/__tests__/no-disclosure.test.ts` and run under `pnpm test`.

`test/assurance/assurance-map.test.ts` keeps this document synchronized with the test suite: every numbered guarantee must cite at least one existing test file, every test path mentioned on this page must exist and be cited under a guarantee (or marked non-evidence), and every test file under `test/assurance/` must appear here.

**Not evidence.** `test/assurance/assurance-map.test.ts` verifies the structure and links of this document itself. It is listed here so the map check distinguishes meta-tests from orphaned guarantee tests.

See [`docs/architecture/boundaries.md`](./boundaries.md) for the library boundary: Axiom performs no I/O.

## Ownership split

| Guarantee                           | Axiom owns                                                                                                    | Your application owns                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Deterministic evaluation and replay | Canonical report bytes and `reportHash` for a given artifact, record, context, overlay, and environment       | Archiving inputs alongside the hash and re-evaluating decisions server-side              |
| Offline, network-free operation     | Runtime and compiler library graphs containing zero network calls                                             | Fetching artifacts, records, and tables; admission policy                                |
| Non-disclosure of withheld values   | Never emitting a field's withheld value (or quoting it in messages/projections) on any output surface         | Redacting sensitive data before sending to clients and authorizing writes on the server  |
| Submission projection               | Applying `onHide: "exclude"` and marking withheld bindings with reasons                                       | Deciding what to store and log (`outcome.input` contains raw inputs and authority facts) |
| Closed authoring                    | Rejecting unknown properties, vocabularies, and operators at compile time                                     | Authoring permissions, review workflows, and publishing controls                         |
| Audit provenance                    | Recording table ID, version, digest, key, and record date for every lookup; rejecting unpinned table versions | Retaining published artifacts and dataset versions for your retention period             |
| Reproducible builds                 | Clean rebuilds reproducing identical artifacts and reports from the commit alone                              | CI runners, package registry mirrors, and build attestations                             |
| Portability                         | Identical evaluation across Node, browsers, and Hermes from one artifact                                      | Hosting platforms and runtime configurations                                             |

## 1. Deterministic evaluation and replay

**Claim.** Evaluating the same artifact, record, context, access overlay, and environment produces identical canonical report bytes and the same `reportHash` on every platform. The returned report is frozen, and `reportHash` digests the report body so any mutation invalidates the hash.

**Evidence.** `test/assurance/determinism-replay.test.ts`:

- Compiling the same document twice yields byte-identical canonical artifacts.
- Repeated evaluations yield identical bytes, matching `reportHash`, and frozen objects.
- Object key insertion order in input records does not affect `reportHash`.
- Rule results are canonically ordered regardless of declaration order in the schema.
- Reports archived as canonical JSON replay identically after parsing.
- Any input record change produces a different `reportHash`.
- Modifying a report body breaks hash verification.
- Incrementing `schemaVersion` produces a distinct artifact and report hash.
- Server-tier rules evaluate to `DEFERRED` on clients and decide authoritatively on servers, changing report bytes and `reportHash` accordingly.

**Not claimed.** `reportHash` is a content digest, not a cryptographic signature; sign hashes with your own keys to prove identity or authority. Because evaluation `reportHash` does not embed unread environment fields, archive the full input (record, context, overlay, environment) alongside the hash for replay. For publishing, `PublishReport.environment` records `{ tier, recordDate?, capabilities? }`, `environmentHash` hashes it, and `evidenceHash` combines that digest with `behaviorHash`, resolved table pins, and every executed test vector's effective environment and outcome (excluding derived fields `ready`, `gaps`, `coverage`, and `observedOnly`).

**Attacks mitigated.** Replaying a stale hash against modified inputs; tampering with stored reports; reordering keys or rule declarations to induce hash drift.

## 2. Offline, network-free operation

**Claim.** Evaluation makes zero network calls. Both compilation and evaluation are pure functions with no access to system clocks, host locales, randomness, or global ambient state.

**Evidence.** `test/assurance/offline-no-network.test.ts` verifies this both dynamically and statically:

- Dynamically: traps `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `net.Socket.connect`, `dns.lookup`, `http.request`/`get`, and `https.request`/`get` to throw on call, then executes the full public pipeline (compile, evaluate, describe, export, submit, admit) with zero traps triggered.
- Statically: scans every emitted `.js` file in `packages/runtime/dist` for Node built-ins and network APIs, and scans the compiler library graph (excluding only the CLI I/O directory).
- Stored bytes and worker isolation: `test/assurance/offline-artifact-roundtrip.test.ts` serializes an artifact and pinned dataset table to disk, admits them with `admitOfflineArtifact`, verifies byte-identical evaluation against in-memory runs, and runs evaluation inside a `Worker` where `window`, `document`, `localStorage`, `navigator`, and `process` throw on access. It also verifies the runtime entry closure contains no host globals or `node:` imports.

**Not claimed.** Fetching artifacts, records, and lookup tables belongs to your app, along with handling network failures in your own connectors.

**Attacks mitigated.** Hidden network calls during evaluation; Node built-ins leaking into browser or Hermes bundles.

## 3. Non-disclosure of withheld values

**Claim.** A field value withheld by the access overlay (`hidden`, `masked`, `write_only`) or listed in `redacted` never appears in any engine output: canonical reports, diagnostics, message parameters, derived form state (`describeFormState`), explanations, presentation readouts, or submission projections. Any message parameter, lookup key, or readout referencing a withheld value is omitted.

This guarantee covers the withheld field's own value. If an overlay explicitly lists a `masked` or `hidden` field in `allowMaskedRead`, rules may read it to compute derived values on deliverable target fields (`write_only` values are never lifted). Adding a field to `allowMaskedRead` is an explicit choice to permit derived outputs.

**Evidence.** `test/assurance/withheld-data.test.ts` compiles a schema via the public compiler, checks that sentinel values for every withheld state are absent from all output surfaces, verifies withheld fields expose `withheld` status with a reason, and confirms computed rules do not expose withheld targets. The exhaustive surface matrix is verified in `packages/runtime/src/__tests__/no-disclosure.test.ts`, and `allowMaskedRead` (including the `write_only` exclusion) is tested in `packages/runtime/src/__tests__/access-overlay.test.ts` and `test/security/withheld-data.test.ts`.

`test/assurance/binding-non-disclosure.test.tsx` mounts `FormProvider` and checks `field.text`, `field.value`, `field.initialValue`, access flags, `useWatch()`, and serialized `FieldProps` to confirm no sentinel leaks, `masked` displays only `maskedDisplay`, `hidden` and `write_only` expose nothing, and withheld bindings still report their reason for UI rendering.

**Not claimed.** The engine cannot prevent your backend from sending unredacted fields over the wire. Redact reads on your server before transmission and authorize writes in your API; overlays keep UI and rules aligned with server-side access decisions.

**Submission projection boundary (application-owned).** `evaluateSubmission()` returns both the report and the parsed `input` (which includes raw submitted values and authority facts supplied by your backend). The redacted output for storage, logging, and downstream consumers is the submission projection from `exportSubmission()` (or `projectSubmission()`), which applies `onHide: "exclude"`. Your application must:

- Store, log, and render the submission projection instead of `outcome.input`.
- Protect archived `outcome.input` payloads with the same access controls as the raw record when retaining them for replay.
- Pass `describeFormState()` or field bindings to agents or UI layers so withheld fields expose only their withheld reason.

**Attacks mitigated.** Withheld values leaking through `describeFormState`, interpolated messages, computed targets, React binding props, or unredacted submission logs.

## 4. Closed authoring

**Claim.** Schema and dataset documents are treated as untrusted input. Unknown properties, undeclared rule kinds, invalid controls, and unapproved expression operators fail at compile time with structured diagnostics (`code`, `path`, `detail`, and optional suggestions). Expressions have no access to host APIs (`require`, `eval`, `fetch`, `constructor` traversal, or network primitives).

**Evidence.** `test/assurance/schema-authoring-guardrail.test.ts`:

- Rejects unknown root, field, and rule properties at their exact paths.
- Rejects `__proto__` properties without mutating global prototypes.
- Rejects pre-compiled expression ASTs passed where source strings are required.
- Rejects unknown rule kinds and control names.
- Rejects `exec`, `fetch`, `require`, prototype traversal, and arrow functions in expressions.
- Rejects undeclared identifiers with typo suggestions.
- Confirms `closedShapeErrors()` and `compile()` report identical structural diagnostics.
- Confirms compiled artifacts contain only declared field and rule IDs.
- Confirms prompt-injection text inside record field values is treated strictly as inert string data.
- Rejects undeclared fields in submission payloads at the wire boundary.
- Applies the same closed-shape validation to dataset table documents.

**Not claimed.** Axiom does not call or moderate AI models. It enforces structural and expression safety when compiling untrusted documents; human review and publishing approvals remain your application's responsibility.

**Attacks mitigated.** Smuggled schema properties; host code execution via expressions; prototype pollution; prompt injection inside record data.

## 5. Audit provenance and versioned data

**Claim.** Every report records lookup provenance: table ID, table version, table digest, lookup key, record date, hit/miss status, and matched rows. Decisions replay identically from archived inputs and tables, and `behaviorHash` identifies rule semantics independently of display wording.

**Evidence.** `test/assurance/audit-provenance.test.ts`:

- Logs table ID, version, digest, key, date, hit status, and matched row for every lookup.
- Logs misses in provenance so audits capture every query evaluated.
- Replays archived inputs and tables to identical bytes and `reportHash`.
- Changes both table digest and `reportHash` if the same table version is republished with modified contents.
- Returns `STALE_DATA` (`version_mismatch`) when the store holds a different version than pinned.
- Returns `STALE_DATA` (`out_of_range`) when `recordDate` falls outside the table's effective date window.
- Requires exact pinned table versions during offline artifact admission.
- Keeps `behaviorHash` stable across copy edits while changing it on rule modifications.

**Not claimed.** Long-term retention of published artifacts, tables, and records belongs to your application's storage layer.

**Attacks mitigated.** Silent content changes under a reused table version; replaying hashes against mismatched table versions; silently falling back to stale or latest rows.

## 6. Reproducible builds and escrow verification

**Claim.** Clean builds from a git commit reproduce identical normalized package content digests and evaluation outputs without committed build artifacts or unpinned dependencies.

**Evidence.** `test/assurance/reproducibility-escrow.test.ts`:

- Confirms archive contents match `git ls-tree -r HEAD` with no `node_modules/`, `dist/`, `coverage/`, or `.tsbuildinfo` files.
- Parses `tools/escrow-check.sh` and verifies every gate script exists in `package.json` and is invoked by CI.
- Confirms all GitHub Actions workflows install with `--frozen-lockfile`.
- Confirms dependencies use exact versions, `catalog:`, or `workspace:` (peer ranges remain flexible by contract).
- Confirms every GitHub Action is pinned to a 40-character commit SHA and every job declares `timeout-minutes`.
- Compiles and evaluates in a fresh subprocess under an alternate timezone and locale, reproducing the exact artifact hash, report hash, and byte length.

The complete escrow build (`bash tools/escrow-check.sh`, run by `escrow-clean-build` in `.github/workflows/ci.yml`) performs two clean extractions, compares normalized content digests, verifies packed tarballs match every declared `exports` and `bin` path with no `workspace:`/`catalog:` specifiers, and executes all test gates.

**Not claimed.** Byte-for-byte identical `.tgz` archive headers across machines (tar timestamps and package manager metadata are excluded in favor of normalized content digests).

**Attacks mitigated.** Stale committed build outputs; floating dependency ranges altering rebuilds; unpinned CI actions; timezone or locale drift during builds.

## 7. Cross-platform portability

**Claim.** A single compiled artifact produces identical evaluation reports on Node, browsers, and Hermes, and no client bundle includes the compiler.

**Evidence.** Verified by platform CI lanes:

- `bash tools/hermes-ci.sh` and `bash tools/hermes-ci.sh dist/client-e2e.js`: runs evaluation on Hermes V1 and diffs stdout byte-for-byte against Node.
- `AXIOM_SOURCEMAP=1 pnpm --dir examples/web build && pnpm --dir examples/web run verify-bundle`: builds the web example and confirms the compiler is absent from the bundle.
- `pnpm --dir examples/mobile-rn-expo run export:verify && pnpm --dir examples/mobile-rn-expo run verify-bundle`: verifies both mobile platform exports.
- `pnpm e2e`: executes browser end-to-end journeys and server boundary checks.
- `npx vitest run test/runtime-entry-split.test.ts test/client-e2e-bundle.test.ts test/verify-client-bundle.test.ts`: verifies runtime subpath isolation, committed device replay vectors, and bundle verification markers.

## Attack matrix

| Attack                                                   | Guarantee tested               | Verification                                                            |
| -------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------- |
| Tamper with a stored report                              | Hash integrity                 | `seals the report, so an edited copy cannot keep the archived hash`     |
| Replay a stale hash against a changed record             | Replay fidelity                | `treats a different record as a different decision`                     |
| Reorder record keys or rule declarations                 | Canonical determinism          | `does not depend on the order...`, `orders rule results canonically...` |
| Trigger a network call during evaluation                 | Offline operation              | `offline-no-network.test.ts` (dynamic traps and static graph scan)      |
| Leak a hidden field via agent form state                 | Non-disclosure                 | `withheld-data.test.ts`, `no-disclosure.test.ts`                        |
| Leak values via `field.text` or serialized binding props | UI non-disclosure              | `binding-non-disclosure.test.tsx`                                       |
| Log unredacted wire submission payloads                  | Submission projection boundary | `withheld-data.test.ts`, Guarantee 3 projection boundary                |
| Inject unknown schema properties or operators            | Closed authoring               | `schema-authoring-guardrail.test.ts`                                    |
| Mutate content of a pinned table version                 | Audit provenance               | `audit-provenance.test.ts`                                              |
| Commit generated build artifacts                         | Reproducible builds            | `reproducibility-escrow.test.ts`, `tools/escrow-check.sh`               |

## Open gaps and application-owned boundaries

Guarantees owned by your application are listed separately from library guarantees. Open library gaps are tracked with severity, required test, and owner rather than omitted.

One library gap remains open: **evaluation reports do not embed unread environment fields.** Two evaluations of the same artifact that differ only in an unused `recordDate` yield the same `reportHash`. Replay contracts therefore cover the archived evaluation input alongside the hash. By contrast, `PublishReport` explicitly hashes `environment` (`environmentHash`) into `evidenceHash`. Adding an environment commitment to evaluation reports (and re-pinning stored report hashes) is tracked as a future enhancement.

The submission projection seam in Guarantee 3 is **application-owned by design**: a pure function can produce both the parsed input and the redacted projection, while your application controls which object is logged or persisted.

Commonly confused application responsibilities:

- **Signing and timestamping** report hashes (`[ACCESS-7.1.5]`): owned by your application's key infrastructure.
- **Read redaction and write authorization** (`[ACCESS-7.1.2]`, `[ACCESS-7.1.3]`): owned by your backend API.
- **Long-term retention** of artifacts, lookup tables, and records: owned by your storage layer.
- **AI gateway controls** (allowlists, rate limits, spend caps, content moderation): owned by your AI gateway. Axiom's `COST_BUDGET_EXCEEDED` limits single-document evaluation work, not principal quotas.
