# preference-profile

**Every control hint a primitive admits, the seven governed annotation keys, and three typed scalar arrays in one short profile.**

`f_display_name` is the `string` combobox, `f_notify` and `f_digest` are the `boolean` radio and
select, and the four integer hints (`select`, `radio`, `combobox`, `percentage`) sit beside the
`decimal` percentage. `f_scores`, `f_weights` and `f_milestones` are scalar arrays of `integer`,
`decimal` and `date`. `f_bio` states both `minLength` and `maxLength`; the annotation block names
`pii`, `mergeClass`, `retentionClass`, `searchable`, `promote` and `deprecated`; and the info-severity
hint shows a rule that reports without blocking.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
