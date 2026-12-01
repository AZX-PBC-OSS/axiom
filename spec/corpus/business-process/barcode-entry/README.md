# barcode-entry

**A `barcode` control on a `string` field, where the value stays a string and the format is a rule.**

`f_asset_code` declares `control: "barcode"`. The hint is presentation only: the value is the same
string every other string field holds, and a renderer offers single-line manual entry that asks the
platform not to autofill, spell-check or capitalise the entry. A host with a scanner writes the
decoded value through the same write path. The hint names no symbology, so the code format is stated
where every other format rule lives, in `r_asset_code_shape`:
`ascii_match(f_asset_code, "^[A-Z0-9-]{4,32}$")`. A code the scanner decodes that does not match is
a `FAIL` with the author's sentence, not a control the renderer refuses.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
