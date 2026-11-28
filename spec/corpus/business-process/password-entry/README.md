# password-entry

**A `password` control on a `string` field, where the value stays a string.**

`f_secret` declares `control: "password"`. The hint is presentation only: the wire value is the
same string every other string field holds, and `r_secret_length` reads it with `len(f_secret)`.
The control tells a renderer to mask the input and ask the credential manager not to fill it; it
does not encrypt, hash or withhold anything. A value that must not be read back is declared
`write_only` in the host's access answer, not stored differently.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
