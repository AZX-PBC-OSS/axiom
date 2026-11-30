# ADR 0001: Axiom Expr v1, and why it is not CEL

- **Status:** Accepted (2026-11-20)
- **Supersedes:** the earlier assumption that rules would be written in an off-the-shelf expression
  language
- **Applies to:** every form rule, check, computed value, and evidence predicate

## Context

One expression language has to serve interactive web portals, offline mobile forms, and backend
transactions with identical results on all three. The rules it expresses are standard validation and
completeness checks over a declared record: "this value is in range", "a signature is required once
an amount is claimed", "submission is blocked while any blocking check is unresolved".

Axiom requires three properties that rarely coexist in off-the-shelf expression engines:

1. **Exact decimal and money arithmetic.** Amounts are stored in minor units and compared,
   subdivided, and reported without floating-point rounding surprises.
2. **Civil dates with no time zone.** A record date is the calendar date where the work happened.
   Deriving it from a UTC instant would shift it across midnight for some users.
3. **Four outcomes, not two.** A check can be _unknown_ because a required local field is missing,
   or _deferred_ because it is a server-tier check the device cannot run. Collapsing either into
   "failed" blocks valid work; collapsing either into "passed" bypasses an unverified safety check.
   A missing local field must take precedence over a deferred server check.

The runtime also runs on Hermes (which lacks `Intl.PluralRules`), on devices that stay offline for
hours, and in browser bundles that must exclude the compiler.

## Decision

We own the language. Axiom Expr v1 is defined normatively in `spec/semantics/expr-v1.md`, backed by
a conformance corpus in `spec/corpus/`, generated reference documentation, and a version-stamped
`exprVersion` in every compiled artifact.

Because we own the language, a third party must be able to build a conforming implementation from
`spec/` alone, and a schema author must be able to write correct rules from `docs/expr/` alone. Both
are gated in CI.

## Options considered

| Capability needed                                      | CEL                                               | JSONLogic                    | FEEL (DMN)                                      | Axiom Expr v1                                           |
| ------------------------------------------------------ | ------------------------------------------------- | ---------------------------- | ----------------------------------------------- | ------------------------------------------------------- |
| Exact decimal, no floats                               | No native decimal type                            | No; JSON numbers are doubles | Yes (decimal-128 in a full engine)              | Yes; 34-digit exact decimal                             |
| Money with currency and scale                          | Only via custom types                             | No                           | Not first-class                                 | First-class `money` plus four helpers                   |
| Civil date, no zone                                    | No native type; needs a custom type and extension | No                           | Yes, but requires a DMN date library            | First-class `date`, pure civil arithmetic               |
| Four-outcome logic (`PASS/FAIL/UNKNOWN/DEFERRED`)      | No; a missing field is an evaluation error        | No                           | No; a missing value is a null-propagating error | Built-in four-outcome lattice                           |
| Distinguishing unknown from deferred                   | Not expressible                                   | Not expressible              | Not expressible                                 | Two distinct frozen sentinels with a defined precedence |
| Runs without a host locale database and without `eval` | Yes, if custom types are avoided                  | Yes                          | No; engines are heavy and locale-aware          | Yes by construction                                     |
| Third-party conformance suite                          | cel-go conformance (a reason to use CEL)          | Informal                     | Vendor suites                                   | Ours, gated in CI                                       |
| Ecosystem and tooling                                  | Large                                             | Small                        | DMN vendors                                     | Ours                                                    |

**CEL was rejected on fit.** CEL can be extended with custom types and functions (`Decimal`,
`PlainDate`, custom money operators, and a four-outcome result model), but an extended CEL forfeits
the two reasons to choose CEL (cel-go conformance and the surrounding ecosystem) because conformance
only covers the standard type system, not a custom dialect.

**JSONLogic was rejected because JSON numbers are binary doubles.** An expression language whose
numbers cannot represent `0.1` exactly cannot handle financial amounts accurately.

**FEEL was rejected on runtime weight and semantics.** A conforming FEEL engine brings a DMN runtime,
locale-aware formatting, and a large surface to pin, audit, and ship to devices. FEEL has no concept
of server-deferred checks, and its null propagation does not enforce our fail-closed precedence.

## Consequences

- Every compiled artifact includes `exprVersion: 1`. Any semantic change requires a new version and
  a retained v1 evaluator while v1 artifacts remain in retention.
- `expr-v1.md` includes stable clause identifiers cited by the conformance corpus; uncovered clauses
  fail CI.
- Diagnostics are a fixed catalogue. Adding a problem code is a specification change.
- Only additive changes are permitted within v1 (new built-ins and diagnostics). Anything that
  changes an existing result requires v2.
- The built-in registry in the runtime is the single source for generated reference pages, and the
  specification governs if they ever disagree.

## What would make us revisit this decision

- **A standard language gains the three missing properties** (exact decimal, civil date, and a
  four-outcome model) as _normative_ semantics with a conformance suite. At that point, a standard
  dialect would be cheaper than ownership.
- **Two independent conforming implementations exist** for our specification, proving the spec is
  complete enough to keep ownership costs low.
- **Maintenance cost becomes excessive** (for example, if documentation and corpus drift repeatedly
  escapes CI, or if authors cannot learn the language from `docs/expr/`).
- **An app needs to embed rules it cannot recompile**, such as a third-party rule authoring surface.
