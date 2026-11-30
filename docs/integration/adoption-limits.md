# Adoption limits and host responsibilities

The toolchains and platforms the published packages support, the configuration a host must set,
and the responsibilities that stay with the host.

At a glance: TypeScript 5.0 and newer, Node 24 and newer, React 19, ESM-only, with `@types/react`
supplied by a TypeScript React host.

## 1. Supported matrix

| Area                    | Supported                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Not supported, or supported only with the stated change                                                                                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript              | 5.0 and newer, with modern module resolution. A consumer on 5.0 or 5.1 cannot set an ES2023 target and should use an ES2022 target and lib.                                                                                                                                                                                                                                                                                                                                      | TypeScript with `moduleResolution` set to the legacy `node` (`node10`) setting. The packages publish no top-level `types` or `main` field, and an `exports` map is not read by that resolver. Change the resolver to `node16`, `nodenext`, or `bundler`.                                                                     |
| Module system           | ESM. Every package sets `type` to `module` and publishes an `exports` map whose doors carry a `types` condition and a `default` condition.                                                                                                                                                                                                                                                                                                                                       | A CommonJS build. TypeScript 5.x reports TS1479 for a static import of an ESM package from a CommonJS module. Use a dynamic import, compile the consumer as ESM, or use TypeScript 7, which models Node's require-of-ESM support. Node 24 and newer can require the package at runtime, but that is not a CommonJS artifact. |
| Node                    | 24 and newer. All eight packages declare `engines.node >=24` and emit JavaScript with no ES2024-only runtime API (no `Object.groupBy`, `Promise.withResolvers`, or `Array.fromAsync`).                                                                                                                                                                                                                                                                                           | Node 20 and 22. They are outside the declared range and are not tested.                                                                                                                                                                                                                                                      |
| React                   | 19 only. The React packages declare a peer dependency of `^19.0.0` (and `@azx-pbc/axiom-web` additionally peers on `react-dom@^19.0.0`). React 18 and earlier are refused by the package manager (`ERESOLVE`) and are not supported.                                                                                                                                                                                                                                             | A React 18 host. Do not force the install: the bindings and renderers are built and validated against React 19.                                                                                                                                                                                                              |
| React types             | A TypeScript React host must install `@types/react` itself.                                                                                                                                                                                                                                                                                                                                                                                                                      | Installing only `react` and the bindings. The declarations import types from `react`, and React ships no declarations, so the host gets TS2307 until `@types/react` is installed.                                                                                                                                            |
| Browser                 | `@azx-pbc/axiom`, `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, `@azx-pbc/axiom-web`, `@azx-pbc/axiom-builder`, and `@azx-pbc/axiom-form-builder` all publish a `browser` condition on their code doors (and `runtime`, `react`, and `axiom` also publish `react-native`). None reaches a Node built-in, and `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, and `@azx-pbc/axiom` require no DOM. `@azx-pbc/axiom-compiler`'s library entry is browser-safe via `default`. | The compiler's `axiom-cli` command-line binary, which is Node-only and separate from the library door.                                                                                                                                                                                                                       |
| React Native and Hermes | `@azx-pbc/axiom`, `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, and `@azx-pbc/axiom-native` publish a `react-native` condition and compile to ES2023 for Hermes. `@azx-pbc/axiom-native` peers on `react@^19.0.0`, `react-native>=0.78.0`, and optional `expo>=53.0.0`.                                                                                                                                                                                                      | A Hermes build that relies on an ES2024-only API. The packages avoid ES2024-only globals and string methods so they run cleanly on Hermes V1.                                                                                                                                                                                |
| Bundlers                | Any bundler that reads the `exports` map and honours the `types` condition, including Vite and Metro with package exports enabled.                                                                                                                                                                                                                                                                                                                                               | A resolver that ignores `exports` and looks for `main` or an index file at the package root. The doors are exports-only by design, and deep imports into `dist` are refused.                                                                                                                                                 |

Node 24 is a floor for hosts. The repository itself needs Node 26.13.1 because its toolchain and
lockfile are pinned there; that is a contributor requirement, not a host requirement.

## 2. Configuration the host must set

- Module resolution. Use node16, nodenext or bundler. The legacy node setting cannot see an
  exports map, and the packages deliberately do not add top-level types or main fields that would
  make that resolver appear to work while still failing at runtime.
- TypeScript and React. Install @types/react alongside react when the host is written in
  TypeScript. The bindings do not ship a copy of the React types.
- Artifact target. `compile()` defaults to the server tier. A device bundle must call
  `compile(text, { target: 'client' })`; the client artifact replaces every server-tier rule with a
  deferred stub. A build that forgets the option ships the server expression to the device. The
  pairing is enforced at evaluation: the artifact states its target, and an evaluation that runs a
  client artifact while the host states `tier: 'server'` is refused — the stubs cannot decide a
  server check, so a backend evaluates the server artifact.
- Compile input. `compile()` takes the document's text, not a parsed object. A host that already
  holds an object must serialise it again, and a host that parsed untrusted text has already lost
  the duplicate-member refusal that the text door performs. Keep the authored bytes until the
  compile has run.
- Layered configuration. `compileOverlay(base, overlays, options)` takes the base document as
  restricted JSON and an ordered list of `{ overlayId, source }` layers. It composes them into one
  artifact and records the base edition and every overlay edition in `composition`, which the
  report carries. The host still owns which overlay applies to which tenant, process or principal:
  the library compiles the set it is handed and refuses a layer that removes, renames or
  narrows a value the earlier layers published.
- Access. Open a form with exactly one access source: an `AccessOverlay` the host resolved from its
  RBAC, or the flattened `access` projection it already holds. Supplying both is a type error and,
  from a JavaScript caller, an `AccessSourceError` whose code is ACCESS_SOURCE_INVALID. Supplying
  neither is allowed but fail-closed: every field resolves to read-only.
- Initial values. `FormProvider` requires `initialValues`; a blank form passes an empty object.
  The provider owns the record from mount, so a different starting record is a new mount (a new
  React key).
- Withheld values. Omitting a value from `values` means "not carried" and reads as UNKNOWN. A value
  the server withheld must also be named in `redacted` so it reads as DEFERRED. Omitting it without
  the list is not redaction, and a required rule can then report a value the host never sent. Every
  host-supplied `redacted`, `sessionWrites` and `access` reference must name a declaration: a typo
  is refused at `authority.<member>[<index>].fieldId` rather than silently protecting nothing.
- Submission doors and `trusted-host`. `evaluateSubmission()` always refuses host-only members
  (`context`, `overlay`, `access`, `redacted`, `sessionWrites`) in `body` at `$.<member>`, even
  under `{ kind: 'trusted-host', reason }`. `submissionVerdict()` under
  `{ kind: 'trusted-host', reason }` treats `body` as a host-constructed `EvaluationInput` (accepting
  host-only members in `body` and refusing them in `authority`), so never pass raw network input to
  `submissionVerdict()` with `trusted-host`. See
  [Backend evaluation, form rules, and agent loops](./backend-and-guards.md#1-an-untrusted-submission-evaluatesubmission-and-evaluategate).
- Submission logging. A successful `evaluateSubmission()` outcome carries the parsed `input` and
  `env` beside the report, which is what lets a host export the exact record the report describes:
  the server's `heldValues` merged beneath the body's writable answers. `outcome: 'evaluated'` is
  the _parse_ answer; the decision is `readiness.verdict`, and only `SUBMIT` is a record to store.
  Log `{reportHash, status, rules: [{ruleId, status}]}` rather than the whole outcome or the whole
  report: serialising the outcome serialises the record and the authority facts (the overlay or
  projection, hydrated context, redacted list and session writes), including write-only fields,
  and the report itself carries `lookups[].key` and writer outputs.
- Package metadata. Every exports map publishes `./package.json`, so tooling that wants the
  manifest can resolve it through the package specifier rather than guessing an install path.

An offline host must now keep, beside each admitted artifact, the exact canonical document of
every table version that artifact pins — not merely a document at the same id and version. The
artifact's dataset reference carries the restricted-JSON SHA-256 of the table it was built
against, and `admitOfflineArtifact` recomputes that digest over the document the device holds, so
a republished or edited table under the same version is refused (`table_digest_mismatch`) rather
than resolved; keep the bytes you admitted, and a pin that carries no digest is refused too.
Keep only the tables a client artifact's rules can read: the compiler no longer pins a table no
rule in the artifact reaches, and admission does not require such a pin on an older artifact, so a
device is never asked to carry data no evaluation can use. The digest is the same
`tableSha256` a report records for every resolution, which is what lets an auditor compare the
bytes a decision used with the bytes the artifact promised. The comparison runs again when the
artifact is paired with a store at evaluation time: `MemoryLookupStore` states the digest of each
version it holds, so a same-version tampered table is refused even when admission was skipped. A
custom `LookupPort` must implement `tableDigest` to receive that check; a store that never passes
its documents through admission or a pairing is outside what the package can see.

## 3. What the host supplies

Axiom is a library, not a service. The following are host responsibilities and have no default in
the packages:

| Responsibility                     | Why it stays with the host                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authorisation and redaction        | The client is untrusted. The engine resolves presentation and consistency; it cannot detect a value the server sent but should not have. Redact before the payload leaves the server, and authorise every write in the API.                                                                                                                                                                                                                                  |
| RBAC to access mapping             | Identity, roles, tenancy and the per-record decision are the host's. Construct the `AccessOverlay` (its version, default state and four rule levels) or the flattened `access` projection from that decision.                                                                                                                                                                                                                                                |
| Table storage                      | Implement `LookupPort` for the host's storage. The runtime holds no database and reads no clock.                                                                                                                                                                                                                                                                                                                                                             |
| Option loading                     | Supply `OptionLoader` functions under `optionSources`; the loader acts for the current principal and must return only options that principal may select.                                                                                                                                                                                                                                                                                                     |
| Cancellation                       | The structural default cancels a superseded page request. A host with its own primitive supplies the adapter.                                                                                                                                                                                                                                                                                                                                                |
| Display text                       | Supply `maskedDisplay`, `valueDisplay` and the translation function. The bindings ship no English fallback: a boolean or a money value with no display port renders as empty text. `@azx-pbc/axiom-web`'s `FormCopyContext` does ship an `en` catalogue as its default; override it with `formCopy(locale)` or your own full `FormCopy`.                                                                                                                     |
| Locales and message text           | Declare the locales and their catalogue entries in the document. The library carries the plural registry, not the host's copy.                                                                                                                                                                                                                                                                                                                               |
| Persistence, signing and transport | **The host implements** persistence, signature verification, trust material, HTTP and workflow orchestration; all are outside the package boundary.                                                                                                                                                                                                                                                                                                          |
| Error presentation                 | Map the tagged outcomes below onto the host's own error channel. Core compilation, evaluation and engine doors do not log, throw for expected refusals, or choose HTTP status codes. In `@azx-pbc/axiom-react`, interactive controls must gate on `field.mayWrite` (and `rows.mutations`): calling `field.setValue` or a `useFieldArray` mutation when a write is refused throws `WriteRefusedError` out of the change handler (`packages/react/README.md`). |

## 4. Error shapes to map

| Call                   | Success                                                                                                                                                                                          | Expected refusal                                                                                                                                 | Programmer error                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compile()`            | A `CompileResult` with ok true: the artifact, the dependency report and the declared evidence.                                                                                                   | ok false with a list of `SchemaDiagnostic` values, each carrying code, path and detail plus optional structural metadata.                        | A violated internal invariant.                                                                                                                                                        |
| `evaluateSubmission()` | `outcome: 'evaluated'` with the report, the parsed input and the parsed environment. That discriminator is the parse answer; `readiness.verdict` is the decision, and only `SUBMIT` is accepted. | `outcome: 'refused'` with a `SubmissionRefusal`: code, path and detail, plus the check's `cause`. The refusal never echoes the submitted value.  | A broken artifact throws instead of being reported as a refusal: `TypeError` for a receipt failure, `AxiomError` for a client artifact at the server tier.                            |
| `evaluate()`           | An evaluation report; an uninterpretable rule is an ENGINE_ERROR result, not a throw.                                                                                                            | Not applicable: the caller has already read the record into the contract.                                                                        | A receipt failure throws `TypeError`; another violated invariant (including a client artifact at the server tier) throws `AxiomError`.                                                |
| `FormProvider`         | A mounted session.                                                                                                                                                                               | Not applicable for the access pair from TypeScript; a JavaScript caller gets `AccessSourceError`.                                                | A hook called outside a provider.                                                                                                                                                     |
| Engine operations      | An `EngineOutcome` with the committed facts.                                                                                                                                                     | `SessionRefusal`, tagged refused, with a code and the field, row or operation that raised it.                                                    | A broken artifact or an invalid internal state.                                                                                                                                       |
| `checkWrite()`         | Undefined, meaning the write is admitted.                                                                                                                                                        | A `WriteRefusal` with a closed code: access denied, disabled, row unaddressable or invalid value.                                                | Not applicable.                                                                                                                                                                       |
| React bindings         | `FieldError` values are a closed union of validate, deferred, required, invalid-value, access, gate and screen members.                                                                          | Each member states its own code and the field it names; a refused natural-key rename records a non-blocking `row-key` error instead of throwing. | A binding reference the artifact cannot resolve, or calling `field.setValue` / `useFieldArray` structural mutations on a non-writable or refused target (throws `WriteRefusedError`). |

