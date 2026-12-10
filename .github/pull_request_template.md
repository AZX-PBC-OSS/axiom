<!--
Title this pull request conventionally. Merges are squash-only and the commit title is this
title, so release-please reads it to choose the next version and write the CHANGELOG entry:
`feat:` a feature, `fix:` a defect, `perf:` faster, `docs:`/`chore:`/`ci:` no release.
A title like "update stuff" merges green and releases nothing.
-->

## What changed and why

<!-- One paragraph. If this is a fix, name the defect and the behaviour that was wrong. -->

## Evidence

<!-- The command and its result. A claim without a gate is not evidence. -->

- [ ] `pnpm typecheck && pnpm lint && pnpm format:check`
- [ ] `pnpm test` (or the narrower suite, named)
- [ ] `pnpm coverage` if a package's lines moved
- [ ] `pnpm deadcode:check && pnpm metaschema:check && pnpm docs:check && pnpm docs:snippets:check && pnpm packages:check`
      if a public surface, a generated table or a documented claim moved
- [ ] a new failure path has a test that fails without the change

## Contract impact

- [ ] No public surface changed
- [ ] Public surface changed and the reviewed tables (`packages/*/README.md`, `REVIEWED_EXPORTS`)
      were updated in the same change
- [ ] The change alters a hash, a canonical form or a wire shape, and the corpus, the Python
      oracle and any stored vector were regenerated in this change

## Release note

<!-- One line a user reads in the changelog. Omit for a change no consumer can observe. -->
