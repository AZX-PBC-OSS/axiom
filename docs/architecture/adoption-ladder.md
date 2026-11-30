# The adoption ladder

Axiom is one engine with five ways to stand on it. The rungs run from **the composition package at
the top** to **the engine at the bottom**, and the rule that makes the ladder a product rather than
a package list is:

> **No level requires a higher one.** A consumer at level _n_ imports only level _n_ and the levels
> below it, installs only those packages, and ships only their code. A higher level is a
> convenience, never a prerequisite.

The same schema works at every level. A document is compiled once into an artifact (level 1), and
that `CompiledSchema` is the value every runtime rung reads: level 0 evaluates it, level 2 binds it
to React, level 3 composes level 2 with the default UI. Stripping down or growing up changes the
package you import, not the document, the artifact, the record, or the report.

| Level                     | Package                                        | What you import               | What you get                                                 | What you must write                       |
| ------------------------- | ---------------------------------------------- | ----------------------------- | ------------------------------------------------------------ | ----------------------------------------- |
| **L4** composition        | `@azx-pbc/axiom`                               | one import                    | the bindings and the runtime under one name; no renderer yet | your schema, a provider and a control     |
| **L3** default components | `@azx-pbc/axiom-web` / `@azx-pbc/axiom-native` | the reference renderer        | every control, layout containers, copy and theme contracts   | a provider, the copy and the host actions |
| **L2** headless React     | `@azx-pbc/axiom-react`                         | hooks + render tree           | state, rules, evaluation, render tree                        | every pixel                               |
| **L1** build-time         | `@azx-pbc/axiom-compiler`                      | `compile`                     | schema → artifact, diagnostics                               | authoring tooling                         |
| **L0** engine             | `@azx-pbc/axiom-runtime`                       | `evaluate`, wire types, ports | decision, report, projections                                | hosting, storage, transport               |

The level numbers are a **consumer** ladder (`L0`–`L4`), not the dependency levels in
[`layers.md`](./layers.md):

- **L0** (`@azx-pbc/axiom-runtime`) spans `layers.md` levels 0 (wire/value validation) and 2
  (evaluation, verdicts, and access).
- **L1** (`@azx-pbc/axiom-compiler`) is `layers.md` level 1.
- **L2** (`@azx-pbc/axiom-react`) is `layers.md` level 3.
- **L3** (`@azx-pbc/axiom-web` for web, `@azx-pbc/axiom-native` for React Native) spans `layers.md`
  levels 4 and 5.
- **L4** (`@azx-pbc/axiom`) composes the runtime and React bindings under one install.
- `@azx-pbc/axiom-builder` (`layers.md` level 6, headless authoring store) and
  `@azx-pbc/axiom-form-builder` (`layers.md` level 7, authoring UI surfaces) sit beside this ladder
  because they author documents rather than consume artifacts, and a host that only renders a form
  never installs them.

## The rung graph

Every package on the ladder must be independently usable: installable and importable with only the
packages below it, importing nothing beside or above it. The only allowed directions are these
arrows.

```
runtime  ←  compiler  ←  builder
builder + compiler + runtime  ←  form-builder   (peer: react)
runtime  ←  react     ←  web
runtime  ←  react     ←  native
runtime + react (+ web once it joins)  ←  axiom
```

One line per package, in the words a host needs:

- **`@azx-pbc/axiom-runtime`** — usable alone for admitting and evaluating one artifact; needs
  nothing. It is the floor.
- **`@azx-pbc/axiom-compiler`** — usable alone for turning a document into an artifact; needs the
  runtime for the wire types and the artifact shape. It never needs React.
- **`@azx-pbc/axiom-builder`** — usable alone for authoring a document headlessly; needs the
  compiler to preview and publish and the runtime for wire types. It needs no React, no hooks, no UI
  and no authoring UI, so a Node service or a test can drive it.
- **`@azx-pbc/axiom-react`** — usable alone for a headless form; needs the runtime, and React 19 from
  the host. It never needs the compiler, the authoring store, either renderer or the authoring UI.
