# Contributing

## Toolchain and setup

Node `26.13.1` and pnpm `12.22.0` are pinned in `mise.toml`, and the root `package.json` declares `packageManager: pnpm@12.22.0`. Install the pinned toolchain and workspace dependencies:

```sh
mise install # or install Node 26.13.1 and pnpm 12.22.0 another way
pnpm install --frozen-lockfile
```

### Workspace dependency policy

Every shared dependency version is pinned once in the `catalog:` block of `pnpm-workspace.yaml`; workspace manifests reference it as `catalog:` rather than repeating ranges. The only version ranges in package manifests are `peerDependencies` (`react@^19.0.0`, `react-dom@^19.0.0`, `react-native>=0.78.0`, optional `expo>=53.0.0`), which the consuming app controls. pnpm also enforces `minimumReleaseAge` (rejecting releases less than a day old) and runs dependency install scripts only for packages explicitly listed in `allowBuilds`.

## Local verification gates

Run the same checks CI runs before opening a pull request. `pnpm test` requires `trivy` on `PATH` because `test/licence-policy.test.ts` runs the audit lane's Trivy command and fails closed when the binary is missing:

```sh
pnpm install --frozen-lockfile
pnpm packages:styles
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm deadcode:check
pnpm metaschema:check
pnpm docs:check
pnpm docs:snippets:check
pnpm packages:check
pnpm size:check
pnpm arch:ladder
```

What each gate checks:

- `pnpm typecheck` — `tsc -b` across the project references in `tsconfig.json` and `tsconfig.tools.json`, building every package's `dist/` and `.d.ts` declarations and checking example harnesses and tests. When adding a new package, list it in both `tsconfig.json` and `tsconfig.tools.json`.
- `pnpm lint`: runs `pnpm packages:styles`, `tsc -b` and `architecture:check` via `prelint`, then Oxlint with type-aware rules (`oxlint-tsgolint`) and React Compiler validation (`react/*`); warnings fail the run. Inside `packages/runtime/src`, `packages/compiler/src`, `packages/react/src`, and `packages/builder/src`, lint also bans `eval`, `new Function`, `Intl`, `Date`, `Math.random`, `window`, `document`, `process`, `Buffer`, Node built-ins, and upward package imports. Only `packages/compiler/src/cli.ts` and `packages/compiler/src/cli/` may touch Node APIs.
- `pnpm format:check` — Biome formatting check (`pnpm format` rewrites files). Generated Expr reference pages, the diagnostics catalogue, and extracted doc corpora are excluded because `pnpm docs:check` owns their exact bytes.
- `pnpm deadcode:check` — `knip` over every workspace for unused files, exports, and dependencies.
- `pnpm packages:check` — `publint` and `attw --profile esm-only` over each packed package to verify `exports`, types, and ESM compliance.
- `pnpm metaschema:check` — verifies committed metaschemas match their runtime registries.
- `pnpm docs:check` — rebuilds generated Expr reference pages, diagnostics catalogue, and `docs/llms.txt` from runtime registries, verifies byte parity, runs every `axiom`, `axiom-schema` and embedded-case block in `docs/` against the runtime, checks `spec/corpus/integration/snippets.json`, resolves every relative link, image and heading anchor across `docs/`, `spec/`, the root pages and the package READMEs, and holds each shipped README to the registry-page contract (links ship in the tarball, the account and Node range match the manifest, a stated door inventory is complete). Run `pnpm docs:gen` to regenerate the corpora.
- `pnpm docs:snippets:check` — packs all eight packages once, compiles every snippet in `spec/corpus/integration/snippets.json` against the packed declarations, and runs the README quickstart, asserting the line it prints.
- `pnpm size:check` — checks gzipped shipped-byte budgets per published entry point via `size-limit`.
- `pnpm arch:ladder` — builds the five `ladder-l0`..`ladder-l4` samples from `spec/corpus/integration/snippets.json` with Vite and checks each bundle's required and forbidden module closure from Rollup's `chunk.modules`; `prearch:ladder` builds the packages first.
- `pnpm test` — Vitest root and native test suites (`pretest` rebuilds stylesheets and declarations so tests import packages through their `exports` maps).
- `pnpm coverage` — runs the full isolated root and native Vitest suites and enforces V8 line, function, and branch floors.
- `pnpm e2e` — runs Playwright browser journeys (install Chromium once with `pnpm --dir examples/web run e2e:install`).
- `pnpm mutation` — separate slower Stryker lane; see [Mutation testing](./docs/architecture/mutation-testing.md) for current scope and constraints.

