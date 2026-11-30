# Axiom

Axiom is a deterministic form, rule, and expression engine for TypeScript. You author fields, validation rules, layouts, datasets, and translations once in JSON or YAML, compile them into a static artifact, and evaluate that artifact identically across Node servers, browsers, and React Native (Hermes).

Your application owns data fetching, authentication, authorization, and persistence. Axiom handles exact decimal and money math, civil dates, rules, gates, screens, canonical SHA-256 hashing, and UI state derivation. Access overlays control UI presentation and consistency; the server always remains the security boundary that redacts on read and authorizes on write.

Read the full documentation at **[azx-pbc-oss.github.io/axiom](https://azx-pbc-oss.github.io/axiom/)**.

## Packages

All eight packages are published on npm at lockstep versions with OIDC Trusted Publishing and Sigstore provenance. Every package is ESM-only and requires Node `>=24`.

| Package                                                            | Role                                                                                                       | Peer dependencies                                                |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [`@azx-pbc/axiom`](./packages/axiom/README.md)                     | Convenience entry combining `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-react`.                           | `react@^19.0.0`                                                  |
| [`@azx-pbc/axiom-compiler`](./packages/compiler/README.md)         | Build-time schema and dataset compiler, scenario runner, and `axiom-cli`. Keep out of client bundles.      | None                                                             |
| [`@azx-pbc/axiom-runtime`](./packages/runtime/README.md)           | Core evaluator, stateful engine, access resolver, canonical hashing, and offline admission.                | None                                                             |
| [`@azx-pbc/axiom-react`](./packages/react/README.md)               | Headless React 19 hooks (`FormProvider`, `useField`, `useFieldArray`, `useWizard`, `useFormatMessage`).    | `react@^19.0.0`                                                  |
| [`@azx-pbc/axiom-web`](./packages/web/README.md)                   | Drop-in React 19 web renderer (`RenderedForm`, controls, nine-locale copy, CSS tokens, capture panels).    | `react@^19.0.0`, `react-dom@^19.0.0`                             |
| [`@azx-pbc/axiom-native`](./packages/native/README.md)             | Drop-in React Native renderer with runtime theming, nine-locale copy, and native accessibility projection. | `react@^19.0.0`, `react-native>=0.78.0`, optional `expo>=53.0.0` |
| [`@azx-pbc/axiom-builder`](./packages/builder/README.md)           | Framework-free authoring store with undo/redo, live preview, translation gaps, and revision diffing.       | None                                                             |
| [`@azx-pbc/axiom-form-builder`](./packages/form-builder/README.md) | Controlled React 19 rule-builder, rule-list, condition, validation, and message-editor components.         | `react@^19.0.0`                                                  |

See the [adoption ladder](./docs/architecture/adoption-ladder.md) and [architecture boundaries](./docs/architecture/boundaries.md) to pick the right layer for your app.

## Quickstart

Install the combined runtime/React package and the build-time compiler:

```sh
pnpm add @azx-pbc/axiom @azx-pbc/axiom-compiler react@^19
```

Save the following snippet as `quickstart.mts` and run `node quickstart.mts` on Node `>=24`. It compiles a schema document, evaluates a record against a rule, and projects the layout into a host-neutral render tree:

```ts
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluatePresentation, renderLayout } from '@azx-pbc/axiom';

const document = {
  schemaId: 'note',
  schemaVersion: 1,
  exprVersion: 1,
  messages: { 'form.title': { en: 'Note' }, 'rule.note': { en: 'Enter a note' } },
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  layout: [
    { kind: 'section', titleKey: 'form.title', children: [{ kind: 'field', fieldId: 'f_note' }] },
  ],
  rules: [
    {
      ruleId: 'r_note',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'rule.note',
      expr: 'len(f_note) > 0',
    },
  ],
};

const compiled = compile(JSON.stringify(document));
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
const record = { values: { f_note: 'hello' } };
const report = evaluate(compiled.schema, record, { tier: 'client' });
const nodes = renderLayout({
  layout: evaluatePresentation(compiled.schema, record, { tier: 'client' }),
  fields: compiled.schema.fields,
  translate: (key) => key, // a host passes its message formatter here
});
console.log(report.status, report.rules[0]?.status, nodes[0]?.kind); // PASS PASS section
```

`compile()` accepts restricted JSON text (or YAML via `compileYaml()`), and `evaluate()` expects a wire-contract record. Neither reads the system clock, network, or host locale database; `@azx-pbc/axiom-web` and `@azx-pbc/axiom-native` format display text using bundled nine-locale tables with zero `Intl` calls so output stays identical across Node, browsers, and Hermes.

Ready to render a form? Continue with [First form in ten minutes](./docs/integration/first-form.md), [Host a form on Web](./docs/integration/host-a-form.md), or [React Native integration](./docs/integration/react-native.md).

## Server rendering

`@azx-pbc/axiom-react` and `@azx-pbc/axiom-web` support server rendering without a DOM. Neither package touches `window`, `document`, `matchMedia`, `localStorage`, or `requestAnimationFrame` during import or render, and `FormProvider` defaults its element-id prefix to React's `useId()` so server HTML and client hydration match. In `@azx-pbc/axiom-web`, `applyTheme` is a no-op when `document` is absent.

Keep two hydration rules in mind:

- Hydrate with the same compiled artifact, initial record, access overlay/entries, and locale used to render the server HTML.
- Async host option loaders (`useAsyncOptions`) run after mount rather than during render, so server markup renders idle state before transitioning to `loading` on the client.

## Documentation

Browse the [documentation home](./docs/README.md) or jump straight to a guide:

### Getting started and authoring

- [Capabilities](./docs/capabilities.md) — feature-by-feature status matrix with proofs and host boundaries.
- [Architecture boundaries](./docs/architecture/boundaries.md) — what Axiom owns versus what your application owns.
- [Adoption ladder](./docs/architecture/adoption-ladder.md) — choose between runtime-only, headless React, or shipped renderers.
- [Authoring getting started](./docs/authoring/getting-started.md) — build schemas from minimal JSON/YAML to multi-locale forms.
- [Publishing and evidence](./docs/authoring/publishing.md) — embedded test cases, scenario suites, and the `axiom-cli test` gate.
- [Expr v1 overview](./docs/expr/README.md) — [expression guide](./docs/expr/guide.md), [cookbook](./docs/expr/cookbook.md), and built-in function reference.
- [Authoring contract (`llms.txt`)](./docs/llms.txt) — generated reference of built-ins, diagnostics, controls, and metaschema for humans and AI tools.
- Example schemas: [minimal](./examples/schemas/minimal.json), [multi-locale](./examples/schemas/multi-locale.json), and [dataset](./examples/schemas/dataset.json).

### Integrating into your application

- [Five-minute integration overview](./docs/integration/README.md) — install, compile, evaluate, render, and verify publish readiness.
- [First form in ten minutes](./docs/integration/first-form.md) — end-to-end walkthrough with headless React hooks.
- [Host a form](./docs/integration/host-a-form.md) — sessions, repeating rows, wizards, accessibility, and styling.
- [React Native integration](./docs/integration/react-native.md) — render compiled forms on iOS and Android with `@azx-pbc/axiom-native`.
- [Custom components](./docs/integration/custom-components.md) — connect your own design system over `@azx-pbc/axiom-react`.
- [Public forms](./docs/integration/public-forms.md) — anonymous consent forms, fail-closed overlays, and signature capture.
- [Scheduling and availability](./docs/integration/scheduling-availability.md) — dependent host option sources, cursor paging, and conflict recovery.
- [Host a workflow](./docs/integration/host-a-workflow.md) — multi-stage forms, reviews, acknowledgments, and gate verdicts.
- [Backend and guards](./docs/integration/backend-and-guards.md) — untrusted submissions, server-tier rules, context roots, and replay.
- [RBAC and access](./docs/integration/rbac-and-access.md) — mapping host roles onto server-authoritative access overlays.
- [Offline artifacts](./docs/integration/offline-artifacts.md) — artifact admission, dataset pins, readiness, and seven-year audit trails.
- [Offline SQL](./docs/integration/offline-sql.md) — device storage for artifacts, datasets, drafts, sealed reports, and queues.
- [Hermes parity](./docs/integration/hermes-parity.md) — deterministic evaluation across Node, browsers, and Hermes V1.
- [Output safety](./docs/integration/output-safety.md) — canonical JSON output and sink-specific escaping responsibilities.
- [Versioning](./docs/integration/versioning.md) — package semver, schema versions, dataset versions, and upgrade guarantees.
- [Admin Studio](./docs/integration/admin-studio.md) — embed `@azx-pbc/axiom-builder` and `@azx-pbc/axiom-form-builder` (see also the [reference studio app](./examples/studio)).

## Contributing & Community

Interested in contributing, running the monorepo test suite, or learning about CI gates and release verification? Start with [CONTRIBUTING.md](./CONTRIBUTING.md).

- [Contributing guide](./CONTRIBUTING.md) — local toolchain, CI gates, example harnesses, Hermes parity, and release mechanics.
- [Support](./SUPPORT.md) — where to ask questions, report bugs, or file security reports.
- [Governance](./GOVERNANCE.md) — decision process and breaking-change policy.
- [Code of conduct](./CODE_OF_CONDUCT.md) — community standards and private reporting.
- [Security policy](./SECURITY.md) — vulnerability scope and private disclosure.
- [License](./LICENSE) — MIT License.
