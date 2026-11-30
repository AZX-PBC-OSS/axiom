# Releases: the release PR, the tag and the publish lane

Axiom publishes all eight `@azx-pbc/axiom*` packages on npm in lockstep at one version (`v0.0.6`+
is live on the public registry). Two workflows split the work: `release-please` opens the release PR
from conventional commits, and `.github/workflows/publish.yml` verifies, builds, attaches the SBOM,
and publishes the tagged commit over npm OIDC Trusted Publishing with Sigstore SLSA provenance. The
manifest versions, the lockfile and the tag move together, and the tag `v<semver>` is the release
record.

## How the release pipeline works

1. `.github/workflows/release-please.yml` runs on every push to `main`. It reads
   `release-please-config.json` and `.release-please-manifest.json` and opens (or updates) one
   release PR. The config's nine `extra-files` entries keep the eight package manifests (`runtime`,
   `compiler`, `react`, `web`, `native`, `builder`, `form-builder`, `axiom`) and
   `packages/runtime/src/version.ts` on the one version; the PR also writes the `CHANGELOG.md`
   heading for that version.
2. Merging the release PR creates the `v<semver>` tag and GitHub Release. The `release-please`
   workflow holds no registry credential and no `id-token`, so it cannot publish.
   - `.github/workflows/publish.yml` accepts two triggers: `push: tags: ["v*"]` and
     `workflow_dispatch` with `inputs.tag`.
   - Because tags created with GitHub's default `GITHUB_TOKEN` do not fire downstream `push`
     workflows, operators dispatch the publish lane explicitly when `release-please` runs under
     `GITHUB_TOKEN`:

     ```sh
     gh workflow run publish.yml --ref vX.Y.Z -f tag=vX.Y.Z
     ```

3. `.github/workflows/publish.yml` isolates build verification, release attachment, and registry
   upload into **three separate jobs** under a single `release` concurrency group
   (`cancel-in-progress: false`, so two tags never race on `dist-tags.latest`):
   - **Job 1 — `verify` (`contents: read`, no environment, `ubuntu-24.04`, Node 26.13.1, no pnpm
     cache, `persist-credentials: false`).** Runs all repository code and proofs without holding a
     publish credential or repository write token:
     - confirms repository visibility is `public` (required for Sigstore provenance);
     - queries npm anonymously (`npm view <pkg> versions --json`) for all eight packages, writing
       any already-published names to `already-published.txt` so an interrupted release resumes
       idempotently without burning a version, and confirms OIDC trusted publishing applies (every
       package name exists on npm);
     - installs with `pnpm install --frozen-lockfile`;
     - verifies the runner's `npm` CLI is `>= 11.5.1` (required for OIDC Trusted Publishing);
     - audits the committed lockfile (`pnpm audit --audit-level=moderate`);
     - verifies the tag names a commit that is an ancestor of `origin/main`;
     - runs `pnpm exec tsx tools/release-preflight.ts "${RELEASE_TAG}"`;
     - builds stylesheets (`pnpm packages:styles`), then runs `pnpm typecheck`, `pnpm lint`,
       `pnpm size:check`, installs pinned Trivy (for licence-policy tests), runs `pnpm test`, and
       verifies packed surfaces (`pnpm packages:check` — `publint` and `attw`);
     - packs all eight tarballs in dependency order (`runtime`, `compiler`, `react`, `builder`,
       `web`, `native`, `form-builder`, `axiom`), copies `already-published.txt` beside them,
       generates `dist/sbom.cdx.json` via `pnpm sbom:gen` (`@cyclonedx/cdxgen`), verifies the SBOM
       is non-empty and names all eight published packages, and uploads the `tarballs` artifact.
   - **Job 2 — `attach-sbom` (`needs: verify`, `contents: write`, zero repository code).** Downloads
     the `tarballs` artifact and runs
     `gh release upload "${RELEASE_TAG}" dist/sbom.cdx.json --repo "${GITHUB_REPOSITORY}" --clobber`.
     This job holds no `id-token` and cannot touch npm.
   - **Job 3 — `publish` (`needs: verify`, `environment: npm` with required reviewers,
     `contents: read` and `id-token: write`, zero repository code, no cache, no install).** Downloads
     the exact tarballs `verify` proved, configures `setup-node` against
     `https://registry.npmjs.org` (`package-manager-cache: false`), and publishes each non-skipped
     package in topological dependency order:

     ```sh
     npm publish "${tarball}" --provenance --access public --ignore-scripts
     ```

     `npm publish` exchanges the workflow's short-lived OIDC `id-token` directly with npm Trusted
     Publishing and mints the Sigstore SLSA provenance attestation. No long-lived `NPM_TOKEN`,
     `NODE_AUTH_TOKEN`, or `~/.npmrc` file is used. npm responds with HTTP `202 Accepted` while
     npmjs.com indexes the upload asynchronously, so the job finishes without synchronous
     `npm view` polling loops.

