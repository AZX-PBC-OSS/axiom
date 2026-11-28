# axiom

A schema-driven expression and rule engine, published as eight packages over one shared contract:
`@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-compiler`, `@azx-pbc/axiom-react`,
`@azx-pbc/axiom-web`, `@azx-pbc/axiom-native`, `@azx-pbc/axiom-builder`,
`@azx-pbc/axiom-form-builder`, and the composition package `@azx-pbc/axiom`. The
[adoption ladder](./docs/architecture/adoption-ladder.md) states which one to install, strip down
to, or grow into.

The engine resolves form access for presentation and consistency, never as a security boundary: the
client is untrusted, so the host API redacts on read and authorises on write
(`[ACCESS-7.1.1]`–`[ACCESS-7.1.6]`).

Licensed under the MIT license; see [`LICENSE`](./LICENSE).

Axiom is a library you embed, not a service. Your application fetches the data, decides who may see
and change it, and persists the result; Axiom compiles the configuration, evaluates it against one
record, and renders the tree the bindings or the web renderer paints. Configuration, data, access,
rules and state meet in one pure evaluation — the boundary is stated once in
[`docs/architecture/boundaries.md`](./docs/architecture/boundaries.md).

## Quickstart

Install the composition package and the build-time compiler:

```sh
pnpm add @azx-pbc/axiom @azx-pbc/axiom-compiler react@^19
```

**Registry status.** None of the eight package names is published yet, so this command currently
answers `E404` (or `ERR_PNPM_FETCH_404`) from the public registry. That is the state of the
repository, not a missing step in the command. When the first release publishes, the same `pnpm add`
resolves and installs the same manifests this checkout links. Until then, work from a checkout:

```sh
git clone https://github.com/AZX-PBC-OSS/axiom.git
cd axiom
mise install                 # Node 26.13.1 and pnpm 12.22.0
pnpm install --frozen-lockfile
pnpm typecheck               # builds every package's dist and declarations
```

The install links all eight workspace packages, so a scratch project in this tree resolves
`@azx-pbc/axiom-*` without a registry. Every package is ESM-only and states Node `>=24`; the
packages that bind or render React (`axiom`, `axiom-react`, `axiom-web`, `axiom-native`,
`axiom-form-builder`) peer on `react@^19`, `axiom-web` also peers on `react-dom@^19`, and
`axiom-native` peers on `react-native@^0.88`. There is no CommonJS or node10 door
(`docs/integration/adoption-limits.md`).

Save this as `quickstart.mts` and run it with `node quickstart.mts` on the Node 24 floor the
packages state. It compiles a document, evaluates one rule, and projects the result into the
host-neutral render tree:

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

`compile()` takes the document's **text**, not a parsed object; `evaluate()` takes a record already
in the wire contract. The report says `PASS`, and `renderLayout` returns the section and control a
design system paints. The runtime and the compiler read no clock, locale database or network;
`@azx-pbc/axiom-web` and `@azx-pbc/axiom-native` format display text from shipped nine-locale tables
and never consult `Intl` or a host locale database.

## Server rendering

`@azx-pbc/axiom-react` and `@azx-pbc/axiom-web` render on a server with no DOM. The bindings read
no `window`, `document`, `matchMedia`, `localStorage` or `requestAnimationFrame` during import or
render; `renderToString` produces the same markup twice; and the provider takes its default
element-id prefix from React's `useId()`, so server HTML and the browser's first render agree. In the
web renderer, `document` is read only by `applyTheme` (a no-op with no document) and inside effects
and event handlers, never during render.

`packages/react/src/__tests__/server-render.test.tsx` deletes the DOM globals before importing the
package graph and renders the full control set; `hydration.test.tsx` compares the server string with
the browser's first render and hydrates it. Two rules for a host:

- Hydrate with the same artifact, starting record, access answer and locale that produced the
  string. A different record is a hydration mismatch, which discards the server markup.
- Host option loaders run after mount, not during render (`useAsyncOptions`); a server string states
  the idle state and the first client paint may state `loading`. That is an update, not a mismatch.
  Do not call a loader from a server component on the renderer's behalf.

## Test utilities

