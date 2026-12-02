# The adoption ladder

Axiom provides one evaluation engine with five integration levels, from the umbrella package at the top to the standalone engine at the bottom:

> **No level requires a higher one.** A consumer at level _n_ imports only level _n_ and levels below it, installs only those packages, and ships only their code. Higher levels are opt-in conveniences.

The same compiled schema works at every level. Compile a document once into a `CompiledSchema` artifact (level 1), then pass that artifact to any runtime level: level 0 evaluates it directly, level 2 binds it to React, and level 3 renders it with default UI components. Moving up or down the ladder changes only the packages you import; the schema, artifact, record, and report stay identical.

| Level                     | Package                                        | What you import               | What you get                                                          | What you write                                   |
| ------------------------- | ---------------------------------------------- | ----------------------------- | --------------------------------------------------------------------- | ------------------------------------------------ |
| **L4** composition        | `@azx-pbc/axiom`                               | One umbrella import           | React bindings and runtime under one package name (no renderer)       | Your schema, provider, and controls              |
| **L3** default components | `@azx-pbc/axiom-web` / `@azx-pbc/axiom-native` | Reference renderer            | Every built-in control, layout containers, 9-locale copy, and theming | Provider setup, copy overrides, and host actions |
| **L2** headless React     | `@azx-pbc/axiom-react`                         | Hooks and render tree         | State store, rule evaluation, accessibility props, and layout tree    | All visual markup and styling                    |
| **L1** build-time         | `@azx-pbc/axiom-compiler`                      | `compile`                     | Schema-to-artifact compilation and diagnostics                        | Build pipeline or authoring tooling              |
| **L0** engine             | `@azx-pbc/axiom-runtime`                       | `evaluate`, wire types, ports | Evaluation verdict, canonical report, and submission projections      | Hosting, storage, and transport                  |

These consumer levels (`L0` to `L4`) map onto the dependency architecture in [`layers.md`](./layers.md):

- **L0** (`@azx-pbc/axiom-runtime`) covers `layers.md` levels 0 (wire validation) and 2 (evaluation, verdicts, and access).
- **L1** (`@azx-pbc/axiom-compiler`) corresponds to `layers.md` level 1.
- **L2** (`@azx-pbc/axiom-react`) corresponds to `layers.md` level 3.
- **L3** (`@azx-pbc/axiom-web` for web, `@azx-pbc/axiom-native` for React Native) spans `layers.md` levels 4 and 5.
- **L4** (`@azx-pbc/axiom`) re-exports the runtime and React bindings under one install.
- `@azx-pbc/axiom-builder` (`layers.md` level 6, headless authoring store) and `@azx-pbc/axiom-form-builder` (`layers.md` level 7, authoring UI components) sit beside this ladder because they author schemas for editors and build tools; form-rendering apps never install them.

## Dependency graph

Every package is independently installable using only packages below it in the graph. The only permitted dependency edges are:

```
runtime  ←  compiler  ←  builder
builder + compiler + runtime  ←  form-builder   (peer: react)
runtime  ←  react     ←  web
runtime  ←  react     ←  native
runtime + react (+ web once it joins)  ←  axiom
```

Each package in detail:

- **`@azx-pbc/axiom-runtime`:** Standalone evaluation floor with no workspace dependencies. Admits and evaluates compiled artifacts.
- **`@azx-pbc/axiom-compiler`:** Build-time compiler turning JSON/YAML schemas into artifacts. Depends only on `@azx-pbc/axiom-runtime`; has no React dependency.
- **`@azx-pbc/axiom-builder`:** Headless authoring store for editing, previewing, and diffing schemas. Depends on `@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-runtime`; has no React or UI dependency, so Node services and tests can drive it directly.
- **`@azx-pbc/axiom-react`:** Headless React 19 bindings. Depends only on `@azx-pbc/axiom-runtime` and peer `react@^19`.
- **`@azx-pbc/axiom-web`:** Default web renderer. Depends on `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, and `react`/`react-dom` peers. Does not depend on the compiler, native renderer, or authoring packages. (The earlier working name `@azx-pbc/axiom-ui` was never published.)
- **`@azx-pbc/axiom-native`:** Default React Native renderer (mobile L3). Depends on `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, and `react`/`react-native` (`>=0.78.0`, optional `expo >=53.0.0`) peers. Publishes `./copy` and `./projection` subpath exports with `sideEffects: false`, zero CSS, and no `react-dom`, web renderer, compiler, or authoring dependencies.
- **`@azx-pbc/axiom-form-builder`:** Authoring UI surfaces (rule editor and reference picker). Depends on `@azx-pbc/axiom-builder`, `@azx-pbc/axiom-compiler`, `@azx-pbc/axiom-runtime`, and peer `react`. Leaves the outer editor shell (tray, canvas, inspector rail) to your app's own design system.
- **`@azx-pbc/axiom`:** Convenience umbrella re-exporting `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`. Does not depend on `@azx-pbc/axiom-web`, the compiler, or authoring packages, so importing it never pulls build-time code into browser bundles.