## What v1 cannot express

These are deliberate boundaries of the v1 artifact language, not defects; each names the workaround
available today.

1. **Two approvals required by one gate.** A gate has one folded verdict, and an accepted override
   names the gate rather than an item, so one approval satisfies the whole gate; the artifact
   carries no role, and `GateOverride.actor` is only text. The submission verdict weighs **both**
   approvals a gate has — its own folded item verdict and any host override — but "manager AND
   compliance" as two _distinct_ human approvals is still two gates the host must both check, and
   "only a manager may approve" is host authorisation the artifact cannot state.

2. **Whole-form scenario evidence.** A passing assertion about `ready`, a gate status/outcome, a
   screen, or an export is `not_causal`: it proves what happened but earns no rule branch. Only a
   rule- or gate-item assertion credits a branch, and `coverage`/`observedOnly` report per target
   rather than "your suite asserts these rules but not those" in one place. Add explicit
   `expect.rule` assertions for every rule whose branch the publish gate must see.

3. **Currency conversion.** `+` and `-` on money, and `sum` over a money list, refuse operands with a
   different currency or scale, and the language has no exchange-rate operator. A reporting-currency
   total over mixed-currency rows is therefore impossible in one expression. The host converts
   before evaluation, or supplies a converted reporting-currency member, and the rule sums that.

