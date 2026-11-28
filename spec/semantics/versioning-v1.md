# Expr versioning — the rule a future v2 must follow

**Status:** Intent, not a v1 requirement. **Applies to:** the first change to `exprVersion`; this
repository implements `exprVersion: 1` only.

This page records the rule a future version bump must follow. It adds no syntax, no artifact member
and no runtime behaviour to v1.

1. A stored artifact is frozen: it carries its AST and evaluates without a parser, so its meaning is
   the node kinds it names and the meaning those kinds had when it was compiled, and a semantic
   change introduces a new node kind or a new operator code rather than reinterpreting an existing
   one.
2. `exprVersion` governs what an author may write, not what a stored artifact means, so raising it
   changes the accepted source surface while every existing artifact keeps the meaning it was
   compiled with.
3. A document may not use syntax from a later version than it declares: an `exprVersion: 1` document
   is refused a spelling introduced in version 2, even though the parser understands it, because
   accepting it would let a v1 document recompile with a different meaning.
4. A runtime refuses an artifact whose `exprVersion` it does not support, naming the version the
   artifact states and the versions the build supports, and never evaluates a future artifact with
   today's node meanings.
5. Retention is per version: `spec/release/expr-retention.json` keeps v1's recorded surface forever,
   a v2 adds its own entry rather than editing v1's, and `spec/grammar/` carries each later version's
   grammar alongside `expr-v1.ebnf`.
