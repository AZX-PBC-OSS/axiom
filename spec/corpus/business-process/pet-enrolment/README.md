# pet-enrolment

**A count drives the rows: three pets means three pet rows.**

`f_pets` declares `rowsFrom: "f_pet_count"`. The engine derives the expected count, compares it
with the array's length, and folds a difference into readiness as a `rowCount` blocker naming the
array, the source and both numbers. It never creates or removes a row: the host reconciles its list
to the derived count.

Rows use a natural key on `f_name`: a pet is addressed by its name, so no host manifest is needed to
repeat the row or to apply an item-scoped rule. A blank name is therefore not a row the engine can
address — the host must name a row before it can be validated.

## The three source shapes

The fixture compiles two documents:

- `schema.json` / `artifact.json` — `rowsFrom: "f_pet_count"`, an integer field. The **person
  decides** the count.
- `schema.names.json` / `artifact.names.json` — `rowsFrom: "len(f_pet_names)"`, a `string[]`. The
  **list decides** the count: three names require three rows.
- `f_adults + f_children` is the third shape a document can state: an **expression** derives the
  count. No fixture row uses it because the two above are the owner's examples, but the compiler
  types it the same way.

Choose a number when a person states how many; choose a list when the entries are collected first;
choose an expression when the count is derived from other answers.

## Vectors

| Vector | Result |
| --- | --- |
| `vector.json` | count 3, three complete pets: `PASS` |
| `other.vector.json` | one `other` pet with the freeform filled: `PASS` |
| `other-empty.vector.json` | one `other` pet with the freeform empty: `FAIL` (`r_other_filled`) |
| `count-mismatch.vector.json` | count 2, three rows: report `PASS`; readiness states `rowCount` expected 2 actual 3 |
| `names.vector.json` | three names, three rows: `PASS` |
| `names-mismatch.vector.json` | two names, three rows: report `PASS`; readiness states `rowCount` expected 2 actual 3 |

The mismatch is a decided, blocking fact, not a rule, so it does not appear in the report body; the
runtime suite asserts the blocker. The vectors are hand derivations because the oracle models no
`rowsFrom`.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile schema.names.json \
  --producer-version none --out artifact.names.json
```