There are **none** for hosts. `@azx-pbc/axiom-react` and `@azx-pbc/axiom-web` publish no `./testing`
door, no render helper and no fixture; a host tests its own components with its own test runner.
The `./testing` doors on `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-compiler` are this
repository's own measurement and parity surface, carry no host compatibility guarantee, and are not
an API to build on.

## Community

- [Contributing](./CONTRIBUTING.md) — the gate a pull request runs, and what a good change looks like.
- [Support](./SUPPORT.md) — where a question, a defect and a security report go.
- [Governance](./GOVERNANCE.md) — who decides, and how a breaking change is announced.
- [Code of conduct](./CODE_OF_CONDUCT.md) — the standards, and the private way to report a concern.
- [Security policy](./SECURITY.md) — scope, the private advisory form, and disclosure.

## Toolchain

Node `26.13.1` and pnpm `12.22.0` are pinned in `mise.toml`, and the root `package.json` declares
`packageManager: pnpm@12.22.0`. Corepack no longer ships with Node, so pnpm enforces its own pinned
version from that field and the lockfile; a clean runner only needs `mise install` (or an equivalent
Node 26.13.1 install) before the first `pnpm` command.

```sh
mise install # or install Node 26.13.1 and pnpm 12.22.0 another way
pnpm install --frozen-lockfile
```

## Dependencies

Every dependency version is pinned once in the `catalog:` block of `pnpm-workspace.yaml`; workspace
manifests reference it as `catalog:` rather than carrying a range. The one range a manifest states
is a `peerDependencies` entry (`react@^19`), because the host chooses that version. pnpm additionally
refuses a release published less than a day ago (`minimumReleaseAge`) and runs dependency install
scripts only for the packages named in `allowBuilds`, never for the whole tree.

## Gates

- `pnpm lint` — Oxlint with type-aware rules from `oxlint-tsgolint`; warnings fail the run. It runs
  the React Compiler's own validation rules (`react/*`) as errors, so a component or hook the
  compiler would have to skip fails the gate. Inside
  `packages/runtime/src`, `packages/compiler/src`, `packages/react/src` and `packages/builder/src`
  it also rejects `eval`, `new Function`, `Intl`, `Date` (which covers `Date.now()` and
  `new Date()`), `Math.random`, `window`, `document`, `process`, `Buffer`, every Node built-in
  (bare, `node:` prefixed, and each of their subpaths), and importing the compiler. The dependency
  graph is one-way, so the runtime and the compiler also reject `react`, `react-dom`,
  `react-native`, `@azx-pbc/axiom-react` and `@azx-pbc/axiom-builder`, while `packages/react/src`
  rejects `react-dom` and `react-native` and `packages/builder/src` rejects the renderers and the
  bindings: the bindings render nothing and the authoring store is headless, so neither renderer
  may become a dependency of them. `packages/compiler/src/cli.ts` and the modules under
  `packages/compiler/src/cli/` are the only sources allowed to touch Node. The Web and native
  examples reject `@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-builder` in their client sources:
  a client ships the compiled artifact, and only their own tests may call
  `compile()`.
- `pnpm format:check` — Biome formatting only; linting belongs to Oxlint, so the two never overlap.
  `pnpm format` rewrites files. The generated Expr reference pages, the diagnostics catalogue and the
  extracted doc-example corpus are excluded here because `pnpm docs:check` owns their exact bytes;
  a formatter rewriting them would fight that drift check.
- `pnpm typecheck` — `tsc -b` over the references in `tsconfig.json`, which builds each package's
  declarations and checks each example harness. Root tooling, specs and tests are checked by
  `tsconfig.tools.json`, which emits nothing (so `isolatedDeclarations` is off there) and references
  every package: package tests import their package through the entry point its manifest publishes,
  and a single `tsc -b` only builds a package before the test project if the package is a reference
  of it. A new package is listed in both `tsconfig.json` and `tsconfig.tools.json`; the reference
  graph is the build, so a package outside it is visible in the same diff that adds it.
- `pnpm deadcode:check` — knip over every workspace: unused files, exports and dependencies. A
  helper used by one module is not exported; a package the manifest does not declare is a finding.
- `pnpm packages:check` — publint and `attw --profile esm-only` over each packed package, so the
  published `exports`, types and ESM shape are checked as a consumer sees them.
