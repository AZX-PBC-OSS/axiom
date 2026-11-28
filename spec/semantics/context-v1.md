# Axiom Context v1 — Normative Semantics

**Status:** Normative. **Applies to:** every schema document with `exprVersion: 1`.

This document defines what an expression may read: the declared record, the declared read-only context
roots, and the four input states that distinguish _absent_, _null_, _unknown_ and _deferred_. RFC 2119
keywords apply. Each clause carries a permanent `[CTX-x.y.z]` identifier.

## 1. The evaluation environment

[CTX-1.1.1] Evaluation takes three inputs: a **record** of submitted values keyed by `fieldId`, a
**context** of declared read-only roots, and an **environment** holding access state, the redacted set,
injected capability flags, the resolved record date and the lookup tables.

[CTX-1.1.2] The environment is supplied by the caller on every evaluation. An implementation MUST NOT
read ambient process state, a clock, randomness, a locale or mutable globals to complete it.

[CTX-1.2.1] The valid read roots are exactly the declared record fields, the declared context roots,
the reserved context roots `context.record_date` and `context.schema_version`, declared comprehension
binders, and the built-in capability functions of `spec/semantics/expr-v1.md`. Any other identifier
is `UNKNOWN_IDENTIFIER`. The reserved roots are readable without declaration and are supplied by the
environment, not by the record: `context.record_date` is the host's record date (`CTX-4.1.1`, a
`date`) and `context.schema_version` is the artifact's own `schemaVersion` (an `integer`). A reserved
root the caller supplies no value for reads as `UNKNOWN`, so a rule that needs the record date fails
closed rather than reading an invented one.

[CTX-1.2.2] A context root path MUST be declared before use, except for the two reserved roots.
Reading `context.parent` when `context.parent` is not declared is a compile error, not an `UNKNOWN`
at runtime. A schema MUST NOT declare `context.record_date` or `context.schema_version` in
`context.roots`: the environment is their only channel, so a declaration could only shadow or
contradict the value every expression already reads.

## 2. Declared context roots

[CTX-2.1.1] A schema declares context roots as a flat list of `{ path, primitive, nullability }` under
`context.roots`. A nested member is declared by its own full dotted path. The list is a set: two roots
with the same `path` describe one root twice, so the compiler MUST reject the declaration rather than
let the second shadow the first.

[CTX-2.1.2] Context is read-only. An expression MUST NOT write to a context path, and a rule MUST NOT
declare a compute or defaultCompute target that resolves into context. The compiler MUST reject such a
rule.

[CTX-2.1.3] Context hydration is the host's responsibility. A root hydrated from a synchronised source
is marked with `origin: 'sync'`; a root passed into a stateless call is supplied in the input. Axiom
does not fetch, persist or authorise context.

[CTX-2.1.4] A root declared `nullability: 'required'` MUST be present for the evaluation to be
authoritative: if it is absent, every read of _that root_ is `UNKNOWN`, not absent, so an expression
that depends on it is `UNKNOWN` instead of silently evaluating against an empty context. A root
declared `nullability: 'optional'` is legitimately absent and reads as absent, so `present()` is
`false` and `absent()` is `true`.

[CTX-2.1.5] A standalone guard compiled without a form — `compileExpr(src, contextSchema)` — has no
record. Reading a record field in such an expression is a compile error; only context roots and
literals are in scope.

[CTX-2.1.6] A root that declares no `nullability` is `required`. An undeclared nullability MUST NOT be
read as "legitimately absent": a missing integration would then satisfy `absent()`, pass a
completeness check and report a value the evaluation never saw, which is the failure mode
`CTX-2.1.4` exists to prevent. The wire shape keeps `nullability` optional so an author is not forced
to write it, but omitting it opts into the conservative reading rather than the permissive one.

[CTX-2.1.7] A context read is a dependency edge. An implementation that recomputes on change MUST
treat a rule that reads `context.<root>` as depending on that root: changing the root recomputes
that rule and its dependent closure, and changing a different root MUST NOT. Discarding a context
path when deriving dependencies (treating it as neither a field nor a dependency) leaves the
session stale or forces a global invalidation, and both fail this clause. The runtime's dependency
report exposes the context reads beside the record reads for exactly this reason.

## 3. Input states

[CTX-3.1.1] Four states are distinct and MUST NOT be conflated: **absent** (the key is not present),
**null** (the key is present with an explicit empty value), **redacted** (the server withheld the value
from this device) and **unreadable** (the value exists but access forbids reading it).

[CTX-3.1.2] A read of an absent path yields absent. A read of an explicit `null` yields `null`. A read
of a redacted path yields `DEFERRED`. A read of an access-denied path yields `UNKNOWN` and records
`ACCESS_DENIED`.

[CTX-3.1.3] `redacted` is per `(fieldId, rowKey?)`. Redaction of a container does not imply redaction
of its members and vice versa; each read is resolved independently.

[CTX-3.1.4] A redacted value MUST be indistinguishable from a value this device simply does not hold,
with one deliberate exception: a read of it is `DEFERRED` rather than `UNKNOWN` (`EXPR-9.1.8`), so the
report says a server-tier answer exists. `present()` and `absent()` are both `false` for it
(`EXPR-9.1.4`, `EXPR-9.1.5`), so an expression MUST NOT learn whether the value exists, is empty, or
would have passed a check.

[CTX-3.1.5] Only `??` consumes `null` and absent (see `spec/semantics/expr-v1.md` `[EXPR-9.1.3]`).
No operator coerces `UNKNOWN` or `DEFERRED` into a value, and no operator treats `null` as `false`,
`0` or `""`.

[CTX-3.1.6] A context value is a wire value of the declared root's primitive, and every context value
an evaluation reads MUST be validated against that declaration through the canonical wire reader
(`spec/semantics/model-v1.md` `MODEL-7.1.1`, `MODEL-7.1.2`) before any construct sees it. A value
outside the contract — a JSON number in a `decimal` root, a non-canonical spelling, a `money` record
whose members do not match, a date the calendar does not have — is refused with `ENGINE_ERROR`
naming the root, never repaired and never handed on as though it were the declared value. Context is
a read channel like the record, so the same boundary check applies to it, and validation happens once
per root per evaluation.

## 4. The declared record date

[CTX-4.1.1] The record date is a host-supplied `date` in the environment. Rules that need "today"
MUST read the record date; an implementation MUST NOT derive it from an instant or from a clock. An
expression reads it as the reserved root `context.record_date` (`CTX-1.2.1`), which answers `UNKNOWN`
when the caller supplied none.

[CTX-4.1.2] Lookup tables with `binding: 'data'` resolve against an `asOf` date. A `lookup` or
`decide_keys` call names one (`EXPR-15.1.4`); an `in_set` call may name one and otherwise resolves
against the record date. A caller that omits both gets `STALE_DATA`, never a silently chosen date.