## Preflight and SBOM checks

The SBOM generator is chosen for the lockfile this repository actually has: `@cyclonedx/cdxgen`
reads `pnpm-lock.yaml` directly (unlike generators that expect `package-lock.json`). The `verify`
job refuses an SBOM that is empty or omits any of the eight published packages, so the file attached
to the GitHub Release is verified evidence rather than an unchecked build artifact.

`tools/release-preflight.ts` refuses:

- a tag that is not a strict semver release version (`v01.2.3`, `v0.0.1-01`, and `v1.2.3+meta` are
  all refused before upload, because npm either rejects them or strips build metadata so the tag and
  registry would disagree);
- a set of packages whose versions disagree with each other or with the tag, or a partial package
  set;
- a publish order that places a workspace dependency after its dependant;
- a `CHANGELOG.md` with no heading for the version or with duplicate headings (such as a leftover
  manual entry beside a `release-please` heading like `## [X.Y.Z]`);
- a `packages/runtime/src/version.ts` whose `AXIOM_VERSION` disagrees with the tag;
- a changed or removed Expr v1 answer (`spec/release/expr-v1-answers.json`, also checked by
  `pnpm expr-lock:check` so semantic changes require `exprVersion: 2`);
- any uncommitted tracked or untracked file in the checkout.

Publish order places `runtime` first, then `compiler` and `react`, then `builder`, `web`, `native`,
and `form-builder`, and the umbrella `@azx-pbc/axiom` package last, because each packed tarball
resolves its `workspace:*` siblings to the exact release version.

## Trialling packed tarballs before tagging

`pnpm pack` rewrites each sibling `workspace:*` range to the release version, so an unreleased
tarball of `@azx-pbc/axiom-compiler` declares `"@azx-pbc/axiom-runtime": "<next-version>"` and an
installer will look that version up on npm before it exists.

To test an unreleased set of tarballs locally before tagging:

- **With npm 11:** install all eight `.tgz` archives in one `npm install` call so sibling references
  dedupe onto the local tarballs.
- **With pnpm 12:** run `pnpm e2e:packed`, which writes a temporary workspace with `packages: []`
  and `overrides` pointing every sibling name at its local tarball (without workspace symlinks).

Once a version is published to npm, any single package installs directly from the registry as a
standard dependency.

## What a tarball carries, and why the maps are in it

Each package ships `dist` and `LICENSE`, and `dist` carries a `.js.map` beside every module with its
`sourcesContent` embedded. Measured on the initial eight-package release, the maps account for
10.1 MiB raw against 5.3 MiB of JavaScript (3.4 MiB and 1.8 MiB for `@azx-pbc/axiom-runtime`), or
roughly 2.6 MiB compressed on top of 1.4 MiB of code across all eight packages. That is the cost of
a stack trace that points to a TypeScript line rather than `dist/eval/evaluate.js:412`. Because the
source is MIT and public, embedding `sourcesContent` exposes nothing private, and
`test/packaging/package-surface.test.ts` fails if a shipped module references a missing map or a map
omits its embedded source.

## OIDC Trusted Publishing posture