The complete gate list and whether clean-runner escrow requires each gate lives in `spec/release/gates.json`.

### Test utilities policy

`@azx-pbc/axiom-react` and `@azx-pbc/axiom-web` publish no `./testing` entry point, render helper, or test fixture; consumers test their own components with their own test runner. The `./testing` subpaths on `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-compiler` are internal measurement and parity helpers for this repository and carry no host compatibility guarantee.

### Corpus and Python oracle

Any change that affects a hash, canonical form, or wire shape must regenerate the corpus and the Python oracle in the same change so parity tests stay green:

- `spec/corpus/walking-skeleton/basic.schema.json` exercises arithmetic, money, civil dates, lazy conditionals, access withholding, computed values, and server-tier rules.
- `spec/corpus/sections/` covers multi-section forms, `activeWhen` gates, screens, primary designations, and server-tier rules.
- `spec/corpus/business-process/` holds 37 authored fixtures (`schema.json`, dataset sources, compiled artifacts, pins, and vectors).
- `spec/corpus/tools/compute_golden_hash.py` independently recomputes golden report hashes for vectors it models, and `test/corpus/vector-parity.test.ts` compares runtime output against both the committed reports and the Python oracle.

## Example harnesses

Private example apps under `examples/` verify that packages compose cleanly in real environments. Build the workspace packages first (`pnpm packages:styles && pnpm typecheck`), because examples import built `dist/` entries:

- `examples/engine-node` — compiles and evaluates corpus fixtures in Node (`pnpm --dir examples/engine-node start`, `run e2e`, `run fixtures`, `run vectors`, plus `--write` forms to update committed fixtures and vectors).
- `examples/web` — Vite + React 19 form using `RenderedForm` from `@azx-pbc/axiom-web` (`pnpm --dir examples/web build`).
- `examples/mobile-rn-expo` — Expo + React Native app using `@azx-pbc/axiom-native` (`pnpm --dir examples/mobile-rn-expo exec expo export`).
- `examples/studio` — reference Admin Studio combining `@azx-pbc/axiom-builder`, `@azx-pbc/axiom-form-builder`, and live preview (`pnpm --dir examples/studio build`).
- `examples/preview` — local single-schema preview server (`pnpm preview <document.json>`).
- `examples/mantine` — headless `@azx-pbc/axiom-react` hooks wired to Mantine controls without `@azx-pbc/axiom-web`.
- `examples/storybook` — component stories and Chromium axe accessibility sweep (`pnpm storybook:build`).

Web and React Native clients must ship only compiled artifacts, never `@azx-pbc/axiom-compiler`. Verify emitted bundles with `tools/verify-client-bundle.ts`:

```sh
AXIOM_SOURCEMAP=1 pnpm --dir examples/web build && pnpm --dir examples/web run verify-bundle
pnpm --dir examples/mobile-rn-expo run export:verify && pnpm --dir examples/mobile-rn-expo run verify-bundle
pnpm --dir examples/mantine run verify-bundle
```

## Hermes V1 bytecode parity

`@azx-pbc/axiom-runtime` runs identically on Node, browsers, and the exact Hermes V1 release pinned by React Native. `tools/build-hermes-corpus.ts` bundles compiled corpus fixtures, CLDR plural cases, and documentation examples into a single IIFE (`dist/hermes-corpus.js`) containing only `@azx-pbc/axiom-runtime` and its dependencies:

```sh
pnpm typecheck
pnpm exec tsx tools/build-hermes-corpus.ts
node dist/hermes-corpus.js
```

`test/hermes-corpus.test.ts` scans the bundle for forbidden references (compiler, `Intl`, `eval`, Node built-ins) and verifies byte-identical output even with `globalThis.Intl = undefined`. On Ubuntu CI runners, `tools/hermes-ci.sh` builds the pinned Hermes tag from source (cached in `~/.hermes-build`), compiles `dist/hermes-corpus.js` and `dist/client-e2e.js` to Hermes bytecode, executes them, and asserts a zero-byte diff against Node.

## Continuous integration

`.github/workflows/ci.yml` runs on pull requests, pushes to `main`, and manual dispatch with `permissions: contents: read`, explicit timeouts, and SHA-pinned actions:

| Job                                                                      | Status check name                               | What it verifies                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `static-checks`                                                          | `static checks (Node 26)`                       | Stylesheets, `tsc -b` (including native tests), lint, `architecture:check`, `side-effects:check`, format, deadcode, `dependencies:check`, `packages:check`, metaschema drift, `docs:check`, `expr-lock:check`, `corpus:answers --check`, `corpus:manifest:check`, and `size:check`. |
| `test-hermetic`                                                          | `hermetic suite (1/2, 2/2)`                     | Sharded no-isolation, shuffled-order Vitest run catching cross-file module state leaks.                                                                                                                                                                                             |
| `test-coverage`                                                          | `test & coverage (Node 26, shard N/4)`          | Sharded isolated root Vitest suite with V8 coverage; native suite on shard 1.                                                                                                                                                                                                       |
| `test-coverage-merge`                                                    | `test & coverage merge (Node 26)`               | Merges shard coverage reports and enforces line/function/branch floors.                                                                                                                                                                                                             |
| `check-node`                                                             | `checks (Node 26)`                              | Aggregator gate requiring `static-checks`, `test-hermetic`, `test-coverage-merge`, and `docs-snippets`.                                                                                                                                                                             |
| `docs-snippets`                                                          | `docs snippets (Node 26)`                       | Packs all eight tarballs once, compiles every documented snippet against the packed declarations, and runs the README quickstart.                                                                                                                                                   |
| `browser-storybook`, `browser-web`, `browser-studio`, `browser-personas` | `browser checks (Chromium)` (`check-browser`)   | Parallel Chromium lanes: Storybook build + axe sweep, Web bundle exclusion + Playwright E2E, Studio build + E2E, and cross-app persona journeys.                                                                                                                                    |
| `workflows`                                                              | `workflows`                                     | `actionlint` and `zizmor` security audit over `.github/workflows`.                                                                                                                                                                                                                  |
| `dependency-review`                                                      | `dependency review`                             | Pull-request check blocking moderate-or-higher advisories and unapproved licenses.                                                                                                                                                                                                  |
| `test-node-minimum`                                                      | `checks (Node 24 floor)` (`check-node-minimum`) | Four Vitest shards plus native tests on the Node 24 minimum floor declared in `engines.node`.                                                                                                                                                                                       |
| `hermes-v1-parity`                                                       | `Hermes V1 bytecode parity`                     | Compiles and runs corpus and client replay bundles on exact Hermes V1 bytecode, diffing stdout against Node.                                                                                                                                                                        |
| `expo-export`                                                            | `Expo export and compiler exclusion`            | Exports iOS and Android bundles and verifies neither includes the compiler.                                                                                                                                                                                                         |
| `escrow-clean-build`                                                     | `clean-runner escrow`                           | Runs `tools/escrow-check.sh` to verify clean-archive build reproducibility and gates.                                                                                                                                                                                               |

Additional security workflows:

- `.github/workflows/codeql.yml` — runs CodeQL analysis for `javascript-typescript` on pushes to `main`, pull requests, and weekly.
- `.github/workflows/dependency-audit.yml` — runs `pnpm audit --audit-level=moderate` and Trivy vulnerability + license scans on pull requests and weekly using `trivy.yaml` (allow-list: `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `Unicode-DFS-2016`) and time-bounded toolchain waivers in `.github/trivyignore.yaml`.

## Clean-runner verification and escrow proof

`tools/escrow-check.sh` verifies that any commit builds cleanly and reproducibly from `git archive` alone:

```sh
bash tools/escrow-check.sh # defaults to HEAD, or pass a commit-ish
```

It checks four properties:

- **Listing integrity** — archive contents match tracked files with no committed build artifacts (`node_modules/`, `dist/`, `coverage/`, `*.tsbuildinfo`).
- **Reproducibility** — extracts the archive twice, builds both independently, and compares normalized content digests (`tools/content-digest.ts`) across all `dist/` trees and packed tarballs.
- **Package surface** — every tarball contains every declared `exports`/`bin` entry, no build residue, and no unresolved `workspace:` or `catalog:` specifiers.
- **Gates** - runs `pnpm e2e:packed`, the one proof no other lane provides: installs the packed tarballs into a fresh consumer outside the workspace and drives the served journey in Chromium. All other gates have dedicated parallel lanes.

## Releases and repository security settings

All eight packages release together at one lockstep version (`0.0.6`, etc.). `.github/workflows/release-please.yml` reads conventional commits on `main` and opens a release PR updating all eight manifests and `packages/runtime/src/version.ts`. Merging the release PR creates a `v<semver>` tag, triggering `.github/workflows/publish.yml`.

Before publishing, `tools/release-preflight.ts` validates the tag format, lockstep versions across all eight manifests, `CHANGELOG.md` entry, Expr v1 answer lock (`spec/release/expr-v1-answers.json`), dependency publish order, and clean working tree, while the workflow confirms `main` ancestry. Publishing runs in the protected `npm` environment with OIDC Trusted Publishing and `--provenance --access public`. See [Release process](./docs/release.md) and [Versioning](./docs/integration/versioning.md) for full details.

Repository-level security settings that cannot be checked into git:

- Enable **GitHub Secret Scanning** with push protection under _Settings → Code security_.
- Enable **Dependabot version updates** alongside `.github/dependabot.yml` (Dependabot security alerts do not parse pnpm's two-document lockfile, so `.github/workflows/dependency-audit.yml` handles scheduled vulnerability auditing).
- Keep **Code scanning Default setup disabled** so `.github/workflows/codeql.yml` does not duplicate analysis.
- Keep **Dependency graph** enabled and require `checks (Node 26)`, `checks (Node 24 floor)`, `browser checks (Chromium)`, `workflows`, `dependency review`, and `codeql` in branch protection for `main`.

## What a good change looks like

- **A defect gets a test that fails without the fix.** Show what makes it red.
- **A documented guarantee gets a gate.** If docs promise behavior, a behavioural test in `test/` verifies it. A documentation page's own accuracy is kept by `pnpm docs:check` (links, anchors, generated pages, the cases a page states, the shipped READMEs) and `pnpm docs:snippets:check` (snippets compile against the packed tarballs), not by tests that read prose.
- **Types carry the design.** Use discriminated unions for multi-state values, exhaustive `switch` statements with `assertNever`, and branded types for validated primitives. Avoid `any`, unsafe casts, and lint suppressions.
- **Buy before build.** Prefer maintained, license-compatible (`MIT OR Apache-2.0`) libraries; when hand-rolling due to a hard constraint (such as Hermes parity), document the reason in the module comment.
- **Refusals name the member and reason, never the value.** Values withheld by access rules must never appear in diagnostics, reports, or error messages.

## Commits

Use conventional commits because `release-please` derives versions and changelogs from them: `feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`, `build:`, `ci:`, `chore:`.

Merging is squash-only, and `main` requires a pull request, a review, and passing CI checks.

## Security

Report security vulnerabilities privately through the advisory process described in [SECURITY.md](./SECURITY.md), never in a public issue.