`test/packaging/import-graph.test.ts` enforces this graph by parsing every production `.ts` and `.tsx` file under `packages/*/src` (including type-only imports) and checking all `package.json` manifests. It also verifies in isolated Node child processes that `@azx-pbc/axiom-builder` dispatches commands when `react` is unresolvable and `@azx-pbc/axiom-form-builder` imports cleanly when `@azx-pbc/axiom-web` is unresolvable. Test files are excluded so package tests can compile fixture schemas at test time.

## Bundle sizes and concepts per rung

The table below shows the minified ESM bundle emitted by Vite for each executable sample on this page, measured by `test/packaging/ladder.test.ts` and pinned in `test/packaging/ladder-baseline.json`. React is bundled inline in the sample measurement; apps that already bundle React pay only the incremental difference.

| Level | Bundle (minified ESM) | Concepts to learn                                                                           | Out of scope at this level                                                 |
| ----- | --------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| L0    | **370.3 KiB**         | Artifact admission, JSON wire values, evaluation input/env, report and verdict, lookup port | UI rendering, storage, networking, human formatting, draft state           |
| L1    | **683.7 KiB**         | Schema grammar, compile diagnostics, artifact publishing                                    | Runtime rule evaluation on devices, UI rendering, server submission checks |
| L2    | **686.4 KiB**         | `FormProvider`, field bindings, store subscriptions, layout tree, IDs, error display timing | Markup, CSS, labels, localized copy, submit chrome                         |
| L3    | **1,190.4 KiB**       | Control registry, CSS tokens, theming, slot overrides                                       | Rule authorship, compilation, persistence                                  |
| L4    | **686.3 KiB**         | Single `FormProvider` prop set and submit handler                                           | Custom layouts beyond defaults, persistence, transport, authorization      |

L4 measures 51 bytes smaller than L2 because `@azx-pbc/axiom` is a pure re-export module that Vite elides during bundling.

### Per-entry gzipped budgets

`pnpm size:check` (`.size-limit.ts`) measures each published entry point individually after esbuild bundling and gzip (`1 kB = 1000 B`, seeded with 3% headroom):

| Package entry point                                  | Measured (gzip)  | Limit (gzip)     | Contents                                                           |
| ---------------------------------------------------- | ---------------- | ---------------- | ------------------------------------------------------------------ |
| `@azx-pbc/axiom-runtime` (`.`)                       | 142.6 kB         | 146.9 kB         | Full runtime root (wire readers, evaluator, canonical hashing)     |
| `@azx-pbc/axiom-runtime/evaluate`                    | 112.4 kB         | 115.9 kB         | Narrow evaluator subpath export                                    |
| `@azx-pbc/axiom-runtime/lookup`                      | 28.2 kB          | 29.1 kB          | `MemoryLookupStore` and lookup helpers                             |
| `@azx-pbc/axiom-runtime/cache`                       | 23.6 kB          | 24.3 kB          | Offline admission and store helpers                                |
| `@azx-pbc/axiom-runtime/messages`                    | 19.1 kB          | 19.7 kB          | ICU MF1 formatter and vendored CLDR plural rules                   |
| `@azx-pbc/axiom-runtime/messages/categories`         | 2.2 kB           | 2.3 kB           | CLDR plural category lookup only                                   |
| `@azx-pbc/axiom-runtime/docs`                        | 45.3 kB          | 46.7 kB          | Built-in operator reference metadata                               |
| `@azx-pbc/axiom-compiler` (`.`)                      | 304.0 kB         | 313.2 kB         | Build-time and authoring studio compiler                           |
| `@azx-pbc/axiom-react` (`.`)                         | 165.9 kB         | 170.9 kB         | Headless React 19 bindings                                         |
| `@azx-pbc/axiom-web` (`.`)                           | 177.5 kB         | 182.8 kB         | Reference web renderer (built-in controls, 9-locale copy, pickers) |
| `@azx-pbc/axiom-web/format`                          | 17.9 kB          | 18.5 kB          | Standalone 9-locale formatting tables (no `Intl`)                  |
| `@azx-pbc/axiom-web/styles.css` + `./tokens.css`     | 10.5 kB + 2.6 kB | 10.9 kB + 2.7 kB | Opt-in CSS component sheet and `--ax-*` token sheet                |
| `@azx-pbc/axiom-native` (`.`)                        | 84.5 kB          | 87.1 kB          | Reference React Native renderer (`react-native` externalized)      |
| `@azx-pbc/axiom-native/copy`                         | 36.1 kB          | 37.2 kB          | 9-locale native `HostCopy` catalog (no RN import)                  |
| `@azx-pbc/axiom-native/projection`                   | 0.9 kB           | 1.0 kB           | Accessibility projection and breakpoint helpers (no RN import)     |
| `@azx-pbc/axiom-builder` (`.`)                       | 329.7 kB         | 339.7 kB         | Headless authoring store (host-side only)                          |
| `@azx-pbc/axiom-form-builder` (`.` + `./styles.css`) | 91.5 kB + 5.3 kB | 94.3 kB + 5.5 kB | Controlled authoring surfaces and opt-in stylesheet                |
| `@azx-pbc/axiom` (`.`)                               | 182.0 kB         | 187.5 kB         | Runtime and React bindings umbrella                                |

