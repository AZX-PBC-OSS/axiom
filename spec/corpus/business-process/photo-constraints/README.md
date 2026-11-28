# photo-constraints

**A captured media value constrained by the declaration: `accept`, `minBytes` and `maxBytes`.**

`f_photo` admits images only, between one kilobyte and five megabytes. `f_evidence` is a
`media_ref[]` that additionally admits `.pdf`; each element is checked against the same list. The
constraints compile onto the field, not into a rule: a captured value outside them is a decided,
blocking fact naming the field, the limit and the offending `mime` or `byteSize`, while a value the
device may not read states `undetermined` and exposes neither. The vector's values comply, so the
report passes; the runtime suite proves the refused cases.

`accept` stores the lower-case spelling. A leading-dot extension is shorthand for the media type
the closed table in `MODEL-2.1.20` maps it to, so `.pdf` admits `application/pdf`.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