- **`@azx-pbc/axiom-web`** — usable alone for default web components; needs the runtime, the
  bindings, and `react`/`react-dom` peers. It never needs the compiler, `@azx-pbc/axiom-native`, the
  authoring store or the authoring UI. The working name `@azx-pbc/axiom-ui` never published; the
  release ships `axiom-web`, and every gate reads that manifest.
- **`@azx-pbc/axiom-native`** — usable alone for default React Native components (the mobile L3
  counterpart); needs the runtime, the bindings, and `react`/`react-native` (`>=0.78.0`, optional
  `expo >=53.0.0`) peers. It ships `./copy` and `./projection` subpath doors with `sideEffects: false`,
  no CSS, and never needs `react-dom`, `@azx-pbc/axiom-web`, the compiler, or either authoring
  package.
- **`@azx-pbc/axiom-form-builder`** — usable alone for authoring surfaces; depends only on
  `@azx-pbc/axiom-builder`, `@azx-pbc/axiom-compiler`, `@azx-pbc/axiom-runtime`, and `react` (peer)
  — not `@azx-pbc/axiom-react` and not `@azx-pbc/axiom-web`. It ships the rule editor and the
  reference picker, not the editor shell: the tray, the canvas and the rail are the host's own
  components over the builder's store, so a host brings its kit and the package takes none.
- **`@azx-pbc/axiom`** — usable alone for the bindings and the runtime under one import; needs
  those two and nothing else. It does not depend on `@azx-pbc/axiom-web` in this release, so a host
  that wants the default components installs the web (or native) package beside it. It never needs
  the compiler or either authoring package, so importing it cannot pull build-time code into a
  browser bundle.

`test/packaging/import-graph.test.ts` is the executable form of that table. It parses **every
production `.ts`/`.tsx` under `packages/<rung>/src`** and refuses any sibling import whose target is
not below the importer, type-only imports included (a type import still couples the declaration
files). It holds the manifests to the same graph, so an edge cannot hide by being declared and never
imported. Then it runs two child Node processes: the authoring store dispatches a command with
`react` made unresolvable, and the authoring UI imports with the default-components package
(`@azx-pbc/axiom-web`, or the `axiom-ui` working name if it ever ships) made unresolvable.
Test-only files are excluded from the source audit, exactly as `layers.test.ts` excludes
`devDependencies`: a package's own suite may import the compiler to prove what it emits, and that
edge never ships.

The reference web renderer is `@azx-pbc/axiom-web` (`packages/web`). It is the L3 package and the
audit holds it to the renderer rule: it may import the runtime and the bindings, and nothing above
them. `@azx-pbc/axiom-ui` is not in this workspace; the L3 rung is the renderer that ships.

## What each rung costs

The byte figures below are the minified ESM bundle a Vite production build emits for the
compile-checked sample on this page, measured by `test/packaging/ladder.test.ts` and pinned in
`test/packaging/ladder-baseline.json`. They are the whole level, including its dependencies, with
React externalised by nothing (a real host bundle carries React too, once).

| Level | Bundle (minified ESM) | Concepts you must hold                                                                                    | What it will not do for you                                                    |
| ----- | --------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| L0    | **370.3 KiB**         | artifact admission, restricted wire values, evaluation input/environment, report and verdict, lookup port | render, store, fetch, format a value for a person, keep a draft                |
| L1    | **683.7 KiB**         | the document grammar, diagnostics, artifact publication                                                   | run a rule on a device, render, validate a submission at the server            |
| L2    | **686.4 KiB**         | provider, binding, store, subscriptions, render tree, ids, error visibility                               | pixels, CSS, labels, locale copy, a submit bar                                 |
| L3    | **1,190.4 KiB**       | controls, tokens, theming, the slot map                                                                   | decide your rules, compile, persist                                            |
| L4    | **686.3 KiB**         | one provider prop set and a submit handler                                                                | host-specific layout beyond the default, persistence, transport, authorisation |

The L2 and L4 figures include React 19 once, because the sample bundle carries its peer; a host
already shipping React pays the difference, not the total. L4 is 51 bytes _smaller_ than L2 in this
measurement because `@azx-pbc/axiom` is a re-export module with no statements of its own: the
entry is elided and the two packages below it are the bytes. That is the intended shape of a
composition package, and the size gate makes it visible.

