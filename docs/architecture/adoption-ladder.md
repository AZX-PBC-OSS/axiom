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
- **`@azx-pbc/axiom-native`:** Default React Native renderer (mobile L3). Depends on `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, and `react`/`react-native` (`>=0.78.0`, optional `expo >=53.0.0`) peers. Publishes `./copy`, `./copy/<locale>`, and `./projection` subpath exports with `sideEffects: false`, zero CSS, and no `react-dom`, web renderer, compiler, or authoring dependencies.
- **`@azx-pbc/axiom-form-builder`:** Authoring UI surfaces (rule editor and reference picker). Depends on `@azx-pbc/axiom-builder`, `@azx-pbc/axiom-compiler`, `@azx-pbc/axiom-runtime`, and peer `react`. Leaves the outer editor shell (tray, canvas, inspector rail) to your app's own design system.
- **`@azx-pbc/axiom`:** Convenience umbrella re-exporting `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`. Does not depend on `@azx-pbc/axiom-web`, the compiler, or authoring packages, so importing it never pulls build-time code into browser bundles.

`tools/layer-policy.json` states this graph once. `oxlint.config.ts` derives one `no-restricted-imports` rule per workspace from it, so a production `.ts`/`.tsx` source that imports a sibling beside or above its rung (including a type-only import) fails `pnpm lint`, and `tools/check-layer-manifests.ts` holds every `package.json` manifest to the same list so a declared-but-never-imported edge cannot reach a consumer. Package and client-example test files are excluded so their suites can compile fixture schemas and exercise internal modules at test time; Studio tests retain the application's public-entry boundary. `test/packaging/optional-peers.test.ts` adds the two facts a static graph cannot prove, in isolated Node child processes: `@azx-pbc/axiom-builder` dispatches commands when `react` is unresolvable, and `@azx-pbc/axiom-form-builder` imports cleanly when `@azx-pbc/axiom-web` is unresolvable.

## Bundle sizes and concepts per rung

The table below summarizes the adoption ladder levels verified by `tools/check-ladder-bundles.ts` (`pnpm arch:ladder`) against Vite builds of each executable sample on this page.

| Level | Concepts to learn                                                                           | Out of scope at this level                                                 |
| ----- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| L0    | Artifact admission, JSON wire values, evaluation input/env, report and verdict, lookup port | UI rendering, storage, networking, human formatting, draft state           |
| L1    | Schema grammar, compile diagnostics, artifact publishing                                    | Runtime rule evaluation on devices, UI rendering, server submission checks |
| L2    | `FormProvider`, field bindings, store subscriptions, layout tree, IDs, error display timing | Markup, CSS, labels, localized copy, submit chrome                         |
| L3    | Control registry, CSS tokens, theming, slot overrides                                       | Rule authorship, compilation, persistence                                  |
| L4    | Single `FormProvider` prop set and submit handler                                           | Custom layouts beyond defaults, persistence, transport, authorization      |

### Per-entry gzipped budgets

`pnpm size:check` enforces upper-bound gzipped ceilings for every published entry point (configured in `.size-limit.ts`, `1 kB = 1000 B`), and `test/packaging/size-budget.test.ts` verifies bidirectional parity between published package exports and `.size-limit.ts`. Run `pnpm size:check` locally to inspect current gzipped sizes per entry point.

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

**What you import:** On web, `@azx-pbc/axiom-web` with opt-in `./tokens.css`, `./styles.css`, `./format`, `./copy`, and `./copy/<locale>` subpath exports, every built-in control, `--ax-*` tokens, 9-locale copy, and host-action hooks. On React Native, `@azx-pbc/axiom-native` provides the mobile counterpart with `./copy`, `./copy/<locale>`, `./projection`, responsive breakpoints, and a JS `NativeTheme` object.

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

`pnpm arch:ladder` (`tools/check-ladder-bundles.ts`) enforces every claim on this page:

1. Reads the `ladder-l0` through `ladder-l4` samples by their stable ids from `spec/corpus/integration/snippets.json`, which `tools/extract-doc-snippets.ts` generates from the fences on this page, and builds each with Vite against the built `dist` exports.
2. Reads Rollup's `chunk.modules` assembly record to confirm the required packages are present and every higher-level, build-time, or design-system package is absent, and reads the emitted bytes for `--ax-`/`--ui-` token text on the rungs that ship no reference renderer.
3. Requires the composition rung's graph to reach the headless pair, so the umbrella's re-exports are real, and forbids the renderer, compiler, and authoring packages.

Manifest edges are separately checked by `tools/check-layer-manifests.ts`, and `pnpm e2e:packed` installs the runtime tarball alone and verifies the pinned corpus `reportHash` values.

Run the packaging checks with:

```sh
pnpm typecheck
pnpm arch:ladder
pnpm exec vitest run test/packaging
pnpm exec oxlint
```
