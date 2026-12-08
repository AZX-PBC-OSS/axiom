# Releases: PR flow, tagging, and npm publishing

Axiom publishes all eight `@azx-pbc/axiom*` packages to npm in lockstep at a single version (`v0.0.6`+ is live on npm). Two workflows separate version preparation from publishing: `.github/workflows/release-please.yml` opens the release PR from conventional commits, and `.github/workflows/publish.yml` verifies, builds, attaches the SBOM, and publishes the tagged commit via npm OIDC Trusted Publishing with Sigstore SLSA provenance.

## Release pipeline

1. `.github/workflows/release-please.yml` runs on every push to `main`. Using `release-please-config.json` and `.release-please-manifest.json`, it opens or updates a single release PR. Nine `extra-files` entries keep all eight package manifests (`runtime`, `compiler`, `react`, `web`, `native`, `builder`, `form-builder`, `axiom`) and `packages/runtime/src/version.ts` synchronized on one version, while updating `CHANGELOG.md`.
2. Merging the release PR creates the `v<semver>` git tag and GitHub Release. Because `release-please` holds no registry credentials or `id-token` permission, it cannot publish packages.
   - `.github/workflows/publish.yml` triggers on `push: tags: ["v*"]` or manual `workflow_dispatch` with `inputs.tag`.
   - Because tags pushed by GitHub's default `GITHUB_TOKEN` do not trigger downstream `push` workflows, dispatch the publish workflow manually when using `GITHUB_TOKEN`:

     ```sh
     gh workflow run publish.yml --ref vX.Y.Z -f tag=vX.Y.Z
     ```

3. `.github/workflows/publish.yml` separates verification, release asset attachment, and npm upload into **three jobs** under one `release` concurrency group (`cancel-in-progress: false`) so concurrent tags never race on `dist-tags.latest`:
   - **Job 1: `verify` (`contents: read`, no environment, `ubuntu-24.04`, Node 26.13.1, no pnpm cache, `persist-credentials: false`).** Runs all repository code and checks with no publish or write credentials:
     - Verifies the repository is `public` (required for Sigstore provenance).
     - Queries npm anonymously (`npm view <pkg> versions --json`) for all eight packages and writes already-published names to `already-published.txt` so interrupted releases resume safely without burning a version.
     - Installs dependencies with `pnpm install --frozen-lockfile`.
     - Verifies `npm >= 11.5.1` (required for OIDC Trusted Publishing).
     - Audits the lockfile (`pnpm audit --audit-level=moderate`).
     - Verifies the tag commit is an ancestor of `origin/main`.
     - Runs `pnpm exec tsx tools/release-preflight.ts "${RELEASE_TAG}"`.
     - Builds stylesheets (`pnpm packages:styles`), runs `pnpm typecheck`, `pnpm lint`, `pnpm size:check`, installs pinned Trivy for license tests, runs `pnpm test`, and validates packed surfaces (`pnpm packages:check` running `publint` and `attw`).
     - Packs all eight tarballs in dependency order (`runtime`, `compiler`, `react`, `builder`, `web`, `native`, `form-builder`, `axiom`), includes `already-published.txt`, generates `dist/sbom.cdx.json` via `pnpm sbom:gen` (`@cyclonedx/cdxgen`), checks that the SBOM names all eight packages, and uploads the `tarballs` artifact.
   - **Job 2: `attach-sbom` (`needs: verify`, `contents: write`, zero repository code).** Downloads `tarballs` and attaches the SBOM via `gh release upload "${RELEASE_TAG}" dist/sbom.cdx.json --repo "${GITHUB_REPOSITORY}" --clobber`. Holds no `id-token` and cannot access npm.
   - **Job 3: `publish` (`needs: verify`, `environment: npm` with required reviewers, `contents: read`, `id-token: write`, zero repository code, no cache, no install).** Downloads the verified tarballs, configures `setup-node` for `https://registry.npmjs.org` (`package-manager-cache: false`), and publishes each unpublished package in topological dependency order:

     ```sh
     npm publish "${tarball}" --provenance --access public --ignore-scripts
     ```

     `npm publish` exchanges the short-lived OIDC `id-token` directly with npm Trusted Publishing and generates Sigstore SLSA provenance. No long-lived `NPM_TOKEN`, `NODE_AUTH_TOKEN`, or `~/.npmrc` secret is used. Because npm responds with HTTP `202 Accepted` while indexing asynchronously, the job finishes without polling `npm view`.

## Preflight and SBOM checks

`@cyclonedx/cdxgen` reads `pnpm-lock.yaml` directly. The `verify` job fails if the generated SBOM is empty or omits any of the eight published packages.

`tools/release-preflight.ts` rejects:

- Non-strict semver tags (`v01.2.3`, `v0.0.1-01`, and `v1.2.3+meta` are rejected before upload so tags and npm versions always agree).
- Mismatched versions across the eight package manifests or missing packages.
- Dependency publish ordering where a package precedes a workspace dependency.
- Missing or duplicate version headings in `CHANGELOG.md` (such as a leftover manual heading alongside `## [X.Y.Z]`).
- `AXIOM_VERSION` in `packages/runtime/src/version.ts` disagreeing with the tag.
- Modified or removed Expr v1 answers in `spec/release/expr-v1-answers.json` (also enforced by `pnpm expr-lock:check`).
- Any uncommitted tracked or untracked files in the working tree.

