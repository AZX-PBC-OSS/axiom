# The audio note fixture

`audio-note.schema.json` is the authored document; `audio-note.artifact.json` is the bytes
`axiom-cli compile` emitted from it. The device application imports the compiled artifact through
`src/artifacts.ts`, so the demo screen runs the same form a consumer would ship.

Regenerate the artifact after an edit to the source:

```sh
node ../../../../packages/compiler/dist/cli.js compile audio-note.schema.json \
  --producer-version none --out audio-note.artifact.json
```

`audio-note.fixture.json` carries the digest the offline gate verifies before the form opens, and
`audio-note.vector.json` carries the record the form starts from. The compile command does not
rewrite either file: after changing the artifact, update the pin to the SHA-256 of its restricted
canonical form and refresh the vector's `expectedReport` from the runtime. The fixture tests reject
a stale pin or report.

The fixture exists so the default device screen reaches an audio capture with no host wiring: the
`f_voice_note` declaration accepts `audio/*`, and the two-column section asks the detail pane for
the room it has. It is a demonstration form, not a corpus document: nothing here is sealed by
`pnpm expr-lock`.