- `pnpm test` — Vitest. `pretest` rebuilds declarations first, so tests resolve workspace packages
  through the entry points their manifests publish.
- `pnpm docs:check` — rebuilds the Expr reference pages, the diagnostics catalogue and
  `docs/llms.txt` from the runtime registries and the metaschema, and fails if a committed artifact
  differs by one byte; then extracts every fenced `axiom` and `axiom-schema` block under `docs/`
  into `spec/corpus/expr/doc-examples.json`, executes it against the runtime, and checks that every
  clause a registered built-in implements is cited by a corpus vector and demonstrated by one of its
  own examples; and byte-checks the integration guides' fenced TypeScript against
  `spec/corpus/integration/snippets.json`. `pnpm docs:gen` writes all of those artifacts.

The browser-safe override excludes test files: the rule assumes a module runs unmodified in a
browser and on Hermes, and a test imports `node:fs` or mounts a jsdom document to exercise the code
that does. The overrides are exercised by `pnpm lint` on the real tree, and by the package-build and
boundary rules the linter evaluates for every changed file.

## Documentation

Each package documents its own door, quickstart, public surface, failures and environment:
[`packages/runtime/README.md`](./packages/runtime/README.md),
[`packages/compiler/README.md`](./packages/compiler/README.md),
[`packages/react/README.md`](./packages/react/README.md),
[`packages/web/README.md`](./packages/web/README.md),
[`packages/native/README.md`](./packages/native/README.md),
[`packages/builder/README.md`](./packages/builder/README.md),
[`packages/form-builder/README.md`](./packages/form-builder/README.md), and
[`packages/axiom/README.md`](./packages/axiom/README.md).

Two indexes frame the set: [`docs/README.md`](./docs/README.md) is the reading map by role, and
[`docs/capabilities.md`](./docs/capabilities.md) answers "can Axiom do X?" for every capability
with the fixture or test that proves it.

- [`docs/architecture/boundaries.md`](./docs/architecture/boundaries.md) — what Axiom owns, what the
  integrating application owns, and why the split is where it is.
- [`docs/architecture/adoption-ladder.md`](./docs/architecture/adoption-ladder.md) — the five levels
  from the engine to batteries included, what each costs, and the test that proves no level needs a
  higher one.
- [`docs/authoring/getting-started.md`](./docs/authoring/getting-started.md) — the schema ladder, from
  four members to a deploying form.
- [`docs/authoring/publishing.md`](./docs/authoring/publishing.md) — the executed evidence a rule
  needs before it publishes, and the `axiom-cli test` gate a release runs.
- [`docs/expr/README.md`](./docs/expr/README.md) — what to read, and when.
- [`docs/expr/guide.md`](./docs/expr/guide.md) — the expression language, by task.
- [`docs/expr/cookbook.md`](./docs/expr/cookbook.md) — worked patterns and anti-patterns.
- [`examples/schemas/minimal.json`](./examples/schemas/minimal.json) — one field, one rule, one
  English message.
- [`examples/schemas/multi-locale.json`](./examples/schemas/multi-locale.json) — the same form with
  `locales`, `defaultLocale` and a plural (the advanced rung).
- [`examples/schemas/dataset.json`](./examples/schemas/dataset.json) — one decision table reached by
  `in_set`.

Adopting Axiom in a host application, one task per guide:

- [`docs/integration/README.md`](./docs/integration/README.md) — the five-minute path: install,
  first document, compile, evaluate, render, publish gate, plus the extension seams and the
  first-run defect record.
- [`docs/integration/first-form.md`](./docs/integration/first-form.md) — your first form in ten
  minutes: compile, evaluate and paint it with the headless hooks.
- [`docs/integration/host-a-form.md`](./docs/integration/host-a-form.md) — hosting a form in Web and
  React Native: the session, the hooks, the accessibility markup and what stays host-owned.
- [`docs/integration/public-forms.md`](./docs/integration/public-forms.md): anonymous public consent
  forms under a fail-closed `AccessOverlay`, in-document consent wording, strict signature coverage
  capture, and server-side `evaluateSubmission` verification.
- [`docs/integration/scheduling-availability.md`](./docs/integration/scheduling-availability.md):
  dependent host option sources, cursor paging, unavailable slots, and submit-time conflict recovery
  for coded slots and `timeslot` schedules.
