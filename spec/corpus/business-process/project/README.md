# project

One case document published twice. The project directory holds version 1; `version-2/` holds
version 2, which adds a required `f_close_consent` field to the same form.

| Vector | Artifact | Same values | Result |
| --- | --- | --- | --- |
| `vector.json` | `artifact.json` (version 1) | a case with no close consent | `PASS` |
| `version-2/vector.json` | `version-2/artifact.json` (version 2) | exactly the same values | `FAIL` — `required_in("step_case")` names the missing consent |

The pair is the in-flight rule made visible: a draft recorded under version 1 is judged under
version 1 and keeps its rules. It does not prove that a host selected the recorded version;
`selectEffectiveSchema` owns that choice (`EVOL-5.1.4`), and a host that adopts the newer version
sees the version-2 failure.

`fixture.json` pins version 1 and records version 2 under `successor`, with both the raw-byte and
canonical digests. Both vectors are `hand` derivations because the gate folds `required_in`.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
cd version-2
node ../../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