### Per-door gzipped wire budgets

Minified ESM shows the whole assembled sample including peers. For real web and mobile wire cost,
`pnpm size:check` (`.size-limit.ts`) gates every published door individually after esbuild bundling
and gzip (`1 kB = 1000 B`, measured seed + 3% headroom):

| Package door                                         | Measured (gzip)  | Limit (gzip)     | Notes                                                            |
| ---------------------------------------------------- | ---------------- | ---------------- | ---------------------------------------------------------------- |
| `@azx-pbc/axiom-runtime` (`.`)                       | 142.6 kB         | 146.9 kB         | Full runtime root (wire readers + evaluator + canonical hashing) |
| `@azx-pbc/axiom-runtime/evaluate`                    | 112.5 kB         | 115.9 kB         | Narrow evaluator door                                            |
| `@azx-pbc/axiom-runtime/lookup`                      | 28.2 kB          | 29.1 kB          | `MemoryLookupStore` and lookup helpers                           |
| `@azx-pbc/axiom-runtime/cache`                       | 23.6 kB          | 24.3 kB          | Offline admission and store helpers                              |
| `@azx-pbc/axiom-runtime/messages`                    | 19.1 kB          | 19.7 kB          | ICU MF1 formatter + vendored CLDR plural rules                   |
| `@azx-pbc/axiom-runtime/messages/categories`         | 2.2 kB           | 2.3 kB           | CLDR plural category lookup only                                 |
| `@azx-pbc/axiom-runtime/docs`                        | 46.1 kB          | 47.5 kB          | Built-in operator reference metadata                             |
| `@azx-pbc/axiom-compiler` (`.`)                      | 304.0 kB         | 313.2 kB         | Build-time / studio compiler                                     |
| `@azx-pbc/axiom-react` (`.`)                         | 165.5 kB         | 170.5 kB         | Headless React 19 bindings                                       |
| `@azx-pbc/axiom-web` (`.`)                           | 171.7 kB         | 176.9 kB         | Reference web renderer (31 controls + 9-locale copy + pickers)   |
| `@azx-pbc/axiom-web/format`                          | 17.9 kB          | 18.5 kB          | Standalone 9-locale formatting tables (no `Intl`)                |
| `@azx-pbc/axiom-web/styles.css` + `./tokens.css`     | 9.9 kB + 2.5 kB  | 10.3 kB + 2.6 kB | Opt-in CSS component sheet and `--ax-*` token sheet              |
| `@azx-pbc/axiom-native` (`.`)                        | 81.9 kB          | 84.4 kB          | Reference React Native renderer (`react-native` externalised)    |
| `@azx-pbc/axiom-native/copy`                         | 35.3 kB          | 36.4 kB          | 9-locale native `HostCopy` catalogue (no RN import)              |
| `@azx-pbc/axiom-native/projection`                   | 0.8 kB           | 0.8 kB           | Accessibility projection helpers (no RN import)                  |
| `@azx-pbc/axiom-builder` (`.`)                       | 329.7 kB         | 339.7 kB         | Headless authoring store (host-side only)                        |
| `@azx-pbc/axiom-form-builder` (`.` + `./styles.css`) | 91.6 kB + 5.1 kB | 94.4 kB + 5.3 kB | Controlled authoring surfaces + opt-in stylesheet                |
| `@azx-pbc/axiom` (`.`)                               | 181.6 kB         | 187.1 kB         | Runtime + React bindings umbrella                                |

The non-byte costs are deliberate too:

- **L0** has no clock and no network. A report depends only on the artifact, record, context,
  access overlay and environment you pass, which is what makes two hosts agree on `reportHash`.
- **L1** is build-time. It parses the expression language, validates the closed metaschema and
  emits the artifact; it belongs in your build or your server, not in a device bundle.
- **L2** is headless on purpose. It ships no English, no CSS and no icon set: the host supplies the
  copy catalogue and the markup.
- **L3** is a React package with two stylesheet doors, so it may carry design-system primitives
  and token text; it still owns no rules.
- **L4** composes the levels below it. It must never import the compiler or the authoring packages.

