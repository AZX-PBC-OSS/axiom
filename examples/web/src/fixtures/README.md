# The layout fixture

`layout-fixture.schema.json` is the authored document; `layout-fixture.artifact.json` is the bytes
`axiom-cli compile` emitted from it. The page at `/?fixture=layout` imports the artifact, so the
browser renders the same compiled form a consumer would ship.

Regenerate the artifact after an edit to the source:

```sh
node ../../../../packages/compiler/dist/cli.js compile layout-fixture.schema.json --out layout-fixture.artifact.json
```

The fixture exists for the measured layout lane (`e2e/layout.spec.ts`): an `ar` locale, a `de`
locale longer than the English text, a 200-character label, a 2,000-character help text, an
identifier with no spaces, a plural branch, a select with a long option and a repeating record.
It is not a product screen and is not served from the API.

# The catalog fixture

`catalog.schema.json` and `catalog.artifact.json` are the same pair for `/?fixture=catalog`, whose
field takes its domain from a host loader. The loader is the fixture's own (five hundred generated
measures, `examples/web/src/catalog-fixture.tsx`), so the fixture proves a searched host catalog
with no API behind it. Regenerate it the same way:

```sh
node ../../../../packages/compiler/dist/cli.js compile catalog.schema.json --out catalog.artifact.json
```

The fixture exists for the search lane (`e2e/catalog.spec.ts`): a combobox over a domain too long
to page by eye, committed by choosing one match, and left alone by a further search. It is not a
product screen and has no draft and no starting record.

# The capture fixture

`capture-demo.schema.json` and `capture-demo.artifact.json` are the same pair for
`/?fixture=capture`, whose page supplies the host ports a real application supplies: `scanBarcode`
answers through the demo's barcode dialog, `captureMedia` through the reference capture panel, and
`mediaSrc` through the server's own media route. Regenerate it the same way:

```sh
node ../../../../packages/compiler/dist/cli.js compile capture-demo.schema.json --producer-version none --out capture-demo.artifact.json
```

The fixture exists for the capture lane (`e2e/capture.spec.ts`): a `barcode` field whose code is
scanned through the dialog, and a `media_capture` field narrowed to `audio/*` whose recording is
stored and played back inline. It is not a product screen and has no draft, no starting record and
no sealed answer.

# The reveal focus fixture

`reveal-focus.schema.json` and `reveal-focus.artifact.json` are the same pair for
`/?fixture=reveal-focus`, whose page paints every control through a host `ControlComponents` slot
that puts the binding's id on a plain wrapper `<div>` the browser cannot focus. Regenerate it the
same way:

```sh
node ../../../../packages/compiler/dist/cli.js compile reveal-focus.schema.json --out reveal-focus.artifact.json
```

The fixture exists for the reveal lane (`e2e/validation-feedback.spec.ts`): a summary link that
must land inside a wrapper past everything unfocusable, a radio group whose tab stop sits after a
`tabIndex={-1}` sibling, a collapsed section that has to expand first, and a refused submit whose
first failure holds nothing to focus at all. It is not a product screen and has no draft and no
starting record.
