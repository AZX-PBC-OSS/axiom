# Axiom Datasets v1 — Normative Semantics

**Status:** Normative. **Applies to:** every dataset document and every schema that references one.

This document defines the three table kinds, the two clock bindings, typed composite keys, the hit
policies and how undetermined rows interact with each, and the provenance record that lets a
seven-year-old result be reproduced. RFC 2119 keywords apply. Each clause carries a permanent
`[DATA-x.y.z]` identifier. The machine-readable shape is `spec/metaschema/dataset.v1.json`.

## 1. Table documents

[DATA-1.1.1] A dataset document declares `tableId`, `tableVersion`, `binding` and `kind`. `tableId` is
permanent; `tableVersion` is a monotonically increasing integer `>= 1`.

[DATA-1.1.2] `tableVersion` MUST increase whenever any key, output or outcome changes. A published
`tableVersion` MUST NOT be edited in place, because a report records the version it resolved against.

[DATA-1.1.3] A dataset document is closed: an unknown keyword is invalid.

[DATA-1.2.1] `kind` is one of `set`, `lookup`, `decision_table`. A `set` table declares `values` and no
rows, columns or hit policy. A `lookup` or `decision_table` declares `columns`, `rows` and `hitPolicy`,
and no `values`.

[DATA-1.2.2] `columns` declares each column's `columnId`, `primitive` and `role`. `primitive` is from
the scalar set `string`, `boolean`, `integer`, `decimal`, `money`, `quantity`, `date`, `instant`;
record and array columns are invalid. A `quantity` column is a dataset scalar like money
(`$defs/scalar`), so it is a key value, an output value and a set member; it MAY state `units` (the
non-empty unit domain every cell may name) and `scale` (the largest number of fractional digits a
cell's value may carry), exactly as a quantity field does (`MODEL-2.1.21`). With neither, the column
admits every unit code and holds integer quantities. `role` is `key` or `output`, and every column
declares exactly one: a table has at least one `key` column, and the two roles partition the declared
columns with no column serving both.

[DATA-1.2.3] The `key` columns, in declaration order, define the composite key. A row's `key` MUST
have exactly one entry per `key` column, in that order, each matching the column's primitive. Keys are
never delimiter-joined strings, because a joined key makes `a|b` and `a` plus `b` collide.

[DATA-1.2.4] The `output` columns define the members of a row's `output` record: its member names are
exactly those columns' `columnId`s and its member values match their primitives. `output` is REQUIRED
on a row whose `outcome` is `PASS`, and MAY be omitted on a `FAIL` row, which produces no result. A
`lookup` row declares no `outcome` at all — a keyed lookup either resolves or does not — so every
lookup row carries `output`. Arity and member-set checks are enforced at both doors
(`DATA-1.2.5`).

[DATA-1.2.5] The dataset compiler MUST refuse a table whose rows violate `[DATA-1.2.3]` or
`DATA-1.2.4`, and MUST refuse two rows with equal keys under `UNIQUE`. The metaschema closes shape
only and cannot see this contract, so schema validation alone MUST NOT be assumed to enforce it. A
`columnId` is unique within its table, and a `rowId` is unique within its table: provenance names a
row by `rowId`, so two rows sharing one make a hit unreproducible.

These are the dataset's contract rather than one door's, so two enforcement points MUST agree. The
compiler enforces them at publish time (`packages/compiler/src/datasets/document.ts`). The runtime
enforces them at ingestion (`packages/runtime/src/lookup/document.ts`, through
`readLookupTableDocument` and `parseLookupTableDocument`), because a browser or Hermes host receives
a published table as untrusted text and cannot run the compiler: the runtime MUST refuse a repeated
`UNIQUE` key, a key whose length or cell domains do not match the key columns, an `outcome` and
`output` pairing the row's kind forbids, output members that are not exactly the declared output
columns, a repeated `columnId` and a repeated `rowId`. The agreement holds in both directions for
these invariants: a table the compiler compiles is a table the runtime admits, and the runtime
admits no table whose rows break them. For these invariants, the two doors differ only in how they
report a refusal (compiler diagnostics against the runtime's tagged refusal result), never in
whether they accept the table.

## 2. Two-clock binding

[DATA-2.1.1] `binding` is `behavior` or `data`.

[DATA-2.1.2] A `behavior` table pins to the case: it carries no effective range, `asOf` is forbidden,
and the same case always resolves the same row. Safety thresholds are behavior tables.

[DATA-2.1.3] A `data` table versions independently and MUST declare `effectiveFrom` and `effectiveTo`.
The half-open interval `[effectiveFrom, effectiveTo)` is normative: the start is included and the end
excluded.

[DATA-2.1.4] A `data` table resolves against a host-supplied local `asOfRecordDate`. Axiom MUST NOT
substitute a clock, a UTC date or a default. An `asOf` outside `[effectiveFrom, effectiveTo)` is
`STALE_DATA`, not a reason to fall back to the neighbouring version. A `lookup` or
`decide_keys` call names its own `asOf` (`EXPR-15.1.4`); an `in_set` call may name one and, naming
none, resolves against the host's record date (`EXPR-15.1.1`).

[DATA-2.1.6] `EXPR-15.1.4` makes `asOf` a compile error for a behavior table. Where the binding is
not statically known — a store resolving a table it was handed — the runtime MUST refuse the call with
`ENGINE_ERROR` rather than answer with a window the table never declared. A store that accepted a
behavior table with an effective range, or a data table without one, would answer from a clock it does
not own.

[DATA-2.1.5] `data` tables are append-only with seven-year retention. A superseded version is retained,
never deleted.

## 3. Hit policies

[DATA-3.1.1] `UNIQUE` requires at most one matching row. Two `PASS` matches are `ENGINE_ERROR`; where
static overlap is detectable, the compiler MUST refuse the dataset instead. The refusal is not the
installer's alone: a resolution that carries two decided matches for one key is refused where it is
applied, rather than answered with the row a store happened to order first. A decided match is a row
whose own `outcome` is `PASS`; a row that states no `outcome` states no verdict — a `lookup` row
declares none at all (`DATA-1.2.4`), so it is not a second decided `PASS` match — and a store that
leaves one row of an undetermined resolution without an `outcome` is answered as undetermined rather
than refused for a decision it never stated.

[DATA-3.1.2] Under `UNIQUE` a key matches at most one row (`DATA-1.2.5`), so that row's own outcome
is the answer: `UNKNOWN` yields `UNKNOWN`, `DEFERRED` yields `DEFERRED`, `PASS` is a hit and `FAIL` is
no match; a `lookup` row declares no outcome and resolves as a hit (`DATA-1.2.4`). `UNIQUE` cannot
observe two rows for one key, because the compiler refuses the table and the installer refuses the
document; there is no declaration order in which a second row could change the answer. The
order-independent fold belongs to `COLLECT`: an undetermined row invalidates the whole collection
(`DATA-3.1.4`), and `UNKNOWN` wins over `DEFERRED` whichever order the rows are declared in, so
`DEFERRED` is answered only when no matching row is `UNKNOWN`. A custom `LookupPort` (`DATA-5.1.1`)
that answers one `UNIQUE` key with several rows is outside that fold: a `HIT` carrying more than one
row is refused, and an `UNDETERMINED` one is answered with the verdict the port states, refusing only
the two decided matches `DATA-3.1.1` forbids.

[DATA-3.1.3] `FIRST` resolves in source order and stops at the first match. Stopping on a row whose
outcome is `UNKNOWN` yields `UNKNOWN`; stopping on a row whose outcome is `DEFERRED` yields `DEFERRED`.
An implementation MUST NOT skip an undetermined row and continue, because that would silently promote a
later, weaker row.

[DATA-3.1.4] `COLLECT` returns every matching row's output record as a list, in deterministic source
order. Non-matching rows MUST evaluate to explicit `FAIL`. An undetermined row invalidates the whole
collection — never a partial list.

[DATA-3.1.5] `COLLECT` MUST declare `collectLimit` of at most 1000, and the runtime MUST NOT return
more rows than that. A hit exceeding the cap is `ENGINE_ERROR`.

[DATA-3.1.6] Projecting a scorecard from a collection is written as an aggregate over the returned
list, for example `sum(r in decide_keys(t_scorecard, [k_kind], f_record_date): r.points)`. A general `filter` or `map`
does not exist in `exprVersion: 1`.

## 4. Provenance

[DATA-4.1.1] Every resolution that reached a table records an entry in the report's `lookups`
array, whether it matched or not. A resolved entry states
`{ tableId, tableVersion, tableSha256, key, hit, matchedRowId, asOfDate? }`. `key` is the canonical
query key — one scalar wire value per key-role column in declaration order, and the queried value as
a one-entry key for a set — so the question can be reproduced, not only described. `hit` is whether
the query matched a row (`MEMBER` for a set). A row matches when its key matches and its outcome is
not `FAIL` (`DATA-3.1.4`), so a resolution whose verdict is undetermined still records the rows that
matched rather than reporting a query that matched nothing. `asOfDate` is present exactly for a
`data` table. The array is canonically deduplicated and sorted by each entry's canonical text, so two rules resolving
one row produce one entry and the entry order does not depend on which rule ran first.

[DATA-4.1.2] `tableSha256` is the restricted-JCS SHA-256 of the dataset document that was resolved,
so a later edit to the same `tableVersion` is detectable. It is present only on a resolved entry: a
table that could not resolve has no document to hash.

[DATA-4.1.3] `matchedRowId` is the matched row's id, the ordered ids of a `COLLECT` hit, or `null`
when the query matched no row; `hit` is `true` exactly when `matchedRowId` is not `null`. A
resolution that could not decide still names the rows whose key matched, and its `hit` is `true` for
the same reason: the query did match, only the verdict did not. A set test records `null`: a set has
no rows to name.

[DATA-4.1.4] A required table version that the store does not serve yields `UNKNOWN` with
`STALE_DATA` and a stale entry `{ tableId, reason }`; it MUST NOT fall back to another version the
store holds — older or newer. `reason` is `missing_table`, `missing_as_of`, `out_of_range` or
`version_mismatch`. The artifact pins one version per named table (`datasetRef.tableVersion`), so a
newer publication of a `data` table is `version_mismatch` until a schema that needs it is published
against it: that is what makes a replay resolve the rows the decision was actually made on.

[DATA-4.1.5] A set-membership test (`in_set`) records provenance like any other lookup. Its `key` is
the one-entry vector holding the tested value, and its `hit` is whether that value is a member; its
`matchedRowId` is `null` because a set has no rows, never an invented row id for a row that cannot be
resolved against the document.

[DATA-4.1.6] A compiled artifact's `datasetRef` MUST state `tableId`, `tableVersion` and `sha256`,
the restricted-JCS SHA-256 of the table document at that version (`[DATA-4.1.2]`). The pin therefore
names the bytes, not only the version. Offline admission MUST recompute the digest of the document a
device holds and refuse a same-version document whose digest differs, naming the table and both
digests (`[CANON-5.1.6]`). An artifact MUST NOT pin a table none of its own rules or declared field
expressions can read: a client artifact's reachable tables are those its client-tier rules or
declared field expressions read, because a server-tier rule is a `DEFERRED` stub on the device
while declared field expressions run in both tiers (`[CANON-5.1.7]`).

## 5. Lookup storage and options

[DATA-5.1.1] The runtime ships a columnar in-memory lookup store. A larger backing store is a host
decision behind the same lookup port; Expr v1 has no knowledge of which store answered.

[DATA-5.1.2] Paginated option loading is a host concern. A page fetch MUST be cancellable and MUST
discard a response that belongs to a superseded request, so a stale page cannot overwrite a newer
one. A page states `nextCursor` as `null` when it is the last page of its request and as a string
when more pages follow. A derived domain carries its completeness beside its items, and pages
answer for that completeness only within the request they answer: an unfiltered request (one whose
query is empty) whose page ends with `nextCursor: null` proves the domain complete, unless the page
itself states otherwise. A page MAY state `domainComplete` to answer for itself. `false` keeps a
bounded, windowed or top-N response with `nextCursor: null` incomplete, so a host that returns a
subset under a null cursor is never mistaken for one that returned the whole domain. `true`
asserts completeness, which a host may state on a filtered response that returned the whole domain.
A page that states `domainComplete: true` beside a non-null `nextCursor` is contradictory and
refused at the page boundary. A filtered request never proves completeness by inference, because a
filter answers only for the values it asked about. Once a domain is complete it stays complete for
its basis until the host reloads, changes what the domain depends on, or resets it: a later search
never downgrades it, and an error or a refused page never proves it.

[DATA-5.1.3] An option that becomes ineligible because a parent changed emits `OPTION_NO_LONGER_ELIGIBLE`
rather than silently wiping the selected value. Refusal waits for evidence: a held selection absent
from the loaded pages is refused, as that field's (or row's) `invalidValue` carrying the selected
value, only once the domain is complete. While the domain is incomplete, absence from the loaded
pages states no refusal, and the pages loaded so far remain partial evidence the reader may extend.
The record keeps the held value in both cases, so the host decides whether to clear it. An empty
final page of an unfiltered request still completes the accumulated domain. If the accumulated
items are empty, that complete empty domain refuses every non-empty held selection.
