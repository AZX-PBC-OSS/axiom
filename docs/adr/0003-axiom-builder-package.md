# ADR 0003 — The authoring store is a fourth leaf package, and the preview is opaque

- **Status:** Accepted (2026-11-22)
- **Workspace note:** The workspace has since expanded from 4 to 8 lockstep packages (`web`,
  `native`, `form-builder`, and `axiom` joined alongside `runtime`, `compiler`, `react`, and
  `builder`); the one-way dependency and preview-opacity decisions below remain in force.
- **Authors:** whoever adopts Axiom inside a form or process builder; implementers read on.
- **Applies to:** `@azx-pbc/axiom-builder`, the package graph, and every client bundle the examples
  gate.
- **Normative clauses:** `MODEL-3.1.1`–`MODEL-3.1.4`, `MODEL-6.1.3`, `RULES-5.1.2`,
  `EVOL-3.1.1`–`EVOL-3.1.3`

## Context

Adopting Axiom inside a low-code admin studio means an author edits a closed schema document in a
UI: add a field, place it, translate its label, write a rule, retire one, undo a mistake, and see the
form before publishing it. Three facts decide where that code belongs and what it may return.

1. **A client bundle must not carry the compiler or an authoring surface.** The two example clients
   verify, byte for byte and through their source maps, that neither the compiler nor its dependency
   graph reaches the bundle. Authoring code that a client shipped would be the same defect: a
   document is compiled to an artifact at build time or on the server, and the device receives the
   artifact.
2. **The compiler's verdict is not a draft's state.** `compile()` is strict: every declared locale is
   required for every message, and a gap fails it. An author editing a bilingual form has gaps most
   of the time, and an editor that refused every intermediate state could not be typed into. The
   refusals that must be _inert_ (a duplicate id, an unknown member, a published field being deleted)
   are a different set from the problems a draft may carry (an unfinished expression, a missing
   translation).
3. **A preview must never be mistakable for a build.** A preview needs the document to compile while
   it is still incomplete, which means compiling a copy that is _not_ the document the author will
   publish. If any accessor returned that copy's artifact, or a report hash, a host would inevitably
   ship it — a relaxed-locale compile presented as a deployment.

The repository already has three packages in lockstep: `runtime`, `compiler` (which depends on the
runtime) and `react` (which depends on the runtime). The question is where the authoring layer goes,
and how its preview can be useful without becoming a deployment path.

## Decision

**The authoring store is `@azx-pbc/axiom-builder`, the fourth lockstep leaf package.** Its
dependencies are the compiler and the runtime exactly; it has no React dependency, no
`react-native` export condition, `sideEffects: false` and one export map whose keys are `types`,
`browser`, `default` in that order. The graph is one-way and enforced:

```
builder -> compiler -> runtime <- react
```

Nothing may import the builder except a host: `pnpm lint`'s one-way-graph override bans it from the
runtime, the compiler, the React bindings and both example clients, and bans `react`, `react-dom`,
`react-native` and the React bindings from the builder. The browser-safe override bans `Intl`, `Date`,
`Math.random`, DOM and Node globals in `packages/builder/src`, so purity is a gate rather than a
promise.

**The store refuses with the compiler's predicates and reports with the compiler's verdict.** Its
hard refusals are `inspectSchemaDocument`'s closed-shape stage, `layoutShapeErrors` (containment,
C11, `colSpan`, uniqueness) and the structural codes of the full compile's diagnostics. Everything
else —
expression errors, unresolved references, cycles, duplicate writers, missing translations — is
accepted, committed as one undo step, and attached to the new state as diagnostics. Published-ness is
derived per dispatch from the host's `PublishedBaseline` and the draft, never stored, so no set can
drift; `deprecateField` is the only change a published declaration admits.

**`compilePreview` is opaque by contract.** It builds a single-locale copy of the document — the
locale a renderer selects, with a missing text taken from the default locale — compiles that copy in
a closure, and returns a handle whose members are `ok`, `previewOnly`, `sourceHash`, `state`,
`translationGaps`, `evaluatePreview` and `createPreviewEngine`. No member returns the schema, the
artifact or an artifact-producing serialiser, and no member states a `reportHash`: the engine's
`report()`, its `preview()` proposals and its `explainField()` explanations are all narrowed to the
runtime's `ReportFacts` or a hash-free view of it, so a digest of a report never leaves the handle.
Locale selection is `resolveSchemaLocale`, the runtime's one selector, so a preview and a shipped
artifact choose the same catalogue key.

Opacity is a contract on the handle, not a property the type system derives. The implementation
narrows the runtime's `Engine` interface with an `Omit` list and builds the handle by spreading the
engine, and the gate is a test that rejects a denylist of names (`schema`, `artifact`, `compiled`,
`toJSON`, `reportHash`). That is sound while the runtime's interface is reviewed beside it, but it is
subtraction: a member the runtime adds is forwarded until someone classifies it. The follow-up is to
construct the handle from an allow-list of the members the preview states, so an unclassified member
is absent by default (`docs/architecture/boundaries.md`, "Deferred structural splits").

## Options considered

- **Authoring inside the compiler package.** The compiler already owns the metaschema predicates,
  so the store could live beside them. Rejected: the compiler is exactly what the client-bundle gate
  exists to keep out of a client, and the two packages have different audiences and different
  lifecycles — a build tool versus an editor. It would also put React-adjacent authoring concerns on
  the compiler's dependency graph.
- **Authoring inside the React bindings.** The first consumer is a React UI, so the store could be a
  hook. Rejected: the store has no UI, and a host may be Vue, Svelte, a desktop shell or a test. A
  framework-free store with `getState`/`subscribe` serves all of them; a React binding subscribes to
  it without the package depending on React.
- **A preview that returns the artifact it compiled.** Convenient for a host that wants to render
  with the runtime directly. Rejected: that artifact was compiled from a single-locale fallback, so
  shipping it publishes a document the strict compile refuses, and a `reportHash` over it reads as
  evidence of a build that never happened. Opacity is the only property a caller cannot accidentally
  break.
- **Relaxing `compile()` with a locale flag.** Rejected: it would put the preview's leniency on the
  deployment path, and every caller of `compile()` would have to be trusted not to pass it. One
  strict compile, one fallback that cannot escape a closure.
- **Storing the published field set in the store.** Rejected: a stored set is a second copy of a
  fact the baseline and the document already state, and it drifts the first time undo moves the
  document. Deriving it per dispatch costs one intersection.

## Consequences

- `pnpm packages:check` (publint and attw) and the packed-consumer `tsc --strict` case cover the
  new manifest, so the packed surface is proven, not asserted. `tools/verify-client-bundle.ts`
  carries the builder beside the compiler as a forbidden marker, so both client gates prove the
  builder is absent from their bundles.
- A host writes documents by dispatch, and the store's vocabulary is a closed command union: a new
  authoring capability is a new variant, which fails the typecheck until every consumer handles it.
  Gate and screen rules keep their own compiled wire shapes and are not command-authored.
- The builder's refusals reuse the compiler's predicates, so a rule added to the metaschema or the
  layout grammar reaches the editor without a second implementation. The corollary is that the
  builder is versioned in lockstep with the compiler it reads.
- A dispatch whose candidate reaches the compile stage compiles it once. Its preview reuses that
  artifact when the draft is its own single-locale preview source; every other preview compiles its
  fallback once. These
  are the prices of live diagnostics over a draft, paid by the author's machine rather than by a
  device.
- Client bundles stay as they are: no builder, no compiler, no authoring vocabulary. The gate that
  enforces it is a marker list, so the builder's absence is checked with the compiler's rather than
  by a second mechanism.
