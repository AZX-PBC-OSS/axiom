# Layers: pick the lowest level you need

Axiom is structured as a layered stack of packages and subpath exports. If your app only needs data types and evaluation, you can install `@azx-pbc/axiom-runtime` alone without pulling in React, the compiler, or a UI renderer. Each higher layer builds on layers below it; lower layers never depend on higher ones.

> **One-way dependency rule:** A layer may depend only on layers below it. Lower layers never import higher ones, and choosing a lower layer never installs packages required only by higher layers.

This document describes all workspace layers (levels 0 to 8), the customization contracts at each seam, and the tests enforcing dependency direction. See [`boundaries.md`](./boundaries.md) for what Axiom owns vs. what your application owns, and [`adoption-ladder.md`](./adoption-ladder.md) for the five consumer adoption rungs (`L0` to `L4`) and bundle sizes (`L0` covers levels 0 and 2, `L1` is level 1, `L2` is level 3, `L3` covers levels 4 and 5, and `L4` is `@azx-pbc/axiom`).

`@azx-pbc/axiom-runtime` publishes ten entry points covering levels 0 and 2. Five packages (`runtime`, `compiler`, `react`, `web`, `native`) cover levels 0 through 5; `builder` and `form-builder` add levels 6 and 7; and `@azx-pbc/axiom` re-exports the runtime and React bindings at the same lockstep version.

## 1. The ladder as it ships today

In the table below, root refers to `"."` in `package.json` `exports`, and subpath exports are written as you import them (for example, `@azx-pbc/axiom-runtime/evaluate`).

