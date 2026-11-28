# Releases: the release PR, the tag and the publish lane

Axiom publishes one version of all eight packages. Two workflows split the work: `release-please`
opens the release PR from conventional commits, and the tag created when that PR merges triggers
the publish lane. The manifest versions, the lockfile and the tag move together, and the tag
`v<semver>` is the release record.

## What is in this tree today

1. `.github/workflows/release-please.yml` runs on every push to `main`. It reads
   `release-please-config.json` and `.release-please-manifest.json` and opens (or updates) one
   release PR. The config's nine `extra-files` entries keep the eight package manifests
   (`runtime`, `compiler`, `react`, `web`, `native`, `builder`, `form-builder`, `axiom`) and
   `packages/runtime/src/version.ts` on the one version; the PR also writes the `CHANGELOG.md`
   heading for that version.
2. Merging the release PR creates the `v<semver>` tag. That tag is the only trigger for
   `.github/workflows/publish.yml`; the release-please lane holds no registry credential and no
   `id-token`, so it cannot publish.
3. The publish job runs in the `npm` environment, then:
   - reads the registry for all eight package names: a version a package already holds is skipped
     and the rest are published, so a publish that stopped halfway is finished by re-running the
     same tag rather than by burning a version;
   - decides the credential: a non-empty `NPM_TOKEN` is the **bootstrap token**, and an empty one
     means every name already exists and the run authenticates over **OIDC trusted publishing**;
   - installs from the lockfile, audits the lockfile (`pnpm audit --audit-level=moderate`), refuses
     a tag that is not an ancestor of `origin/main`, and runs `tools/release-preflight.ts`;
   - builds stylesheets (`pnpm packages:styles`), then runs `pnpm typecheck`, `pnpm lint`,
     `pnpm size:check`, `pnpm test`, `pnpm perf` and `pnpm packages:check`;
   - generates a CycloneDX SBOM from `pnpm-lock.yaml` with `@cyclonedx/cdxgen`, refuses a document
     that is empty or silent about any of the eight packages, and uploads it to the GitHub release
     from a separate job that holds `contents: write` and runs no repository code;
   - publishes in dependency order (`runtime`, `compiler`, `react`, `builder`, `web`, `native`,
     `form-builder`, `axiom`) with `--provenance --access public`, and immediately reads back the
     digest the registry recorded for each upload (`dist.integrity`) against the `sha512` of the
     tarball this run packed;
   - reads all eight versions back from the registry, and then reads each package's published
     document to prove it carries a SLSA provenance attestation, because a version that resolves
     says only that an upload landed.

The digest read-back is the check that the _bytes_ landed, not merely that a version resolves. It
catches a truncated or rewritten attachment, a proxy that altered the payload in flight, and a
registry document that points at something other than what was uploaded — each of which leaves the
version resolvable and the provenance claim intact. It cannot catch a tarball that was already
truncated on disk before it was packed, because the file and the recorded digest then agree; that is
why the bytes `pnpm packages:check` evaluates, and the SBOM beside them, are the same artefact the
loop uploads. A package the preflight found already published is skipped and **not** compared: those
bytes belong to the run that published them, and a re-pack of the same commit is not byte-identical,
so comparing them would manufacture a false red on the resume path.

The SBOM generator is chosen for the lockfile this repository actually has: `@cyclonedx/cyclonedx-npm`
reads `package-lock.json`, so it would emit a document that describes nothing here;
`@cyclonedx/cdxgen` reads `pnpm-lock.yaml` directly. The release lane refuses an SBOM that is empty
or that omits any of the eight published packages, so the attached document is evidence rather than
an attachment that happens to exist.

The preflight refuses a tag that is not a semver release version, a set of packages whose versions
disagree, a version that differs from the tag, a partial set, a publish order that puts a workspace
dependency after its dependant, a version no `CHANGELOG.md` heading records or one recorded by more
than one heading, a `packages/runtime/src/version.ts` that reports a version other than the tag's, a
changed or removed Expr v1 answer (`spec/release/expr-v1-answers.json`), and any uncommitted file
(tracked or untracked) in the checkout.

"Semver release version" is stricter than "tag-shaped": `v01.2.3` and `v0.0.1-01` have the
`x.y.z` shape and are not semver, so npm would refuse the version at upload, and `v1.2.3+meta`
names a version npm strips, so the tag and the registry would disagree about what was released. The
preflight refuses all three rather than failing later at the registry, which cannot be undone.

A version recorded by two headings is refused for the same reason a missing one is: one release has
one record. The duplicate is what a manifest reset leaves behind — release-please writes its own
`## [0.0.1]` heading above a curated `## 0.0.1 — <date>` entry nobody deleted — and two entries
for one version leave a reader unable to tell which describes the upload. The refusal names the
version and every duplicate line, so the repair is a deletion rather than a search. The runtime
constant is checked because `AXIOM_VERSION` is compiled into the runtime tarball: a build reporting
`0.0.1` while the eight manifests publish `0.0.2` is a published runtime that contradicts its own
package.

