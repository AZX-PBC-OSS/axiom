import type { BuiltinOperator } from '../model/types.js';

/**
 * The built-ins a v1 document may still write but should stop writing.
 *
 * `EXPR-1.1.4` permits only additive changes within v1, so a name cannot be removed from the
 * language while a v1 artifact that uses it remains in retention. Deprecation is the step before
 * that: the compiler accepts the call and returns a `DEPRECATED_BUILTIN` warning, the runtime
 * keeps answering it, and the generated reference page marks it. Removal is an `exprVersion: 2`
 * change, and the v1 evaluator must still answer the name while v1 artifacts are retained.
 *
 * The registry is the single source for the compiler warning and the documentation marker. A name
 * is keyed by `BuiltinOperator`, so a typo or a name that is not in the closed set fails
 * typecheck rather than shipping a deprecation nobody can trigger.
 */
export interface DeprecatedBuiltin {
  /** The callable name the compiler warns about. */
  readonly name: BuiltinOperator;
  /** The source form an author should write instead. */
  readonly replacement: string;
  /** Why the name is being retired, in one sentence an author can act on. */
  readonly reason: string;
  /** The package version that first deprecated the name. */
  readonly since: string;
}

/**
 * The names deprecated within Expr v1.
 *
 * `member` is the first entry. The postfix read (`lookup(t, [k]).col`) is the author surface the
 * grammar defines (`EXPR-7.1.5`); the direct `member(record, "name")` call is the AST form that
 * surface lowers to. An author who spells the call is writing an internal node by hand, so the
 * compiler points at the source form and still compiles the expression.
 */
export const DEPRECATED_BUILTINS: readonly DeprecatedBuiltin[] = [
  {
    name: 'member',
    replacement:
      'a postfix member read such as `lookup(t, [k]).col`, or a member path such as `f_record.f_name`',
    reason: 'the direct call is the compiled form, not the authoring form',
    since: '0.0.1',
  },
];
