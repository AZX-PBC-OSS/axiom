# Retained Expr v1 artifact

**Do not regenerate this directory to make a test pass.** It is the artifact a future change must
keep evaluating: the answer (`expected-report.json`) is frozen evidence that the v1 runtime still
reads the bytes a v1 host admitted years ago. A change that moves the report is a compatibility
break, not an invitation to reseal — it is either a bug to fix or an `exprVersion: 2` change with
the v1 evaluator retained beside it (`EXPR-1.1.4`).

## What is here and how it was produced

The document was compiled once by the compiler at `producerVersion` in `manifest.json`, with the
table in `dataset.json` installed for the compile:

| File                   | Meaning                                                                        |
| ---------------------- | ------------------------------------------------------------------------------ |
| `schema.json`          | The authored document, exercising a field declaration, a field `compute`, an item `compute` over a row array, a `decision_table` lookup and a hard gate. |
| `dataset.json`         | The table the document pins and the record resolves.                           |
| `artifact.json`        | The compiler's emitted artifact, byte for byte.                                |
| `record.json`          | The input and environment the artifact is evaluated against.                   |
| `expected-report.json` | The canonical restricted-JSON report bytes the runtime must still produce.     |
| `manifest.json`        | The digests and versions that identify the frozen files.                       |

`test/retention/retained-artifact.test.ts` reads these files, evaluates `artifact.json` with the
current runtime against `record.json`, and compares the canonical report text to
`expected-report.json`. It also proves the manifest's `reportHash` is the hash of that report and
that the artifact bytes still hash to `artifactSha256`.

The produced digest at freeze time:

- `reportHash`: `ecf88d79d78f9a25135b6ed411cc3efcd346e354476416eb813777153fc164e3`
- `artifactSha256`: `0640ee5644d4b5cea61f2e4be531f24689cfb9d7d91c9bdd372d60d9902abefc`
- `artifactCanonicalSha256`: `17711cf602147960bcaf78a20c16b383d655a60801862583ba370639e45d0adb`
