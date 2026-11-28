# Axiom documentation

Start with [Capabilities](./capabilities.md): one row per capability, the fixture or test that
proves it, the page that teaches it, and an honest status. If the row says shipped, follow the
page; if it says partial or not in v1, the page states the limit and the workaround.

Axiom is a library you embed. It compiles a document, evaluates one record and renders nothing.
Configuration, data, access, rules and state meet in one pure evaluation; the boundary is stated
once in [Architecture: boundaries](./architecture/boundaries.md).

## Thirty minutes

Read [Capabilities](./capabilities.md) for the shape of the product, then
[Your first form in ten minutes](./integration/first-form.md) to compile a document, evaluate a
record and paint it with the headless hooks. If you are hosting a real form, continue to
[Host a form](./integration/host-a-form.md); if you are authoring the document, start at
[Getting started](./authoring/getting-started.md).

## A week

The role map has five roles, and each opens the page that answers that role's first question.

### App developer

| Read                                                                                        | Why                                                                         |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [Your first form in ten minutes](./integration/first-form.md)                               | Compile, evaluate and render the smallest working form.                     |
| [Host a form](./integration/host-a-form.md)                                                 | The full binding surface: rows, wizard, errors, React Native and styling.   |
| [Public forms](./integration/public-forms.md)                                               | Anonymous public consent forms, fail-closed overlays and signature capture. |
| [Scheduling availability](./integration/scheduling-availability.md)                         | Dependent host option sources, cursor paging and conflict recovery.         |
| [A partly held record](./integration/host-a-form.md#a-record-the-backend-only-partly-holds) | Redacted, masked and write-only values, and what the page says instead.     |
| [Host a workflow](./integration/host-a-workflow.md)                                         | One artifact per stage, the review and gate patterns, and who owns what.    |
| [Configurators](./authoring/configurators.md)                                               | Conditional options, authored alternatives, and confirming a write.         |
| [Custom components](./integration/custom-components.md)                                     | Bring your own design system and stop at the headless hooks.                |
| [Capabilities](./capabilities.md)                                                           | Check a feature before you design around it.                                |

### Platform engineer

| Read                                                      | Why                                                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [Architecture: layers](./architecture/layers.md)          | Which package or door to install, and what each level may depend on.                      |
| [Extensibility](./architecture/extensibility.md)          | Every host seam, its status (open, closed by design or gap), and the test that proves it. |
| [Backend and guards](./integration/backend-and-guards.md) | Untrusted submissions, server-tier rules, external facts and replay.                      |
| [Offline artifacts](./integration/offline-artifacts.md)   | Admission, table pins, readiness and the seven-year record.                               |
| [Offline SQL](./integration/offline-sql.md)               | The device store: artifacts, datasets, drafts, sealed reports and the submission queue.   |
| [Versioning](./integration/versioning.md)                 | The five version numbers to pin and what each one guarantees.                             |

### Designer

| Read                                                      | Why                                                                              |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Layout](./authoring/layout.md)                           | Sections, groups, columns, wizard, collapse and responsive behaviour.            |
| [Fields and controls](./authoring/fields-and-controls.md) | Which control a primitive admits, and what has no control in v1.                 |
| [Host a form](./integration/host-a-form.md)               | The markup, accessibility relations and token sheet the reference adapter ships. |
| [Localisation](./authoring/localisation.md)               | Plural text, Chinese and Arabic scripts, RTL and the completeness rule.          |

### Administrator

| Read                                                        | Why                                                                           |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Admin Studio](./integration/admin-studio.md)               | The authoring store, its React bridge, preview, scenarios and publish gate.   |
| [Publishing](./authoring/publishing.md)                     | The evidence a rule needs before it publishes, and the `axiom-cli test` gate. |
| [Rules and validation](./authoring/rules-and-validation.md) | Every rule kind, scope and severity, and what each one decides.               |
| [Localisation](./authoring/localisation.md)                 | How a catalogue is declared, completed and checked.                           |

### Auditor

| Read                                                    | Why                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------- |
| [Assurance](./architecture/assurance.md)                | Each guarantee, the test that proves it, and the open gaps.      |
| [Offline artifacts](./integration/offline-artifacts.md) | Lookup provenance, signatures and the retained record.           |
| [Versioning](./integration/versioning.md)               | The v1 answer lock, retention and what an audit trail must keep. |
| [RBAC and access](./integration/rbac-and-access.md)     | What the engine proves about access, and what stays the host's.  |

## Indexes and reference

| Page                                               | What it holds                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Authoring](./authoring/README.md)                 | The document ladder, fields, layout, dates, media, signatures and publishing.                                                                                                                                                                                                                                                                                                                              |
| [Integrate](./integration/README.md)               | The five-minute path, [your first form](./integration/first-form.md), [hosting a form](./integration/host-a-form.md), [public forms](./integration/public-forms.md), [scheduling availability](./integration/scheduling-availability.md), [hosting a workflow](./integration/host-a-workflow.md), [custom components](./integration/custom-components.md) and [offline SQL](./integration/offline-sql.md). |
| [Expr](./expr/README.md)                           | [The language on one page](./expr/language.md), the [guide](./expr/guide.md), [cookbook](./expr/cookbook.md), [spreadsheet translation](./expr/from-spreadsheets.md), [diagnostics](./expr/diagnostics.md), [language changelog](./expr/CHANGELOG.md) and [one page per built-in](./expr/reference/README.md).                                                                                             |
| [llms.txt](./llms.txt)                             | The generated authoring contract: built-ins, diagnostics, control matrix and metaschema.                                                                                                                                                                                                                                                                                                                   |
| [Architecture](./architecture/boundaries.md)       | [Boundaries](./architecture/boundaries.md), [adoption ladder](./architecture/adoption-ladder.md), [layers](./architecture/layers.md), [extensibility](./architecture/extensibility.md), [comparisons](./architecture/comparisons.md), [quality plan](./architecture/quality-plan.md), [assurance](./architecture/assurance.md) and [mutation testing](./architecture/mutation-testing.md).                 |
| [Design records](./adr/0001-axiom-expr-not-cel.md) | [Why Expr is not CEL](./adr/0001-axiom-expr-not-cel.md), [why plural selection is vendored](./adr/0002-plural-selection.md), and [why the builder is a package](./adr/0003-axiom-builder-package.md).                                                                                                                                                                                                      |
| [Release](./release.md)                            | The release PR, tag, publish environment and repository settings.                                                                                                                                                                                                                                                                                                                                          |

## How these pages are checked

Every fenced `axiom` and `axiom-schema` block under `docs/` is executed by `pnpm docs:check`.
Every fenced TypeScript block under `docs/integration/`, and under the guide pages
`tools/extract-doc-snippets.ts` names beside it (today the configurator recipe), is extracted and
typechecked against the packed tarballs by `pnpm test`. A page that states a result the
runtime does not produce fails the build. The integration guides' prose claims about engine behaviour
are also executed by `test/integration-guide-claims.test.ts`.

The Capabilities page is the one place that states status. It cites the proving test beside every
row, and `test/docs/prose-claims.test.ts` resolves those cited paths and checks the page's count and
CLI claims against the live registries so a rename or deleted test fails in the same diff.
