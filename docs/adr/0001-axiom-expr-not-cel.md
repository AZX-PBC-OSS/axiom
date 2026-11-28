# ADR 0001 — Axiom Expr v1, and why it is not CEL

- **Status:** Accepted (2026-11-20)
- **Supersedes:** the earlier assumption that rules would be written in an off-the-shelf expression
  language
- **Applies to:** every form rule, check, computed value and evidence predicate

## Context

One expression language has to serve interactive web portals, offline mobile forms and backend
transactions, with identical results on all three. The rules it must express are ordinary safety and
completeness checks over a declared record: "this reading is in range", "a signature is required once
an amount is claimed", "this close-out is blocked while any blocking check is unresolved".

The platform that motivates Axiom already required three properties that are unusual together:

1. **Exact decimal and money arithmetic.** Amounts are recorded in minor units and compared,
   subdivided and reported without a floating-point rounding surprise.
2. **Civil dates with no time zone.** A record date is the date where the work happened. Deriving it
   from a UTC instant would move it across midnight for some users.
3. **Four outcomes, not two.** A check can be _unknown_ because a required local reading is missing,
   or _deferred_ because it is a server-tier check the device cannot run. Collapsing either into
   "failed" blocks work that should proceed; collapsing either into "passed" lets an unverified
   safety requirement through. The two states are not interchangeable: a missing local reading must
   never hide behind a deferred server check.

The platform also runs on a JavaScript engine built without ICU, on devices that are offline for
hours, and in a browser bundle that must not contain the compiler.

## Decision

We own the language. Axiom Expr v1 is defined normatively in `spec/semantics/expr-v1.md`, with a
conformance corpus in `spec/corpus/`, generated reference documentation, and a version-stamped
`exprVersion` carried by every compiled artifact.

The obligation this creates is explicit: because we own the language, a third party must be able to
build a conforming implementation from `spec/` alone, and a non-developer administrator must be able
to write correct rules from `docs/expr/` alone. Both are CI-gated deliverables. That is the cost of
the decision, and it is paid deliberately rather than assumed away.

## Options considered

| Capability needed                                      | CEL                                               | JSONLogic                    | FEEL (DMN)                                      | Axiom Expr v1                                           |
| ------------------------------------------------------ | ------------------------------------------------- | ---------------------------- | ----------------------------------------------- | ------------------------------------------------------- |
| Exact decimal, no floats                               | No native decimal type                            | No; JSON numbers are doubles | Yes (decimal-128 in a full engine)              | Yes; 34-digit exact decimal                             |
| Money with currency and scale                          | Only via custom types                             | No                           | Not first-class                                 | First-class `money` plus four helpers                   |
| Civil date, no zone                                    | No native type; needs a custom type and extension | No                           | Yes, but requires a DMN date library            | First-class `date`, pure civil arithmetic               |
| Four-outcome logic (`PASS/FAIL/UNKNOWN/DEFERRED`)      | No; a missing field is an evaluation error        | No                           | No; a missing value is a null-propagating error | The outcome lattice is the semantics                    |
| Distinguishing unknown from deferred                   | Not expressible                                   | Not expressible              | Not expressible                                 | Two distinct frozen sentinels with a defined precedence |
| Runs without a host locale database and without `eval` | Yes, if custom types are avoided                  | Yes                          | No; engines are heavy and locale-aware          | Yes by construction                                     |
| Third-party conformance suite                          | cel-go conformance (a reason to use CEL)          | Informal                     | Vendor suites                                   | Ours, gated in CI                                       |
| Ecosystem and tooling                                  | Large                                             | Small                        | DMN vendors                                     | Ours                                                    |

**CEL was rejected on fit, not preference.** CEL can be extended: custom types can be registered and
custom functions can be declared, so a CEL carrying `Decimal`, `PlainDate`, custom money operators and
a four-outcome result model is technically expressible. But an extended CEL forfeits the two reasons
to choose CEL — cel-go conformance and the surrounding ecosystem — because conformance is defined over
the standard type system, not over a dialect. We would keep the grammar and lose the guarantee.

**JSONLogic was rejected because JSON numbers are binary doubles.** An expression language whose
numbers cannot represent `0.1` exactly cannot be the language of record for amounts.

**FEEL was rejected on runtime weight and semantics.** A conforming FEEL engine brings a DMN runtime,
locale-aware formatting and a large surface we would have to pin, audit and ship to a device. FEEL has
no notion of "deferred to the server", and its null propagation is not the fail-closed precedence this
platform needs.

## Consequences

- Every compiled artifact carries `exprVersion: 1`. A semantic change requires a new version and a
  retained v1 evaluator while v1 artifacts are in retention.
- The specification is a product, not a by-product: `expr-v1.md` carries stable clause identifiers, the
  corpus cites them, and a clause no vector exercises is a coverage finding.
- Diagnostics are a closed catalogue. A new problem code is a specification change, not an
  implementation detail.
- Only additive changes are permitted within v1: new built-ins, new diagnostics. Anything that changes
  an existing result is v2.
- The built-in registry in the runtime is the single source for generated reference pages, and the
  specification is the source for the registry. Where they disagree, the specification governs.

## What would make us revisit this decision

- **A standard language gains the three missing properties** — exact decimal, civil date and a
  four-outcome model — as _normative_ semantics rather than extension points, together with a
  conformance suite that covers them. Then a standard dialect would be cheaper than ownership.
- **Two independent conforming implementations exist** for the specification we publish. That would
  prove the specification is complete enough that ownership costs little, which strengthens rather
  than weakens the decision.
- **The maintenance cost becomes measurable** — for example, if documentation and corpus drift
  repeatedly escapes the gates, or if a rule author cannot be taught the language from `docs/expr/`.
  That would be evidence the ownership obligation is not being met, and the answer would be to fix the
  obligation, not to swap the language.
- **A host needs to embed rules it cannot recompile**, for example a third-party rule authoring
  surface. That argues for a standard, and would be a genuine reason to reconsider.
