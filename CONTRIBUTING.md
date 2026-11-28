# Contributing

## Before you open a pull request

Run the gate the pull request runs. `pnpm test` requires `trivy` on `PATH` (`test/licence-policy.test.ts`
fails closed when the binary is absent); nothing else below needs a special environment:

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm deadcode:check
pnpm metaschema:check
pnpm docs:check
pnpm packages:check
```

`pnpm test` also runs the native lane. `pnpm coverage` enforces the measured floors. `pnpm e2e` needs
Chromium: `pnpm --dir examples/web run e2e:install` once. The full list, with the command each gate
runs and whether the escrow proof requires it, is `spec/release/gates.json` — the one authority the
escrow script and the packaging tests both read.

`pnpm mutation` asks whether a passing test actually notices a wrong program. It is a separate,
slower lane with its own source-resolving Vitest config; `docs/architecture/mutation-testing.md`
states its scope, its cost and the runner defect that currently blocks a trustworthy score.

A change that touches a hash, a canonical form or a wire shape must regenerate the corpus and the
Python oracle in the same change; the parity test fails otherwise.

## What a good change looks like

- **A defect gets a test that fails without the fix.** State the mutation that makes it red.
- **A claim gets a gate.** If the documentation says a behaviour holds, a test in `test/` proves it;
  `test/assurance/assurance-map.test.ts` refuses a guarantee on the assurance page without one.
- **Types carry the design.** A value with states is a discriminated union; every `switch` over one
  ends in `assertNever`; a primitive with an invariant is branded and only its constructor builds it.
  Do not spend an `any`, an `as`, or a suppression directive where a boundary parse or a better type
  exists.
- **Buy before build.** A maintained, licence-compatible library beats a hand-rolled mechanism; the
  module comment names the constraint when we hand-roll anyway.
- **Refusals name the member and the reason**, never the value — a value the access answer withholds
  must not appear in a diagnostic, a report or an error message.

## Commits

Conventional commits, because `release-please` derives the version and the changelog from them:
`feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`, `build:`, `ci:`, `chore:`.

Merging is squash-only, and `main` requires a pull request, a review and the CI checks. A tag is the
release record; see `docs/release.md` for the lane that publishes it.

## Security

Report privately through the advisory form in `SECURITY.md`, never as a public issue.
