# Axiom Identity v1 — Normative Semantics

**Status:** Normative. **Applies to:** every schema document with `exprVersion: 1`.

This document defines how row identity works for repeating arrays, and why submitted values stay plain.
RFC 2119 keywords apply. Each clause carries a permanent `[IDENT-x.y.z]` identifier.

## 1. Plain external values

[IDENT-1.1.1] `values` is plain application JSON. An implementation MUST NOT write `_rowId`, `_key`, a
session pointer or any other runtime marker into it.

[IDENT-1.1.2] A value that leaves the engine — submitted, exported, persisted or hashed — MUST be
identical to the value that entered it, modulo declared computed writes. Session bookkeeping lives
outside the value tree.

## 2. SessionIdentity

[IDENT-2.1.1] Runtime row stability lives in a `SessionIdentity` manifest mapping an array path (keyed
by `fieldId`) to an ordered list of `RowId`s.

[IDENT-2.1.2] `RowId`s are created only by a host-supplied `idFactory()`. Axiom MUST NOT call a clock
or a random source to mint an identifier.

[IDENT-2.1.3] Every patch carries the `rowKey` and `fieldId` it applies to, so a host can map one patch
to exactly one stored draft operation. A patch without both is invalid.

[IDENT-2.1.4] The manifest is the sole authority for row order. Two rows with equal values are still
two rows, distinguished by identity, not by position. It is also the sole authority for naming an
assigned row: an item-scoped rule's result, a `(fieldId, rowKey)` read and a signature over a row all
resolve the id the manifest holds, through the reader's one row-key authority, and never fall back to
the array position. A natural or value-identified array derives the same answer from its rows, so a
rule that names a row has one authority whichever identity the artifact declares.

[IDENT-2.1.5] A manifest exists only for an array whose declaration says the host assigns identity
(`rowKey.mode: "assigned"`). A record array with a natural `rowKey` is identified by the value of that
member, and a scalar array with a value domain (`options` or `optionSource`) is identified by the
canonical item value; neither keeps a parallel list of ids, because two ordered lists kept in lockstep
is the desynchronisation `[IDENT-3.1.2]` forbids.

[IDENT-2.1.6] Identities are unique within their array. A natural key that two rows share identifies
neither, an item value that two rows of a domain-bounded array share is refused at the wire boundary,
and duplicate option codes are refused at compile. A reference that cannot resolve to exactly one row
MUST be treated as unsatisfied rather than matched to the nearest row.

[IDENT-2.1.7] A session MUST refuse to open an artifact that declares an `assigned` array when no
`idFactory` is supplied (`ID_FACTORY_REQUIRED`), and MUST refuse a payload whose manifest names one id
twice or names a count of ids the array does not hold.

[IDENT-2.1.9] Row identity has **one** contract across the stateless and stateful doors. A
row-addressed question (an `item`-scoped rule) is answered per row whenever the array's identity
reconciles. When it does not, the answer is a named identity failure, never an undifferentiated
engine error:

- a `natural` key two rows share is **data the record carries**. The session MUST open and hydrate it,
  and the rule MUST answer once per offending row, each result carrying the key the record states and
  a `ROW_IDENTITY` diagnostic naming the array and the key. A duplicate is therefore representable.
- a row that states no key, and an array whose identity cannot be reconciled (no declaration, a
  `nested` array, a non-list value, or an assigned manifest that names no rows), makes the rule
  answer **once against the array**: `UNKNOWN`, with a `ROW_IDENTITY` diagnostic whose `params.reason`
  names which of those it is. No row is invented.
- a `value`-identified array whose two rows hold one item value identifies no row at all, so it keeps
  the wire/open refusal `ROW_KEY_DUPLICATE` (`IDENT-2.1.6`); that is the case where the key can be
  known without evaluating the record.
- `assigned` row ids remain host-owned: a manifest that names one id twice or names the wrong count is
  still refused at open and hydrate (`IDENT-2.1.7`), because the host supplied it and can repair it.

Both doors read `addressing.ts`'s one answer, so a report from `evaluate()` and one from a session
over the same record state the same results and the same diagnostic codes.

[IDENT-2.1.8] The session's own refusals for identity are `ROW_KEY_DUPLICATE` at open, hydrate and
any value write that would give two rows one identity (the array and the offending key),
`ROW_KEY_NOT_FOUND` for a reference naming no row, `ROW_INDEX_OUT_OF_RANGE` for a position no row
holds, and `IDENTITY_UNSUPPORTED` for a row-addressed operation on an array whose identity does not
reconcile, for a value write that would leave a row without one, and for a duplicate key the access
answer withholds: a refusal that named that key would disclose a record value the reader may not see
(`ACCESS-7.1.6`). None of them mutates the session: a refused operation leaves the committed record
and its identity exactly as they were.

