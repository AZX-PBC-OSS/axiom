# Layers: pick the lowest level you need

Axiom is a ladder, not a framework. Each rung is a **door you can stop at**: a consumer that only
needs data types and one evaluation installs one package and never loads React, a compiler or a
renderer. Each rung above adds batteries and may use the rungs below it; no rung below may require
the one above.

> A layer may depend only on the levels below it. A lower level never imports a higher one, and
> the level a consumer picks never installs a package the level above it needs.

This page states the ladder as it ships today, the contract that makes each rung replaceable, and
the test that enforces the direction. It is the companion to [`boundaries.md`](./boundaries.md),
which states what Axiom owns and what the integrating application owns; this page states which
_part_ of Axiom you install and what you can replace.

**Every level is a door; only some are packages.** `@azx-pbc/axiom-runtime` publishes eight doors,
and the value/wire level and the evaluation level are two of them. Five tarballs (runtime,
compiler, bindings, web, native) cover levels 0 through 5; the builder and form-builder add levels
6 and 7; and `@azx-pbc/axiom` composes the runtime and React bindings at the same lockstep version.
These 0–8 package levels describe the full workspace architecture (including authoring); for the
five consumer-facing adoption rungs (`L0`–`L4`) and their assembled bundle costs, see
[`adoption-ladder.md`](./adoption-ladder.md) (`L0` spans levels 0 & 2, `L1` is level 1, `L2` is
level 3, `L3` spans levels 4 & 5, and `L4` is `@azx-pbc/axiom`).

## 1. The ladder as it ships today

`./` below means the package root (`"."` in its `exports` map). A subpath is written in full
(`@azx-pbc/axiom-runtime/evaluate`) because that is exactly what a consumer types.

