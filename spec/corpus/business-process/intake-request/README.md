# intake-request

A public intake form. The site-access answers are a `record` container declared with
`visibleWhen: f_request_kind == "installation"`; while the request is a repair the container is
hidden, its two members are excluded from the submission by the document's `onHide: "exclude"`
policy, and their `requiredWhen` conditions are false. Choosing an installation reveals the section,
requires both answers, and the consent checkbox still gates submit through `r_consent_true`.

- `schema.json` is the authored document; `artifact.json` is the CLI's output.
- `vector.json` is the installation case: the section is visible, both answers are present, and
  `r_gate_intake` passes only because consent is `true`.
- The layout places the two members inside a `hideWhenEmpty` section, so the section chrome
  disappears with them; the record container owns the reveal, the layout does not.

This is a capability demonstration, not a conformance case. It does not claim that a `record`
container is rendered as one control: the renderer places its members, and the container decides
their relevance. Its vector is a `hand` derivation because the gate folds `required_in`, which the
independent oracle does not implement.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