[IDENT-2.1.10] A row key a report or a session names MUST be a non-empty, well-formed UTF-16 string
that is not an unpaired surrogate, or a safe integer that is not `-0`. A lone surrogate has no UTF-8
encoding, so a report carrying one would be refused by the restricted profile's own reader
(`CANON-1.1.8`); a host-supplied reference, an assigned manifest id and a composite address are
therefore refused at the door that receives them, with the field's path.

[IDENT-2.1.11] A composite row address states each key's wire type and length, outermost first:
`s<length>:<key>` for text and `n<length>:<key>` for an integer, separated by `|`. The type is what
keeps the integer `7` and the text `"7"` two rows, exactly as `rowKeyToken` does; the length makes a
separator inside a host-assigned key data rather than syntax. A decoder restores both the type and the
value, and refuses any segment that is not one.

## 3. Reconciliation is never guessed

[IDENT-3.1.1] An assigned-array payload arriving without its identity manifest hydrates with
`reconciliation: 'unsupported'`. An implementation MUST NOT infer row identity from array position or
from value equality. Natural and value identities come from the hydrated values themselves and need no
manifest. The unsupported reconciliation is observable: the array's derived state reports
`rowAddressing: 'unsupported'`, it addresses no rows, and a row-addressed write is refused with
`IDENTITY_UNSUPPORTED` (`IDENT-2.1.8`) until a manifest is supplied.

[IDENT-3.1.2] Positional reconciliation is forbidden because inserting an item shifts every later
index, which would silently reattach saved values and saved signatures to the wrong row.

[IDENT-3.1.3] A natural `rowKey` declared in the schema is a value the host can match on deliberately.
The engine derives that declared identity directly from each hydrated row; this is not the positional
or value-equality reconciliation heuristic `IDENT-3.1.2` forbids, and no manifest is required.

[IDENT-3.1.4] An array declared inside another array addresses no row of its own in v1. The row
identity a `FieldRef` names is single-level, so the compiler refuses an item-scoped rule over such an
array (`INVALID_RULE_SCOPE`, `[RULES-1.1.11]`). Its derived state reports
`rowAddressing: 'unsupported'` and `addressableRows: []`, a structural operation on it is refused with
`IDENTITY_UNSUPPORTED` (`IDENT-2.1.8`), and those two members MUST NOT answer with the row keys of the
array that encloses it. The `rows` member is a different fact and is not so restricted: it states the
array's value as a member of each enclosing row, one entry per enclosing row keyed by that row's key,
which is the per-row cell `[MODEL-3.1.8]` reads. A row key therefore appears in `rows` only as the
key of the row that holds the cell, never as this array's own identity.

## 4. Identity and signatures

[IDENT-4.1.1] A `signature_ref` covers `fieldId` targets, declared once on its `signature_capture`
field as an ordered `covers` list (`CANON-4.1.1`). A target an expression names inside an item scope
is bound with that row's `rowKey` — either the declared natural key or a host-assigned id — so a
signature survives reordering, insertion and removal of other rows. An absent or empty `covers`
list, or `covers` on a field without `signature_capture`, is refused by the closed metaschema
(`SCHEMA_INVALID`): a signature binds exactly the targets its declaration names, so a capture that
names none binds nothing. A coverage that names a target the schema does not declare, the signature
field itself or an ancestor container holding it, or an array item member (declare the array
container instead) is refused at compile with `SIGNATURE_COVERAGE` (`CANON-4.1.1`). Verification
fails closed on a stored coverage that is not exactly the declaration (`CANON-4.1.3`), so a
signature recorded against fewer targets or narrowed to one row of a declared field is not the
signature this record carries.

[IDENT-4.1.2] A signature MUST NOT cover an array index. An implementation that cannot resolve a
covered `rowKey` MUST treat that coverage as unsatisfied rather than matching the nearest row.

[IDENT-4.1.3] Where a reference carries a `rowKey` (a coverage target, an access entry, a redacted or
session-written target, a report field reference), the value is the natural key's canonical wire
value — a string or a safe integer — or the host-assigned id. A natural key is the record's own data,
so its spelling is the record's, not the identifier grammar's: `2026-Q1` and a UUID are keys exactly
as an identifier-shaped one is. An integer natural key therefore keeps its canonical integer form on
the wire instead of being spelled as text, and a string key is never confused with an integer key of
the same digits.
