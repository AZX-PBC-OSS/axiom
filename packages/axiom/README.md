# `@azx-pbc/axiom`

A convenience entry point that re-exports `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-react` under one import, so a React application can wire a compiled schema, hooks, and submit handler without installing two separate core packages.

## Install

```sh
pnpm add @azx-pbc/axiom react@^19
# or: npm install @azx-pbc/axiom react@^19
```

## Quickstart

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
    <FormProvider
      compiled={compiled}
      initialValues={record}
      access={[{ fieldId: 'f_note', access: 'read_write' }]}
    >
      <Note />
    </FormProvider>
  );
}
```

## What this package includes

`@azx-pbc/axiom` re-exports everything from `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-react` under one ESM entry point without adding behavior of its own:

| Entry point      | What it publishes                                                       |
| ---------------- | ----------------------------------------------------------------------- |
| `.`              | `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime` under one ESM entry |
| `./package.json` | The package manifest, for tooling that reads it through the specifier   |

Each underlying package also works standalone: `@azx-pbc/axiom-runtime` evaluates compiled artifacts, `@azx-pbc/axiom-compiler` compiles schemas at build time, and `@azx-pbc/axiom-react` provides headless React 19 hooks. Because lower packages never import `@azx-pbc/axiom`, you can switch to direct package imports at any time without changing your schemas or artifacts.

## What this package does not include

- **UI renderers** — `@azx-pbc/axiom` is headless (runtime + React hooks). To use drop-in controls instead of building your own UI, install [`@azx-pbc/axiom-web`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/web/README.md) for browsers or [`@azx-pbc/axiom-native`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/native/README.md) for React Native.
- **Schema compiler** — `@azx-pbc/axiom-compiler` is intentionally excluded so client bundles never ship the expression parser, YAML reader, or metaschema validator. Compile schemas at build time or on the server.

## Environment

- ESM-only, Node `>=24`, targeting ES2023 across Node, browsers, and Hermes.
- Peer dependency: `react@^19.0.0`.
- Zero Node built-in, DOM global, `Intl`, or CSS imports.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [First form in ten minutes](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/first-form.md)
- [Adoption ladder](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/architecture/adoption-ladder.md)
- [`@azx-pbc/axiom-runtime`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/runtime/README.md) and [`@azx-pbc/axiom-react`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/react/README.md)
- [`@azx-pbc/axiom-web`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/web/README.md) and [`@azx-pbc/axiom-native`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/native/README.md)

## License

MIT; see [LICENSE](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/axiom/LICENSE).