Publish order places `runtime` first, then `compiler` and `react`, then `builder`, `web`, `native`, and `form-builder`, and `@azx-pbc/axiom` last, matching the exact `workspace:*` version pins rewritten into each tarball.

## Testing packed tarballs before tagging

`pnpm pack` rewrites `workspace:*` references to the exact release version, so installing a single unreleased tarball tries to fetch unreleased sibling versions from npm.

To test an unreleased eight-package set locally:

- **With npm 11:** pass all eight `.tgz` files in a single `npm install` command so sibling references resolve locally.
- **With pnpm 12:** run `pnpm e2e:packed`, which creates a temporary workspace with `packages: []` and `overrides` pointing each package name at its local tarball.

Once published to npm, individual packages install directly from the registry.

## Tarball contents and source maps

Each package publishes `dist` and `LICENSE`, including `.js.map` files with embedded `sourcesContent` beside every module. On the initial eight-package release, source maps totaled 10.1 MiB raw alongside 5.3 MiB of JavaScript (3.4 MiB and 1.8 MiB for `@azx-pbc/axiom-runtime`), or roughly 2.6 MiB compressed on top of 1.4 MiB of code across all eight packages. Embedding `sourcesContent` gives consumers TypeScript line numbers in stack traces, exposes nothing private (all packages are MIT), and is enforced by `test/packaging/package-surface.test.ts`.

## OIDC Trusted Publishing setup

All eight `@azx-pbc/axiom*` packages are configured on npm for **OIDC Trusted Publishing** bound to this repository, `.github/workflows/publish.yml`, and the `npm` GitHub environment. Normal releases require no stored npm tokens.

Adding a brand-new package name in the future requires a one-time bootstrap publish (npm Trusted Publishing binds only to existing package names), followed by configuring Trusted Publishing on npm and revoking the temporary token.

## Repository and npm settings

Configure these outside the repository in GitHub and npm settings:

1. **Optional automatic tag trigger:** Configure a GitHub App (`RELEASE_PLEASE_APP_ID` variable + `RELEASE_PLEASE_APP_PRIVATE_KEY` secret) or fine-grained PAT (`RELEASE_PLEASE_TOKEN` with `contents` and `pull-requests` write) if you want `release-please` tag pushes to trigger `publish.yml` automatically. With default `GITHUB_TOKEN`, dispatch `publish.yml` manually using `gh workflow run publish.yml --ref vX.Y.Z -f tag=vX.Y.Z`.
2. **Protected `npm` environment:** Require reviewers and restrict deployments to `v*` tags in GitHub repository settings so every publish requires human approval and blocks non-tag dispatches.
3. **npm Trusted Publishers:** Bind every `@azx-pbc/axiom*` package to this repository, `.github/workflows/publish.yml`, and the `npm` environment. Keep 2FA enforced and long-lived publish tokens disabled.
4. **Branch protection on `main`:** Require pull requests with reviews, disable force-pushes, and require these CI status checks:
   - From `.github/workflows/ci.yml`:
     - `checks (Node 26)`
     - `checks (Node 24 floor)`
     - `browser checks (Chromium)`
     - `workflows`
     - `dependency review` (pull requests)
     - `Hermes V1 bytecode parity`
     - `Expo export and compiler exclusion`
     - `clean-runner escrow`
   - From `.github/workflows/codeql.yml`:
     - `analyse (javascript-typescript)`

   Because `publish.yml` rejects any tag not reachable from `origin/main`, protecting `main` ensures every released commit passed review and CI.
5. **Pinned GitHub Actions:** Require full 40-character commit SHAs for all `uses:` entries (audited by `zizmor` in the `workflows` CI job).

## Recovery when a tag fails to publish

Release tags are immutable, so finish publishing the existing tag instead of deleting or moving it:

- **Publish never started** (for example, tagged with `GITHUB_TOKEN`): dispatch manually with matching `--ref` and `-f tag`:

  ```sh
  gh workflow run publish.yml --ref vX.Y.Z -f tag=vX.Y.Z
  ```

- **Publish failed partway through:** re-run the same command. The `verify` job checks npm, records already-published packages in `already-published.txt`, and `publish` uploads only the remaining packages in dependency order without burning a version.

If a package published with broken contents, deprecate the affected version with `npm deprecate`, fix the issue on `main`, and release the next patch version.

## Pre-tag local check

```sh
pnpm exec tsx tools/release-preflight.ts vX.Y.Z   # validate versions, changelog, and answer lock locally
```

This read-only script checks all eight manifests, `packages/runtime/src/version.ts`, `CHANGELOG.md`, `spec/release/expr-v1-answers.json`, and working-tree cleanliness before tagging.

See also [`README.md`](../README.md) (`## Releases`), [`docs/integration/versioning.md`](./integration/versioning.md) for compatibility guarantees, and [`docs/architecture/assurance.md`](./architecture/assurance.md) (§6) for clean-runner escrow verification.
