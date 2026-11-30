# Axiom documentation

Define form schemas, validation rules, layouts, and translations once in JSON or YAML, then compile them into a deterministic artifact that evaluates identically on servers, browsers, and React Native (Hermes). Your application fetches data, enforces authentication and authorization, and persists submissions while Axiom handles exact decimal and money math, civil dates, rules, gates, and canonical hashing. Render forms with headless React 19 hooks, use the drop-in Web and React Native renderers, or embed the authoring store and rule-builder UI inside your own Admin Studio.

## Quick install

All eight packages are published on npm (ESM-only, Node `>=24`, React `^19.0.0`):

```sh
pnpm add @azx-pbc/axiom @azx-pbc/axiom-compiler react@^19
```

### Which package do I install?

| Package                       | When to install it                                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `@azx-pbc/axiom`              | Convenience entry point combining `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-react`.                                            |
| `@azx-pbc/axiom-compiler`     | Build-time and server-side compiler, dataset compiler, scenario runner, and `axiom-cli`. Keep out of client bundles.              |
| `@azx-pbc/axiom-runtime`      | Core stateless evaluator, stateful engine, access overlay resolver, and canonical hashing (no React dependency).                  |
| `@azx-pbc/axiom-react`        | Headless React 19 hooks (`FormProvider`, `useField`, `useFieldArray`, `useWizard`, `useFormatMessage`) for custom design systems. |
| `@azx-pbc/axiom-web`          | Drop-in React 19 web renderer (`RenderedForm`, controls, nine-locale copy, CSS tokens, and capture panels).                       |
| `@azx-pbc/axiom-native`       | Drop-in React Native renderer (`>=0.78`, optional Expo `>=53`) with runtime theming and native accessibility projection.          |
| `@azx-pbc/axiom-builder`      | Framework-free authoring store with undo/redo, live preview, translation tracking, and revision diffing.                          |
| `@azx-pbc/axiom-form-builder` | Controlled React 19 rule-builder, rule-list, condition, validation, and message-editor components over `@azx-pbc/axiom-builder`.  |

## Start here

<div class="grid cards" markdown>

-   **First form in 10 minutes**

    ---

    Compile a schema, evaluate a record, and render a working React form with headless hooks.

    [Build your first form](./integration/first-form.md)

-   **Author a schema**

    ---

    Walk up the schema ladder from a four-field document to layouts, rules, datasets, and translations.

    [Authoring getting started](./authoring/getting-started.md)

-   **Capabilities & comparisons**

    ---

    Check what ships today, what is host-owned, and how Axiom compares with other form and rule engines.

    [Capabilities](./capabilities.md) · [Comparisons](./architecture/comparisons.md)

-   **Expr v1 language**

    ---

    Write deterministic expressions for validations, computed values, gates, and conditional visibility.

    [Expr v1 guide](./expr/guide.md)

</div>

## Guides by role