4. **Month windows.** `months_between` returns signed whole months truncated toward zero, so a date
   one day short of a full month counts as the lower number. Express "within N months" as a date
   comparison — `f_due <= add_months(f_start, N)` — rather than a month count.

5. **Null tests for absent values.** An absent member compared with `== null` is `UNKNOWN`, not
   `false`; only an explicit `null` compares true. Use `present(x)` or `absent(x)` for presence, and
   do not treat a negated null comparison as a presence check.

6. **A natural key with a business uniqueness rule.** A natural `rowKey` is the row's identity, so two
   rows that share one value are data the record carries rather than a refusal: the session opens and
   hydrates it, and every item-scoped rule answers once per offending row with a `ROW_IDENTITY`
   diagnostic naming the array and the key (`IDENT-2.1.9`). A structural write that would create the
   duplicate is refused (`IDENT-2.1.8`). If the uniqueness is a business fact rather than row identity,
   declare a separate member and validate it with `is_unique(f_rows, f_business_key)`, so the row key
   stays stable and the business rule is reported as an ordinary validation failure rather than an
   identity diagnostic.

7. **An expression key for `is_unique`.** The keyed form `is_unique(xs, key)` takes a member path,
   but the comprehension form `is_unique(x in xs: <expression>)` compares whatever that expression
   evaluates to, so a concatenated, normalised, or derived key is expressible without materialising
   it as a member; the keyed form is only shorthand for a member path.

