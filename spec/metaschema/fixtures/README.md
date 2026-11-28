# Metaschema fixtures

Each file here validates against the metaschema of the same family and exists to exercise every
branch of that contract.

`report.rich.json` is **illustrative**, not a golden vector. It is hand-authored to cover every
report member — a rule result of each kind, a keyed gate with an accepted override, a keyed
screen with reasons, row-scoped references, a COLLECT hit, a miss and a stale table — and its
`behaviorHash` and `reportHash` are placeholders rather than digests of its own body. The
reproducible report is the walking-skeleton vector under `spec/corpus/walking-skeleton/`, which
is pinned by the evaluation test and the Python oracle.

Every severity in `report.rich.json` is the runtime diagnostic catalogue's (see
`packages/runtime/src/expr/diagnostics.ts`); the report contract test holds the pair together.

The one report state no fixture carries is a gate that is not in force: `active: false` with no item
verdicts. `spec/__tests__/metaschema-and-docs.test.ts` builds it from the fixture's own gate entry and
checks both arms of the contract — an inactive gate with items and an active gate without them are
refused — so the branch is pinned where the fixture's illustrative story has no inactive gate to tell.
