# case-review

A two-page case review. Each wizard `step` names its own `gateId`, so a host can show the readiness
of the page in front of the respondent:

- `step_case` → `r_gate_case`, which folds `required_in("step_case")`;
- `step_review` → `r_gate_review`, which folds `required_in("step_review")` and declares
  `activeWhen: context.role == "SUPERVISOR"`. For any other role the gate reports
  `{ "active": false }` and judges nothing.

The supervisor fields carry `annotations.sectionId: "sec_supervisor"`. The two vectors differ only
in the host overlay's section rule:

| Vector | Overlay | Report |
| --- | --- | --- |
| `vector.json` | section `sec_supervisor` → `hidden` | the projection omits the section; `r_gate_review` reports `active: false` |
| `supervisor.vector.json` | section `sec_supervisor` → `read_write` | both fields are `read_write`; `r_gate_review` reports its item |

The overlay decides presentation and what a rule may read; it is never authorisation
(`ACCESS-7.1.1`). The fixture proves that the section rule is applied to the declared section and
that the page gate is out of force for the wrong role. It does not prove confidentiality.

Both vectors are `hand` derivations: the oracle models no access overlay and does not implement
`required_in`.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
