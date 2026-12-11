# Architecture

Axiom is a layered, I/O-free TypeScript library built around a single closed document contract and a pure evaluation function that produces identical canonical reports across Node, browsers, and Hermes. Each layer publishes narrow, independently installable package entry points so your app pulls in only the runtime, bindings, renderer, or authoring surface it needs without shipping build-time or UI code in client bundles.

## Navigation

| Document                                                                  | What it covers                                                                                                                                |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [Boundaries](./boundaries.md)                                             | What Axiom owns vs. what your application owns, access overlays as presentation, single source of truth per contract, and compile-time checks |
| [Layers](./layers.md)                                                     | Package and subpath export architecture (levels 0 to 8), dependency rules, and customization contracts at every layer                         |
| [Adoption ladder](./adoption-ladder.md)                                   | Five consumer rungs (`L0` to `L4`), allowed dependency graph, assembled bundle sizes, and per-entry gzipped budgets                           |
| [Extensibility](./extensibility.md)                                       | Seam-by-seam inventory of open extension points, closed vocabularies, and accepted gaps with executable tests                                 |
| [Assurance](./assurance.md)                                               | Seven core guarantees, application-owned boundaries, threat/attack matrix, and the public-surface tests that verify each claim                |
| [Quality plan](./quality-plan.md)                                         | Correctness, robustness, performance, usability, and adoption metrics with their gates, thresholds, and CI lanes                              |
| [Mutation testing](./mutation-testing.md)                                 | Stryker mutation scope, sentinel self-check, equivalent-mutant triage, and baseline threshold                                                 |
| [Comparisons](./comparisons.md)                                           | Architectural comparison with JSON Forms, RJSF, SurveyJS, Form.io, RHF, TanStack Form, AJV, Zod, CEL, OPA, and UI primitive libraries         |
| [ADR 0001: Axiom Expr v1](../adr/0001-axiom-expr-not-cel.md)              | Why Axiom defines its own total expression language instead of embedding CEL                                                                  |
| [ADR 0002: Plural selection](../adr/0002-plural-selection.md)             | Why plural rules come from a vendored CLDR registry instead of host `Intl.PluralRules`                                                        |
| [ADR 0003: Authoring store package](../adr/0003-axiom-builder-package.md) | Why `@azx-pbc/axiom-builder` is a standalone host-side package and why `compilePreview` is opaque                                             |
| [ADR 0004: Bounded regex preflight](../adr/0004-regex-work-bounds.md)     | Why every `matches` call passes a subject cap, a static ambiguity scan and a work ceiling before the engine runs                              |
| [Releases](../release.md)                                                 | Lockstep versioning, the release-please PR flow, the three-job OIDC publish workflow, and recovery procedures                                 |