## L0 — the engine

**For.** A server, a workflow service, a CLI, an offline device, an agent: anything that decides or
checks one record and does its own I/O.

**Costs.** The runtime root reaches the evaluator, the canonical serializer, the restricted-JSON
reader and the lookup table machinery. The narrow `@azx-pbc/axiom-runtime/evaluate` door drops the
wire readers and the canonical hash; the root is the first door that can admit a stored artifact
and evaluate it.

**What it will not do.** Render, fetch, store, retry, format a value for a human, read a clock. An
absent clock is `recordDate`; an absent store is a `LookupPort` you implement.

```ts ladder-l0
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import { toEvaluationEnv, toEvaluationInput } from '@azx-pbc/axiom-runtime';
import { evaluate } from '@azx-pbc/axiom-runtime/evaluate';

export const decide = (artifact: CompiledSchema, values: WireRecord) =>
  evaluate(artifact, toEvaluationInput({ values }), toEvaluationEnv({ recordDate: '2026-11-24' }));
```

## L1 — build-time compilation

**For.** Emitting the artifact your host ships and stores: a build script, a CI job, a server-side
authoring endpoint.

**Costs.** The compiler brings the document grammar, the closed metaschema walk, the Expr parser and
the diagnostics catalogue. In a browser it is a legitimate one-off (an authoring studio compiles a
draft), but a device that only renders a form must never bundle it.

**What it will not do.** Evaluate a rule at run time, render, persist the artifact, or decide
whether a principal may submit.

```ts ladder-l1
import { compile } from '@azx-pbc/axiom-compiler';

export function build(source: string) {
  const result = compile(source);
  if (!result.ok)
    throw new Error(result.diagnostics.map((d) => `${d.code} at ${d.path}`).join('\n'));
  return result.schema;
}
```

The artifact `build` returns is the `CompiledSchema` L0 evaluates and L2/L4 provide to
`FormProvider`. Persist the artifact bytes and their canonical digest; do not re-compile on the
device.

## L2 — headless React

**For.** A host with its own design system, its own copy, or its own layout shell. This is the
rung `examples/mantine` takes: the provider and the hooks, no Axiom markup.

**Costs.** Provider state, the binding projection (`useField`, `useFieldValue`), the render tree
(`renderLayout`, `useLayout`), element ids, error visibility and submission plumbing. The package
peers on `react@^19` and depends only on the runtime.

**What it will not do.** Decide what a control looks like, supply English labels, ship a stylesheet,
or persist a draft. You bind `field.setValue` and `field.a11y` to your inputs.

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

## L3 — default components

**For.** A host that wants Axiom's controls, tokens and theming but composes its own page: a
button here, a field there, a custom section around them.

**Costs.** On web, `@azx-pbc/axiom-web` and its two stylesheet doors (plus `./format` for
standalone formatting); the table of control hints, the token set (`--ax-*`), the nine-locale copy
catalogue and the host-action contract. On React Native, `@azx-pbc/axiom-native` (with `./copy` and
`./projection` subpath doors and a JS `NativeTheme` object instead of CSS) is the mobile counterpart
at the same rung. Both renderers peer on React and depend on the bindings and the runtime, so an L3
consumer already holds the L2 concepts.

**What it will not do.** Compile, evaluate on the server, persist, or take over your routing. It
supplies the form body and its controls, not a submit bar or an application shell.

The reference host's theme is two separate imports — the token contract and the component sheet —
so a host with its own design system keeps the `.ax-*` hooks and imports neither. The two seams a
host replaces are `ControlComponents` (one control, keyed by every `Control`) and
`LayoutComponents` (one container, from a section to a records list).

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

A host that wants its own affordance for one control supplies it through
`<RenderedForm components={{...}} />`; the slot receives the binding, the value, the error, the
options and the constraints, and the adapter keeps the label, the hint and the failure beside it.

## L4 — the composition package

**For.** A host that wants the bindings and the runtime under one package name, with no second
install for the value contract. It is the composition rung, not a renderer.

**Costs.** One provider-shaped prop set and a submit handler, plus every control you paint. The
package owns no behaviour: it re-exports `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`. A host
that wants the default UI installs `@azx-pbc/axiom-web` as well (L3), or strips down to it.