8. **Nested context objects.** Context roots are flat dotted paths: a nested member is declared as
   its own root (`subject.region`) and the context value is keyed by that full path. The reader
   looks up `Object.hasOwn(context, rootPath)`, so a `{ subject: { region } }` object does not
   satisfy `subject.region`; flatten it before evaluation and declare each path.

## Where the integration boundary sits

Axiom is the schema, validation, form and offline-evaluation core. It is a library, not a service,
and it deliberately does not become the system of record, the authorisation service or the workflow
engine. An integration that expects to find those here will read the boundary as a gap; this
section states which side of the line each responsibility falls on.

**Axiom owns:**

- the document model, its closed JSON Schema, and the compiler that seals a document into a hashed
  artifact with a deterministic report shape;
- the expression language, its built-ins, and the evaluation of declared decision tables;
- evaluation and the canonical report: which fields each rule read, which values were withheld,
  which lookups a rule resolved, and the provenance that lets a decision be replayed;
- the readiness verdict — `SUBMIT`, `BLOCKED`, `UNDETERMINED` — the blockers that name what stops a
  submission, and the undetermined checks that name what could not be decided;
- the access _overlay_ as a presentation and consistency model, and the one write predicate
  (`checkWrite`) that the rendered control and the API guard both read;
- artifact admission, table pinning and digest verification for a device that is offline;
- determinism across devices: the same artifact, record, context, record date and tier produce the
  same canonical bytes and the same `reportHash`.

