# site-evidence

A site evidence set with one cover attachment, a captured instant, and a supporting attachment
array.

The array declares `minItems: 1` and `maxItems: 12`. The lower bound is a readiness fact, not a
rule: an empty list makes the runtime state
`{ kind: 'cardinality', fieldId: 'f_photos', bound: 'minItems', count: 0, limit: 1 }` and fold it
into a submission blocker naming `f_photos`. `r_photos_count` states the same minimum as a
`validate` rule, because a gate item cannot read the readiness bound; the gate folds that rule.

- `vector.json` carries one supporting photo: the count rule passes and no cardinality blocker is
  produced.
- `empty.vector.json` carries `[]`: the count rule fails the report, and readiness separately holds
  the `belowMin` blocker.

`required` is deliberately not declared on `f_photos`. A stated `[]` satisfies `required` — it is a
value, not a gap — and only `minItems` decides the count.

This is a capability demonstration, not a conformance case. The vector format carries a report, so
the `belowMin` blocker is not in either vector; it is proved in
`packages/runtime/src/__tests__/submission-path-invariants.test.ts`, and both vectors are `hand`
derivations because the gate folds `required_in`.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
