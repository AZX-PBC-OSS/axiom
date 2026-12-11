# ADR 0004: Bounded ECMAScript regex preflight

- **Status:** Accepted (2026-12-11)
- **Authors:** anyone writing `matches` in a rule, and anyone hosting the runtime on a device whose
  renderer thread a form must not freeze. Implementers read on.
- **Applies to:** `matches` in `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-compiler`
- **Normative clauses:** `EXPR-14.1.12` to `EXPR-14.1.14`

## Context

`matches(s, pattern, flags?)` hands the host's regular-expression engine (`RegExp.prototype.test`)
a pattern an author wrote, or a document computed, and a subject a record carries. Three facts make
the naive call indefensible on a device:

1. **The engine has no deadline.** ECMAScript exposes no way to bound how long `test` runs, and the
   classic catastrophic shapes, `(a+)+` or `(a|ab)+`, send a modern engine into exponential
   backtracking. A form that freezes the renderer thread, or a server report that never returns, is
   the failure, and it is reachable from one authored rule.
2. **A pattern can arrive as a value.** Compile time can refuse a literal pattern, but a pattern
   read from a field is data the evaluator sees only at call time, so a compile-time scan alone
   leaves the same exponential shape reachable.
3. **Subjects are unbounded.** A record field can carry a document's entire text, and backtracking
   cost grows with subject length even for a pattern that is ordinary on short inputs.

`ascii_match` already answers the bounded ASCII subset (`EXPR-14.1.4`), and it stays: its pattern
cap, its ASCII-only classes and its rejection of backreferences and lookaround are a smaller, more
predictable contract than `matches` needs. `matches` adds the full Unicode dialect (`EXPR-14.1.12`),
which is exactly the surface where the host engine's unboundedness has to be answered some other
way.

## Decision

`packages/runtime/src/expr/regex.ts` owns the preflight. Every `matches` call is checked before
the engine runs, and a refused call returns a named value-stated refusal
(`invalid-flags`, `invalid-pattern`, `unsafe-pattern`, `subject-too-long`) rather than throwing
an error or silently answering.

**One dialect.** The compiled pattern always carries the `u` flag, so `\p{L}`, `\p{Script=Han}` and
an astral character are one expression each and the answer never depends on the host locale. The
only other flags the language admits are `i`, `m` and `s`, with no duplicates (`EXPR-14.1.12`);
`g`, `y` and `d` describe state or indices a boolean test has no use for. The runtime canonicalises
admitted flags into `ims` order so `im` and `mi` share one cache key downstream.

**A bounded subject.** A subject longer than `REGEX_SUBJECT_LIMIT` (4,096) code points is refused
before the engine runs, with a detail that states the measured length and the limit
(`EXPR-14.1.14`). The answer is never a silent `false` and never a timeout.

**A static ambiguity scan.** `unsafePattern` walks the pattern source the way the parser will,
tracking escapes and character classes so `[{]` is not read as a group, and refuses the shapes an
author writes by accident and an engine cannot escape. `EXPR-14.1.13` requires two of them:

- a repeated group whose body contains a variable quantifier, `(a+)+`, `(\w*)*`, `(a?)+`;
- a repeated group whose alternation has a branch that can match another branch's prefix, `(a|ab)+`.

The scan refuses a third shape the clause does not name:

- a run of adjacent variable quantifiers whose operands can match the same text, `a?a?`, `\d*\d*`.

A run of overlapping variable quantifiers partitions the same text more than one way with no group
to carry the repetition, and each added quantifier multiplies the splits the engine tries, so the
scan refuses it beside the two the clause states. That is a conservative runtime addition rather
than a spec reading: the clause does not name the shape, and a computed pattern would otherwise
reach the engine with only the work ceiling left to refuse it. Writing the third family into
`EXPR-14.1.13` is a change for that document's owner; this record states what the runtime does.

The compiler runs the same scan on a literal pattern at compile time
(`packages/compiler/src/expr/typecheck/strings.ts`). When the scan proves one of these ambiguities,
the diagnostic names the construct and the repair. A pattern that arrives as a value cannot be
refused at compile time; the
evaluator runs the same scan at call time and reports the refusal as `ENGINE_ERROR` at the call's
path. Compile and evaluation therefore state one rule with one implementation, and a computed
pattern has no gate the literal next to it lacks.