- [`docs/integration/backend-and-guards.md`](./docs/integration/backend-and-guards.md) — stateless
  evaluation, standalone workflow guards and the declared-`context` channel an agent loop reads.
- [`docs/integration/rbac-and-access.md`](./docs/integration/rbac-and-access.md) — mapping your RBAC
  onto the server-authoritative `AccessOverlay`, and the security boundary it never replaces.
- [`docs/integration/offline-artifacts.md`](./docs/integration/offline-artifacts.md) — offline
  artifact admission, readiness, lookup provenance and the seven-year record.
- [`docs/integration/versioning.md`](./docs/integration/versioning.md) — package semver,
  `exprVersion`, `schemaVersion` and `tableVersion`: what is guaranteed, how to pin and upgrade, and
  what an audit trail must keep.
- [`docs/integration/admin-studio.md`](./docs/integration/admin-studio.md) — embedding the headless
  authoring store in an Admin Studio: the React bridge, visual rules, the two preview doors, scenario
  suites and the publish gate.
- [`examples/studio`](./examples/studio) — the reference Admin Studio over the builder, the
  compiler's scenario suites and the React bindings.
- [`docs/authoring/publishing.md`](./docs/authoring/publishing.md) — verifying a publish: embedded
  test cases, a scenario suite, `axiom-cli test --out`, and what the server re-derives.
- [`docs/release.md`](./docs/release.md) — the release PR, the tag, the publish environment, the
  bootstrap token and the repository settings the lane expects.
- [`packages/builder/README.md`](./packages/builder/README.md) — authoring a document with the
  headless store, and the opaque preview a build never mistakes for an artifact.
- [`docs/llms.txt`](./docs/llms.txt) — the generated authoring contract: built-ins, diagnostics,
  the control matrix and the metaschema, for a human or an agent filling a form.

`spec/corpus/walking-skeleton/basic.schema.json` is the arithmetic-and-reading vector: sums, exact
money, civil dates, lazy `if` and `coalesce`, an absent reading, a redacted reading, a stored
write-only reading, a computed value and a server-tier rule. Read `examples/schemas/minimal.json`
for a first schema: a single decimal field and a single validation rule, so each construct is
visible on its own. `basic.schema.json` exercises most of the language at once and is not a
tutorial.

`spec/corpus/sections/` is the multi-section vector: two gates (one switched off by `activeWhen`),
two screens (one referring with an authored reason and its parameters), both primary designations and
a server-tier rule.

`spec/corpus/business-process/` holds 37 authored fixtures; `examples/engine-node` proves four of
them end to end: `signup`, `scheduling`, `home-inspection` and `request-info`. Each directory is one source for
every target — the authored `schema.json` and dataset sources, the compiler's `artifact.json`,
the compiled `dataset.json` where the fixture declares datasets, the `fixture.json` pins, and the
`vector.json` whose report the artifact answers. `fixtures --write` and `vectors --write` apply an
authored change in two steps; its own `README.md` documents the loop.

The oracle in `spec/corpus/tools/compute_golden_hash.py` discovers every vector under `spec/corpus`
and recomputes each report without the runtime — except the ones a manifest entry records as `hand`.
A report that resolves a host table, runs a row-scoped rule, reads a capability flag or asks a
presence predicate is outside what the oracle models, so for those it replays the committed
derivation and verifies its digest, and counts them outside the golden claim. The manifest's
`uncovered` list names each such gap and the suite that owns it. `test/corpus/vector-parity.test.ts`
checks the runtime's report against the committed one and the oracle's for every vector, and leaves
the two whose reports resolved a host table to the harness that holds the store — a set it pins by
name, so a third cannot leave both gates unnoticed.

## Example harnesses

Six consumers prove the packages compose in the environments they target. They are `private`, are
never imported by `packages/*`, and use no client-specific vocabulary. Build the workspace packages
first: the examples import the `dist` entry points their manifests publish.