The answer lock is also `pnpm expr-lock:check`, one of the release gates: regenerating a
vector's `expectedReport` is refused, so a semantic change must be `exprVersion: 2` rather than a
corpus reseal. The eight packages need the runtime first, then the compiler and React, then the
builder, the web renderer, the native renderer and the form-builder, and the umbrella `axiom` package last, because each
tarball names its workspace siblings at the release version, and a sibling that is not on the
registry yet has nowhere to resolve from.

## Trialling the packed tarballs before the registry

`pnpm pack` resolves each sibling `workspace:*` to the release version, so the packed
`@azx-pbc/axiom-compiler` records `"@azx-pbc/axiom-runtime": "<version>"` and the installer looks
that name up on the registry. While the `@azx-pbc` scope is unpublished, a tarball that names a
sibling cannot be installed alone: `npm install ./azx-pbc-axiom-compiler-<version>.tgz` fails with
`E404` for `@azx-pbc/axiom-runtime`, even though the compiler tarball is local.

A tarball-only trial therefore has to name all eight in one install, where the sibling names are
satisfied from the same set. With npm 11, installing the eight tarballs together dedupes every
sibling onto the root-level tarballs and succeeds; pnpm 12 resolves a sibling by name before it
considers a tarball named beside it and still fails with `ERR_PNPM_FETCH_404`, so a pnpm trial needs
the registry or the repository workspace. `pnpm e2e:packed` is the pnpm answer: it writes a
workspace file with `packages: []` and an `overrides` entry per tarball, so the install satisfies
each sibling from the packed set and nothing resolves through a workspace link. Once all eight are
published, one tarball installs on its own, because its sibling is then an ordinary registry
dependency — the state the integration guide describes when it says the names are unclaimed.

## What a tarball carries, and why the maps are in it

Each package ships `dist` and `LICENSE`, and `dist` carries a `.js.map` beside every module with
its `sourcesContent` embedded. Measured at 0.0.1 the eight packages hold 10.1 MiB of maps against
5.3 MiB of JavaScript (3.4 MiB and 1.8 MiB for the runtime alone), which is 2.6 MiB more
compressed download across the set on top of 1.4 MiB for the code. That is the price of a stack
trace that names a TypeScript
line: a map without its sources resolves the file name and then shows nothing, and dropping the
maps leaves a reader staring at `dist/eval/evaluate.js:412`. The source is MIT and public either
way, so the map publishes nothing the repository does not, and
`test/packaging/package-surface.test.ts` fails if a shipped module names a map the tarball does not
carry or a map names a source it does not embed.

## The first publish needs a bootstrap token

npm trusted publishing is configured per existing package. A package that has never been published
cannot have a trusted publisher yet, so the `0.0.1` publish authenticates with a long-lived
`NPM_TOKEN` secret carrying publish rights for the `@azx-pbc` scope.

The secret does not reach the registry through the file the configure step writes, and reading that
step alone suggests it does. The step writes **the placeholder**, not the value:

```
//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}
```

npm expands the placeholder from the environment when it reads the file at publish time, so the
literal `${NODE_AUTH_TOKEN}` is the correct text on disk and the value never is. The step that runs
`npm publish` therefore names the secret as its own `env:`; nothing else in the publish job — the
artefact download, `setup-node`, the read-backs — carries it, and the build job does not carry the
value at all (its probe asks only whether the secret exists, as a boolean).

That split is load-bearing, and getting it wrong is silent in exactly the wrong place. With the
token present on the configure step only, `~/.npmrc` still held the correct text, so the upload
looked authenticated — and npm sent the literal string `${NODE_AUTH_TOKEN}` as its bearer. The
registry answered `401 Unauthorized` on the first `PUT` and the bootstrap path could not publish
anything. `test/packaging/release-lane.test.ts` now asserts the `env:` sits on the publishing step
itself and runs the step's own script against a stubbed registry client; the 401 was reproduced
against a local registry before the fix.

Once all eight packages exist and each has a trusted publisher, delete `NPM_TOKEN`. An empty token is
now the OIDC path: the configure step removes `${NPM_CONFIG_USERCONFIG:-$HOME/.npmrc}` and `npm publish` exchanges the workflow's
`id-token` for a short-lived publish credential and a provenance attestation. An empty
`NODE_AUTH_TOKEN` in the publishing step's environment is treated by npm as no token at all — it
sends no `Authorization` header — so the exchange is exactly what it was before the token was scoped
there. The exchange is npm's — trusted publishing lives in that CLI — which is why the lane packs
with pnpm and uploads with npm. The credential step refuses an empty token when the registry reports
a package name that does not exist, so a bootstrap mistake fails before the build.