**A per-call work ceiling.** A scan that names only the classic shapes can always be beaten by a
shape it does not name, so the preflight never relies on it alone. The parsed pattern is composed
into an affine work profile (a per-start-position overhead plus a subject-length multiplier,
saturating so the arithmetic cannot overflow), multiplied by the start positions the search will
try, `subjectLength + 1` for an unanchored pattern, one for a pattern anchored at start without
`m`. A bound above `REGEX_MATCH_WORK_LIMIT` (24,000,000) backtracking steps is refused as
`unsafe-pattern` before the engine runs. The bound is computed from the pattern source and the
subject length, not measured after the fact, so a hostile computed pattern is refused instead of
spending a request's latency.

**A bounded compile cache.** Compiled `RegExp` objects are cached per canonical `(pattern, flags)`
pair, least-recently-used evicted past `REGEX_CACHE_LIMIT` (256) entries, so an item-scoped rule
over a thousand rows compiles one pattern and tests a thousand subjects. The cache is bounded
because a document can write an unbounded number of distinct computed patterns, and a process-global
map an input can grow is a leak.

**One refusal vocabulary across engines.** A host `SyntaxError` message is engine-specific text that
would reach `report.diagnostics[].params.detail` and therefore `reportHash`, so an unparseable
pattern refuses with a fixed detail while the parse failure's own message stays out of the report.
Two devices that disagree on the engine's wording still agree on the report hash.

**The trade-off is stated, not hidden.** The static scan is deliberately conservative and refuses
only constructs it can name, so it has false positives: a pattern whose repeated group is provably
disjoint can still be refused when the scan cannot prove it. The work ceiling is deliberately
conservative too, so an ordinary pattern can be refused on a long subject when its estimated bound
crosses the budget. Neither gate is a proof of safety; a pattern both gates admit is still executed
by an engine without a deadline. That residue is accepted because the alternative, running an
unbounded engine on the renderer's thread whenever the scan is silent, is the failure this
preflight exists to prevent. Refusal details distinguish offending flags, invalid syntax, unsafe
constructs and measured bounds. The three ambiguity-family messages and the work-budget message
also name a repair, so an author can rewrite the pattern instead of fighting the gate.

## Options considered

- **Run the engine on a worker thread with a timeout.** Rejected: the runtime is I/O-free and runs
  on Hermes, where worker support and message-passing latency are not assumptions a synchronous
  evaluation function can make, and a timeout that fires leaves no answer the report can state.
- **Ship a regex engine with a deadline (RE2, linear-time matchers).** Rejected: none runs on
  Hermes, the backtracking dialect this language states is ECMAScript (`EXPR-14.1.12`), and a
  lookbehind or backreference-free subset would be a second dialect to document against the spec.
- **Bound the subject only.** Rejected: exponential backtracking is reachable on a 4,096-code-point
  subject, so the subject cap alone moves the failure rather than removing it.
- **Refuse every quantifier nest conservatively and skip the work ceiling.** Rejected: the work
  estimate is what bounds the shapes the scan cannot name, and a gate that refuses only what it can
  name leaves the computed-pattern path unbounded.

## Consequences

- Every `matches` call is preflighted before the engine runs: subject cap, structural scan and
  work ceiling, in that order, and the refusal is a named value the report carries. The work
  ceiling is an admission estimate, not a deadline that interrupts the host engine.
- `packages/runtime/src/__tests__/regex-work-bounds.test.ts` verifies the gates: start-position
  accounting, flag-dependent refusals, disjoint and anchored admissions, and realistic patterns at
  the full subject cap, with `packages/runtime/src/__tests__/expr-regex-nesting.test.ts` and
  `packages/runtime/src/__tests__/regex-sequential-optionals.test.ts` covering the structural
  scan's nesting and adjacency rules.
- The compiler and the evaluator share one scan and one flag canonicaliser, so a literal and a
  computed pattern are judged by the same rule and a diagnostic a compiler emits names the same
  construct the evaluator would refuse.
- A pattern the scan wrongly refuses is a false positive the author resolves by simplifying the
  pattern; the refusal names the repair, and no silent false answer or host freeze is ever on the
  path the wrong refusal replaces.

## What would make us revisit this decision

A runtime that grows a real deadline or a linear-time matching primitive on every target this
language ships to (V8, Hermes, JSC) would let the work ceiling become an enforced budget instead of
a preflight estimate, and the static scan could narrow to a compatibility shim. Until then, a
reported false positive whose correct pattern the scan cannot admit is the signal to extend the
scan's grammar, not to relax the ceiling.