- `examples/engine-node` — `pnpm typecheck && pnpm --dir examples/engine-node start` compiles
  `spec/corpus/walking-skeleton/basic.schema.json` with `@azx-pbc/axiom-compiler`, evaluates
  `basic.vector.json` with `@azx-pbc/axiom-runtime`, and prints the canonical report and its
  `reportHash`. Its smoke test asserts byte parity with the independently computed golden report, so
  `pnpm test` covers it. `pnpm --dir examples/engine-node run e2e` is the assembled backend proof:
  it reads the four `spec/corpus/business-process/` fixtures through their pins, prints one report
  line each, and exits non-zero if any claim did not hold. `run fixtures` recompiles them by
  spawning the `axiom-cli` binary and byte-compares the committed files; `run vectors` re-answers each
  committed report from its artifact. The `--write` forms of both regenerate the corpus in place
  for an authored change, in that order.
- `examples/web` — `pnpm typecheck && pnpm --dir examples/web build` bundles a Vite + React 19 form
  that renders through `RenderedForm` and `HostCopyContext` from `@azx-pbc/axiom-web`, over the
  runtime and the bindings. It is the level-4 proof.
- `examples/mobile-rn-expo` — `pnpm typecheck && pnpm --dir examples/mobile-rn-expo exec expo
  export` exports the bindings and `@azx-pbc/axiom-native` for iOS and Android through Expo 58 /
  React Native 0.88.1, with Metro reading the runtime's `react-native` export condition.
- `examples/studio` — the reference Admin Studio: the headless authoring store, the visual rule
  editor, the live preview and the publish gate, built as a Vite + React 19 application over the
  runtime, compiler, bindings, builder and form-builder.
- `examples/preview` — `pnpm preview <document.json>` compiles one document and serves it through
  the reference renderer, with a submit that prints the canonical report; a development aid, not a
  host.
- `examples/mantine` — the level-3 proof: `useField` bound to Mantine controls, with no Axiom
  renderer or stylesheet imported.

The Web and native clients ship a compiled artifact, never the compiler. Each build output is
checked before it is trusted:

```sh
pnpm --dir examples/web build && pnpm --dir examples/web verify-bundle
pnpm --dir examples/mobile-rn-expo exec expo export && pnpm --dir examples/mobile-rn-expo verify-bundle
```

`tools/verify-client-bundle.ts` reads every emitted file — a Hermes bytecode bundle keeps its ASCII
literals in the string table, and Vite's source map records the module a chunk came from — and fails
if any file carries a module path or literal only the compiler has. It also requires the client's own
schema id (and, for the native export, one bundle per platform), so a missing or empty output cannot
pass. `test/verify-client-bundle.test.ts` proves the check goes red on a tainted bundle and green on a
clean one.

## Hermes V1 parity

The runtime ships to the Hermes release React Native 0.88.1 pins, built the way React Native builds
it (`-DHERMES_ENABLE_INTL=ON`), so it may not _depend on_ a locale database, a clock, dynamic code
evaluation or a Node built-in. One artifact proves that end to end:
`tools/build-hermes-corpus.ts` compiles `basic.schema.json` at build time with the compiler (which
never enters the bundle), inlines the compiled artifact, the walking-skeleton vector and its golden
report, a non-ASCII UTF-8 SHA-256 vector, the CLDR plural and compiled-message cases the runtime
carries, and every documentation example, then bundles them with tsdown into a single strict IIFE
that carries only `@azx-pbc/axiom-runtime` and its dependencies.

```sh
pnpm typecheck                             # the bundle is assembled from the entry points the packages publish
pnpm exec tsx tools/build-hermes-corpus.ts # writes dist/hermes-corpus.js
node dist/hermes-corpus.js                 # prints the corpus report as canonical JSON
```

The report carries each vector's produced value and its result, so drift appears in the diff of the
run that fails rather than in a green summary. The bundle prints nothing when a vector does not
produce what it declares, because a report over a drifted result would look like a check that
passed. `test/hermes-corpus.test.ts` builds the bundle, scans it for the references the target
cannot serve (the compiler, every `Intl` member, `eval`, a Node built-in), runs it under Node, with
`globalThis.Intl = undefined`, and with `Intl.PluralRules` deleted, and requires byte-identical
output plus the golden `reportHash` that `spec/corpus/tools/compute_golden_hash.py` computed
independently.