All eight `@azx-pbc/axiom*` packages exist on npm and publish via **OIDC Trusted Publishing** bound
to this repository, `.github/workflows/publish.yml`, and the `npm` GitHub environment. No
long-lived publish token is stored in Actions secrets for normal releases.

Only when adding a brand-new ninth package name that does not yet exist on npm would a one-time
bootstrap publish be needed (because npm Trusted Publishing is configured per existing package
name), after which the new package is bound to this workflow and environment and any temporary token
is revoked.

## Operator steps that are repository settings, not YAML

These live in GitHub and npm settings rather than in the repository:

1. **Workflow-triggering identity (optional for automatic tag publish).** Either configure a GitHub
   App (`RELEASE_PLEASE_APP_ID` variable + `RELEASE_PLEASE_APP_PRIVATE_KEY` secret) or a
   fine-grained PAT (`RELEASE_PLEASE_TOKEN` with `contents` and `pull-requests` write) if you want
   `release-please`'s tag push to start `publish.yml` automatically. When `release-please` runs with
   the default `GITHUB_TOKEN`, the tag push does not trigger `publish.yml`, and the operator
   dispatches it manually with `gh workflow run publish.yml --ref vX.Y.Z -f tag=vX.Y.Z`.
2. **Protected `npm` environment.** Maintain the `npm` environment in GitHub repository settings
   with required reviewers and deployment tag restriction `v*`. The `publish` job targets this
   environment so every registry upload requires human approval and branch dispatches are refused.
3. **Trusted publishers on npm.** Each of the eight `@azx-pbc/axiom*` packages must list this
   repository, `.github/workflows/publish.yml`, and the `npm` environment as its Trusted Publisher.
   Keep two-factor authentication required and long-lived publish tokens disabled on the npm
   organisation.
4. **Protect `main`.** Require a pull request with review, no force-push, and the required CI status
   checks from `.github/workflows/ci.yml`:
   - `checks (Node 26)`
   - `checks (Node 24 floor)`
   - `browser checks (Chromium)`
   - `workflows`
   - `Hermes V1 bytecode parity`
   - `Expo export and compiler exclusion`
   - `clean-runner escrow`

   Because `publish.yml` refuses any tag whose commit is not an ancestor of `origin/main`, branch
   protection on `main` guarantees every released commit passed review and CI.
5. **Allow only pinned actions.** Require full 40-character commit SHAs for GitHub Actions. Every
   `uses:` in `.github/workflows` is already SHA-pinned and audited by `zizmor` in the `workflows`
   CI job.

## When a tag does not publish

Release tags are immutable: the tag ruleset forbids deleting or moving them, so a version cannot be
reclaimed and finishing the publish is the repair:

- **The publish never started** (for example, `release-please` tagged with `GITHUB_TOKEN`): dispatch
  the workflow against the tag, passing the tag as both `--ref` and `-f tag`:

  ```sh
  gh workflow run publish.yml --ref vX.Y.Z -f tag=vX.Y.Z
  ```

- **The publish stopped halfway:** run the same command. The `verify` preflight queries npm, records
  already-published packages in `already-published.txt`, and `publish` skips them while uploading
  only the remaining packages in dependency order. Nothing is republished and no version is burned.

Only a publish that landed on npm with the _wrong contents_ requires deprecation: run
`npm deprecate` on the affected versions, fix on `main`, and release the next patch version.

## Pre-tag operator check

```sh
pnpm exec tsx tools/release-preflight.ts vX.Y.Z   # run the version and lock gates locally
```

The preflight is read-only and safe to run before tagging: it inspects all eight manifests,
`packages/runtime/src/version.ts`, `CHANGELOG.md`, `spec/release/expr-v1-answers.json`, and working
tree cleanliness, printing every refusal at once.

Read with [`README.md`](../README.md) (`## Releases`),
[`docs/integration/versioning.md`](./integration/versioning.md) for host compatibility guarantees,
and [`docs/architecture/assurance.md`](./architecture/assurance.md) (§6) for the clean-runner
escrow proof.