| #   | Level                                                             | Door a consumer imports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | What they get                                                                                                                                                                                                                                                                                                                                                                                                                                              | What they must supply                                                                                                                                                                                                                                                                                                          | Status  |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| 0   | **Value types and wire validation**                               | `@azx-pbc/axiom-runtime` (root — there is no `./wire` door yet; see §2.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The 17 wire primitives, the 8 scalar and 8 item domains, `WireValue`/`WireRecord`, `readArtifact`, `parseRestrictedJson`, `toWireValue`, `toEvaluationInput`, `toEvaluationEnv`, `toEvaluationRecord`, `toSubmissionInput`, `refusalOf`, `isWireValue`, `sameWireValue`, `copyRestricted`, `canonicalizeRestricted`, `sha256HexOfBytes`, `utf8BytesOf`                                                                                                     | The bytes or the value; for `toWireValue`, the declaration it is read against. No host capability.                                                                                                                                                                                                                             | shipped |
| 1   | **Compiler**                                                      | `@azx-pbc/axiom-compiler` (root); the `axiom-cli` bin is the Node front door                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `compile`, `compileYaml`, `compileDocument`, `checkSchema`, `inspectSchemaDocument`, `inspectYamlDocument`, `compileInspected`, `readLayout`, `layoutShapeErrors`, `publishReport`, `verifyPublishReadiness`, `runEmbeddedVectors`, `classifyArtifactDiff`, `revisionRequirements`, `SCHEMA_DIAGNOSTIC_CODES`                                                                                                                                              | A document as JSON or YAML text (or an inspected tree); optional dataset and scenario text. The compiler is browser-safe and does no I/O; reading files is the CLI's job, not the package's.                                                                                                                                   | shipped |
| 2   | **Evaluation, verdicts and access**                               | Root: `evaluate`, `evaluateSubmission`, `evaluateGate`, `exportSubmission`, `submissionVerdict`, `createEngine`, `deriveFormState`, `describeFormState`, `createAccessWindow`, `resolveOverlay`, `createAccessResolver`, `checkWrite`, `sealReport`. `/evaluate`: `evaluate`, `evaluateGate`, `evaluateSubmission`, `exportSubmission`, `explain`, `evaluationBudget`, `artifactBehaviour`. `/lookup`: `MemoryLookupStore`. `/cache`: `admitOfflineArtifact`, `verifyArtifactHash`, `checkReadiness`. `/messages`: `formatMessage`, `formatCatalogueMessage`, `cardinalCategory`; `/messages/categories`: `cardinalCategories` | A sealed report with `reportHash`, the per-rule results and diagnostics, a gate outcome, and the submission projection (`exportSubmission`) — every one derived from the artifact, the record and those facts.                                                                                                                                                                                                                                             | The compiled artifact; the record; the declared context; the host's access answer (overlay or projection); `EvaluationEnv` (`tier`, `recordDate`, `capabilities`, `lookup`). A `lookup` port if the artifact pins tables.                                                                                                      | shipped |
| 3   | **Headless React bindings**                                       | `@azx-pbc/axiom-react` (root only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `FormProvider`, `useField`, `useFieldValue`, `useFieldArray`, `useBufferedInput`, `useAsyncOptions`, `useForm`, `useFormState`, `useWatch`, `useGate`, `useLayout`, `useSection`, `useWizard`, `useMessage`, `useFormatMessage`, `useDirection`, `renderLayout`, `renderErrorSummary`, `renderFieldText`, `renderValueText`, `getInputHints`, `seededIdFactory`                                                                                            | React 19 (peer). One `FormProvider` per open form; the starting record; the access answer; `valueDisplay` for text the library must not invent; a `translate` function (the artifact's catalogue plus the host's message formatter); `optionSources` when the artifact names a host loader; `idFactory` for `assigned` arrays. | shipped |
| 4   | **Rendered web form**                                             | `@azx-pbc/axiom-web` (root, `./format`, `./styles.css`, `./tokens.css`) — a published workspace package; `examples/shared` only holds the demos' committed fixtures and re-exports this door                                                                                                                                                                                                                                                                                                                                                                                                                                   | A DOM renderer for every layout node and every control in `CONTROLS` (31 in this checkout, from `text` and `select` through `quantity`, `time`, `duration`, `slider`, `address`, `map` and the two capture hints), the error summary with focus management, a token sheet, `.ax-*` class hooks and state attributes                                                                                                                                        | Everything in level 3, plus a `FormCopy` catalogue, the host's `captureSignature`/`captureMedia`/`capturePosition` actions, the locale for number punctuation, and the theme root. A host with its own design system imports neither stylesheet and keeps the hooks.                                                           | shipped |
| 5   | **Rendered React Native form**                                    | `@azx-pbc/axiom-native` (root, `./copy`, `./projection`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | The same render tree and all 31 controls painted with `View`/`Text`/`TextInput`/`Pressable`/`Switch`, the accessibility projection (`toNativeProps`, `controlA11yProps`, `columnStyle`), nine-locale copy (`hostCopy`, `HostCopyContext`), `NativeConfigurator`, runtime theming (`theme`, `createNativeTheme`, `NativeThemeProvider`, `useNativeTheme`), override seams (`ControlComponentsContext`, `LayoutComponentsContext`), and host action contexts | Everything in level 3, plus `react-native >=0.78.0` (verified on `0.88.1`) and optional `expo >=53.0.0` (verified on `58`) peers, the copy catalogue, and the host capture actions. No CSS; tokens are a host theme object.                                                                                                    | shipped |
| 6   | **Headless authoring store**                                      | `@azx-pbc/axiom-builder` (root only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `createAuthoringStore`, `createEmptySchema`, `defineDocument`, `readDocument`, `FIELD_PALETTE`, `parseCommand`, `parseDatasetCommand`, `documentIndex`, `layoutIndex`, `compilePreview`, `buildDocument`, `diffAgainstPublished`, `reviewDocument`, `createDatasetStore`, the `AuthoringCommand`/`AuthoringRefusal` vocabulary                                                                                                                             | The starting document; a command dispatcher; the host's attribution for history (there is no clock); the published baseline for a diff; the tables the draft pins.                                                                                                                                                             | shipped |
| 7   | **Authoring surfaces (rules, references, the change vocabulary)** | `@azx-pbc/axiom-form-builder` (root) and `@azx-pbc/axiom-form-builder/styles.css`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `RuleBuilder`, `RuleList`, `RuleMessageEditor`, `ConditionEditor`, `ValidationEditor`, `ReferencePicker`, the rule templates and their projections, and the `InspectorChange` vocabulary a selected-row pane speaks. The editor _shell_ — tray, canvas, rail — is not here: it is the host's own components, as in `examples/studio/src/editor`                                                                                                            | Everything in level 6, plus the host's own shell and design system: the tray, the canvas, the selected-row rail and every pixel of them. The host maps `InspectorChange` to its commands. **The package creates no store for you** — it is controlled, and it ships no skin.                                                   | shipped |
| 8   | **Demo**                                                          | `examples/web`, `examples/studio`, `examples/mobile-rn-expo`, `examples/preview`, `examples/engine-node`, `examples/mantine`, `examples/schemas` (private workspace packages / documents)                                                                                                                                                                                                                                                                                                                                                                                                                                      | A worked application: routing, fixtures, compile-at-build-time, e2e journeys, a bench harness, and one host that renders the headless bindings with Mantine and no Axiom renderer. This is a demonstration, not a level a consumer can depend on.                                                                                                                                                                                                          | Nothing — it is the repository's own proof.                                                                                                                                                                                                                                                                                    | example |

Notes on the table:

- **Level 2 shares a tarball with level 0.** `@azx-pbc/axiom-runtime` is one package with eight
  doors. The ladder is about doors: a consumer that only evaluates takes `./evaluate` (and
  `./lookup` if the artifact pins tables) and never pays for the root graph on Hermes. A consumer
  that must validate a stored artifact takes the root — that is the gap in §2.3.
- **The builder splits into two rungs.** Level 6 is the headless store and is framework-free; level
  7 is the React UI over it. They are separate packages precisely so a host with its own admin can
  take the store and render its own palette. The owner's "batteries-included form builder" is level
  7; level 6 is the battery you replace.
- **`./testing` is not a level.** Both `@azx-pbc/axiom-runtime/testing` and
  `@azx-pbc/axiom-compiler/testing` publish measurement counters and the parity oracle for this
  repository's own suites. They carry no host compatibility guarantee and are absent from the
  ladder on purpose (see `boundaries.md`).
- **`examples/shared` is not a level.** It is `private: true` and its `exports` serve the demos'
  committed fixtures; its root door re-exports `@azx-pbc/axiom-web` so the demos cannot drift from
  the published renderer. A host imports `@azx-pbc/axiom-web` directly and cannot `pnpm add` the
  example.
- **`examples/mantine` is the level-3 proof.** It is a host application that binds `useField` to
  Mantine controls and imports no Axiom renderer or stylesheet. It is the shape the owner's
  requirement asks for: a consumer stops at the bindings and brings its own UI kit. It also shows
  why the web renderer must not force a primitive layer — a host may bring Mantine, Radix, Base UI
  or nothing.
- **`@azx-pbc/axiom-form-builder` is level 7, not level 4.** It renders _authoring_ surfaces over
  the builder's store. It does not render a compiled artifact's form; that is level 4, and it does
  not render the editor shell either. The tray, the canvas and the selected-row rail are the
  host's own components, because a host brings its own design system and this package refuses to
  take one; `examples/studio/src/editor` is the reference shell, and it is host code. A product
  that both authors and renders today composes level 6 + level 7 for authoring and level 3 + level
  4 for the end-user form; `examples/studio` demonstrates the first half and `examples/web` the
  second.

## 2. The gaps

Both reference renderers (`@azx-pbc/axiom-web` and `@azx-pbc/axiom-native`) are shipped packages.
Two additive gaps remain: one narrower runtime door (`./wire`) and sharing the copy/action
TypeScript contract on `@azx-pbc/axiom-react` instead of declaring parallel interfaces on each
renderer.

### 2.1 The rendered web form ships as `@azx-pbc/axiom-web`

`packages/web` is the level-4 renderer. Its manifest is public (`publishConfig.access: "public"`,
`files: ["dist", "LICENSE"]`), its `exports` map names `"."`, `./format`, `./styles.css`,
`./tokens.css` and `./package.json`, and it declares `react`/`react-dom` as peers rather than
bundling a second reconciler. It depends on `@azx-pbc/axiom-react`, `@azx-pbc/axiom-runtime`,
`date-fns`, `react-day-picker` and `signature_pad`.

- The control matrix lives in `src/controls.tsx` (`Control`, `ControlComponentProps`,
  `ControlComponents`), the layout walk and containers in `src/render/`, the copy catalogue in
  `src/copy.ts`, the locale-aware non-`Intl` formatting tables in `src/format/` (also published on
  `./format`), and the theme in `src/theme/` (`tokens.css`, `base.css`, `presets.ts`).
- `examples/web` renders through it (`RenderedForm`, `FormCopyContext`) and `examples/preview`
  serves the same doors; `examples/shared` keeps the demos' committed fixtures and re-exports the
  package.
- `test/packaging/theme-tokens.test.ts` proves `@azx-pbc/axiom-web` is the sole owner of
  `tokens.css`, asserts no duplicate copy exists under `packages/form-builder`, and verifies that
  `packages/form-builder/dist/styles.css` inlines the canonical token contract;
  `packages/web/src/__tests__/` owns the control, layout, theme, SSR and host-guide tests.

### 2.2 The rendered native form ships as `@azx-pbc/axiom-native`

`packages/native` is the level-5 renderer. Its manifest is public (`publishConfig.access: "public"`,
`files: ["dist", "LICENSE"]`, `sideEffects: false`), its `exports` map names `"."`, `./copy`,
`./projection`, and `./package.json`, and it declares `react`/`react-native` as peers (with `expo`
optional) rather than bundling a second reconciler. It depends on `@azx-pbc/axiom-react` and
`@azx-pbc/axiom-runtime`.

- `src/fields.tsx` owns `Control` and the 31 React Native controls, `src/controls.ts` owns the
  control override seam (`ControlComponentsContext`, `useControlComponents`, `ControlComponents`,
  `ControlComponentProps`), `src/input-chain.ts` owns return-key focus chaining across native
  inputs, `src/render/tree.tsx` owns `RenderedForm`, `LayoutTree`, and `ErrorSummary`,
  `src/render/layout.ts` owns the container override seam (`LayoutComponentsContext`,
  `useLayoutComponents`, `LayoutComponents`, `LayoutSlotProps`), `src/render/native.ts` owns
  `toNativeProps`, `controlA11yProps`, and `columnStyle` (also published on `./projection`),
  `src/copy.ts` owns `HostCopy`, `hostCopy`, `HOST_COPY_LOCALES`, `HostCopyContext`, and
  `useHostCopy` for all nine locales (also published on `./copy`), `src/host.ts` owns
  `HostActions`, `HostActionsContext`, and `useHostActions`, `src/configurator.tsx` owns
  `NativeConfigurator`, `declaresAlternatives`, and `useConfirmationStage`, and `src/theme.ts` owns
  `theme`, `NativeTheme`, `createNativeTheme`, `NativeThemeContext`, `NativeThemeProvider`, and
  `useNativeTheme`.
- `examples/mobile-rn-expo` consumes `@azx-pbc/axiom-native` directly rather than owning private
  renderer source files; the example keeps only its committed fixtures, host option loaders, Expo
  shell, benchmark harness, and mounted-device tests.
- `HostCopy` and `FormCopy` still live on their respective renderer packages rather than a shared
  type-only export on `@azx-pbc/axiom-react` (§2.4).

### 2.3 The value/wire level has no narrow door

`readArtifact`, `toEvaluationInput`, `toEvaluationEnv`, `toWireValue` and the refusal types live on
the runtime **root**. `@azx-pbc/axiom-runtime/evaluate` is the narrow evaluator door, but it exports
no wire reader, so a host that must validate an artifact it just read from storage cannot use it
alone. The root also carries the engine, access/projection, canonical hashing, evolution and the
expression graph — none of which a validate-and-evaluate host needs on Hermes.

**Proposed door: a `wire` entry on `@azx-pbc/axiom-runtime`.** Additive, not a replacement.

| Must export                                                                                                                                                                                                                                                                                                                          | Must not export                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readArtifact`, `toWireValue`, `toEvaluationInput`, `toEvaluationEnv`, `toEvaluationRecord`, `toSubmissionInput`, `toAccessEntry`, `toFieldRef`, `toGateOverride`, `toLookupPort`, `refusalOf`, `isWireValue`, `sameWireValue`, `parseRestrictedJson`, `copyRestricted`, `canonicalizeRestricted`, `sha256HexOfBytes`, `utf8BytesOf` | `evaluate`, `createEngine`, `deriveFormState`, `createAccessWindow`, `resolveOverlay`, the evolution entries, the graph, the canonical-hashing counters |

The types stay on the same door: `CompiledSchema`, `CompiledField`, `EvaluationInput`,
`EvaluationEnv`, `WireValue`, `WireRecord`, `BoundaryRefusal`, `ArtifactAdmission`. With it, §6's
test imports one door and the "data types" level becomes independent of the engine's graph. Until
it ships, the root is the true lowest door, and §6 says so.

### 2.4 The copy/action contracts ship on the renderers, not the bindings

`FormCopy` and `HostActions` are declared in `packages/web/src/copy.ts` and `packages/web/src/host.ts`
and exported from `@azx-pbc/axiom-web`; `@azx-pbc/axiom-native` exports its own `HostCopy` and
`HostActions` from `packages/native/src/copy.ts` and `packages/native/src/host.ts`.
`@azx-pbc/axiom-react` exports neither type yet, so unifying both renderers onto one shared
type-only contract on the bindings remains an additive follow-up.

**`FormCopyContext` defaults to packaged English.** The context is created with
`formCopy(undefined)`, and `formCopy` returns the `en` table when the locale is absent or not one of
the nine catalogues it carries (`en`, `es`, `fr`, `de`, `ru`, `it`, `zh`, `ar`, `pt`). A `RenderedForm` under no copy provider
therefore paints English rather than empty strings. Override it per page:

```tsx
import { FormCopyContext, formCopy } from '@azx-pbc/axiom-web';
import type { ReactElement, ReactNode } from 'react';

export function CopyProvider(props: {
  readonly locale: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <FormCopyContext.Provider value={formCopy(props.locale)}>
      {props.children}
    </FormCopyContext.Provider>
  );
}
```

`formCopy('ja')` is not an error: an unshipped locale falls back to English, so a host that adds a
locale must supply the full `FormCopy` itself. `useFormCopy()` reads whatever the nearest provider
holds; `display` is the port the provider passes to `valueDisplay`, because a boolean and a list
have no locale-neutral spelling.

### 2.5 Two packages, not one with platform conditions

**Decision: two packages, `@azx-pbc/axiom-web` and `@azx-pbc/axiom-native`.** Both packages shipped.

| Consideration   | Two packages (`@azx-pbc/axiom-web`, `@azx-pbc/axiom-native`)                                                                                            | One package with `browser` / `react-native` conditions                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Peer set        | web: `react` + `react-dom`; native: `react` + `react-native`. A web host never resolves `react-native`, and Expo never resolves DOM tooling.            | Both sets must coexist as optional peers, or a web-only install warns about `react-native` (and the reverse).                                                                            |
| Types           | Each `exports` names its own `types`; `tsc` sees the renderer the host actually imports.                                                                | TypeScript cannot switch declaration files as cleanly as Metro switches runtime files; nested conditions are resolved inconsistently, and a web host can typecheck against native props. |
| Bundling        | Metro and Vite each resolve one implementation; no conditional-resolution assumption in a test runner or an older Metro config.                         | A tool that ignores `react-native` conditions silently loads the DOM module on a device — the failure is at run time, not at install.                                                    |
| CSS             | Only the web package declares a stylesheet (`sideEffects: ["*.css"]`).                                                                                  | One manifest must claim a side effect only one platform has.                                                                                                                             |
| Publish/version | Two independent tarballs, two publish-order nodes, one version policy.                                                                                  | One tarball; simpler release, but a web-only fix republishes the native code too.                                                                                                        |
| Code sharing    | Shared contract lives in `@azx-pbc/axiom-react` (type-only). The layout walker can move there too; each renderer keeps only its node-to-element switch. | The same sharing, but the package boundary no longer states which code is platform-specific.                                                                                             |
| Risk            | Two READMEs and two test lanes to keep in step.                                                                                                         | One README, but every consumer must trust condition resolution, and `publint`/`attw` can only check one arm unless configured per condition.                                             |

The deciding argument is the type surface: "pick your level" is mostly a TypeScript story, and a
conditional package cannot give a web consumer the web component types and a native consumer the
native ones without the two sets leaking. `@azx-pbc/axiom-react` already uses
`react-native`/`browser` conditions safely because **both arms are the same bytes**; the renderers
are different trees, so the same trick does not apply.

#### The web package, as shipped

`packages/web` is one package over the bindings. The modules, as they exist in `src/`:

| Module                                          | What it is                                                                                                                                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                                      | the door: `RenderedForm`, `LayoutTree`, `ErrorSummary`, `Control`, the copy/host/theme contexts and the pickers                                 |
| `controls.tsx`                                  | `Control`, `ControlComponentProps`, `ControlComponents`; one plan per declared control, with `address`, `coordinate`, `media` alongside         |
| `render/dom.tsx`, `render/layout.ts`            | the DOM adapter (`LayoutTree`, `RenderedForm`, `ErrorSummary`, `useIssueList`) and the container slot map (`LayoutComponents`)                  |
| `copy.ts`                                       | `FormCopy`, `formCopy`, `FORM_COPY_LOCALES`, `FormCopyContext`, `useFormCopy`; the nine catalogues                                              |
| `host.ts`                                       | `HostActions`, `HostActionsContext`, `LocaleContext`                                                                                            |
| `theme/tokens.css`, `theme/base.css`            | the token contract and the component sheet, exported as `./tokens.css` and `./styles.css`                                                       |
| `theme/index.ts`, `theme/presets.ts`            | `applyTheme`, `THEME_SCHEMES`, `THEME_DENSITIES`, `THEME_ATTRIBUTES`                                                                            |
| `pickers/`, `schedule/`, `media.ts`             | the date picker (`react-day-picker` + `date-fns`), signature pad (`signature_pad`), time segments, timeslot scheduler and media display helpers |
| `format/`                                       | nine-locale date, number and money formatting tables (no `Intl`), also published on `./format`                                                  |
| `countries.ts`, `address.tsx`, `coordinate.tsx` | the address and coordinate editors and their localised country names                                                                            |

The manifest publishes `"."`, `./format`, `./styles.css`, `./tokens.css` and `./package.json`; there
is no `./radix` door and no `./locales/*` door in this release. `examples/shared` keeps `fixtures/`
and re-exports the package root, so the demos read the published bytes.

#### The native package, as shipped

`packages/native` is the sibling level-5 package over the bindings. The modules in `src/`:

| Module             | What it is                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`         | the root door: `RenderedForm`, `LayoutTree`, `ErrorSummary`, `Control`, `NativeConfigurator`, theming, override/host/copy contexts, and projection |
| `fields.tsx`       | `Control` and the 31 React Native control implementations                                                                                          |
| `controls.ts`      | `ControlComponentsContext`, `useControlComponents`, `ControlComponents`, `ControlComponentProps`, `ControlConstraints`                             |
| `input-chain.ts`   | internal return-key focus chain across mounted `TextInput` controls (`InputChainContext`, `createInputChain`)                                      |
| `render/tree.tsx`  | `RenderedForm`, `LayoutTree`, `ErrorSummary`, sections, wizard, repeating records, summary cards                                                   |
| `render/layout.ts` | `LayoutComponentsContext`, `useLayoutComponents`, `LayoutComponents`, `LayoutSlotProps`, `ContainerKind`                                           |
| `render/native.ts` | `toNativeProps`, `controlA11yProps`, `columnStyle`, `NativeRole`, `NativeNodeProps` (also published on `./projection`)                             |
| `copy.ts`          | `HostCopy`, `hostCopy`, `HOST_COPY_LOCALES`, `HostCopyContext`, `useHostCopy` across nine locales (also on `./copy`)                               |
| `host.ts`          | `HostActions`, `HostActionsContext`, `useHostActions`, capture request/result types                                                                |
| `configurator.tsx` | `NativeConfigurator`, `declaresAlternatives`, `useConfirmationStage`, `ConfirmationStage`                                                          |
| `theme.ts`         | `theme`, `NativeTheme`, `NativeThemeOverrides`, `createNativeTheme`, `NativeThemeContext`, `NativeThemeProvider`, `useNativeTheme`                 |

The manifest publishes `"."`, `./copy`, `./projection`, and `./package.json` with `sideEffects: false`.
`examples/mobile-rn-expo` keeps its committed fixtures, host option loaders, `App.tsx`, benchmark
harness, and mounted-device tests (`native/*.test.tsx`).

#### Dependency edges today

```
@azx-pbc/axiom-runtime            (level 0, 2)   no workspace dependency
@azx-pbc/axiom-compiler           (level 1)      -> runtime
@azx-pbc/axiom-react              (level 3)      -> runtime                    peer: react
@azx-pbc/axiom-web                (level 4)      -> runtime, react             peer: react, react-dom; dep date-fns, react-day-picker, signature_pad
@azx-pbc/axiom-native             (level 5)      -> runtime, react             peer: react, react-native >=0.78.0 (optional: expo >=53.0.0)
@azx-pbc/axiom-builder            (level 6)      -> runtime, compiler
@azx-pbc/axiom-form-builder       (level 7)      -> runtime, compiler, builder  peer: react
@azx-pbc/axiom                    (composition)  -> runtime, react
examples/shared                                  -> runtime, react, web
examples/web                                     -> runtime, react, web, shared
examples/mobile-rn-expo                          -> runtime, react, native
examples/preview                                 -> runtime, react, compiler, web, shared
examples/studio                                  -> runtime, react, compiler, builder, form-builder
examples/mantine                                 -> runtime, react
examples/engine-node                             -> runtime, compiler
```

`form-builder -> web` is allowed by the layer rule but not declared or imported today, and the
authoring UI renders no compiled form. If a preview pane later reuses the renderer, that is a
downward edge (level 7 to 4) and an addition to the manifest, not a change to the contract.

Both `@azx-pbc/axiom-web` and `@azx-pbc/axiom-native` are registered across
`test/packaging/package-surface.test.ts`, `test/packaging/side-effects.test.ts`,
`test/packaging/release-lane.test.ts`, `test/packaging/size-budget.test.ts`, `.size-limit.ts`,
`tsconfig.json`, `tsconfig.tools.json`, the root `README.md`, and `release-please-config.json`.

#### The one gap extraction does not close

There is no single package that composes "render this artifact end to end": provider + renderer +
error summary + submit + theme. `examples/web/src/workspace.tsx` is that composition by hand. Level
7 is an _authoring_ builder, not a form runtime. If the owner wants a true top rung, it is a thin
`@azx-pbc/axiom-form` (or a `./complete` door on `@azx-pbc/axiom-web`) that mounts the provider and
the renderer over one artifact and exposes `onSubmit`. It is deliberately not proposed here: it
would be the first package whose only job is composition, and three lines of host code already
express it (§5, level 4).

## 3. Dependency rules, enforced

### 3.1 The rule table

The enforcement is `test/packaging/layers.test.ts`. It reads every `packages/*/package.json` and
every `examples/*/package.json`, and checks `dependencies`, `peerDependencies` and
`optionalDependencies` — every member that makes a consumer install or resolve another workspace
package. `devDependencies` are excluded: a package's own suite may import the compiler to prove
what it emits, and that edge never ships (the same distinction the linter makes by excluding
`__tests__`).

The allow-lists are stated as **levels**, not ranks, because a lower level can still be forbidden
(the web renderer may not import the compiler, which is lower but build-time only). Rank is used
only to name the direction of a refusal.

| Workspace                 | May depend on (workspace)                            | Must not depend on                                              |
| ------------------------- | ---------------------------------------------------- | --------------------------------------------------------------- |
| `packages/runtime`        | —                                                    | everything: compiler, react, builder, web, native, form-builder |
| `packages/compiler`       | runtime                                              | react, builder, web, native, form-builder                       |
| `packages/react`          | runtime                                              | compiler, builder, web, native, form-builder                    |
| `packages/builder`        | runtime, compiler                                    | react, web, native, form-builder                                |
| `packages/web`            | runtime, react                                       | compiler, builder, native, form-builder                         |
| `packages/native`         | runtime, react                                       | compiler, builder, web, form-builder                            |
| `packages/form-builder`   | runtime, compiler, builder, react, web               | native                                                          |
| `packages/axiom`          | runtime, react, web                                  | compiler, builder, native, form-builder                         |
| `examples/shared`         | runtime, react, web                                  | compiler, builder, native, form-builder                         |
| `examples/web`            | runtime, react, web, shared                          | compiler, builder, native, form-builder                         |
| `examples/mobile-rn-expo` | runtime, react, native                               | compiler, builder, web, form-builder                            |
| `examples/preview`        | runtime, react, compiler, web, shared                | builder, native, form-builder                                   |
| `examples/mantine`        | runtime, react                                       | compiler, builder, web, native, form-builder                    |
| `examples/studio`         | runtime, react, compiler, builder, form-builder, web | native                                                          |
| `examples/engine-node`    | runtime, compiler                                    | every client package                                            |

A workspace package with no row in the test fails, so adding a package is a deliberate edit to the
ladder rather than an omission. The test also carries planted cases: a runtime manifest that
declares the compiler, React or the builder; a `react` manifest that declares either renderer; a
web manifest that declares the builder or the native renderer; a native manifest that declares the
web renderer; a builder manifest that declares React; a form-builder manifest that declares the
native renderer. Each case asserts the exact failure text, so a weakened rule cannot pass.

### 3.2 What already enforces part of this, and what this test does not duplicate

These are the existing gates; the new test is the manifest-level complement, not a second copy.

- **`.oxlintrc.json` `no-restricted-imports`** — the browser-safe override (runtime, compiler,
  react, builder sources) refuses `@azx-pbc/axiom-compiler` (except the builder's own override),
  `@azx-pbc/axiom-builder`, `react-dom` and `react-native`; the one-way-graph override refuses
  `react`, `react-dom`, `react-native`, `@azx-pbc/axiom-react` and `@azx-pbc/axiom-builder` in the
  runtime and compiler; the builder override refuses React, its renderers and its bindings; the
  client-example override refuses the compiler and the builder in `examples/web/src` and the
  mobile sources. This is the **import** rule: it catches a source that reaches across the seam.
- **`.oxlintrc.json` `import/no-cycle`** — refuses a cycle anywhere, which is a stronger statement
  than "no upward edge" and is why the new test does not re-check cycles.
- **`tools/verify-client-bundle.ts`** and `test/packaging/client-exclusion.test.ts` — prove the
  compiler and the authoring store are absent from the emitted Web and native bundles, including
  their source-map paths.
- **`test/packaging/size-budget.test.ts`** ("shipped dependency graph") — every module a shipped
  file imports is declared, and every declared dependency is imported. That is the third-party
  edge, not the layer direction.
- **`test/packaging/package-surface.test.ts`** — pins the exact `form-builder` dependency object,
  the workspace ranges of builder/react/compiler, and the door list. A new sibling on those
  packages already fails there.
- **`tools/release-preflight.ts`** and `test/packaging/release-lane.test.ts` — verify lockstep
  version parity, topological dependency publish order, and changelog / runtime version alignment.

The new test adds exactly three things those cannot see: **direction** (an edge that is declared
but never imported still installs, so the linter is silent), **the rule table's completeness**
(every package and example has a level), and **the isolation between web and native renderers**.

### 3.3 What the rule does not say

It does not forbid a host package. `react`, `react-dom`, `react-native`, `decimal.js`, `cmdk` and
the rest are the consumer's decision, reviewed in the package's own manifest and licence policy. It
also does not police `@azx-pbc/example-*` from a published package — the browser-safe linter's ban
on `@azx-pbc/axiom-builder` is not a generic example ban. The test reports an
`@azx-pbc/example-*` dependency in a published package as "a workspace package with no layer rule"
only when the dependency is unknown; a package that depended on `example-shared` would be resolved
as `examples/shared` and refused because it is not in the allow-list. That is the intended answer:
a published package may not import an example.

## 4. The customisation contract at each layer

"Pick your level" is only real if each level has a stated seam. The seams below are what the
current code already offers, plus the shapes the extraction must add. Each subsection ends with the
mistakes that make the seam leak. The shipped status of every seam — open, closed by design or a
gap — is the [extensibility matrix](./extensibility.md).

### 4.1 Value and type level: the closed set, and why a host cannot add a primitive

**No.** A host cannot supply a new wire primitive. The set is closed in
`packages/runtime/src/model/types.ts`:

```ts
export type Primitive =
  | 'string'
  | 'boolean'
  | 'integer'
  | 'decimal'
  | 'money'
  | 'date'
  | 'instant'
  | 'time'
  | 'media_ref'
  | 'signature_ref'
  | 'timeslot'
  | 'quantity'
  | 'duration'
  | 'address'
  | 'coordinate'
  | 'record'
  | 'array'; // 17

export type ScalarPrimitive =
  | 'string'
  | 'boolean'
  | 'integer'
  | 'decimal'
  | 'money'
  | 'quantity'
  | 'date'
  | 'instant'; // 8

export type ItemPrimitive =
  | 'string'
  | 'integer'
  | 'decimal'
  | 'money'
  | 'date'
  | 'media_ref'
  | 'quantity'
  | 'duration'; // 8
```

Why closed:

1. **The primitive is a wire shape with one canonical spelling.** `reportHash` compares the bytes
   two hosts produced; a host-defined primitive would have no canonical form the other host could
   reproduce, and the contract in `boundaries.md` — "two evaluations produce the same report bytes
   on any host" — would be false.
2. **It is not a UI type.** It drives expression typing (`decimal` exact arithmetic, `money` scale,
   `date` civil arithmetic, `instant` UTC), dataset column domains, comparison semantics, the
   control matrix (`CONTROLS_BY_PRIMITIVE`) and the closed metaschema
   (`spec/metaschema/schema.v1.json`). Adding one is a metaschema change, a compiler change, a
   runtime reader change and a report-schema change in one release, and it invalidates every stored
   artifact that declares the old set. That is a major version, not an extension point.
3. **A host that needs a shape composes one.** A structured value is a `record` with declared
   members; a list is an `array`; a constrained string is a string plus a rule (`is_email`,
   `is_phone`, `is_url`, or a `pattern`). The runtime already has the validators; the host does not
   need a new primitive to say "this string is a tax file number", only a rule and a message key.

What a host **can** extend at this level: option domains (`optionSource: { kind: 'host' }`), the
message catalogue and locales, the access overlay, the lookup tables (data, not types), and the
renderer's control-to-widget mapping (§4.4). Not the wire.

Leaks to refuse: a "custom primitive" callback on a renderer that writes an unvalidated value; a
host object passed into `values` and coerced (the restricted reader refuses it at
`$.values.<fieldId>`); a new control hint added only in the renderer (the compiler's control matrix
is the owner, and a hint it does not admit is never emitted).

### 4.2 Runtime level: the ports

The engine is pure; the host facts are inputs. Today's contract, exactly:

```ts
import type {
  DatasetColumn,
  LookupResolution,
  ScalarWireValue,
  SetResolution,
  WireRecord,
} from '@azx-pbc/axiom-runtime';

export interface EvaluationEnv {
  readonly tier?: 'client' | 'server'; // default 'client' (fail-closed)
  readonly accessVersion?: number; // must agree with an overlay, if one is supplied
  readonly recordDate?: string; // the clock substitute: a civil date, never Date.now()
  readonly capabilities?: readonly string[]; // has_cap membership, never access
  readonly lookup?: LookupPort; // the dataset resolution port
}

export interface LookupPort {
  contains(tableId: string, value: ScalarWireValue, recordDate?: string): SetResolution;
  resolve(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution;
  decide(tableId: string, inputs: WireRecord, asOf?: string): LookupResolution;
  decideKeys(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution;
  columns?(tableId: string): readonly DatasetColumn[] | undefined;
}

export interface DigestBearingPort {
  tableDigest(tableId: string, tableVersion: number): string | undefined;
}
```

> **Security note (`DigestBearingPort`).** `MemoryLookupStore` implements `DigestBearingPort`
> (`tableDigest`), so every evaluation verifies that each pinned dataset's canonical SHA-256 matches
> the artifact pin before a rule reads a row. A custom `LookupPort` that omits `tableDigest`
> bypasses evaluation-time pin digest checks, leaving offline admission (`admitOfflineArtifact`) or
> the host's own store integrity check as the only digest gate. Implement `tableDigest` on every
> custom store that serves pinned datasets.

- **`lookup`** is the one storage port. The host installs tables (`MemoryLookupStore` is the
  reference on `.../lookup`); the engine resolves set membership, keys and decision rows and records
  the provenance in the report. The host owns storage, versioning and pins.
- **`recordDate`** is the clock. There is **no clock port**: a `() => string` handed in is still a
  clock, and calling it during evaluation would make the report depend on when it ran. Instants
  are values the host supplies; "now" is a date the host passes. This is enforced by the linter's
  ban on `Date`, `performance` and timers in the runtime.
- **`formatValue`** is **not** a runtime port. The runtime has canonical value text
  (`moneyAmountText`, timeslot text) and message formatting (`formatMessage` on `./messages`), but
  the host's display text for a boolean or a list is a **binding** port (`valueDisplay`, §4.3). A
  runtime formatter would put a locale database on the device, which the runtime exists to avoid.
- **`captureSignature`** and **`captureMedia`** are **not** runtime ports either. The runtime can
  verify a signature reference and validate a `media_ref`, but capture is host I/O. The type belongs
  to the renderer contract (§4.4) and the operation belongs to the host's own service.

The seam is the whole `EvaluationEnv` object: a host that needs a different store implements
`LookupPort`; a host that needs a different clock passes a different `recordDate`; a host that needs
a different capability set passes a different list. Nothing else is a callback.

Leaks: a port that returns `undefined` instead of a stated `STALE`/`missing` resolution (the report
loses its provenance); a lookup store that reads a clock to pick a table version (the engine passes
the date it was given, and a store that ignores it makes two hosts disagree); a "format" callback
on the evaluator (non-deterministic report bytes).

### 4.3 Bindings level: store injection, `valueDisplay`, error policy

The provider is the seam. Today a host names it by importing the exported union:

```ts
import type { FormProviderProps } from '@azx-pbc/axiom-react';

export type ProviderProps = FormProviderProps;
```

`FormProviderProps` takes `compiled`, `initialValues`, exactly one of `access`/`overlay`, and
optionally `context`, `redacted`, `sessionWrites`, `env`, `idFactory`, `rowManifest`, `idPrefix`,
`showErrors`, `maskedDisplay`, `valueDisplay`, `optionSources`, `cancellation`, `onPublish` and
`renderError`.

**Store injection is missing.** `FormProvider` constructs its own store in a `useState` initialiser
and owns it for the mount. That is right for the common case and wrong for three real hosts: one
that keeps the session above a route (so a navigation does not lose the draft), one that drives the
session from a non-React store or a test, and one that wants to open two views over one session.
`FormStore` is **not exported**, so a host cannot construct or pass one today. The additive proposal
is a `createFormStore` export plus a second provider arm that takes the store instead of
`compiled`/`initialValues`; a store would be opened for one artifact and one starting record, a
different artifact would need a new store, and a host that passes one would own its release.

**`valueDisplay`** is the host's locale answer for a value no control edits. It returns the text or
`undefined`; the library falls back to canonical text for a money amount or a timeslot, and **does
not** fall back for a boolean or a list, because `true`/`false` and `, ` are English conventions.
**Error policy** is `showErrors`: `'touched'` (default), `'always'`, `'submit'`. It changes only
what is painted; the engine evaluates every rule on every pass and the verdict is unchanged.
`maskedDisplay` is a separate port because a masked value's text must never be derived from the
value or its length.

Leaks: a renderer that formats `field.value` itself instead of reading `field.text` or
`useFieldValue`; a `valueDisplay` with a new identity on every render (the provider re-derives every
binding — pass a module function or `useCallback`); a control that treats `disabled` as
`!mayWrite` (a `read_only` field stays focusable and copyable); an `idFactory` that returns a
counter (two renders of one record disagree, and an SSR hydration mismatch is the symptom).

### 4.4 Rendered web form: `components`, tokens, class hooks, layout slots

The package exposes two disjoint maps and three contexts. Their shipped shapes:

```ts
import type { Control, FieldOption, WireValue } from '@azx-pbc/axiom-runtime';
import type {
  FieldError,
  FieldProps,
  RenderHeadingLevel,
  RenderNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import type { ControlConstraints, LayoutComponent } from '@azx-pbc/axiom-web';
import type { ReactElement, ReactNode } from 'react';

export interface ControlComponentProps {
  readonly controlId: string;
  readonly descriptionId: string | undefined;
  readonly errorId: string;
  readonly field: FieldProps;
  readonly value: WireValue | undefined;
  readonly setValue: (value: WireValue) => void;
  readonly error: FieldError | undefined;
  readonly required: boolean;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly locale: string | undefined;
  readonly options: readonly FieldOption[] | undefined;
  readonly constraints: ControlConstraints;
}

export type ControlComponent = (props: ControlComponentProps) => ReactElement | null;
export type ControlComponents = Partial<Record<Control | 'signature' | 'media', ControlComponent>>;

export type ContainerKind = Exclude<RenderNode['kind'], 'field'>;
export interface LayoutSlotProps {
  readonly node: Exclude<RenderNode, { readonly kind: 'field' }>;
  readonly translate: RenderTranslate;
  readonly level: RenderHeadingLevel;
  readonly children: ReactNode;
}
export type LayoutComponents = Partial<Record<ContainerKind, LayoutComponent>>;
```

`ControlComponents` keys on the declared `Control` (plus the two capture hints), never on a
primitive: `checkbox` on a string is a text entry and on a boolean a checkbox. `LayoutComponents`
keys on every `RenderNode` kind except `field`, and each slot receives the adapter's own rendering
as `children`, so it can wrap or replace the chrome without re-walking the tree.

The render entry points take the maps directly:

```tsx
import type { ReactElement } from 'react';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { ControlComponentProps, LayoutSlotProps } from '@azx-pbc/axiom-web';

declare function translate(key: string): string;
declare function MyDatePicker(props: ControlComponentProps): ReactElement | null;
declare function MySection(props: LayoutSlotProps): ReactElement | null;

export function Page(props: {
  readonly compiled: CompiledSchema;
  readonly record: WireRecord;
  readonly access: readonly AccessEntry[];
}): ReactElement {
  const copy = formCopy('en');
  return (
    <FormCopyContext.Provider value={copy}>
      <FormProvider
        compiled={props.compiled}
        initialValues={props.record}
        access={props.access}
        valueDisplay={copy.display}
      >
        <RenderedForm
          fields={props.compiled.fields}
          translate={translate}
          components={{ date: MyDatePicker }}
          layout={{ section: MySection }}
        />
      </FormProvider>
    </FormCopyContext.Provider>
  );
}
```

`RenderedForm` takes `fields`, `translate`, and optionally `components`, `layout`, `locale` and
`width`; the wizard reads `useWizard()`, so it is not a prop. A value the record withholds is
stated by the binding (`field.withheld` / `field.withheldReason`), so the adapter needs no host
list of withheld field ids. It has no `copy`, `actions`, `onSubmit` or `children` prop: copy and
actions arrive through their contexts, and the submit bar is the host's markup around the renderer.
`LayoutTree` takes `nodes` instead of `fields` and adds `lang` and `direction` for a host that paints
outside a provider.

**Copy.** `FormCopyContext` defaults to packaged English (`formCopy(undefined)`); the page overrides
it with `formCopy(locale)` or its own full `FormCopy`. The package ships `en`, `es`, `fr`, `de`,
`ru`, `it`, `zh`, `ar` and `pt`; an unshipped locale falls back to English, so adding one means
supplying the object.

**Host actions.** `HostActionsContext` carries only what the device cannot do: `captureSignature`,
`captureMedia` (and `mediaSrc`), `capturePosition`, `nativeMultiSelect` and `nativeTimeslot`. All are
optional; an absent action leaves the control read-only rather than rendering a button that would
fail. The library never opens a file, uploads bytes or reads `navigator.geolocation`.

**Tokens.** `applyTheme(root?, options)` writes `data-ax-scheme` (`light`, `dark`, `auto`) and
`data-ax-density` (`comfortable`, `compact`), mirrors density onto `data-density`, and removes
inline radius values an older build left behind. There is no accent axis on `applyTheme`: the sheet
ships one accent and a square shape, and a host that rebrands calls `applyBrandAccent(root, brand)`
to write contrast-checked scoped overrides (refusing any pair below 4.5:1 AA without mutating the
element). A host may also override any `--ax-*` custom property in CSS. `./tokens.css` declares
custom properties and no component rules; `./styles.css` styles the `.ax-*` hooks and carries no
literal colour (enforced by `theme-contract.test.ts`), though literal `px`/`rem` dimensions remain.
`applyTheme` is a no-op with no document, so a server render may call it;
`packages/web/src/__tests__/theme-ssr.test.ts` proves that.

**Class hooks.** `.ax-form`, `.ax-section`, `.ax-group`, `.ax-grid`, `.ax-checklist`, `.ax-check`,
`.ax-field`, `.ax-control--<kind>`, `.ax-label`, `.ax-hint`, `.ax-error`, `.ax-rows`, `.ax-row`,
`.ax-row-key`, `.ax-actions`, `.ax-summary`, `.ax-summary-item`, `.ax-wizard`, `.ax-step`,
`.ax-readout`, `.ax-rank*`, `.ax-callout`, `.ax-sop`, `.ax-visually-hidden`, plus `data-invalid`,
`data-required`, `data-readonly`, `data-deferred`, `data-withheld`, `data-density`. They are stable
and additive; a layout slot receives the adapter's `children`, so replacing a container does not
lose the grid span or the row bindings.

**Layout slots** are the containers, not the controls: section, group, wizard, step, record,
records, heading, callout, divider, summary card and error summary. A host that wants a different
card replaces `section` and keeps the behaviour.

Leaks:

- **Uncontrolled internals.** A slot that keeps the value in its own state (a date picker that
  commits on its own schedule) diverges from the session: the display says one thing, `reportHash`
  and the submission another. The slot must call `setValue` and render `value`.
- **A slot that cannot be keyboard-focused.** A replacement that renders a `<div role="button">`
  without `tabIndex`, key handlers and a forwarded ref breaks the form's tab order and the error
  summary's focus target. Put `controlId` on the focusable element and name `errorId` and
  `descriptionId` in `aria-describedby`.
- **A token the default CSS hard-codes.** `background: #fff` in `base.css` cannot be overridden by
  `--ax-surface`; a host's dark theme then has white patches. `theme-contract.test.ts` rejects a hex
  colour and an undeclared token reference today; the `px`/`rem`/`ms` literal scan is still absent
  (`quality-plan.md` §6).
- **A control map keyed by primitive.** `percentage` is a decimal or an integer depending on the
  declaration. The key is `Control`; read the declaration for the write shape.
- **A default that owns the label or the ids.** A slot that renders its own `<label>` or its own
  `id` duplicates the binding's ids and breaks `aria-describedby`. The adapter owns the label; the
  slot owns the affordance.
- **A layout slot that drops `children`.** A custom section that renders a title but not
  `props.children` silently hides fields. `children` is required in the type; a test should mount a
  section with a field and assert it is reachable.

### 4.5 Rendered native form: `@azx-pbc/axiom-native`

`@azx-pbc/axiom-native` is the shipped level-5 renderer. It mirrors §4.4 with React Native
primitives (`View`, `Text`, `TextInput`, `Pressable`, `Switch`) and exports `RenderedForm`,
`LayoutTree`, `ErrorSummary`, `Control`, `NativeConfigurator`, `HostCopyContext`,
`HostActionsContext`, and `theme` on its root door, nine-locale copy on `./copy`, and the
accessibility projection on `./projection`. Copy and host actions travel through contexts, a theme
object (`NativeTheme`: colours, spacing, radii, typography) replaces CSS, and the package carries
no stylesheet door (`sideEffects: false`).

The accessibility projection lives in the package (`toNativeProps`, `controlA11yProps`,
`columnStyle`): every node maps to an `accessibilityRole` (`header`, `text`, `alert`, `summary`,
`none`), a label, and a state. Controls forward `field.hints.native` (`keyboardType`,
`textContentType`, `autoCapitalize`, plus `secureTextEntry` where the platform masks entry) and
`field.a11y` (`invalid`, `required`) to their inputs rather than inventing them.

Leaks specific to native:

- **A slot that does not forward `field.hints.native`.** An email field becomes a plain keyboard, a
  phone field loses its keypad, an OTP field loses autofill. The hints are the binding's answer;
  the slot must not invent them.
- **A modal picker that traps focus outside the RN accessibility tree.** A custom date picker
  rendered in a `Modal` must set `accessibilityViewIsModal` and restore focus to the trigger; the
  package's default uses a native input for this reason.
- **A `Pressable` that ignores `field.mayWrite`.** `onPress` on a `read_only` field throws
  `WriteRefusedError`; the contract is the same as web — paint `field.text` when `mayWrite` is
  false.
- **A token sheet in JS that shadows the artifact's money scale.** Native has no CSS, so the theme
  object is the contract; it must not format values (the binding's `valueDisplay` does).

### 4.6 Builder: the editor shell is the host's, the surfaces are the package's

The authoring UI splits in two, and the split is deliberate. This repository **deleted** the
composed `FormBuilder`, `FormCanvas`, `FieldPalette` and `FieldInspector` in `0.0.1`'s hardening
pass: they were mounted by no example, and keeping them would have meant two authoring UIs, only
one of which ships. What remains in `@azx-pbc/axiom-form-builder` is the part a host cannot
sensibly re-derive — the rule builder, the rule list, the message editor, the condition and
validation editors, the reference picker, and the vocabulary around them:

```ts
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';
import type { RuleContext } from '@azx-pbc/axiom-form-builder';

export type ShippedChangeVocabulary = InspectorChange;
export type ShippedRuleContext = RuleContext;
```

The shell is host code. A tray of question shapes, a canvas of rows and a selected-row rail are
pixels, keyboard models and a design system; an Axiom package that shipped them would couple every
adopter to one kit, which `docs/architecture/extensibility.md` refuses by name (no package under
`packages/` may declare `@radix-ui/*`, `lucide-react` or a UI package, in any member including
dev dependencies). `examples/studio/src/editor` is the reference shell: a 200px tray, a 40px-row
canvas and a 340px rail, mounted over the builder's store, with the host's own kit.

What a host supplies, therefore: the document, the editor locale, the tables the draft pins, its
own shell, and the mapping from `InspectorChange` to its commands. What the package keeps: the
rule templates and the expression builders behind them, the sentence and catalogue projections,
and the `.axb-*` class hooks of the surfaces it does ship.

An **opt-in** editor package — one that owns a kit, for a host that wants one — is a designed
follow-up rather than part of this release; its bundle cost is stated under "Accepted gaps" in
`spec/release/evidence.md`.

Leaks:

- **A component that creates its own store.** Two stores mean two undo chains and a document that
  disagrees with the host's save. Every surface is controlled: it reads the document it is handed
  and emits an intent.
- **A shell that writes the document directly.** The rail and the canvas must emit
  `InspectorChange` and `AuthoringCommand` so the host maps them and the undo chain records them.
  A shell that mutates the document object breaks immutability and the history.
- **A surface that reads `document.defaultLocale` for editor chrome.** The editor locale is the
  host's; the document's default locale is what a preview shows. Conflating them makes an author
  editing `es` see an `en` sentence.
- **A package that takes a design system.** It would force one kit on every adopter and fail
  `test/packaging/extensibility.test.ts`; the surfaces name no icon set and import no primitive
  library.

### 4.7 Host-owned inspection utilities: rule prose and expression spelling

Browser-side rule prose and expression spelling are host-owned reference utilities for v1, not a
missing runtime door.

- `examples/web/src/rule-sentence.ts` (`describeRule`) renders compiled rule expressions into
  readable sentences for the demo's Rules tab.
- `examples/web/src/inspect.ts` (`expressionText`) renders a compact prefix spelling of a compiled
  `ExprNode` in the browser and reads a sealed report for display.

The verified round-trip printer (`printExpr` in `packages/compiler/src/expr/print.ts`) lives in
`@azx-pbc/axiom-compiler`, which a level-4 browser host may not import. `@azx-pbc/axiom-runtime/docs`
exports built-in reference metadata, not a natural-language rule formatter. Publishing a
browser-safe expression printer and nine-locale rule prose door from `@azx-pbc/axiom-runtime`
would add a dedicated size budget and translation surface that most form hosts do not need, so
both stay host-owned in v1 with `examples/web` as the reference implementation. A host that
displays prefix expression text from `inspect.ts` must treat it as an inspection aid rather than
canonical Expr v1 source to store or re-compile.

## 5. The smallest example at each level

Every example imports only its level and the levels below it. Levels 0 through 7 are shipped
packages; none imports a higher level.

### Level 0 — value types and wire validation (runtime only)

```ts
import {
  parseRestrictedJson,
  readArtifact,
  sha256HexOfBytes,
  utf8BytesOf,
} from '@azx-pbc/axiom-runtime';

declare const storedSha256: string;

const bytes = await fetch('/artifact.json').then((r) => r.text());
const admission = readArtifact(parseRestrictedJson(bytes));
if (!admission.ok) throw new Error(`${admission.refusal.path}: ${admission.refusal.detail}`);

// The pin the host stored beside the bytes, checked with the runtime's own hash.
if (sha256HexOfBytes(utf8BytesOf(bytes)) !== storedSha256) throw new Error('artifact moved');
```

The wire reader is the whole level: a host that only stores and hands over a validated artifact
stops here. `toEvaluationInput`/`toEvaluationEnv` are the same door when a record must cross too;
they are shown in level 2.

### Level 1 — compiler (compiler + runtime types)

```ts
import { compile } from '@azx-pbc/axiom-compiler';

declare const documentText: string;
declare function writeFile(path: string, text: string): Promise<void>;

const result = compile(documentText);
if (!result.ok) {
  for (const diagnostic of result.diagnostics) {
    console.error(`${diagnostic.code} at ${diagnostic.path}: ${diagnostic.detail}`);
  }
} else {
  await writeFile('artifact.json', JSON.stringify(result.schema, null, 2));
}
```

### Level 2 — evaluation, verdicts and access (runtime only, narrower doors)

```ts
import { submissionVerdict, toEvaluationEnv, toEvaluationInput } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import { evaluate } from '@azx-pbc/axiom-runtime/evaluate';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

declare const compiled: CompiledSchema;
declare const values: WireRecord;
declare const context: Readonly<Record<string, unknown>>;
declare const recordDate: string;
declare const tables: readonly LookupTableDocument[];
declare const api: { save(values: Readonly<Record<string, unknown>>): Promise<void> };

const lookup = new MemoryLookupStore(tables);
const input = toEvaluationInput({ values, context });
const env = toEvaluationEnv({ tier: 'client', recordDate }, lookup);

const report = evaluate(compiled, input, env);
// The verdict door takes the body (the principal's answers, host-only members absent) and the
// host's facts separately; `lookup` travels in the authority, never in the environment.
const decision = submissionVerdict(
  compiled,
  { values },
  { tier: 'client', recordDate },
  { context, lookup },
);
if (decision.outcome === 'SUBMIT') await api.save(decision.values);
```

### Level 3 — headless React bindings (react + runtime)

```tsx
import { FormProvider, useField, useFieldValue } from '@azx-pbc/axiom-react';
import type { FieldError } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

interface Props {
  readonly compiled: CompiledSchema;
  readonly record: Readonly<Record<string, WireValue>>;
  readonly access: readonly AccessEntry[];
}

/** The host's own translation of a failure whose message the artifact declared. */
declare function errorText(error: FieldError): string;

function Note() {
  const field = useField('f_note');
  const value = useFieldValue('f_note');
  const text = value.kind === 'text' ? value.text : '';
  return (
    <>
      <label htmlFor={field.a11y.controlId}>Note</label>
      <input
        id={field.a11y.controlId}
        value={text}
        readOnly={!field.mayWrite}
        aria-invalid={field.a11y.invalid}
        aria-describedby={field.a11y.descriptionId}
        onChange={(event) => field.setValue(event.currentTarget.value)}
        onBlur={field.onBlur}
      />
      {field.visibleErrors.map((error, index) => (
        <p key={index} role="alert">
          {errorText(error)}
        </p>
      ))}
    </>
  );
}

export function Page({ compiled, record, access }: Props) {
  return (
    <FormProvider
      compiled={compiled}
      initialValues={record}
      access={access}
      valueDisplay={(value) => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : undefined)}
    >
      <Note />
    </FormProvider>
  );
}
```

### Level 4 — rendered web form (web + react + runtime)

```tsx
import type { ReactElement } from 'react';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';

declare function translate(key: string): string;

export function Page(props: {
  readonly compiled: CompiledSchema;
  readonly record: WireRecord;
  readonly access: readonly AccessEntry[];
}): ReactElement {
  const copy = formCopy('en');
  return (
    <FormCopyContext.Provider value={copy}>
      <FormProvider
        compiled={props.compiled}
        initialValues={props.record}
        access={props.access}
        valueDisplay={copy.display}
      >
        <RenderedForm fields={props.compiled.fields} translate={translate} />
      </FormProvider>
    </FormCopyContext.Provider>
  );
}
```

`RenderedForm` paints the form body and every control; it does not own a submit button or call an
API. The host's submit bar calls `useForm().handleSubmit(save)` from a descendant of the provider,
so submission remains the host's action. The two stylesheets are asset doors, not modules: import
`@azx-pbc/axiom-web/tokens.css` and `@azx-pbc/axiom-web/styles.css` where your bundler resolves CSS.

### Level 5 — rendered native form (native + react + runtime)

`@azx-pbc/axiom-native` ships as the level-5 renderer beside `@azx-pbc/axiom-web`. A React Native
or Expo host wraps its screen in `HostCopyContext.Provider` (`hostCopy(locale)` from
`@azx-pbc/axiom-native/copy`), `HostActionsContext.Provider`, and `FormProvider` from
`@azx-pbc/axiom-react`, then renders `<RenderedForm fields={compiled.fields} translate={translate} />`
from `@azx-pbc/axiom-native`. Pure-JS consumers (such as accessibility projection tests) can import
`toNativeProps` directly from `@azx-pbc/axiom-native/projection` without loading `react-native`.
See `packages/native/README.md` and `examples/mobile-rn-expo` for the full screen wiring.

### Level 6 — headless authoring store (builder + compiler types)

```ts
import {
  createAuthoringStore,
  createEmptySchema,
  type AuthoringCommand,
} from '@azx-pbc/axiom-builder';

const store = createAuthoringStore(
  createEmptySchema({ schemaId: 's_draft', defaultLocale: 'en', locales: ['en'] }),
);
store.subscribe(() => {
  console.log(store.getState().document.schemaId, store.getState().canUndo);
});

function addText(): void {
  const command: AuthoringCommand = {
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'textarea' },
  };
  const outcome = store.dispatch(command, { actor: 'author-17', at: new Date().toISOString() });
  if (!outcome.ok) console.error(outcome.refusal.code, outcome.refusal.repair);
}
```

### Level 7 — authoring surfaces (form-builder + builder + react)

`FormBuilder` is gone: there is no composed editor and no palette/canvas/inspector in the package.
The surfaces are controlled, and the shell that mounts them is the host's.

```tsx
import { useState } from 'react';
import type { ReactElement } from 'react';
import type { AuthoringCommand } from '@azx-pbc/axiom-builder';
import { RuleBuilder, RuleList, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type {
  EmittedRule,
  InspectorChange,
  ReadableRule,
  RuleContext,
  RuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';

declare function commandFor(change: InspectorChange): AuthoringCommand;
declare function commandForEmittedRule(rule: EmittedRule): AuthoringCommand;

export function Checks(props: {
  readonly context: RuleContext;
  readonly rules: readonly ReadableRule[];
  readonly onCommand: (command: AuthoringCommand) => void;
}): ReactElement {
  const [draft, setDraft] = useState<RuleTemplateDraft>(() =>
    defaultRuleTemplateDraft('require', props.context),
  );
  return (
    <>
      <RuleList
        rules={props.rules}
        context={props.context}
        onRemove={(ruleId) => props.onCommand({ kind: 'removeRule', ruleId })}
      />
      <RuleBuilder
        value={draft}
        context={props.context}
        onChange={setDraft}
        onCommit={(rule) => props.onCommand(commandForEmittedRule(rule))}
      />
    </>
  );
}
```

The host owns the tray, the canvas and the selected-row rail — `examples/studio/src/editor` is the
reference — and every declaration edit crosses into its store through `InspectorChange`, which it
maps to its own commands. That mapping is the only path a declaration edit reaches the store, and
the store remains the host's. The surfaces' sheet is an asset door:
`import '@azx-pbc/axiom-form-builder/styles.css'` where your bundler resolves CSS.

### Level 8 — the demo

Not a level. Read `examples/web` (a form over committed fixtures), `examples/studio` (the authoring
store and the UI), `examples/mobile-rn-expo` (the device lane), `examples/preview` (one document,
compiled and served) and `examples/engine-node` (compile + evaluate a corpus). A consumer copies the
shape, not the package.

## 6. The lowest door works alone

`test/packaging/lowest-level.test.ts` is that consumer, executed. It:

1. reads `spec/corpus/business-process/signup/artifact.json` and `vector.json` with the runtime's own
   restricted-JSON reader;
2. verifies the artifact bytes against the fixture's `artifactSha256` pin;
3. admits the artifact with `readArtifact` and checks its `schemaId`/`exprVersion`;
4. refuses a planted `exprVersion: 2` with the runtime's own refusal;
5. validates the committed input with `toEvaluationInput` and the environment with
   `toEvaluationEnv`, evaluates, and compares `report.schemaId`, `report.status` and
   `report.reportHash` to the corpus pin;
6. refuses a record with an undeclared member (`authority`) at the wire boundary;
7. parses its own import list and asserts the only workspace specifier is
   `@azx-pbc/axiom-runtime`, and that neither `@azx-pbc/axiom-compiler` nor `react`/`react-dom`/
   `react-native` is named.

The last case is the point. The test is not merely "the runtime can evaluate" — the runtime's own
suite proves that. It is "**a consumer of the lowest level imports nothing above it**", asserted
against the source the compiler actually reads.

**Which door is the true lowest one today?** The runtime root, `@azx-pbc/axiom-runtime`. The
evaluator door (`.../evaluate`) is narrower but exports no wire reader, so it cannot validate a
stored artifact; the root is the first door that can. §2.3 proposes `.../wire`, and when it lands
this test should import `.../wire` plus `.../evaluate` and the root will no longer be the floor.

**Run it.** `pnpm exec vitest run test/packaging` covers this case and `layers.test.ts`; see the
result at the end of this page.

## 7. Why Radix/shadcn rather than Base UI

The research note is right about the facts, and the recommendation should not pretend otherwise:

- On 3 July 2026, `npx shadcn init` began defaulting to Base UI. Radix is **not** deprecated; shadcn
  states that every update and new component ships for both libraries unless a component exists
  only in Base UI, that its own production apps still run Radix, and that `-b radix` keeps a new
  project on Radix ([changelog](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default)).
- Base UI reached 1.0 on 11 December 2025 and is the more actively developed primitive layer; its
  package now has downloads comparable to the `radix-ui` umbrella, and it ships Combobox,
  Autocomplete and Number Field that Radix lacks.
- Radix's own development pace has slowed since the WorkOS acquisition.

None of that decides this repository, because **the renderer is a published library, not an app**:

1. **shadcn is a distribution model, not a dependency.** Its components are copied into an app.
   `@azx-pbc/axiom-web` cannot copy components into its consumers; it must publish a package. The
   real choice is `radix-ui` vs `@base-ui/react` as a peer/dependency, and shadcn's registry is a
   source to adapt, not an import.
2. **The contract that matters is ours.** A host never imports Radix or Base UI; it passes a
   `components` map (§4.4). That means the primitive layer is an implementation detail of the
   **preset**, and swapping it later is a preset change, not a breaking change to hosts. The
   owner's preference is therefore a preset decision, and it can be revisited per component.
3. **The surface is small and stable.** The renderer needs Dialog (media preview / signature
   confirmation), Popover + Listbox (async option lists), RadioGroup, Checkbox, Switch, Tabs
   (builder), Tooltip and maybe ScrollArea. Radix has all of them today. The gaps the owner named
   are covered by libraries that are independent of the primitive layer: `cmdk` (the combobox
   shadcn itself uses on the Radix path), `react-number-format` (input-level decimal/money), and a
   calendar. None of them requires Base UI.
4. **A published renderer should not absorb a young primitive layer's migrations.** Base UI's
   documented Radix migration hazards — `asChild` → `render`, Positioner/Popup, nullable `Select`
   values — are exactly the changes a library shipping to third-party hosts should not force on its
   consumers mid-cycle. Radix's slower API churn is a feature for a peer range, not a defect.
5. **The evidence to switch is a component, not a default.** If the renderer later needs a drawer
   with swipe-to-dismiss, or a native combobox whose behaviour is materially better than the
   `cmdk` glue, the preset can adopt Base UI for that one component. The `components` map means the
   host contract does not move.

**Recommendation.**

- `@azx-pbc/axiom-web` **core** (`.`) has **no Radix or Base UI dependency**: native HTML controls,
  `react-day-picker` + `date-fns` for the date grid and nine-locale formatting, `signature_pad` for
  signature capture, the two slot maps and the token/class contract. A host with its own design
  system takes only this. `examples/mantine` is the proof at level 3: a host binds the headless
  `useField` to Mantine and takes no renderer at all. The `components` map extends that same idea
  one level up — a host that takes the renderer can replace one control without abandoning the rest.
- a `radix` door is a **proposal, not shipped**: this release's `exports` map has `"."`, `./format`,
  `./styles.css`, `./tokens.css` and `./package.json`, and no primitive library is a dependency. If
  the preset lands it is a door, not a separate level.
- Do **not** add `@base-ui/react` to the core. One primitive layer in the preset is enough; two in
  the tree is a maintenance and peer-resolution cost with no contract benefit.

**Exact dependency set for the preset** (all MIT; all as `dependencies` of the preset door, not of a
host that never imports it — or as optional peers if the package stays one tarball; see the
trade-off below):

| Package               | Licence | What it replaces / covers                                                                                                                                                         | Why not Base UI                                                                                                            |
| --------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `radix-ui`            | MIT     | Dialog, Popover, DropdownMenu, Tabs, RadioGroup, Checkbox, Switch, Tooltip, ScrollArea, Slot. The unified package (Feb 2026) replaces the individual `@radix-ui/react-*` imports. | Base UI's equivalents are newer and their migration surface is larger.                                                     |
| `cmdk`                | MIT     | The searchable combobox / command list over `optionSource` pages.                                                                                                                 | Base UI ships Combobox, but `cmdk` is the body of shadcn's Radix path and is already proven with Radix's focus management. |
| `react-number-format` | MIT     | Decimal and money entry: grouping, scale, paste handling, caret stability.                                                                                                        | It is input-level and primitive-agnostic; Base UI's Number Field would not remove it from the `money`/`decimal` contract.  |
| `react-day-picker`    | MIT     | A calendar grid for `date`; `datetime` stays a native `datetime-local` input, as the example already does.                                                                        | Base UI has no date field; either choice needs a date library.                                                             |
| `@floating-ui/react`  | MIT     | **Not added directly**: Radix depends on it.                                                                                                                                      | —                                                                                                                          |

**Why not `react-aria` everywhere?** It has the deepest keyboard and i18n model, and if the
renderer needed a full date-time field with locale-aware segment editing, `@react-aria/datepicker`
would be the better choice than a grid. But the runtime already owns civil-date/instant parsing and
the CLDR contract; adopting React Aria's date formatting would create a second locale authority.
Use it only for a control where its keyboard model is decisive, and never for formatting.

**Cost and exit.** The preset must carry a size-budget entry in `test/packaging/size-budget.test.ts`
and a licence row in `test/licence-policy.test.ts`. The core's size budget must not move when the
preset is added, which is why the primitives live behind a subpath. The exit is per component: a
slot implementation is replaced internally, the public `components` shape is unchanged, and a host
that never imported the preset is untouched.

## 8. What to change, in order

Done in this release: **`@azx-pbc/axiom-web`** (public manifest, `dist`, `./format`, `./styles.css`
and `./tokens.css`, control/layout/theme contracts, and its test lane) and **`@azx-pbc/axiom-native`**
(public manifest, `dist`, root, `./copy`, and `./projection`, React Native controls, accessibility
projection, nine-locale copy, and mounted device coverage lane) both shipped, and the host guides
in `docs/integration/host-a-form.md` document them. Still open:

1. **`runtime/wire`** — add the door and pin it in `test/runtime-entry-split.test.ts`; move no code.
   This makes the lowest level independently installable and lets §6 narrow its import.
2. **`axiom-react` types** — add `FormCopy`/`HostActions` (type-only) and a compile-time parity test
   that the two renderers' catalogues satisfy them.
3. **An opt-in editor package** — `@azx-pbc/axiom-editor`, which owns a tray, a canvas, a rail and
   the kit that paints them for a host that wants one, with its bundle cost stated in
   `spec/release/evidence.md` under "Accepted gaps". It is not this release: the shipped package
   carries the surfaces, and the reference shell stays host code so no adopter is handed a design
   system they did not choose.
4. **Gates** — extend `test/packaging/layers.test.ts` only if the allow-lists change; add the
   `base.css` literal scan and the preset size budget when a preset exists.

The order matters: the wire door and the shared types have no consumers to migrate. The builder
injection is last because every current host uses the default, so the change is additive.

## 9. Cross-references

- [`boundaries.md`](./boundaries.md) — what Axiom owns, what the integrating application owns, and
  the one-way graph the linter enforces.
- [`assurance.md`](./assurance.md) — the executable proof behind each guarantee named here.
- [`adoption-ladder.md`](./adoption-ladder.md) — the five rungs, their install cost and what each
  level makes true.
- [`extensibility.md`](./extensibility.md) — every host seam at each level, its shipped status and
  the test that proves it.
- [`comparisons.md`](./comparisons.md) — how Axiom compares with other form and schema systems, and
  why each difference is deliberate.
- [`quality-plan.md`](./quality-plan.md) — the guarantee behind every quality dimension, its gate,
  its measured number and the lane it runs in.
- [`../integration/host-a-form.md`](../integration/host-a-form.md) — the current host guide, whose
  styling section documents `@azx-pbc/axiom-web`'s two stylesheet doors.
- [`../authoring/publishing.md`](../authoring/publishing.md) — the evidence a compiled artifact
  carries, which is what a level-1 consumer publishes.
- `packages/runtime/README.md`, `packages/compiler/README.md`, `packages/react/README.md`,
  `packages/web/README.md`, `packages/native/README.md`, `packages/builder/README.md`,
  `packages/form-builder/README.md`, `packages/axiom/README.md` — each shipped door in full.