`tools/hermes-ci.sh` runs that bundle on the engine itself. It resolves the `hermes-compiler` version
from the installed React Native manifest (`260318099.0.5` for RN 0.88.1), builds that exact tag with
`-DHERMES_ENABLE_INTL=ON -DHERMES_BUILD_APPLE_FRAMEWORK=OFF`, cached under `~/.hermes-build` by
tag, proves its Intl surface on a one-line probe (`Intl` present, `PluralRules` undefined, NumberFormat
and DateTimeFormat functions), compiles the bundle with `hermes -emit-binary`,
executes the bytecode and diffs the two engines' stdout byte for byte. Hermes is a source-built C++
engine, so this lane belongs to the Ubuntu CI runner; the script stops on any other platform instead
of pretending otherwise.

## Continuous integration

`.github/workflows/ci.yml` runs on pull requests, on pushes to `main` and on demand, with
`permissions: contents: read`, a concurrency group that cancels a superseded pull-request run, every
action pinned to a commit with its version beside it, and an explicit `timeout-minutes` on every
job.

| job                  | what it proves                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check-node`         | lint, format, `tsc -b`, metaschema drift, generated docs and documentation examples, the test suite, and a Web build whose bundle is checked for the compiler                               |
| `workflows`          | `actionlint` and `zizmor` over `.github/workflows`, both pinned, with actionlint's schema and expression contexts and zizmor's security posture gating the files a release depends on       |
| `dependency-review`  | a pull request that introduces a dependency with a moderate-or-worse advisory, or a licence outside `trivy.yaml`'s allow-list, fails before it can merge                                    |
| `check-node-minimum` | `tsc -b` and the test suite on the Node 24 floor the eight packages publish in `engines.node`, so the manifest's claim is executed rather than asserted                                     |
| `hermes-v1-parity`   | the corpus bundle runs on the exact Hermes V1 RN 0.88.1 pins and prints the same bytes as Node                                                                                              |
| `expo-export`        | both mobile platform bundles export, and neither carries the compiler                                                                                                                       |
| `escrow-clean-build` | `git archive HEAD` extracted twice digests equal on the built `dist` trees and packed tarballs, the archive carries no build artifact, and the gates the script names run in the extraction |

The three expensive lanes each need `check-node`, so a lint error or a failing unit test never pays
for a Hermes build, an Expo export or a clean install. The workflow declares those invariants
directly: pinned actions with version comments, job timeouts, the cheap lane's gate list, and the
`needs:` edges, so a change to one is visible in the same diff.

`.github/workflows/codeql.yml` analyses `javascript-typescript` on every push to `main`, every pull
request and weekly. It holds `security-events: write` and nothing else, uploads its SARIF result to
code scanning, and supersedes — rather than duplicates — the repository's default setup, which is a
setting a maintainer leaves disabled (see “Repository security settings” below).

`.github/workflows/dependency-audit.yml` runs on pull requests, weekly on Monday 06:00 UTC and on
demand: `pnpm audit --audit-level=moderate` over the committed lockfile, then Trivy for HIGH and
CRITICAL vulnerabilities and for licences. Trivy classifies each licence and maps the category to a severity;
`trivy.yaml` states every licence category: `notice` holds this repository's allow-list (`MIT`,
`Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `Unicode-DFS-2016`) and the other five are
empty, so any licence the scanner classifies and this list does not hold — including one Trivy would
otherwise call permissive — falls to `unknown` and fails the lane. Leaving them unstated would keep
Trivy's built-in lists and classify those licences `LOW`, a severity the lane never scans. A licence
the scanner cannot resolve at all is not a finding: a manifest with no `license` field, or one whose
value names a file or an SPDX `LicenseRef-…`, passes the lane, which is why dependency review rather
than this gate covers that class. The licence scan covers the whole installed
tree, build tooling included, which is why ten toolchain licences carry a statement and an expiry
in `.github/trivyignore.yaml` rather than being silently allowed: `BlueOak-1.0.0`, `MPL-2.0`,
`CC-BY-4.0`, `CC-BY-3.0`, `CC0-1.0`, `Python-2.0`, `Unlicense`, `0BSD`, and the two dual licences
`(MIT OR CC0-1.0)` and `(BSD-3-Clause OR GPL-2.0)` that are accepted by electing their
allow-listed branch. The published
packages distribute none of them, and each entry brings the decision back for review when it
expires. Dependency discovery spans every manifest format Trivy reads, Swift's `Package.resolved`
included, so a Swift dependency in the tree is in scope for this lane; a resolved entry names a
source revision rather than an installed manifest, so a licence it carries no metadata for is not
classifiable and falls to review, the same class the unresolvable licences above cover. The
scanner version is pinned in the workflow because a compound-expression id is matched
the way Trivy's normaliser spells it.