**What it will not do.** Persist, transport, authorise, or replace your server-side validation. A
client report is a proposal; the server re-derives what it acts on.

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

`@azx-pbc/axiom` owns no behaviour: it re-exports `@azx-pbc/axiom-react` and
`@azx-pbc/axiom-runtime` and nothing else. That is why the sample is still a headless one. The web
package has shipped, but this composition does not re-export it: a host that wants the renderer
mounts `RenderedForm` from `@azx-pbc/axiom-web` beside the provider, and the import stays
`@azx-pbc/axiom` for the bindings and the runtime.

## Strip down

The artifact is the interchange, so stripping down is deleting a dependency:

| From → to | Keep                                                           | Delete                                                     | What changes in the document         |
| --------- | -------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------ |
| L4 → L3   | `compiled`, `initialValues`, the submit handler                | `@azx-pbc/axiom`                                           | none                                 |
| L4 → L2   | the same `CompiledSchema` and `WireRecord`; the submit handler | `@azx-pbc/axiom`, the web package and its stylesheet doors | none — the host now paints controls  |
| L2 → L0   | the artifact and the record                                    | React, the provider, every hook                            | none — the host now calls `evaluate` |
| L1 → L0   | the stored artifact                                            | the compiler                                               | none — compilation already happened  |

Two examples of the same document at two rungs:

- `examples/mantine` is L2 over the same artifacts `examples/web` renders at a higher rung.
- `examples/engine-node` is L0/L1: it compiles a corpus and evaluates it with no React.

There is no "export to a lower level" step, no second schema, and no re-authoring. If a strip-down
needs a document edit, the level above was holding a fact the artifact does not own, and that is a
bug in the level, not in the ladder.

## Grow up

Growing up is additive:

1. Keep the artifact and the `WireRecord` you already pass.
2. Add the higher package and its peer (`react` for L2/L4).
3. Replace the code that painted a control with the higher level's component, one binding at a
   time. L2 and L4 both read `FormProvider`'s `compiled`/`initialValues`, so a page can mount both
   during the migration.
4. Delete the lower-level code once nothing imports it. A bundle gate catches a leftover import
   before it ships.

The reverse is also true: a host that adopted L4 and later needs a custom date picker moves to L2
without changing the artifact, and can re-adopt L4 for the fields it does not customise.

## The proof

`test/packaging/ladder.test.ts` is the executable statement of this page. It:

1. extracts the `ladder-l0`, `ladder-l1`, `ladder-l2`, `ladder-l3` and `ladder-l4` fences above and builds each
   one into a temporary consumer with Vite, so every sample is compiled against the built `dist`
   rather than remembered;
2. reads each emitted bundle and its source map as the assembly record, and asserts the level's
   **required** modules are present and every higher level (and every build-time or design-system
   package it must not ship) is absent;
3. records each bundle's minified JavaScript byte count in `test/packaging/ladder-baseline.json`
   and fails when a level grows by more than **10%**, so a leak cannot arrive disguised as a
   feature;
4. prints the measured size of every level in the test output; and
5. asserts L3 ships the reference renderer and the levels below it, and still reports the L4
   batteries claim as a named pending case while `@azx-pbc/axiom` is the runtime plus bindings.

The manifest half is already enforced by `test/packaging/layers.test.ts`: `@azx-pbc/axiom-runtime`
declares no workspace dependency, `@azx-pbc/axiom-react` and `@azx-pbc/axiom-compiler` declare only
the runtime, and `@azx-pbc/axiom` declares only the bindings and the runtime. A dependency on a
higher rung is a red test in both directions: the manifest rule refuses the install edge, and this
gate refuses the bundle.

The narrowest consumer is proved separately by `test/packaging/lowest-level.test.ts`, which imports
only `@azx-pbc/axiom-runtime` and evaluates the committed corpus to its pinned `reportHash`.

Run the whole ladder claim with:

```sh
pnpm typecheck
pnpm exec vitest run test/packaging
pnpm exec oxlint
```

If a level cannot be built, the gate says which level and why; it does not weaken the assertion to
make the run green.