=== "App developer"

    | Guide | What you will learn |
    | --- | --- |
    | [First form in ten minutes](./integration/first-form.md) | Compile, evaluate, and render a minimal working form. |
    | [Host a form](./integration/host-a-form.md) | Full React binding surface: repeating rows, wizards, errors, and styling. |
    | [React Native integration](./integration/react-native.md) | Render compiled forms on iOS and Android with `@azx-pbc/axiom-native`. |
    | [Custom components](./integration/custom-components.md) | Connect your own design system using headless React hooks. |
    | [Public forms](./integration/public-forms.md) | Anonymous consent forms, fail-closed access overlays, and signature capture. |
    | [Scheduling & availability](./integration/scheduling-availability.md) | Dependent host option loaders, cursor paging, and conflict recovery. |
    | [Partly held records](./integration/host-a-form.md#a-record-the-backend-only-partly-holds) | Handle redacted, masked, and write-only fields cleanly in the UI. |
    | [Host a workflow](./integration/host-a-workflow.md) | Coordinate multi-stage forms, reviews, and gate verdicts across host stages. |
    | [Configurators](./authoring/configurators.md) | Conditional option availability, authored suggestions, and staged writes. |
    | [Capabilities](./capabilities.md) | Verify support and host responsibilities before designing a feature. |

=== "Form author & PM"

    | Guide | What you will learn |
    | --- | --- |
    | [Authoring getting started](./authoring/getting-started.md) | Schema structure from minimal JSON/YAML to production forms. |
    | [Fields and controls](./authoring/fields-and-controls.md) | Wire primitives, control hints, options, and validation bounds. |
    | [Rules and validation](./authoring/rules-and-validation.md) | Validation, visibility, requiredness, gates, screens, and severities. |
    | [Layout](./authoring/layout.md) | Sections, groups, columns, wizards, callouts, and summary cards. |
    | [Computed fields](./authoring/computed-fields.md) | Derived values, default computations, and auditable overrides. |
    | [Configurators](./authoring/configurators.md) | Dynamic option filtering and guided alternatives for end users. |
    | [Publishing](./authoring/publishing.md) | Embedded test cases, scenario suites, and pre-publish readiness checks. |
    | [Expr v1 guide](./expr/guide.md) | Task-oriented walkthrough of the expression language. |
    | [From spreadsheets](./expr/from-spreadsheets.md) | Translate common spreadsheet formulas into Expr v1 expressions. |

=== "Platform engineer"

    | Guide | What you will learn |
    | --- | --- |
    | [Architecture layers](./architecture/layers.md) | Package layering, subpath exports, and allowed dependencies. |
    | [Architecture boundaries](./architecture/boundaries.md) | What Axiom owns versus what your host application owns. |
    | [Extensibility](./architecture/extensibility.md) | Open extension seams, closed contracts, and deliberate limits. |
    | [Backend and guards](./integration/backend-and-guards.md) | Untrusted submission parsing, server-tier rules, external context, and replay. |
    | [Offline artifacts](./integration/offline-artifacts.md) | Artifact admission, dataset pins, readiness checks, and long-term retention. |
    | [Offline SQL](./integration/offline-sql.md) | Device storage schema for artifacts, datasets, drafts, reports, and queues. |
    | [Hermes parity](./integration/hermes-parity.md) | Byte-identical execution across Node, browsers, and Hermes V1. |
    | [Versioning](./integration/versioning.md) | Package semver, schema versions, dataset versions, and upgrade policies. |

=== "Designer"

    | Guide | What you will learn |
    | --- | --- |
    | [Layout](./authoring/layout.md) | Sections, groups, responsive columns, wizards, and collapsible containers. |
    | [Fields and controls](./authoring/fields-and-controls.md) | Control matrix and semantic hints across Web and Native renderers. |
    | [Host a form](./integration/host-a-form.md) | Semantic HTML, ARIA relationships, focus management, and CSS tokens. |
    | [Localisation](./authoring/localisation.md) | Plural rules, RTL scripts, and translation completeness checks. |

=== "Administrator"

    | Guide | What you will learn |
    | --- | --- |
    | [Admin Studio](./integration/admin-studio.md) | Embed the headless builder store, visual rule editors, preview, and publish gate. |
    | [Publishing](./authoring/publishing.md) | Verify branch coverage with `axiom-cli test` before releasing changes. |
    | [Rules and validation](./authoring/rules-and-validation.md) | Rule kinds, scopes, severities, and gate/screen evaluation behavior. |
    | [Localisation](./authoring/localisation.md) | Manage multi-locale message catalogues and close translation gaps. |

=== "Auditor"

    | Guide | What you will learn |
    | --- | --- |
    | [Assurance](./architecture/assurance.md) | Security and determinism guarantees, proving suites, and open gaps. |
    | [Offline artifacts](./integration/offline-artifacts.md) | Lookup provenance, signature digests, and seven-year audit records. |
    | [Versioning](./integration/versioning.md) | Expr v1 answer lock, schema retention, and deterministic replay. |
    | [RBAC and access](./integration/rbac-and-access.md) | Access overlay semantics and the server-side authorization boundary. |

## Documentation map

| Section                                            | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Capabilities](./capabilities.md)                  | Feature-by-feature status matrix with proofs and links to guides.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [Authoring](./authoring/README.md)                 | [Getting started](./authoring/getting-started.md), [fields and controls](./authoring/fields-and-controls.md), [layout](./authoring/layout.md), [rules](./authoring/rules-and-validation.md), [dates and times](./authoring/dates-and-times.md), [media](./authoring/media-and-attachments.md), [signatures](./authoring/signature-capture.md), [localisation](./authoring/localisation.md), [configurators](./authoring/configurators.md), and [publishing](./authoring/publishing.md).                                                                                                                                                                                                                                                                                           |
| [Integration](./integration/README.md)             | [Five-minute overview](./integration/README.md), [first form](./integration/first-form.md), [host a form](./integration/host-a-form.md), [React Native](./integration/react-native.md), [custom components](./integration/custom-components.md), [public forms](./integration/public-forms.md), [scheduling](./integration/scheduling-availability.md), [host a workflow](./integration/host-a-workflow.md), [Admin Studio](./integration/admin-studio.md), [backend and guards](./integration/backend-and-guards.md), [RBAC and access](./integration/rbac-and-access.md), [offline artifacts](./integration/offline-artifacts.md), [offline SQL](./integration/offline-sql.md), [output safety](./integration/output-safety.md), and [versioning](./integration/versioning.md). |
| [Expr v1](./expr/README.md)                        | [Language summary](./expr/language.md), [guide](./expr/guide.md), [cookbook](./expr/cookbook.md), [from spreadsheets](./expr/from-spreadsheets.md), [diagnostics](./expr/diagnostics.md), [changelog](./expr/CHANGELOG.md), and [built-in function reference](./expr/reference/README.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [Authoring contract (`llms.txt`)](./llms.txt)      | Machine- and human-readable reference of built-ins, diagnostics, control matrix, and metaschema.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [Architecture](./architecture/boundaries.md)       | [Boundaries](./architecture/boundaries.md), [adoption ladder](./architecture/adoption-ladder.md), [layers](./architecture/layers.md), [extensibility](./architecture/extensibility.md), [comparisons](./architecture/comparisons.md), [quality plan](./architecture/quality-plan.md), [assurance](./architecture/assurance.md), and [mutation testing](./architecture/mutation-testing.md).                                                                                                                                                                                                                                                                                                                                                                                       |
| [Design records](./adr/0001-axiom-expr-not-cel.md) | [0001: Why Expr v1 instead of CEL](./adr/0001-axiom-expr-not-cel.md), [0002: Vendored plural selection](./adr/0002-plural-selection.md), and [0003: Headless builder package](./adr/0003-axiom-builder-package.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [Release process](./release.md)                    | Lockstep releases, publish workflow, OIDC provenance, and repository configuration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
