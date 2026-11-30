# Architecture

Axiom is a layered, I/O-free TypeScript library built around one closed document contract and one pure evaluation function that produces identical canonical reports across Node, browsers, and Hermes. Each layer publishes narrow, independently installable package doors so hosts adopt only the runtime, bindings, renderer, or authoring surface they need without pulling build-time or UI dependencies into client bundles.

## Navigation

| Document                                                                   | What it covers                                                                                                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| [Boundaries](./boundaries.md)                                              | What Axiom owns vs. what the integrating application owns, access-as-presentation, one owner per fact, and compile-time refusals      |
| [Layers](./layers.md)                                                      | The package and subpath-door architecture (levels 0–8), dependency rules, and customisation contracts at every layer                  |
| [Adoption ladder](./adoption-ladder.md)                                    | The five consumer rungs (`L0`–`L4`), allowed dependency graph, assembled bundle sizes, and per-door gzipped wire budgets              |
| [Extensibility](./extensibility.md)                                        | Complete seam-by-seam inventory of open extension points, closed vocabularies, and accepted gaps with executable proofs               |
| [Assurance](./assurance.md)                                                | The seven core guarantees, host-owned seams, threat/attack table, and the public-surface tests that prove each claim                  |
| [Quality plan](./quality-plan.md)                                          | Correctness, robustness, performance, usability, and adoption metrics with their gates, thresholds, and CI lanes                      |
| [Mutation testing](./mutation-testing.md)                                  | Stryker mutation scope, sentinel self-check, equivalent-mutant triage, and baseline threshold                                         |
| [Comparisons](./comparisons.md)                                            | Architectural comparison with JSON Forms, RJSF, SurveyJS, Form.io, RHF, TanStack Form, AJV, Zod, CEL, OPA, and UI primitive libraries |
| [ADR 0001 — Axiom Expr v1](../adr/0001-axiom-expr-not-cel.md)              | Why Axiom defines its own total expression language instead of embedding CEL                                                          |
| [ADR 0002 — Plural selection](../adr/0002-plural-selection.md)             | Why plural rules come from a vendored CLDR registry rather than host `Intl.PluralRules`                                               |
| [ADR 0003 — Authoring store package](../adr/0003-axiom-builder-package.md) | Why `@azx-pbc/axiom-builder` is a standalone host-side package and why `compilePreview` is opaque                                     |
| [Releases](../release.md)                                                  | Lockstep versioning, the release-please PR flow, the three-job OIDC publish workflow, and recovery procedures                         |
