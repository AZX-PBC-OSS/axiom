# `@azx-pbc/axiom`

The headless React bindings and the runtime value contract under one import, so a host writes a
schema and a submit handler.

```sh
pnpm add @azx-pbc/axiom react
```

```tsx
import { FormProvider, useField } from '@azx-pbc/axiom';
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom';

function Note() {
  const note = useField('f_note');
  return (
    <input
      id={note.a11y.controlId}
      value={note.text}
      readOnly={!note.mayWrite}
      onChange={(event) => note.setValue(event.currentTarget.value)}
    />
  );
}

export function Page({ compiled, record }: { compiled: CompiledSchema; record: WireRecord }) {
  return (
    <FormProvider compiled={compiled} initialValues={record}>
      <Note />
    </FormProvider>
  );
}
```

## What this package is

It is **level 4** of the [adoption ladder](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/architecture/adoption-ladder.md): the default
choice for a host that wants Axiom's bindings and value contract without choosing a renderer per
field. It owns no behaviour of its own; every symbol is re-exported from one of the two packages
below it.

| Door             | What it publishes                                                       |
| ---------------- | ----------------------------------------------------------------------- |
| `.`              | `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime` under one ESM entry |
| `./package.json` | the manifest, for tooling that reads it through the package specifier   |

The package depends on `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`, peers on
`react@^19.0.0`, and declares no other runtime dependency. It is ESM-only, has no top-level `main`,
`module` or `types` field, and publishes Node `>=24` like every package in the workspace.

This package is the batteries-included entry point. Each level below it is usable alone: the
runtime evaluates, the compiler emits, the bindings render. This composition does **not** re-export
the renderer in this release, so a host that wants the default controls installs
`@azx-pbc/axiom-web` beside this package. None of the lower packages imports this package, so
stripping down to one of them removes this package and changes no document or artifact.

## Environment

The manifest states Node `>=24`. The modules target browsers, Node and Hermes at the workspace's
ES2023 library floor, import no Node built-in, DOM global or `Intl`, and carry no CSS of their own.
React `^19.0.0` is a peer; the package installs no second reconciler.

## What this package does not re-export

`@azx-pbc/axiom-web` publishes the default components, but this composition does not re-export them:
the package is runtime plus bindings, and the host still paints every control or mounts
`RenderedForm` from the web package.

The compiler is not a dependency: level 1 compiles at build time, and a browser bundle that reached
it would ship the expression parser and the YAML front door to every device.

The [adoption ladder](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/architecture/adoption-ladder.md)
states which package holds each level.

## Licence

MIT; see [LICENSE](https://github.com/AZX-PBC-OSS/axiom/tree/main/packages/axiom/LICENSE).
