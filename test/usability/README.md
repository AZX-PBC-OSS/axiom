# Usability proofs

Executable proof that a stranger can follow the integration path, extend the system without
editing a package, read a diagnostic, and be stopped by the declarations where the guides say a
call is wrong.

```sh
npx vitest run test/usability
```

The suite reads the workspace's built `dist` entries — the files the package manifests publish —
so it needs `pnpm typecheck` once on a clean checkout.

| File                            | What it holds                                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `first-integration.test.ts`     | install → document → compile → evaluate → render → publish gate, with public entries only, plus the bare-document/vector split in `docs/llms.txt` |
| `extension-points.test.ts`      | a host `LookupPort`, a document-only locale, a host control renderer, and the closed control vocabulary                                           |
| `diagnostics-usability.test.ts` | code, path and repair for the three most common first-document mistakes, and the staged order a document-shape refusal imposes                    |
| `naming-and-typing.test.ts`     | a real `tsc` program proving the declarations refuse the misuse the guides warn about, and the row-key gap they cannot see                        |
| `docs-contract.test.ts`         | `docs/integration/README.md` links resolve and it adds no fence to the `docs:check` corpus                                                        |
| `helpers.ts`                    | resolves the React entry from `packages/react/package.json`, because the root install declares only the runtime and the compiler                  |

Current first-run defects and where each fix belongs are listed in
[`docs/integration/README.md`](../../docs/integration/README.md#first-run-defects-and-where-the-fix-belongs).