| #   | Level                                | Entry point                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | What you get                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | What you supply                                                                                                                                                    | Status  |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| 0   | **Value types and wire validation**  | `@azx-pbc/axiom-runtime` (root; see §2.3 for proposed `./wire`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The closed wire primitives, scalar domains, and item domains (`packages/runtime/src/model/types.ts`), `WireValue`/`WireRecord`, `readArtifact`, `parseRestrictedJson`, `toWireValue`, `toEvaluationInput`, `toEvaluationEnv`, `toEvaluationRecord`, `toSubmissionInput`, `refusalOf`, `isWireValue`, `sameWireValue`, `copyRestricted`, `canonicalizeRestricted`, `sha256HexOfBytes`, `utf8BytesOf`                                                                                                                                                               | Raw JSON text or values (plus field declarations for `toWireValue`). Zero host dependencies.                                                                       | shipped |
| 1   | **Compiler**                         | `@azx-pbc/axiom-compiler` (root) and `axiom-cli` binary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `compile`, `compileYaml`, `compileDocument`, `checkSchema`, `inspectSchemaDocument`, `inspectYamlDocument`, `compileInspected`, `readLayout`, `layoutShapeErrors`, `publishReport`, `verifyPublishReadiness`, `runEmbeddedVectors`, `classifyArtifactDiff`, `revisionRequirements`, `SCHEMA_DIAGNOSTIC_CODES`                                                                                                                                                                                                                                                     | JSON or YAML schema text (or an inspected tree), plus optional datasets and test suites. Browser-safe and I/O-free (file I/O stays in `axiom-cli`).                | shipped |
| 2   | **Evaluation, verdicts, and access** | Root: `evaluate`, `evaluateSubmission`, `evaluateGate`, `exportSubmission`, `submissionVerdict`, `createEngine`, `deriveFormState`, `describeFormState`, `createAccessWindow`, `resolveOverlay`, `createAccessResolver`, `checkWrite`, `sealReport`. `/evaluate`: `evaluate`, `evaluateGate`, `evaluateSubmission`, `exportSubmission`, `explain`, `evaluationBudget`, `artifactBehaviour`. `/describe`: `describeArtifact`. `/lookup`: `MemoryLookupStore`. `/cache`: `admitOfflineArtifact`, `verifyArtifactHash`, `checkReadiness`, `MemoryOfflineStore`, `UnreadableDraftError`. `/offline-sqlite`: `createSqliteOfflineStore`, `fromExpoSqlite`, `fromSyncSqlite`. `/messages`: `formatMessage`, `formatCatalogueMessage`, `cardinalCategory`; `/messages/categories`: `cardinalCategories` | Sealed canonical report with `reportHash`, rule results, diagnostics, gate verdicts, and `exportSubmission` projection.                                                                                                                                                                                                                                                                                                                                                                                                                                           | Compiled artifact, record, declared context, access overlay or projection, and `EvaluationEnv` (`tier`, `recordDate`, `capabilities`, `lookup`).                   | shipped |
| 3   | **Headless React bindings**          | `@azx-pbc/axiom-react` (root, `./copy`, `./copy/mechanics`, `./copy/<locale>`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `FormProvider`, `FormErrorBoundary`, `renderErrorDetail`, `useHasHostRenderError`, `useField`, `useFieldVisible`, `useFieldValue`, `useFieldArray`, `useUnaddressedRowKeys`, `useBufferedInput`, `useAsyncOptions`, `useForm`, `useFormState`, `useWatch`, `useGate`, `useLayout`, `useSection`, `useWizard`, `useMessage`, `useFormatMessage`, `useDirection`, `renderLayout`, `renderErrorSummary`, `renderFieldText`, `renderValueText`, `getInputHints`, `seededIdFactory`                                                                                    | React 19 peer, initial record, access source, `valueDisplay`, `translate` callback, optional `optionSources`, and `idFactory` for `assigned` arrays.               | shipped |
| 4   | **Rendered web form**                | `@azx-pbc/axiom-web` (root, `./format`, `./copy`, `./copy/<locale>`, `./offline`, `./styles.css`, `./tokens.css`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | DOM renderer for every layout node and every control in `CONTROLS` (from `text` and `select` through `quantity`, `time`, `duration`, `slider`, `address`, `map`, and capture controls), focus-managed error summary, CSS token sheet, `.ax-*` hooks, and state attributes.                                                                                                                                                                                                                                                                                        | Level 3 inputs plus `FormCopy`, host actions (`captureSignature`, `captureMedia`, `capturePosition`, `scanBarcode`), locale, and optional stylesheets.             | shipped |
| 5   | **Rendered React Native form**       | `@azx-pbc/axiom-native` (root, `./copy`, `./copy/<locale>`, `./projection`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Same render tree and every control in `CONTROLS` built with `View`/`Text`/`TextInput`/`Pressable`/`Switch`, accessibility projection (`toNativeProps`, `controlA11yProps`, `columnStyle`), 9-locale copy (`hostCopy`, `HostCopyContext`), `NativeConfigurator`, runtime theming (`theme`, `createNativeTheme`, `NativeThemeProvider`, `useNativeTheme`), override contexts (`ControlComponentsContext`, `LayoutComponentsContext`), host action contexts, and responsive viewport helpers (`NativeViewportProvider`, `useNativeSizeClass`, `NATIVE_BREAKPOINTS`). | Level 3 inputs plus `react-native >=0.78.0` (verified on `0.88.1`), optional `expo >=53.0.0` (verified on `58`), copy catalog, and host capture actions. Zero CSS. | shipped |
| 6   | **Headless authoring store**         | `@azx-pbc/axiom-builder` (root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `createAuthoringStore`, `createEmptySchema`, `defineDocument`, `readDocument`, `FIELD_PALETTE`, `parseCommand`, `parseDatasetCommand`, `documentIndex`, `layoutIndex`, `compilePreview`, `buildDocument`, `diffAgainstPublished`, `reviewDocument`, `createDatasetStore`, `AuthoringCommand`/`AuthoringRefusal`                                                                                                                                                                                                                                                   | Initial schema draft, command dispatcher, actor/timestamp metadata for history, published baseline for diffs, and pinned datasets.                                 | shipped |
| 7   | **Authoring UI surfaces**            | `@azx-pbc/axiom-form-builder` (root, `./styles.css`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Controlled `RuleBuilder`, `RuleList`, `RuleMessageEditor`, `ConditionEditor`, `ValidationEditor`, `ReferencePicker`, rule templates, and `InspectorChange` vocabulary. Outer editor shell (tray, canvas, rail) stays in your app (see `examples/studio/src/editor`).                                                                                                                                                                                                                                                                                              | Level 6 inputs plus your editor shell, design system, and mapping from `InspectorChange` to `AuthoringCommand`.                                                    | shipped |
| 8   | **Example apps**                     | `examples/web`, `examples/studio`, `examples/mobile-rn-expo`, `examples/preview`, `examples/engine-node`, `examples/mantine`, `examples/schemas` (private)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Complete reference apps demonstrating routing, build-time compilation, e2e suites, benchmarks, and a Mantine L2 host with no Axiom renderer.                                                                                                                                                                                                                                                                                                                                                                                                                      | None (internal reference apps).                                                                                                                                    | example |

Key notes:

- **Levels 0 and 2 share `@azx-pbc/axiom-runtime`:** Consumers needing only evaluation import `@azx-pbc/axiom-runtime/evaluate` (and `./lookup` if needed) to avoid loading the full root graph on Hermes. Consumers validating raw artifacts currently import the root (see §2.3).
- **Authoring splits across levels 6 and 7:** Level 6 (`@azx-pbc/axiom-builder`) is framework-free so backends or non-React tools can drive it; level 7 (`@azx-pbc/axiom-form-builder`) provides controlled React authoring surfaces.
- **`./testing` is internal:** `@azx-pbc/axiom-runtime/testing` and `@azx-pbc/axiom-compiler/testing` expose internal parity oracles and test counters without semver guarantees.
- **`examples/shared` is private:** It holds demo fixtures and re-exports `@azx-pbc/axiom-web`; external apps install `@azx-pbc/axiom-web` directly.
- **`examples/mantine` validates level 3:** It binds `useField` to Mantine components without importing `@azx-pbc/axiom-web` or Axiom CSS.
- **Level 7 is for authoring, not form rendering:** Apps that both author and render forms combine levels 6 and 7 for the studio and levels 3 and 4 (or 5) for end-user forms.

## 2. Shipped packages and remaining additive gaps

Both reference renderers (`@azx-pbc/axiom-web` and `@azx-pbc/axiom-native`) are shipped. One additive follow-up remains: a narrow `./wire` subpath export on `@azx-pbc/axiom-runtime` (§2.3). The nine-locale copy catalogue now lives on `@azx-pbc/axiom-react/copy` (§2.4).

### 2.1 Web renderer (`@azx-pbc/axiom-web`)

`packages/web` publishes `"."`, `./format`, `./copy`, one `./copy/<locale>` per language, `./offline`, `./styles.css`, `./tokens.css`, and `./package.json` (`publishConfig.access: "public"`, `files: ["dist", "LICENSE"]`). Peers: `react`, `react-dom`. Dependencies: `@azx-pbc/axiom-react`, `@azx-pbc/axiom-runtime`, `date-fns`, `react-day-picker`, `signature_pad`, `tabbable`.

- `src/controls.tsx`: the door re-exporting `Control`, `ControlLabel`, `ControlComponentsContext`, and the control component types.
- `src/controls/`: one module per control family behind that door (shared contexts and painters, option-list helpers, and the choice, list/rank, media, text/barcode and numeric/temporal groups), with `control.tsx` binding and dispatching.
- `src/render/`: layout walk, containers, `RenderedForm`, `LayoutTree`, `ErrorSummary`.
- `src/copy.ts`: the aggregate `./copy` door: `FORM_COPY_LOCALES`, `FormCopyContext`, `formCopy`, `useFormCopy`, `useHostCopy`, for a page that resolves its language at runtime.
- `src/copy/`: `core.ts` (the `FormCopy` contract, composition, value display and projection caches), `context.ts` (the English-only context the renderer reads), `catalogue.ts` (the aggregate dispatcher) and one module per language holding that language's sentences and publishing `./copy/<locale>`.
- `src/format/`: 9-locale date, number, money, and byte-size formatting without `Intl` (date, number, and money also exported on `./format`); `date-core.ts` and `schedule/clock-core.ts` parameterise the readout by one `date-fns` locale so a copy door carries one calendar, and `country-names/` holds one generated region table per language.
- `src/offline/`: the browser `ClosableOfflineStore` over IndexedDB (`openIndexedDbOfflineStore` on `./offline`), with its schema, callback-chained transactions, and connection lifecycle. It imports no React, renderer or stylesheet code.
- `src/theme/`: `tokens.css`, `base.css`, `presets.ts`, `token-overrides.ts`, `ThemeScope.tsx`, `applyTheme`, `clearTheme`, `applyBrandAccent`.
- Verified by `tools/build-package-styles.ts` (`pnpm packages:styles`: one owner of `tokens.css`, inlined into `packages/form-builder/dist/styles.css`) and `packages/web/src/__tests__/`.

### 2.2 React Native renderer (`@azx-pbc/axiom-native`)

`packages/native` publishes `"."`, `./copy`, `./copy/<locale>`, `./projection`, and `./package.json` (`sideEffects: false`). Peers: `react`, `react-native` (`>=0.78.0`, optional `expo >=53.0.0`). Dependencies: `@azx-pbc/axiom-react`, `@azx-pbc/axiom-runtime`.

- `src/fields.tsx`: the door re-exporting `Control`.
- `src/fields/`: one module per control family behind that door (shared styles, accessibility relations and the write guard, option helpers, and the choice, list/rank, capture and composite/buffered groups), with `control.tsx` planning and dispatching.
- `src/controls.ts`: `ControlComponentsContext`, `useControlComponents`, `ControlComponents`, `ControlComponentProps`.
- `src/input-chain.ts`: return-key focus chaining across `TextInput` controls.
- `src/render/tree.tsx`, `src/render/layout.ts`: `RenderedForm`, `LayoutTree`, `ErrorSummary`, `renderNativeFormError` (the themed, localized fallback a host passes as `FormProvider`'s `renderError`), and `LayoutComponentsContext`.
- `src/render/native.ts`: `toNativeProps`, `controlA11yProps`, `columnStyle`, and the breakpoint helpers (`NATIVE_BREAKPOINTS`, `NativeSizeClass`, `sizeClassForWidth`, `effectiveColumns`) also exported on `./projection`.
- `src/render/viewport.ts`: `NativeViewportContext`, `NativeViewportProvider`, and `useNativeSizeClass` for supplying a container width (tablet split-view panes) or an explicit size class.
- `src/copy.ts`, `src/copy/`: the `./copy` aggregate door over the catalogue machinery (`core.ts` types, composition and the projection registry; `display.ts` the value port; `media.ts` the media-type words; `catalogue.ts` the nine-locale dispatcher; `context.ts` the contexts and hooks) plus one `src/copy/<locale>.ts` per language, each owning that language's words and publishing `./copy/<locale>` (also exported on `./copy`).
- `src/locale.ts`: the nine-locale list and the tag resolver, read from `@azx-pbc/axiom-react/copy/mechanics`.
- `src/host.ts`: `HostActions`, `HostActionsContext`, `useHostActions`.
- `src/configurator.tsx`: `NativeConfigurator`, `declaresAlternatives`, `useConfirmationStage`.
- `src/theme.ts`: `theme`, `darkTheme`, `NativeTheme`, `createNativeTheme`, `NativeThemeProvider`, `useNativeTheme`.
- `examples/mobile-rn-expo` consumes `@azx-pbc/axiom-native` directly and keeps only fixtures, Expo chrome, benchmarks, and mounted-device tests.

### 2.3 Proposed narrow `./wire` subpath export

Today `readArtifact`, `toEvaluationInput`, `toEvaluationEnv`, `toWireValue`, and refusal helpers live on the `@azx-pbc/axiom-runtime` root alongside the full engine, access, evolution, and graph modules. Adding an additive `./wire` subpath export on `@azx-pbc/axiom-runtime` would let storage and Hermes consumers validate artifacts without pulling in evaluator internals:

| Must export                                                                                                                                                                                                                                                                                                                          | Must not export                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `readArtifact`, `toWireValue`, `toEvaluationInput`, `toEvaluationEnv`, `toEvaluationRecord`, `toSubmissionInput`, `toAccessEntry`, `toFieldRef`, `toGateOverride`, `toLookupPort`, `refusalOf`, `isWireValue`, `sameWireValue`, `parseRestrictedJson`, `copyRestricted`, `canonicalizeRestricted`, `sha256HexOfBytes`, `utf8BytesOf` | `evaluate`, `createEngine`, `deriveFormState`, `createAccessWindow`, `resolveOverlay`, evolution helpers, dependency graph, internal counters |

Associated wire types (`CompiledSchema`, `CompiledField`, `EvaluationInput`, `EvaluationEnv`, `WireValue`, `WireRecord`, `BoundaryRefusal`, `ArtifactAdmission`) would be re-exported from the same subpath. Until `./wire` lands, `@azx-pbc/axiom-runtime` root is the lowest entry point that validates stored artifacts (§6).

### 2.4 Copy and host-action contracts

The sentences both renderers state live on `@azx-pbc/axiom-react/copy`, a subpath door that imports no React, DOM or React Native module and that the package root never imports. `SharedFormCopy` declares them, `sharedFormCopy(locale)` returns the frozen table for one locale, and `createMediaConstraint` binds the one sentence that names a file to the renderer's own byte and media-type tables. `packages/web` and `packages/native` compose that table into `FormCopy` and `HostCopy`, so a shared sentence is one function reference in both catalogues and a translation is written once.

That aggregate door reaches all nine languages because it answers for a host tag. A host that already knows its language takes that door's per-locale sibling (`./copy/<locale>`) for one language's `sharedFormCopy()`, `signedTimeText` and `createMediaConstraint`, and `./copy/mechanics` for the tag resolver, plural helpers, and buffer refusal restaters (`percentageReasonOf`, `quantityReasonOf`), so the module graph it pays for reaches one language rather than nine. The mechanics door re-exports the aggregate's tag and plural bindings, and each locale door returns the same frozen singleton and supplies the functions its aggregate dispatcher calls, so the doors cannot disagree about a sentence.

`FormCopy` and `HostCopy` still export from their renderers, which own `display` (the reader's numeric and date marks) and their platform-only sentences. The web renderer also publishes its own locale doors: `./copy` aggregates the nine web catalogues and `./copy/<locale>` states one, with `formCopy()`, `createFormCopy()` and that language's `countryNames`. The web renderer's own modules read `copy/context.ts`, which reaches English and the composition machinery and never the aggregate, so importing `RenderedForm` carries one `FormCopy` catalogue and region table rather than nine of each. Each `./copy/<locale>` door carries one calendar; the separate day-picker path still carries all nine calendars it can render. `createFormCopy()` is the further opt-out that composes a catalogue with no region table at all. The native renderer publishes the same shape without country names or calendars: `./copy` is the nine-locale aggregate, and each `./copy/<locale>` states one language's `hostCopy()`. The native renderer's root makes no one-language promise, because it resolves copy at runtime; that promise belongs to the per-locale door. On both renderers, `useFormCopy()` and `useHostCopy()` upgrade any catalogue carrying a shipped unprojected `display` port (including spreads such as `{ ...formCopy('de'), ... }` and `{ ...hostCopy('de'), ... }`) onto `FormProvider`'s `projectTimeslot` clock while keeping host overrides, and leave custom `display` functions and catalogues already bound to a clock untouched. `HostActions` and `HostPositionResult` stay platform-specific by design. Both reveal helpers move a wizard cursor with `isReachableWizardStep`, exported from the `@azx-pbc/axiom-react` root.

`FormCopyContext` defaults to English (`formCopy(undefined)`), covering nine locales (`en`, `es`, `fr`, `de`, `ru`, `it`, `zh`, `ar`, `pt`). Unsupported locales fall back to English unless you supply a custom `FormCopy` object:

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

Pass `copy.display` to `FormProvider`'s `valueDisplay` prop so booleans and lists render using localized copy.

### 2.5 Why web and native are separate packages

Web and React Native ship as separate packages (`@azx-pbc/axiom-web` and `@azx-pbc/axiom-native`) instead of one package using conditional exports:

| Criterion         | Two packages (`axiom-web`, `axiom-native`)                                                                                | Single conditional package                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Peer dependencies | Web requires `react`/`react-dom`; native requires `react`/`react-native`. Neither platform sees irrelevant peer warnings. | Both peer sets must coexist or become optional peers.                            |
| TypeScript types  | Each `exports` map resolves exact platform component props cleanly.                                                       | Nested conditional type resolution leaks DOM vs. native props across toolchains. |
| Bundlers          | Vite and Metro each load one unambiguous package.                                                                         | Tools ignoring `react-native` conditions risk loading DOM code at runtime.       |
| Stylesheets       | `axiom-web` sets `sideEffects: ["*.css"]`; `axiom-native` is purely `sideEffects: false`.                                 | One manifest must declare CSS side effects for both platforms.                   |
| Release scope     | Independent tarballs with clear platform boundaries under lockstep versioning.                                            | Single tarball couples web-only and native-only changes.                         |
| Maintenance       | Two READMEs and test lanes kept aligned via `copy-parity.test.ts`.                                                        | Single README, harder `publint`/`attw` matrix checks.                            |

`@azx-pbc/axiom-react` safely shares `react-native`/`browser` conditions because both arms point to identical platform-neutral JS; the renderers emit completely different component trees.

#### Web package modules (`packages/web/src/`)

| Module                                          | Contents                                                                                                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                                      | Root export: `RenderedForm`, `LayoutTree`, `ErrorSummary`, `renderWebFormError`, `Control`, contexts, pickers                                                                                                 |
| `controls.tsx`                                  | Facade re-exporting `Control`, `ControlLabel`, `ControlComponentsContext` and the control component types                                                                                                     |
| `controls/`                                     | Per family: `shared`, `options-shared`, `choice`, `list-rank`, `media`, `text-barcode`, `numeric-temporal`, `control`                                                                                         |
| `render/dom.tsx`, `render/layout.ts`            | DOM adapter (`LayoutTree`, `RenderedForm`, `renderWebFormError`, `ErrorSummary`, `useIssueList`) and `LayoutComponents`                                                                                       |
| `copy.ts`                                       | The aggregate `./copy` door: `FormCopy`, `formCopy`, `FORM_COPY_LOCALES`, `FormCopyContext`, `useFormCopy`, `useHostCopy`                                                                                     |
| `copy/`                                         | `core`, `context`, `catalogue`, and one module per language publishing `./copy/<locale>` (`formCopy`, `createFormCopy`, `countryNames`)                                                                       |
| `host.ts`                                       | `HostActions`, `HostActionsContext`, `LocaleContext`                                                                                                                                                          |
| `theme/tokens.css`, `theme/base.css`            | CSS tokens (`./tokens.css`) and component stylesheet (`./styles.css`)                                                                                                                                         |
| `theme/index.ts`, `theme/presets.ts`            | `applyTheme`, `clearTheme`, `applyBrandAccent`, `THEME_SCHEMES`, `THEME_DENSITIES`, `THEME_ATTRIBUTES`                                                                                                        |
| `pickers/`, `schedule/`, `media.ts`             | Date picker (`react-day-picker` + `date-fns`), signature pad (`signature_pad`), time/timeslot controls, media helpers                                                                                         |
| `format/`                                       | 9-locale date, number, money, and byte-size formatting without `Intl` (date, number, money on `./format`), with `date-core.ts` parameterised by one calendar and generated `country-names/<locale>.ts` tables |
| `countries.ts`, `address.tsx`, `coordinate.tsx` | Address/coordinate editors and localized country names                                                                                                                                                        |

#### Native package modules (`packages/native/src/`)

| Module               | Contents                                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.ts`           | Root export: `RenderedForm`, `LayoutTree`, `ErrorSummary`, `Control`, `NativeConfigurator`, contexts, theming, projection                                                                                                            |
| `fields.tsx`         | Facade re-exporting `Control`                                                                                                                                                                                                        |
| `fields/`            | Per family: `shared`, `options-shared`, `choice`, `list-rank`, `capture`, `composite-buffered`, `control`                                                                                                                            |
| `controls.ts`        | `ControlComponentsContext`, `useControlComponents`, `ControlComponents`, `ControlComponentProps`, `ControlConstraints`                                                                                                               |
| `input-chain.ts`     | Return-key focus chain across mounted `TextInput` controls                                                                                                                                                                           |
| `render/tree.tsx`    | `RenderedForm`, `LayoutTree`, `ErrorSummary`, `renderNativeFormError`, sections, wizard, repeating records, summary cards                                                                                                            |
| `render/layout.ts`   | `LayoutComponentsContext`, `useLayoutComponents`, `LayoutComponents`, `LayoutSlotProps`, `ContainerKind`                                                                                                                             |
| `render/native.ts`   | `toNativeProps`, `controlA11yProps`, `columnStyle`, `NativeRole`, `NativeNodeProps`, `NATIVE_BREAKPOINTS`, `NativeSizeClass`, `sizeClassForWidth`, `effectiveColumns` (`./projection`)                                               |
| `render/viewport.ts` | `NativeViewport`, `NativeViewportContext`, `NativeViewportProvider`, `NativeViewportProviderProps`, `useNativeSizeClass`                                                                                                             |
| `copy.ts`, `copy/`   | Aggregate `./copy` door and the catalogue machinery (`core`, `display`, `media`, `catalogue`, `context`) plus one `<locale>.ts` per language, each published as `./copy/<locale>`; `locale.ts` owns the locale list and tag resolver |
| `host.ts`            | `HostActions`, `HostActionsContext`, `useHostActions`, capture types                                                                                                                                                                 |
| `configurator.tsx`   | `NativeConfigurator`, `declaresAlternatives`, `useConfirmationStage`, `ConfirmationStage`                                                                                                                                            |
| `theme.ts`           | `theme`, `NativeTheme`, `NativeThemeOverrides`, `createNativeTheme`, `NativeThemeContext`, `NativeThemeProvider`, `useNativeTheme`                                                                                                   |

#### Workspace dependency edges

```
@azx-pbc/axiom-runtime            (level 0, 2)   no workspace dependency
@azx-pbc/axiom-compiler           (level 1)      -> runtime
@azx-pbc/axiom-react              (level 3)      -> runtime                    peer: react
@azx-pbc/axiom-web                (level 4)      -> runtime, react             peer: react, react-dom; dep date-fns, react-day-picker, signature_pad, tabbable
@azx-pbc/axiom-native             (level 5)      -> runtime, react             peer: react, react-native >=0.78.0 (optional: expo >=53.0.0)
@azx-pbc/axiom-builder            (level 6)      -> runtime, compiler
@azx-pbc/axiom-form-builder       (level 7)      -> runtime, compiler, builder  peer: react
@azx-pbc/axiom                    (composition)  -> runtime, react
examples/shared                                  -> runtime, react, web
examples/web                                     -> runtime, react, web, shared
examples/mobile-rn-expo                          -> runtime, react, native
examples/preview                                 -> runtime, react, compiler, web, shared
examples/studio                                  -> runtime, react, compiler, builder, form-builder, web
examples/mantine                                 -> runtime, react
examples/engine-node                             -> runtime, compiler
```

`form-builder -> web` is permitted by the layer rules (level 7 to 4) but not currently needed. Both `@azx-pbc/axiom-web` and `@azx-pbc/axiom-native` are registered across `test/packaging/package-surface.test.ts`, `tools/check-layer-manifests.ts`, `test/release/preflight.test.ts`, `test/packaging/size-budget.test.ts`, `.size-limit.ts`, `tsconfig.json`, `tsconfig.tools.json`, `README.md`, and `release-please-config.json`.

No single turnkey wrapper combines `FormProvider` + `RenderedForm` + `ErrorSummary` + submit bar + theme into one component; three lines of JSX in your app already compose them cleanly (see §5, Level 4).

## 3. Enforced dependency rules

### 3.1 Allowed workspace dependencies

`tools/layer-policy.json` is the single source of truth for the workspace ladder, and `tools/check-layer-manifests.ts` inspects `dependencies`, `peerDependencies`, and `optionalDependencies` across every `packages/*/package.json` and `examples/*/package.json` (`devDependencies` are excluded so unit tests can compile fixtures). Rather than maintaining a second copy of the per-workspace allow-lists here, consult `tools/layer-policy.json` directly for every package and example rung.

Summary of the enforced rules:

- **One-way package DAG:** Each package under `packages/*` may import only the lower rungs listed in its `allows` array (`runtime` has none; `compiler` and `react` allow `runtime`; `builder` allows `runtime` and `compiler`; `web` and `native` allow `runtime` and `react`; `form-builder` allows the authoring stack plus optional `@azx-pbc/axiom-web` peer; `axiom` allows `runtime`, `react`, and `web`). Every unlisted sibling (including `axiom` for lower packages) is forbidden.
- **Examples are leaves:** Published packages under `packages/*` may never depend on any private `examples/*` workspace, and each example may import only the rungs listed in `tools/layer-policy.json`.
- **Fail-closed registration:** Any new workspace package or example without an entry in `tools/layer-policy.json` fails `pnpm architecture:check` and `pnpm lint`. The gate's synthetic-fixture tests plant disallowed edges, including upward and ambiguous-name targets, and assert the exact refusal each produces.

### 3.2 Complementary gates

- **`oxlint.config.ts` `no-restricted-imports`:** Derives one rule per workspace from `tools/layer-policy.json`, so every source import that crosses a layer (including a type-only one) fails `pnpm lint`.
- **`oxlint.config.ts` `import/no-cycle`:** Rejects value and type-only dependency cycles across the workspace (`ignoreTypes: false`).
- **`tools/check-layer-manifests.ts` (`pnpm architecture:check`):** Holds the manifest edges, the `sideEffects` shape and the `form-builder` default-component peers to the same policy, so a declared-but-never-imported edge cannot reach a consumer.
- **`tools/import-time-effects.ts` (`pnpm side-effects:check`):** Parses every module the build emitted and fails a top-level statement that runs rather than declares, and a declaration whose initializer reaches the host (a timer, the console, `process`, `globalThis`, the clock, or the DOM) rather than the module's own bindings and the language's intrinsics. Constant tables computed from the module's own declarations are how these packages ship their data, so the claim is "no host at import", proven rather than assumed, and an immediately-invoked function, a local class construction, or a callback handed to a call is read while a stored function is not. A `bin`-only target that executes is a program and is exempt by construction; a target also published through `exports`, `main` or `module` remains a door and is checked.
- **`tools/verify-client-bundle.ts` and `test/packaging/client-exclusion.test.ts`:** Confirm compiler and builder code (and source-map paths) never enter web or mobile bundles.
- **`test/packaging/size-budget.test.ts`:** Verifies declared dependencies match actual imported modules.
- **`test/packaging/package-surface.test.ts`:** Pins published dependency maps and export entries.
- **`tools/release-preflight.ts` and `test/release/preflight.test.ts`:** Verify lockstep versions, topological publish order, and changelog alignment.

### 3.3 Third-party and example boundaries

The layer rules do not restrict your app's own third-party dependencies (`react`, `decimal.js`, UI kits, etc.); those are governed by license policy (`AGENTS.md`). Published packages under `packages/*` cannot depend on any private `examples/*` package.

## 4. Customization contracts per layer

See [`extensibility.md`](./extensibility.md) for the live status (`open`, `closed by design`, or `gap`) and automated proof of every seam below.

### 4.1 Value types (closed primitive set)

Applications cannot register custom wire primitives. The authoritative closed unions (`Primitive`, `ScalarPrimitive`, and `ItemPrimitive`) live in `packages/runtime/src/model/types.ts`, paired with `spec/metaschema/schema.v1.json` and the normative definitions in `spec/semantics/model-v1.md` §2.

Why primitives are closed:

1. **Canonical JSON format:** `reportHash` requires identical bytes across platforms; custom primitives would lack a shared canonical format.
2. **Compiler and runtime coupling:** Primitives drive expression typing, dataset columns, comparison rules, `CONTROLS_BY_PRIMITIVE`, and `spec/metaschema/schema.v1.json`. Adding one is a major version change.
3. **Composition covers domain types:** Compose structured values with `record` and `array`, and constrain strings with validation rules (`is_email`, `is_phone`, `is_url`, `ascii_match`, `matches`).

Extend this layer through option sources (`optionSource: { kind: 'host' }`), message catalogs, access overlays, lookup datasets, and renderer control mappings (§4.4). Avoid renderer callbacks that bypass wire validation or pass unvalidated objects into `values`.

### 4.2 Runtime ports

All external runtime inputs pass through `EvaluationEnv`:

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

> **Security note (`DigestBearingPort`):** `MemoryLookupStore` implements `DigestBearingPort` (`tableDigest`) so every evaluation verifies each pinned dataset's SHA-256 digest before reading rows. Custom `LookupPort` implementations serving pinned datasets should also implement `tableDigest` so evaluation-time digest verification stays active.

- **`lookup`:** Sole storage port (`MemoryLookupStore` on `@azx-pbc/axiom-runtime/lookup` is the reference implementation). Always return explicit `STALE`/`missing` resolutions instead of `undefined`, and honor the `recordDate` passed by the engine.
- **`recordDate`:** Explicit civil date input replacing ambient clocks (`Date`, `performance`, and timers are banned in the runtime).
- **`valueDisplay` and capture actions:** Display formatting and media/signature capture live in the React bindings (§4.3) and renderers (§4.4), keeping locale tables and I/O out of the runtime.

### 4.3 React bindings (`FormProvider`)

`FormProvider` configures the form session:

```ts
import type { FormProviderProps } from '@azx-pbc/axiom-react';

export type ProviderProps = FormProviderProps;
```

`FormProviderProps` accepts `compiled`, `initialValues`, mutually exclusive `access` or `overlay`, plus optional `context`, `redacted`, `sessionWrites`, `env`, `idFactory`, `rowManifest`, `idPrefix`, `showErrors`, `maskedDisplay`, `valueDisplay`, `optionSources`, `cancellation`, `onPublish`, and `renderError`.

- **Store injection (planned):** `FormProvider` currently creates and owns `FormStore` internally. Exporting `createFormStore` and accepting an external `store` prop is planned for apps sharing a session across routes or driving state outside React.
- **`valueDisplay`:** Formats non-editable values (such as booleans and lists) without hardcoding English. Memoize or hoist this function so provider re-renders do not re-derive bindings.
- **`showErrors`:** Controls UI error visibility (`'touched'`, `'always'`, `'submit'`) without affecting rule evaluation or submission verdicts.
- **`maskedDisplay`:** Supplies static placeholder text for masked values without inspecting the underlying secret or its length.
- **`onPublish`:** Observes every committed-state publish: what the publish notified and what the pass behind it evaluated. A control that writes from its own layout effect is reported to the callback the carrying render states, before any passive effect runs, and a commit's change reaches it once rather than twice. Intended for tests and development tooling rather than as a state channel.
- **Common pitfalls:** Read `field.text` or `useFieldValue` instead of formatting `field.value` ad hoc; keep `read_only` inputs focusable (do not equate `disabled` with `!mayWrite`); pass a deterministic `idFactory` (such as `seededIdFactory`) for SSR hydration stability.

### 4.4 Web renderer customization (`@azx-pbc/axiom-web`)

`@azx-pbc/axiom-web` exposes `ControlComponents`, `LayoutComponents`, copy/action contexts, and CSS tokens:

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

Pass custom controls and layout containers directly to `RenderedForm`:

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

- **`RenderedForm` and `LayoutTree`:** `RenderedForm` requires `translate` and accepts optional `fields`, `components`, `layout`, `locale`, and `width`. Omitting `fields` reads the session's declarations through `useFormFields()`, so the same component renders a compiled deployment and a `<PreviewFormProvider>` draft. Copy and host actions arrive via contexts; your app renders the submit bar around `RenderedForm`. `LayoutTree` renders pre-built `RenderNode` arrays with optional `lang` and `direction`.
- **Copy (`FormCopyContext`):** Defaults to English (`formCopy(undefined)`); ships nine locales (`en`, `es`, `fr`, `de`, `ru`, `it`, `zh`, `ar`, `pt`).
- **Host actions (`HostActionsContext`):** Optional `captureSignature`, `captureMedia`, `mediaSrc`, `capturePosition`, `scanBarcode`, `nativeMultiSelect`, and `nativeTimeslot`. Omitted actions render read-only states cleanly. Every capture and scan request carries an optional `signal` that aborts when the control leaves or the record resets, so a host can dismiss its own foreground UI.
- **Tokens and theme (`applyTheme`, `clearTheme`, `applyBrandAccent`, `ThemeScope`):** `applyTheme(root?, options)` sets `data-ax-scheme` (`light`, `dark`, `auto`) and `data-ax-density` (`comfortable`, `compact`), returns a tagged result (`applied` / `skipped` / `refused`), and is SSR-safe (`theme-ssr.test.ts`). Its optional `tokens` map restates individual `--ax-*` roles behind a fail-closed allow-list (`token-overrides.ts`, `theme-override.test.tsx`); `clearTheme(root?)` performs ownership-aware, idempotent teardown—restoring prior host attributes/tokens, preserving post-apply host writes, and acting as a no-op for `null` or SSR without `document` (`theme-clear.test.tsx`). `ThemeScope` is the same contract as a scoped React element. `applyBrandAccent(root, brand)` applies contrast-checked brand overrides (rejecting pairs below 4.5:1 AA). `./tokens.css` defines custom properties only; `./styles.css` resolves `.ax-*` hooks through the shared palette, measured in both schemes (`examples/web/e2e/theme-contract.spec.ts`).
- **Stable CSS hooks:** `.ax-form`, `.ax-section`, `.ax-group`, `.ax-grid`, `.ax-checklist`, `.ax-check`, `.ax-field`, `.ax-control--<kind>`, `.ax-label`, `.ax-hint`, `.ax-error`, `.ax-rows`, `.ax-row`, `.ax-row-key`, `.ax-actions`, `.ax-summary`, `.ax-summary-item`, `.ax-wizard`, `.ax-step`, `.ax-readout`, `.ax-rank*`, `.ax-callout`, `.ax-sop`, `.ax-visually-hidden`, plus `data-invalid`, `data-required`, `data-readonly`, `data-deferred`, `data-withheld`, `data-density`.
- **Custom slot guidelines:** Keep control slots controlled via `value`/`setValue`; attach `controlId` and `aria-describedby` (`errorId`, `descriptionId`) to the focusable element; let the adapter render `<label>`; always render `props.children` in `LayoutComponents` slots.

### 4.5 React Native renderer (`@azx-pbc/axiom-native`)

`@azx-pbc/axiom-native` mirrors §4.4 using React Native primitives (`View`, `Text`, `TextInput`, `Pressable`, `Switch`). It exports `RenderedForm`, `LayoutTree`, `ErrorSummary`, `Control`, `NativeConfigurator`, `HostCopyContext`, `HostActionsContext`, and `theme` on its root, 9-locale copy on `./copy`, one language's copy on `./copy/<locale>`, and accessibility helpers (`toNativeProps`, `controlA11yProps`, `columnStyle`) on `./projection`. A JS `NativeTheme` object replaces CSS (`sideEffects: false`).

Native slot guidelines:

- Always forward `field.hints.native` (`keyboardType`, `textContentType`, `autoCapitalize`, `secureTextEntry`) and `field.a11y` (`invalid`, `required`).
- Set `accessibilityViewIsModal` and restore focus when using custom `Modal` pickers.
- Respect `field.mayWrite` on `Pressable` handlers (`onPress` on read-only fields throws `WriteRefusedError`); display `field.text` when read-only.
- Keep value formatting in `valueDisplay` rather than inside `NativeTheme`.

### 4.6 Authoring surfaces (`@azx-pbc/axiom-form-builder`)

`@azx-pbc/axiom-form-builder` exports controlled rule and reference authoring surfaces (`RuleBuilder`, `RuleList`, `RuleMessageEditor`, `ConditionEditor`, `ValidationEditor`, `ReferencePicker`) and the `InspectorChange` vocabulary:

```ts
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';
import type { RuleContext } from '@azx-pbc/axiom-form-builder';

export type ShippedChangeVocabulary = InspectorChange;
export type ShippedRuleContext = RuleContext;
```

Your app supplies the outer editor shell (palette tray, canvas, inspector rail) in its own design system, keeping Axiom packages free of UI-kit dependencies (`pnpm architecture:check`). See `examples/studio/src/editor` for a complete reference shell. An opt-in turnkey `@azx-pbc/axiom-editor` package is tracked as a future follow-up (`spec/release/evidence.md`).

Authoring surface guidelines:

- Keep all authoring surfaces controlled by your single `AuthoringStore` instance.
- Route every edit through `InspectorChange` -> `AuthoringCommand` so undo history and validation remain consistent.
- Separate editor UI locale from the document's `defaultLocale`.

### 4.7 Browser rule-inspection utilities

Browser-side rule sentence rendering (`examples/web/src/rule-sentence.ts`) and compact AST display (`examples/web/src/inspect.ts`) are reference utilities owned by example apps rather than runtime exports. The round-trip expression printer (`printExpr`) lives in `@azx-pbc/axiom-compiler`, which client form apps do not bundle. Treat prefix strings from `inspect.ts` as debugging text rather than canonical Expr v1 source.

## 5. Minimal examples by level

Each example imports only its level and layers below it.

### Level 0: value types and wire validation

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

// Verify the stored digest pin with the runtime SHA-256 helper.
if (sha256HexOfBytes(utf8BytesOf(bytes)) !== storedSha256) throw new Error('artifact moved');
```

### Level 1: compiler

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

### Level 2: evaluation, verdicts, and access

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
// Pass user submission body and backend authority facts separately.
const decision = submissionVerdict(
  compiled,
  { values },
  { tier: 'client', recordDate },
  { context, lookup },
);
if (decision.outcome === 'SUBMIT') await api.save(decision.values);
```

### Level 3: headless React bindings

```tsx
import { FormProvider, useField, useFieldValue } from '@azx-pbc/axiom-react';
import type { FieldError } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

interface Props {
  readonly compiled: CompiledSchema;
  readonly record: Readonly<Record<string, WireValue>>;
  readonly access: readonly AccessEntry[];
}

/** Application-provided message formatter for field validation errors. */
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

### Level 4: rendered web form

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

`RenderedForm` renders controls and layout containers; wire your submit button to `useForm().handleSubmit(save)` inside `FormProvider`. Import `@azx-pbc/axiom-web/tokens.css` and `@azx-pbc/axiom-web/styles.css` in your CSS entry if you want the default theme.

### Level 5: rendered native form

Wrap your React Native screen in `HostCopyContext.Provider` (`hostCopy(locale)` from the aggregate `@azx-pbc/axiom-native/copy`, or `hostCopy()` from the matching per-locale copy door when the screen already knows its language), `HostActionsContext.Provider`, and `FormProvider` from `@azx-pbc/axiom-react`, then mount `<RenderedForm fields={compiled.fields} translate={translate} />` from `@azx-pbc/axiom-native`. Pure-JS consumers can import `toNativeProps` from `@azx-pbc/axiom-native/projection` without loading `react-native`. See `packages/native/README.md` and `examples/mobile-rn-expo` for complete setup.

### Level 6: headless authoring store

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

### Level 7: authoring UI surfaces

Mount controlled authoring surfaces inside your own editor shell:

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

Import `@azx-pbc/axiom-form-builder/styles.css` in your bundler if you want default authoring surface styles.

### Level 8: reference apps

Explore `examples/web`, `examples/studio`, `examples/mobile-rn-expo`, `examples/preview`, `examples/engine-node`, and `examples/mantine` as working integration blueprints.

## 6. Standalone lowest-level proof

`pnpm e2e:packed` (`tools/packed-e2e.ts`) proves that `@azx-pbc/axiom-runtime` works completely on its own, in a consumer whose only dependency is the runtime tarball:

1. Copies the committed `spec/corpus/business-process/signup` fixture beside the consumer and reads `artifact.json` and `vector.json` via `parseRestrictedJson`.
2. Validates the artifact with `readArtifact` and checks `schemaId` and `exprVersion`.
3. Rejects a modified `exprVersion: 2` artifact.
4. Validates inputs with `toEvaluationInput` and `toEvaluationEnv`, evaluates, and checks `report.reportHash` against the corpus pin.
5. Rejects a record naming an undeclared member (`authority`) at the wire boundary.
6. Asserts that `node_modules/@azx-pbc` holds `axiom-runtime` alone and that `@azx-pbc/axiom-compiler` does not resolve.

Run `pnpm e2e:packed` for that proof, `pnpm exec vitest run test/packaging` for `optional-peers.test.ts`, and `pnpm architecture:check` for the manifest half of the ladder.

## 7. Web primitive layer rationale (Radix vs. Base UI)

Although `npx shadcn init` switched its default template to Base UI in July 2026 ([changelog](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default)), Radix remains actively supported and `@azx-pbc/axiom-web` core (`.`) intentionally ships **neither** Radix nor Base UI:

1. **Zero primitive coupling in core:** `@azx-pbc/axiom-web` core uses native HTML controls plus `react-day-picker`, `date-fns`, `signature_pad`, and `tabbable`. Apps bring their own design system via `ControlComponents` or drop down to `@azx-pbc/axiom-react` (like `examples/mantine`).
2. **Optional preset path:** Any future enhanced primitive preset (such as a `./radix` subpath) stays opt-in behind a separate subpath export so core bundle size and peer requirements remain unaffected.
3. **API stability for library peers:** Choosing one stable primitive layer (Radix + `cmdk` + `react-number-format` + `react-day-picker`) avoids imposing breaking peer migrations (such as `asChild` -> `render` or nullable `Select` changes) on downstream library consumers.
4. **Locale authority stays in Axiom:** Libraries like `@react-aria/datepicker` are avoided for date formatting because Axiom's runtime and `date-fns` tables own deterministic locale formatting across Node, browsers, and Hermes.

Planned dependency set if an opt-in preset subpath is added later (all MIT):

| Package               | License | Role                                                                                         | Rationale                                 |
| --------------------- | ------- | -------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `radix-ui`            | MIT     | Dialog, Popover, DropdownMenu, Tabs, RadioGroup, Checkbox, Switch, Tooltip, ScrollArea, Slot | Unified package with stable API surface   |
| `cmdk`                | MIT     | Searchable combobox over async `optionSource` pages                                          | Proven focus management with Radix        |
| `react-number-format` | MIT     | Decimal and money entry with paste and caret handling                                        | Primitive-agnostic numeric input handling |
| `react-day-picker`    | MIT     | Calendar grid for `date` (`datetime` stays native)                                           | Already used in `@azx-pbc/axiom-web`      |
| `@floating-ui/react`  | MIT     | Transitive dependency of Radix (not added directly)                                          | N/A                                       |

## 8. Roadmap order

Shipped in this release: `@azx-pbc/axiom-web` (root, `./format`, `./copy`, `./copy/<locale>`, `./offline`, `./styles.css`, `./tokens.css`) and `@azx-pbc/axiom-native` (root, `./copy`, `./copy/<locale>`, `./projection`), documented in `docs/integration/host-a-form.md`.

Planned additive follow-ups:

1. **Runtime `./wire` export:** Add the narrow wire-validation subpath export on `@azx-pbc/axiom-runtime` and pin it in `test/runtime-entry-split.test.ts`.
2. **Shared copy/action types in `@azx-pbc/axiom-react`:** Export type-only `FormCopy`/`HostActions` contracts verified across both renderers.
3. **Opt-in `@azx-pbc/axiom-editor` package:** Turnkey tray/canvas/rail editor shell for apps that want a prebuilt studio (`spec/release/evidence.md`).
4. **Additional gates:** Add a `px`/`rem`/`ms` literal scan on `base.css` and a size budget entry if an opt-in primitive preset ships.

## 9. Related documentation

- [`boundaries.md`](./boundaries.md): Axiom vs. application responsibilities and import rules.
- [`assurance.md`](./assurance.md): Guarantees and public-surface test evidence.
- [`adoption-ladder.md`](./adoption-ladder.md): Five consumer adoption rungs and bundle budgets.
- [`extensibility.md`](./extensibility.md): Seam-by-seam extensibility matrix and proofs.
- [`comparisons.md`](./comparisons.md): Architectural comparison with established form and rule libraries.
- [`quality-plan.md`](./quality-plan.md): Quality dimensions, metrics, thresholds, and CI lanes.
- [`../integration/host-a-form.md`](../integration/host-a-form.md): Hosting guide including stylesheet setup.
- [`../authoring/publishing.md`](../authoring/publishing.md): Publish readiness verification and evidence contracts.
- Package READMEs: `packages/runtime/README.md`, `packages/compiler/README.md`, `packages/react/README.md`, `packages/web/README.md`, `packages/native/README.md`, `packages/builder/README.md`, `packages/form-builder/README.md`, `packages/axiom/README.md`.
