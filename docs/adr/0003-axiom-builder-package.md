# ADR 0003: Separate authoring store package and opaque previews

- **Status:** Accepted (2026-11-22)
- **Workspace note:** The workspace has since expanded from 4 to 8 lockstep packages (`web`,
  `native`, `form-builder`, and `axiom` joined alongside `runtime`, `compiler`, `react`, and
  `builder`). The one-way dependency and preview-opacity decisions below remain in force.
- **Authors:** anyone embedding Axiom inside a form or process builder; implementers read on.
- **Applies to:** `@azx-pbc/axiom-builder`, the package graph, and client bundle checks.
- **Normative clauses:** `MODEL-3.1.1` to `MODEL-3.1.4`, `MODEL-6.1.3`, `RULES-5.1.2`,
  `EVOL-3.1.1` to `EVOL-3.1.3`

## Context

Embedding Axiom inside a low-code admin studio lets authors edit a schema document in a UI: add a
field, place it in the layout, translate labels, write or retire rules, undo changes, and preview the
form before publishing. Three constraints determine where that code belongs and what it may return:

1. **Client bundles must exclude the compiler and authoring packages.** Client builds verify via
   source maps and bundle scans that neither the compiler nor authoring code enters production device
   bundles. Documents compile at build time or on the server, and devices receive compiled artifacts.
2. **Draft state is more permissive than `compile()`.** `compile()` requires complete translations
   and valid expressions everywhere. While editing a bilingual form, drafts routinely have missing
   translations or unfinished expressions. Structural errors (duplicate IDs, unknown properties,
   deleting a published field) must be rejected immediately, while incomplete expressions and missing
   translations should remain attached as live diagnostics.
3. **Previews must not be mistaken for publishable artifacts.** Previewing an incomplete draft
   requires filling missing translations from the default locale. If a preview API returned a
   `CompiledSchema` or `reportHash`, callers could accidentally deploy or archive that relaxed copy.

## Decision

**`@azx-pbc/axiom-builder` is a dedicated leaf package.** It depends only on `@azx-pbc/axiom-compiler`
and `@azx-pbc/axiom-runtime`, has no React dependency, sets `sideEffects: false`, and uses a strict
one-way dependency graph:

```
builder -> compiler -> runtime <- react
```

Lint rules enforce this boundary: `runtime`, `compiler`, `react`, and client apps cannot import
`builder`, and `builder` cannot import React or DOM/Node/clock/`Intl` globals.

**The store validates commands using compiler predicates and attaches live diagnostics.** Structural
violations (closed-shape schema checks, layout containment, `colSpan`, duplicate IDs) reject the
command without mutating state. Everything else (expression errors, unresolved references, cycles,
duplicate writers, missing translations) commits as an undo step with diagnostics attached.
Published field status is derived on each dispatch from `PublishedBaseline` and the draft, so it
cannot drift; published fields only allow `deprecateField`.

**`compilePreview` returns an opaque handle.** It constructs a locale fallback copy of the
draft, compiles it inside a closure, and returns `{ ok, previewOnly, sourceHash, datasetHash, state,
translationGaps, evaluatePreview, createPreviewEngine }` plus the binding facts a form session
needs: `schemaId`, `fields`, `locales`, `defaultLocale`, `primaryGateId`, `contextRoots`,
`ruleReads`, `ruleTargets`, `formatMessage`, `hasMessage`, `resolveLocale` and `evaluateLayout`.
Those binding facts are draft facts, not artifact facts, which is why the handle states them while
still exposing no `schema`, `artifact`, `reportHash` or `behaviorHash`. A React host can therefore
mount the handle as a `<PreviewFormProvider>` source without the builder depending on React.
`report()`, `preview()` and `explainField()` return digest-free preview views. Locale selection uses
`resolveSchemaLocale` from the runtime so previews match shipped artifacts, and the catalogue those
requests resolve against is the set of languages the fallback actually paints: a request for a
language the draft holds no text in is answered with the one the form is written in, so `lang` and
`dir` describe the words on screen. `sourceHash` and `datasetHash` are what a mounted session
compares: a recompile for another locale is the same draft against the same tables and repaints the
open session, while a moved identity is a different behaviour and is refused in place.

Handle opacity narrows the runtime `Engine` interface with an explicit allow-list: the digest-free
members are picked from `Engine`, the report-bearing ones are re-declared with a digest-free body,
and both preview adapters forward every member by name behind a `satisfies` clause, so a member
the runtime gains stays out of a preview until it is classified (`docs/architecture/boundaries.md`).
The handle-level denylist assertions (`schema`, `artifact`, `compiled`, `toJSON`, `reportHash`)
remain as the independent check that no artifact reaches a caller.

## Options considered

- **Put authoring inside `@azx-pbc/axiom-compiler`.** Rejected: the compiler and editor have
  different lifecycles and audiences (CLI/build tool vs. interactive UI store), and keeping them
  separate keeps authoring state out of build-time pipelines.
- **Put authoring inside `@azx-pbc/axiom-react`.** Rejected: the store is framework-agnostic
  (`getState`/`subscribe`) and serves Vue, Svelte, desktop shells, or tests without requiring React.
- **Return the compiled artifact from preview.** Rejected: preview artifacts use locale
  fallbacks that fail strict `compile()`. Returning an artifact or `reportHash` would let callers
  accidentally deploy a non-publishable build.
- **Add a lenient locale flag to `compile()`.** Rejected: keeping leniency isolated inside an opaque
  preview closure ensures strict compilation stays the only deployment path.
- **Store the published field set inside store state.** Rejected: deriving it from the baseline and
  draft on each dispatch prevents undo/redo drift.

## Consequences

- `pnpm packages:check` (`publint` and `attw`) and packed-consumer `tsc --strict` verify the package
  surface. `tools/verify-client-bundle.ts` checks for both the compiler and builder markers in client
  bundles.
- Mutations flow through a discriminated command union, so new authoring actions are checked
  exhaustively at compile time.
- Reusing compiler predicates means schema and layout checks automatically reach the editor; the
  builder stays versioned in lockstep with the compiler.
- Valid dispatches compile once for live diagnostics, and previews reuse that artifact when no
  locale fallback is needed.