**The host owns** the configuration store and its draft/published lifecycle, approvals and their
audit trail, the programme or tenant axis and any freeze, identity and role-based authorisation,
redaction before a payload leaves the server, persistence, sync and transport, visit and case
objects, media upload, workflow and notifications, exports, and document rendering.

### Language gaps a determined adopter will hit

Each is a deliberate v1 boundary with a written workaround, not an undiscovered defect. Raising one
is a schema or expression change with its own version, and none of them changes v1 evaluation.

| Gap                                                                  | Today                                                                                                                                                | Smallest change                                                                                                  |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A rule scoped to a programme or effective from a date                | Declare a context root and guard the expression on it, with `context.record_date` for the date. The host supplies the root and selects the artifact. | An optional `appliesTo` / `effectiveFrom` on a rule that compiles to the same guard.                             |
| A largest-remainder split of an amount across parties                | Exact `+`/`-`/`sum` on money; no partition primitive, because a running remainder cannot be carried across a partition in one expression.            | One `allocate(total, weights)` built-in returning integer minor units by largest remainder.                      |
| A host-supplied arithmetic function with a recorded version          | The language is closed; a new operation is a package release, and every report records `exprVersion` plus each rule's hash.                          | A compile-time plugin reference whose id and version enter `ruleHash`, resolved from a registry the host passes. |
| A gate that declares which roles may waive it, or a note on a waiver | A gate declares `hard`; an accepted override carries `reasonCode` and the actor. Roles are authorisation, which is the host's.                       | A `note` member on the override record; the role or lane stays host policy keyed by gate id.                     |
| Item rules on an array declared inside another array                 | Reading across both levels works; a per-row writer on the inner array is refused with `INVALID_RULE_SCOPE`.                                          | Composite row addressing in a later version; no v1 `fieldId` changes.                                            |
| A related record compared with this one                              | Context roots are scalars; a related record is flattened into its members as scalar roots.                                                           | A record-typed context root, or a written flattening contract.                                                   |

These are deliberate or accepted limitations, not undocumented behaviour:

- The packages are pre-1.0 and publish in lockstep. There is no package-level compatibility or
  deprecation policy yet; only the expression language has a written deprecation rule. Pin exact
  versions and read the changelog before upgrading.
- All eight `@azx-pbc/axiom*` packages publish to npm with Sigstore provenance attestations. Verify
  installed packages in CI with `npm audit signatures`.
- The compiler installs a binary named `axiom-cli`. The bare names `axiom` and `axiom-cli` on npm
  belong to unrelated packages, so install `@azx-pbc/axiom-compiler` and invoke `axiom-cli` through
  your package manager (for example, `pnpm exec axiom-cli`); never run `npx axiom` or `npx axiom-cli`.
- `useField(fieldId, rowKey)` accepts a row key for a scalar field at the type level. The runtime
  refuses it inside the provider with a runtime error. The typed door closes this for an authored
  literal: `defineDocument` carries the document's declared shape, and `useField(definition, fieldId)`
  refuses an undeclared id, requires a row key on an array member and rejects one on a scalar, at
  compile time and at the runtime boundary alike. The untyped signature remains for a host holding
  a runtime artifact that names no types; see [Typed bindings](../authoring/typed-bindings.md).
- React 19 is the only supported React major. There is no React 18 build or test lane.
- There is no CommonJS build and no node10 resolver support, so a host on either must change its
  build configuration rather than expect a compatibility shim.
- The compiler's CSV reader depends on papaparse, which declares a browser build in its own
  `browser` field. Vite, esbuild, webpack and Rollup's node-resolve with `browser: true` pick it up
  and the graph reaches no Node built-in; a Rollup config with node-resolve's default
  `browser: false` resolves the Node build, whose guarded `require('stream')` sits in a Node-only
  streamer no string parse reaches. Set `browser: true` or map `stream` to an empty module.