The version and attestation read-backs after the loop run `npm view` with no token: they are
anonymous reads of public packuments, which is also how the OIDC path has always worked. If one of
them ever answers `401` in the bootstrap path, the upload has already landed — the version is on the
registry and the version is immutable. Re-dispatch the same tag (`gh workflow run publish.yml
--ref v0.0.1 -f tag=v0.0.1`); the preflight finds all eight versions present, skips every package,
and runs the read-backs again. Nothing is republished.

## Operator steps that are repository settings, not YAML

These cannot be committed to this tree; a maintainer performs them in GitHub and npm:

1. **An identity that can start workflows.** Either install a GitHub App and set
   `RELEASE_PLEASE_APP_ID` as a repository variable plus `RELEASE_PLEASE_APP_PRIVATE_KEY` as a
   secret, or create a fine-grained PAT with `contents` and `pull-requests` write and store it as
   `RELEASE_PLEASE_TOKEN`. A tag created with the default `github.token` raises no event, so
   `publish.yml` never runs; the workflow says so with a warning naming the tag rather than
   failing silently. It needs no bypass actor: the `release tags` ruleset restricts only deleting
   and moving a tag, and creation is open to anyone who may push — which is why a tag, once
   created, can never be reclaimed.
2. **Protected environment.** Create the `npm` environment in the repository settings and
   add at least one required reviewer. The publish job names it, so the registry write waits for a
   human approval. GitHub creates an environment named on first use **without** protection rules,
   so create it before the first tag. Restrict its deployment branches and tags to `v*`: the
   workflow's own dispatch path is then refused at the approval step rather than relied on to be
   careful.
3. **Bootstrap secret.** For `0.0.1`, add an `NPM_TOKEN` Actions secret with publish rights for the
   `@azx-pbc` scope.
4. **Trusted publishers.** After `0.0.1` exists, configure a trusted publisher for each of the eight
   npm packages, naming this repository _and the environment_ — the publish job runs in
   `npm`, so the OIDC claim it presents names that environment, and a trusted publisher
   configured without it is refused at upload. Then delete `NPM_TOKEN` so later tags take the OIDC
   path. Exercise the OIDC path once on a throwaway version before relying on it: the exchange
   happens inside the npm CLI that ships with the runner image, not in this tree.
5. **Turn the token off, not just down.** Once every package publishes over OIDC, set the npm
   organisation to require two-factor authentication and to disallow publish tokens. A token that
   cannot exist cannot leak, and the trusted-publisher exchange is the only credential the lane
   then presents. Any secret scanning alert on this repository after that point is a real one.
6. **Protect `main`.** Require a pull request with at least one review, the `checks` workflow as a
   required status check, and no force-push. The publish lane already refuses a tag that does not
   name a commit on `main`; requiring review on `main` is what makes that refusal mean something,
   because otherwise the commit a tag names was never reviewed.
7. **Allow only pinned actions.** Set the organisation's Actions policy to allow the actions this
   tree names and to require full-length commit SHAs. Every `uses:` here is already a SHA
   (`test/assurance/reproducibility-escrow.test.ts` fails otherwise), and the repository setting is
   what stops a new workflow from naming a tag instead.

## When a tag does not publish

The tag is immutable: the `release tags` ruleset refuses deletion and update, with no bypass actor.
So the version cannot be reclaimed, and finishing it is the repair:

- **The publish never started.** The warning step above names the tag. Run the lane against that
  tag, naming the tag as both the ref and the input — the `npm` environment admits tag
  `v*` only, so a dispatch from a branch is refused at the approval step on purpose:

  ```sh
  gh workflow run publish.yml --ref v0.0.2 -f tag=v0.0.2
  ```

- **The publish stopped halfway.** Run the same command. The preflight reads the registry, skips
  the packages already carrying the version, publishes the rest in dependency order, and then
  proves all eight resolve and carry their attestation. Nothing is republished and no version is
  wasted.

Only a publish that reached the registry with the _wrong contents_ needs the other path:
`npm deprecate` the affected versions, bump, and release the next patch.

## What a release operator runs

```sh
pnpm exec tsx tools/release-preflight.ts v0.0.1   # the version gate, without publishing
```

The preflight is safe to run before tagging: it reads the manifests and the checkout and prints
every refusal at once. A dirty tree is a refusal even when the changed file is not one of the eight
manifests, because the tag names a commit while the lane builds the working tree.

Read with [`README.md`](../README.md) `## Releases` for the operator summary,
[`docs/integration/versioning.md`](./integration/versioning.md) for what a release guarantees to a
host, and [`docs/architecture/assurance.md`](./architecture/assurance.md) §6 for the escrow proof.
