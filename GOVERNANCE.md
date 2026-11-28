# Governance

Axiom is maintained by the AZX PBC open-source maintainer team, in the
[`AZX-PBC-OSS/axiom`](https://github.com/AZX-PBC-OSS/axiom) repository. There is one maintainer
team and no separate technical committee. Decisions are made in public issues and pull requests;
the maintainer team is the final decider when consensus does not form.

This page states who decides, how a proposal becomes a change, how a breaking change is decided and
announced, and the one constraint that outranks an ordinary decision: the sealed Expr v1 answers.

## Who decides

- **Anyone** may open an issue, propose a change or send a pull request.
- **Reviewers and maintainers** (the people with write access) review, request changes and merge.
  The repository's branch protection requires a pull request, a review and the CI checks before
  `main` moves.
- **The maintainer team** decides a question that review cannot settle: a disputed design, a new
  dependency, a change to the published surface, or a request to break compatibility.

Routine decisions use lazy consensus: a proposal is accepted when no maintainer objects in the
issue, and the pull request that implements it is the record. A decision that needs a rationale
later is written as an architecture decision record under [`docs/adr/`](./docs/adr/0001-axiom-expr-not-cel.md),
not left in a closed issue.

## How a proposal becomes a change

1. **Issue.** State the problem, the smallest input that shows it, and the outcome you want. A defect
   quotes the documentation or clause it contradicts; a feature says which capability row in
   [`docs/capabilities.md`](./docs/capabilities.md) it changes.
2. **Agreement.** A maintainer says the change is in scope, or the issue stays open without one.
   Opening a pull request before that is allowed, but it has no promise of review.
3. **Pull request.** The change carries its evidence: a test that fails without it, a gate for the
   claim it makes, and documentation in the same diff. [CONTRIBUTING.md](./CONTRIBUTING.md) lists
   the commands the pull request runs, and `spec/release/gates.json` is the one authority for that
   list.
4. **Review and merge.** A maintainer reviews, CI runs the gates, and the pull request is
   squash-merged. Conventional commit subjects are required because `release-please` derives the
   version and the changelog from them.
5. **Release.** Merging to `main` opens or updates one release PR covering every published package
   at one version. Merging the release PR creates the tag; the tag runs the publish lane. Per-package
   releases do not exist here. [`docs/release.md`](./docs/release.md) states the lane and the
   repository settings it expects.

## Breaking changes

A breaking change is decided like any other change, but it carries a larger obligation and a
different announcement:

- **Before `1.0.0`**, `release-please` is configured with `bump-patch-for-minor-pre-major: true`: a
  feature publishes a patch and a breaking change publishes a **minor**. `1.0.0` is a deliberate
  decision, not something a release script produces.
- **A language change is not a package change alone.** If a previously valid expression on
  previously valid input would produce a different result, `exprVersion` advances to `2`. A minor
  package version that silently changes a v1 answer is refused by the release lane.
- **Within Expr v1 only additive changes are allowed.** A built-in may be added, a diagnostic code
  added or a deprecation warning introduced. A built-in may be deprecated — the compiler warns, the
  runtime still answers, the documentation marks it — but it is not removed from v1.
- **Announcement.** The change appears in `CHANGELOG.md` under the release heading, in the GitHub
  release the tag creates, and in the migration notes of the page that owns the behaviour (for the
  language, [`docs/expr/CHANGELOG.md`](./docs/expr/CHANGELOG.md)). Breaking changes are named as
  breaking, not buried under “Changed”.

The version contract, including `schemaVersion` and `tableVersion`, is
[Versioning](./docs/integration/versioning.md).

## The sealed Expr v1 answers

`spec/release/expr-v1-answers.json` freezes every `expectedReport` that ships in Expr v1, keyed by
vector id. It is **add-only**: a new vector may be sealed, and a sealed answer may not change or
disappear. A deliberate pre-release change is recorded under `rebaselines` with both hashes and the
reason; a semantic change is `exprVersion: 2`.

Two gates enforce this, and both run before a release:

- `pnpm expr-lock:check` re-derives the answers and refuses a changed or missing one, naming the
  vector rather than the corpus.
- `tools/release-preflight.ts` refuses a tag whose checkout changes or removes a sealed answer,
  alongside the version, order, changelog-heading and clean-tree checks.

This constraint is the point of the [ADR that chose to own the language](./docs/adr/0001-axiom-expr-not-cel.md):
a third party can build a conforming implementation from `spec/` alone, and an auditor can rely on a
recorded answer years later. A maintainer may not spend that guarantee to make a convenient change;
the route is a new `exprVersion`.

## Changing this page

This page is a normal document: a pull request that changes how the project decides must update it
in the same diff. It is deliberately short. If the honest answer becomes more complex than this
page, the complexity belongs in an ADR, and this page should say where it is.
