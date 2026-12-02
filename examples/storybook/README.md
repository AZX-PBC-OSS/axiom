# Axiom Storybook

The browser review surface for Axiom's UI packages. A designer, PM or engineering lead can open
every control, layout container, capability form and authoring surface without reading source or
booting a demo application.

This is a **private workspace application**, like every other directory under `examples/`. Nothing
here is published: `packages/*/files` ships only `dist`, and `@storybook/*` is a devDependency of
this package alone. No published manifest names Storybook in any dependency member, and no
`@storybook/*` import can reach a package's `dist`.

```sh
pnpm storybook            # dev server on http://localhost:6006
pnpm storybook:build      # storybook build → examples/storybook/storybook-static
pnpm storybook:a11y       # build, then axe over every built story iframe
pnpm storybook:authoring  # build, then the authoring-surface contracts axe cannot read
pnpm storybook:screenshots # build, then the control-matrix PNGs
```

## Why Storybook 10.6.8

10.6.8 is the release whose peer ranges name this repository's stack: Vite `^8`, React `^19`,
TypeScript `>= 4.9`, and (for the Vitest addon) Vitest `^5`. The framework is
`@storybook/react-vite`, so a story is compiled by Vite 8.3.8 with `@vitejs/plugin-react` 6.3 —
the same transform the `examples/web` and `examples/studio` builds use, not a second bundler with
its own React semantics. `@storybook/addon-a11y` supplies the panel and axe rules; the automated
gate is a Playwright sweep over the built storybook's own iframe URLs.

## Why `examples/storybook`

The repository already keeps every non-published browser application under `examples/`, and the
workspace manifest (`packages/*`, `examples/*`) is the authority for what is built and tested.
A `packages/storybook` would be a published package by directory convention; an `apps/` tree would
be a second application convention. `examples/storybook` is a private workspace package that
imports every Axiom package through its `exports` map, exactly as a host does.

## What is here

| Group                        | Stories | Source                                                                                                                                                                                             |
| ---------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview                     | 1       | the map of the surface                                                                                                                                                                             |
| Controls                     | 33      | one per member of the runtime's closed `CONTROLS` tuple, plus a second `barcode` story with a host scanner supplied                                                                                |
| Capture                      | 22      | photo, audio and signature capture panels across rest, required, capturing, captured, error, permission-denied and no-device states                                                                |
| Layouts                      | 12      | all ten layout grammar kinds (`section`, `group`, `wizard`, `step`, `field`, `heading`, `callout`, `divider`, `sop_block`, `summary_card`), closed collapsible, error summary and the tabs finding |
| Capabilities                 | 8       | branching, conditional field, conditional required, row total, access, deferred check, field-driven options, RTL                                                                                   |
| Capabilities/Access handover | 8       | redacted, masked, stored/session-written/empty write-only, hidden, capability-gated and empty required access states                                                                               |
| Capability documents         | 11      | index and live views of the committed `spec/corpus/example/*` capability documents                                                                                                                 |
| Configurators/Car            | 1       | car configurator over the committed corpus artifact                                                                                                                                                |
| Configurators/Home upgrade   | 2       | home-upgrade configurator over the committed corpus artifact                                                                                                                                       |
| Configurators/Laptop         | 5       | laptop configurator over the committed corpus artifact                                                                                                                                             |
| Scale                        | 3       | precompiled 120-option domain, hundred-row repeating record and zero-row table                                                                                                                     |
| Authoring                    | 6       | rule builder, rule list, condition editor, validation editor, reference picker, message editor (with `renameMessageKey` collision refusal)                                                         |
| Reference host/Studio        | 1       | link to the served `examples/studio`                                                                                                                                                               |

The control stories expose the state matrix as args: `state` (`rest`, `invalid`, `required`,
`read-only`, `disabled`, `masked`), `direction` (`ltr`, `rtl`) and `device` (`auto`, `320`).
`invalid` and `required` paint the schema catalogue's messages, not Storybook prose. The `scanCode`
arg is the code a host scanner answers with: `Controls/Barcode` leaves it empty and paints the
manual entry alone, and `Controls/Barcode with a scanner` supplies one, which adds the scan trigger
the renderer paints beside that entry.

The capability, configurator and capability-document stories read committed artifacts through
`@azx-pbc/example-shared/fixtures` or `@azx-pbc/axiom-runtime`'s `readArtifact`. The layout and
scale fixtures are likewise committed compiled artifacts paired with their `.schema.json` sources
and held to `axiom-cli` by `src/__tests__/story-artifacts-freshness.test.ts`, so the
Storybook browser bundle never ships the schema compiler or closed metaschema. The authoring
stories mount the controlled components from `@azx-pbc/axiom-form-builder`.

## Public-surface findings

1. **The per-control fixture table is test-internal.** `CONTROL_FIXTURES`, `schemaFor` and
   `mountControl` live in `packages/web/src/__tests__/control-harness.tsx`, which no
   `@azx-pbc/axiom-web` export exposes. The stories cannot import a test helper without reaching
   into a package's `src`, so `src/fixtures/control-fixtures.ts` restates the declarations and
   `src/fixtures/control-fixtures.test.ts` holds the table to `CONTROLS`. Fixing the gap properly
   means a deliberate public testing/fixture door in the renderer package; that is a package
   design decision, not a Storybook decision.
2. **`tabs` is not a layout kind.** `spec/semantics/model-v1.md` says so explicitly, and no
   package exports a tab container. The `Layouts/Tabs` story records the absence; a host supplies
   tabs in its own chrome. Manufacturing one in Storybook would demonstrate a component the
   tarball does not ship.
3. **`media_capture` and `signature_capture` rely on host capture providers.** In `Controls`,
   their stories mount the declarations with no capture port and paint the read-only capability
   answer with a note; the `Capture` group exercises both capture panels directly across every
   capture, permission and device state using a deterministic platform double.

The a11y sweep also surfaced a real defect in `@azx-pbc/axiom-form-builder`'s `RuleList`: the
remove button's default accessible name was "Delete this check" while its visible text was
"Remove" (WCAG 2.5.3, label in name). The default is now "Remove this check", with a unit test in
`packages/form-builder/src/__tests__/rules/rule-list-message.test.tsx`.

## Automation

- **Accessibility:** `e2e/a11y.spec.ts` reads `storybook-static/index.json`, opens every story
  iframe, runs axe's default rule set against `#storybook-root`, and fails on any violation. It
  also sweeps the control state matrix as Storybook URL args. The addon's own automatic run is
  disabled in `preview.tsx` via the Storybook 10 `a11y.manual` global so the two axe runs cannot
  collide; the panel remains available on demand.
- **Compilation and bundle hygiene:** `pnpm storybook:build` is a CI step in
  `.github/workflows/ci.yml`; a story that stops compiling fails the lane. `pnpm typecheck` also
  includes this project through the root `tsconfig.json` references.
  `src/__tests__/layout-story-coverage.test.ts` holds `Layouts` to all ten layout kinds,
  `src/__tests__/story-artifacts-freshness.test.ts` holds the layout and scale artifacts to
  `axiom-cli` and verifies this README's story table against `storybook-static/index.json`, and
  `test/packaging/client-exclusion.test.ts` guards Storybook against importing or bundling the
  schema compiler.
- **Review artifact:** `pnpm storybook:screenshots` writes
  `examples/storybook/reports/storybook/controls/*.png`: 33 control stories at rest plus the six states
  and the RTL / 320 px variants on `controls--text`. `reports/` and `storybook-static/` are
  gitignored; screenshots are generated, never committed.