## Releases

A release is one version of all eight packages. The manifests, the lockfile and the tag move
together: `runtime`, `compiler`, `react`, `web`, `native`, `builder`, `form-builder` and `axiom` publish the
same `0.0.1`-style version, and a per-package release is not a thing this repository does. What
each version number covers, and what a host must pin and keep, is
[`docs/integration/versioning.md`](./docs/integration/versioning.md).
`.github/workflows/release-please.yml` runs on every push to `main`, reads conventional commits, and
opens (or updates) one release PR. Its config's `extra-files` currently rewrite eight manifests
(`runtime`, `compiler`, `react`, `web`, `native`, `builder`, `form-builder`, `axiom`) and the runtime's
`src/version.ts`; `tools/release-preflight.ts`
refuses a tag where any of the eight disagrees, so a new package must be added to
`release-please-config.json` in the same change that adds it here. There are no changesets in this
tree: the release PR is the versioning mechanism, and merging it lands the change on `main` and
creates the `v<semver>` tag. `.github/workflows/publish.yml` runs for that tag and for nothing else.

**Upgrading.** Upgrade all eight packages together; a mixed set is refused by the preflight and by
`test/release/manifest-lockstep.test.ts`. Before `1.0.0` a feature is a patch and a breaking change a
minor (`bump-patch-for-minor-pre-major`). An artifact carries the compiler's `producerVersion`, and an
older runtime refuses a newer artifact by name rather than reading the members it recognises; pin the
packages, the artifact digest and the report hash you archived.

Two gates stand between the tag and the registry, and both fail before the first upload:

- `tools/release-preflight.ts` is the version gate. It reads the eight manifests and the checkout and
  refuses a tag that is not `v<semver>`, a set whose versions disagree, a version that differs from
  the tag, a partial set, a publish order that puts a workspace dependency after its dependant, a
  version no `CHANGELOG.md` heading records, a changed or removed Expr v1 answer
  (`spec/release/expr-v1-answers.json`), and any uncommitted file: a modified tracked path or an
  untracked one, including a new source under `packages/*/src` that `tsc -b` would compile into
  `dist` and ship.
- The workflow's ancestry check is the provenance gate: `git merge-base --is-ancestor` against
  `origin/main`, so a tag on a side branch is refused rather than published.

The publish job runs in the protected `npm` environment, so a required reviewer approves
the registry write. The lane first reads the registry: a version a package already holds is skipped
and the rest are published, so a publish that stopped halfway is finished by re-running the same
tag. It then re-runs four gates (`typecheck`, `lint`, `test`, `packages:check`), and
publishes in dependency order — `runtime`, `compiler`, `react`, `builder`, `web`, `native`, `form-builder`,
`axiom` — with `--provenance --access public`, and reads the published attestation back rather than
trusting the upload; provenance needs the repository to be public, which the lane refuses to proceed
without. A non-empty `NPM_TOKEN` is the `0.0.1` bootstrap token: npm trusted publishing is configured
per existing package, so a package that does not exist yet cannot have a trusted publisher. An empty
token is the OIDC path — valid only once all eight names exist and each has a trusted publisher — and
the credential step refuses a missing package without a token before the build. The
repository-setting steps — the identity that can start the publish workflow, the `npm`
reviewer, the bootstrap secret and the trusted publishers — are listed in
[`docs/release.md`](./docs/release.md). The `release tags` ruleset needs no bypass: it restricts only
deleting and moving a tag.

## Repository security settings

Part of the posture is a repository setting rather than a file in this tree, so it is listed
here to be checked when the repository is created or transferred:

- **GitHub Secret Scanning** — enable it (with push protection) under _Settings → Code security_.
  It is a repository/organisation setting; nothing in this tree can turn it on.
