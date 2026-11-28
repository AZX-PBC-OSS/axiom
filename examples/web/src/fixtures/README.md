# The layout probe fixture

`layout-probe.schema.json` is the authored document; `layout-probe.artifact.json` is the bytes
`axiom-cli compile` emitted from it. The page at `/?probe=layout` imports the artifact, so the
browser renders the same compiled form a consumer would ship.

Regenerate the artifact after an edit to the source:

```sh
node ../../../../packages/compiler/dist/cli.js compile layout-probe.schema.json --out layout-probe.artifact.json
```

The fixture exists for the measured layout lane (`e2e/layout.spec.ts`): an `ar` locale, a `de`
locale longer than the English text, a 200-character label, a 2,000-character help text, an
identifier with no spaces, a plural branch, a select with a long option and a repeating record.
It is not a product screen and is not served from the API.

# The catalog probe fixture

`catalog.schema.json` and `catalog.artifact.json` are the same pair for `/?probe=catalog`, whose
field takes its domain from a host loader. The loader is the probe's own (five hundred generated
measures, `examples/web/src/catalog-probe.tsx`), so the fixture proves a searched host catalog
with no API behind it. Regenerate it the same way:

```sh
node ../../../../packages/compiler/dist/cli.js compile catalog.schema.json --out catalog.artifact.json
```

The fixture exists for the search lane (`e2e/catalog.spec.ts`): a combobox over a domain too long
to page by eye, committed by choosing one match, and left alone by a further search. It is not a
product screen and has no draft and no starting record.