Architectural properties by level:

- **L0** reads no clock and makes no network calls. Evaluation depends solely on the artifact, record, context, access overlay, and environment you supply, keeping `reportHash` identical across platforms.
- **L1** runs at build time or on your authoring server to parse expressions, validate schemas, and emit artifacts. Keep it out of client bundles.
- **L2** ships no UI copy, CSS, or icons. Your app supplies markup and localization.
- **L3** provides reference components and opt-in stylesheets while keeping rule evaluation strictly in the runtime.
- **L4** re-exports lower runtime levels without pulling in the compiler or authoring packages.

## L0: the engine

**Best for:** Backends, workflow workers, CLIs, offline devices, and agents that evaluate records and handle their own I/O.

**What you import:** The root `@azx-pbc/axiom-runtime` entry point includes the evaluator, canonical serializer, restricted-JSON reader, and lookup utilities. Import `@azx-pbc/axiom-runtime/evaluate` when you already have an admitted artifact and want the smallest client bundle.

**Out of scope:** Rendering, fetching, storage, retries, human formatting, and clocks. Pass `recordDate` for dates and implement `LookupPort` for dataset lookups.

```ts ladder-l0
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import { toEvaluationEnv, toEvaluationInput } from '@azx-pbc/axiom-runtime';
import { evaluate } from '@azx-pbc/axiom-runtime/evaluate';

export const decide = (artifact: CompiledSchema, values: WireRecord) =>
  evaluate(artifact, toEvaluationInput({ values }), toEvaluationEnv({ recordDate: '2026-11-24' }));
```

## L1: build-time compilation

**Best for:** Build scripts, CI pipelines, and server-side authoring endpoints that compile schemas into deployable artifacts.

**What you import:** `@azx-pbc/axiom-compiler` includes the JSON/YAML reader, metaschema validator, Expr parser, and diagnostic catalog. Browser-based schema studios can bundle it intentionally, while form-rendering apps should ship only compiled artifacts.

**Out of scope:** Runtime evaluation, UI rendering, artifact storage, and user authorization.

```ts ladder-l1
import { compile } from '@azx-pbc/axiom-compiler';

export function build(source: string) {
  const result = compile(source);
  if (!result.ok)
    throw new Error(result.diagnostics.map((d) => `${d.code} at ${d.path}`).join('\n'));
  return result.schema;
}
```

Persist the returned `CompiledSchema` artifact and its canonical digest so devices load it directly without recompiling.

## L2: headless React

**Best for:** Apps with an existing design system, custom copy, or bespoke layout shells (see `examples/mantine`).

**What you import:** `FormProvider`, binding hooks (`useField`, `useFieldValue`), layout tree helpers (`renderLayout`, `useLayout`), accessibility IDs, error display state, and submission handlers. Requires peer `react@^19` and `@azx-pbc/axiom-runtime`.

**Out of scope:** Visual styling, English labels, CSS, and draft persistence. Wire `field.setValue` and `field.a11y` to your own input components.

```tsx ladder-l2
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
const Note = () => {
  const note = useField('f_note');
  return (
    <input
      id={note.a11y.controlId}
      value={note.text}
      readOnly={!note.mayWrite}
      onChange={(event) => note.setValue(event.currentTarget.value)}
    />
  );
};
export const Page = ({ compiled, record }: { compiled: CompiledSchema; record: WireRecord }) => (
  <FormProvider compiled={compiled} initialValues={record}>
    <Note />
  </FormProvider>
);
```

## L3: default components

**Best for:** Apps that want Axiom's built-in controls, CSS tokens, and theming while controlling page composition and surrounding chrome.

**What you import:** On web, `@azx-pbc/axiom-web` with opt-in `./tokens.css`, `./styles.css`, and `./format` subpath exports, every built-in control, `--ax-*` tokens, 9-locale copy, and host-action hooks. On React Native, `@azx-pbc/axiom-native` provides the mobile counterpart with `./copy`, `./projection`, responsive breakpoints, and a JS `NativeTheme` object.

**Out of scope:** Compilation, server evaluation, persistence, and routing. Renders the form body while your app owns navigation and submit actions.