- **Dependabot version updates** — enable them alongside the grouped update lanes in
  `.github/dependabot.yml` (npm weekly, GitHub Actions weekly, each behind a cooldown so a release
  withdrawn after publication is never the one proposed). Dependabot also moves the pinned
  action commits, which is why each pin carries its version in a comment. Alerts and security
  updates are **not** created for this repository: `pnpm-lock.yaml` is two YAML documents because the
  root pins `packageManager`, which is outside GitHub's advisory pipeline. The scheduled
  `dependency audit` workflow opens an issue instead — see `SECURITY.md`.
- **Trivy** — the vulnerability and licence lanes described above, driven by `trivy.yaml` and
  `.github/trivyignore.yaml`; no custom licence-sniffing script is involved.
- **Code scanning** — `.github/workflows/codeql.yml` analyses `javascript-typescript` on every push
  to `main`, every pull request and weekly. A public repository gets CodeQL at no cost, but the
  switch is a repository setting: leave _Settings → Code security → Code scanning → Default setup_
  **disabled**, because default setup would analyse the same commits a second time. The in-tree
  workflow supersedes it.
- **Required status checks** — the branch protection rule (or ruleset) for `main` names
  `workflows`, `dependency review` and `codeql`, alongside the existing lanes. The job names are the
  check contexts, so renaming a job silently removes its requirement. `dependency review` also needs
  the dependency graph enabled under _Settings → Code security_.

## Clean-runner verification and the escrow proof

The trees that CI builds are rebuilt from the commit alone — no working-tree state, no local
artifacts. `tools/escrow-check.sh` owns that proof:

- **Listing integrity** — the archive's members equal the tracked file list, and the commit ships
  no build artifact: no `node_modules/`, `dist/`, `coverage/` or `*.tsbuildinfo` member.
- **Reproducibility** — the archive is extracted twice; both extractions install and build, and
  the normalised content digests (`tools/content-digest.ts`: sorted SHA-256 lines of relative path
  and bytes) of the built `dist` trees and of the eight packed tarballs are equal. The claim is
  normalised-content reproducibility, never a byte-identical archive.
- **Surface** — each packed tarball carries every member its own manifest's `exports` and `bin`
  name, no build residue (`src/`, `coverage/`, `node_modules/`, `*.tsbuildinfo` or `*.test.js`), and
  no `workspace:` or `catalog:` range.
- **Gates** — the package gates `pnpm typecheck`, `pnpm lint`, `pnpm format:check`,
  `pnpm deadcode:check`, `pnpm packages:check`, `pnpm metaschema:check`, `pnpm docs:check`,
  `pnpm expr-lock:check`, `pnpm coverage` and `pnpm test`, plus the studio and Web builds, the Web and React Native bundle
  checks, the native export, `pnpm personas` and `pnpm e2e:packed`, run in the first extraction.
  `pnpm personas` is the cross-application acceptance lane: it builds both examples, starts two
  servers over their built `dist`, and must exit `0` for every journey. The script prints the list
  it ran.

```sh
bash tools/escrow-check.sh          # HEAD, or any commit-ish you name
```

A local run requires Trivy on `PATH` (`trivy --version` succeeds). The licence-policy cases inside
`pnpm test` (`test/licence-policy.test.ts`) execute the audit lane's own Trivy invocation and fail
closed when the binary is absent, so a run without Trivy cannot pass vacuously; `trivy.yaml` and
`.github/trivyignore.yaml` decide the answer. CI installs the scanner at a pinned version before
every lane that runs the tests.

`.github/workflows/ci.yml` runs exactly this as `escrow-clean-build` (installing `libatomic1`
first when the container image lacks it, because Node's distribution links against it).
`.shipwright/` is local agent-workspace state, is gitignored, and is never part of a build.

Scope note: the escrow proves the source tree builds, reproduces, and its packed artifacts install
and run: `pnpm e2e:packed` drives the served application from the eight packed tarballs, `pnpm
packages:check` runs `publint`/`attw` inside the extraction, and the Surface check reads each
tarball's own manifest. The gate list is the one `spec/release/gates.json` states, which the script prints before it runs. The ordinary `pnpm e2e`
browser journeys and the Hermes lane run outside this extraction, in `check-node` and
`hermes-v1-parity`.