Tokens (`./tokens.css`) and component styles (`./styles.css`) are separate opt-in imports so apps with existing stylesheets can target `.ax-*` classes directly. Override individual controls with `ControlComponents` or containers with `LayoutComponents`.

```tsx ladder-l3
import { FormProvider } from '@azx-pbc/axiom-react';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';

export const Page = ({
  compiled,
  record,
}: {
  readonly compiled: CompiledSchema;
  readonly record: WireRecord;
}) => {
  const copy = formCopy('en');
  return (
    <HostActionsContext.Provider value={{}}>
      <FormCopyContext.Provider value={copy}>
        <FormProvider compiled={compiled} initialValues={record} valueDisplay={copy.display}>
          <RenderedForm fields={compiled.fields} translate={(key) => key} />
        </FormProvider>
      </FormCopyContext.Provider>
    </HostActionsContext.Provider>
  );
};
```

Pass `<RenderedForm components={{ ... }} />` to replace individual controls while keeping labels, hints, and error presentation intact.

## L4: the composition package

**Best for:** Apps that want React bindings and runtime types from a single package import.

**What you import:** `@azx-pbc/axiom` re-exports `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime` with no additional behavior. Install `@azx-pbc/axiom-web` (or `@azx-pbc/axiom-native`) alongside it if you also want default UI components.

**Out of scope:** Persistence, networking, authorization, and server-side validation. Treat client evaluation reports as proposals and re-evaluate authoritatively on your backend.

```tsx ladder-l4
import type { ComponentProps } from 'react';
import { FormProvider, useField } from '@azx-pbc/axiom';
const Note = () => {
  const note = useField('f_note');
  return (
    <input
      id={note.a11y.controlId}
      value={note.text}
      readOnly={!note.mayWrite}
      onChange={(event) => note.setValue(event.currentTarget.value)}
    />
  );
};
export const Page = (props: ComponentProps<typeof FormProvider>) => (
  <FormProvider {...props}>
    <Note />
  </FormProvider>
);
```

Because `@azx-pbc/axiom` re-exports only `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`, mount `RenderedForm` from `@azx-pbc/axiom-web` inside `FormProvider` when you want the default web renderer.

## Stripping down

Because `CompiledSchema` is the shared interchange format across every level, dropping to a lower rung requires only removing packages:

| Transition | Keep                                           | Remove                                              | Schema changes                   |
| ---------- | ---------------------------------------------- | --------------------------------------------------- | -------------------------------- |
| L4 -> L3   | `compiled`, `initialValues`, submit handler    | `@azx-pbc/axiom`                                    | None                             |
| L4 -> L2   | `CompiledSchema`, `WireRecord`, submit handler | `@azx-pbc/axiom`, `@azx-pbc/axiom-web`, stylesheets | None (your app renders controls) |
| L2 -> L0   | Compiled artifact and record                   | React, `FormProvider`, hooks                        | None (your app calls `evaluate`) |
| L1 -> L0   | Stored artifact                                | `@azx-pbc/axiom-compiler`                           | None (compile offline or in CI)  |

Working examples across rungs:

- `examples/mantine` runs at L2 over the same compiled artifacts rendered by `examples/web` at L3.
- `examples/engine-node` runs at L0/L1, compiling and evaluating schemas without React.

No schema export or migration step is needed when moving between levels.

## Moving up

Adopting higher levels is strictly additive:

1. Keep your existing `CompiledSchema` and `WireRecord`.
2. Install the higher-level package and its peer dependency (`react` for L2/L4).
3. Replace custom control rendering incrementally. Because L2 and L4 share `FormProvider`, both can coexist on the same page during migration.
4. Remove lower-level code once unused. Bundle size checks catch stray imports automatically.

You can also mix levels: adopt L3 or L4 for standard fields and drop down to L2 hooks for custom inputs without modifying the schema.

## Automated verification

`test/packaging/ladder.test.ts` enforces every claim on this page:

1. Extracts the `ladder-l0` through `ladder-l4` code fences directly from this file and builds each with Vite against the built `dist` exports.
2. Inspects emitted bundles and source maps to confirm required modules are present and forbidden higher-level, build-time, or design-system modules are absent.
3. Checks minified bundle sizes against `test/packaging/ladder-baseline.json`, failing if any level grows by more than **10%**.
4. Logs the measured size for each level during test runs.
5. Verifies L3 bundles the reference renderer without the compiler, and confirms L4 contains only runtime and React bindings.

Manifest edges are separately checked by `test/packaging/layers.test.ts`, and `test/packaging/lowest-level.test.ts` verifies that importing only `@azx-pbc/axiom-runtime` reproduces the pinned corpus `reportHash` values.

Run the packaging checks with:

```sh
pnpm typecheck
pnpm exec vitest run test/packaging
pnpm exec oxlint
```
