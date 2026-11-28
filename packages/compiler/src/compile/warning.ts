import type { CompileDiagnosticCode } from '@azx-pbc/axiom-runtime';

/**
 * A warning the compiler owns rather than the runtime's diagnostic catalogue.
 *
 * These name a construct whose only possible effect is none (`EMPTY_STEP`, `UNUSED_FIELD`).
 * They are advice, not refusals: the runtime never evaluates them, so they are not part of
 * `COMPILE_DIAGNOSTIC_CODES`; a host renders them beside the artifact exactly as it renders the
 * runtime's warnings.
 */
type CompilerWarningCode = 'EMPTY_STEP' | 'UNUSED_FIELD' | 'NESTED_ARRAY_INERT';

/**
 * One finding a compile reports without refusing the document.
 *
 * A warning is not a `SchemaDiagnostic`: `ok` is decided by diagnostics alone, so a deprecated
 * built-in or an aggregate that may decide nothing must not turn into a compile failure. The
 * shape is deliberately the same members a diagnostic carries — code, path, detail, suggestion
 * and the source offset an editor underlines — so a host can render both lists with one routine
 * while branching on the list they arrived in.
 */
export interface CompileWarning {
  /**
   * The warning code the compiler can report: a deprecated built-in (`DEPRECATED_BUILTIN`), a
   * fold that is legal but undecided on an empty list (`UNDECIDED_AGGREGATE`), a `required`
   * array that admits an empty list (`REQUIRED_ON_ARRAY`), an unsatisfiable or redundant
   * condition (`UNSATISFIABLE_CONDITION`, `REDUNDANT_CONDITION`, `CONSTANT_COMPARISON`,
   * `REQUIRED_NEVER_VISIBLE`), or one of the compiler's own dead-weight codes (`EMPTY_STEP`,
   * `UNUSED_FIELD`, `NESTED_ARRAY_INERT`). The language vocabulary is the runtime's; the
   * dead-weight codes are the compiler's because the runtime never evaluates them.
   */
  readonly code:
    | Extract<
        CompileDiagnosticCode,
        | 'DEPRECATED_BUILTIN'
        | 'UNDECIDED_AGGREGATE'
        | 'REQUIRED_ON_ARRAY'
        | 'CONSTANT_COMPARISON'
        | 'UNSATISFIABLE_CONDITION'
        | 'REDUNDANT_CONDITION'
        | 'REQUIRED_NEVER_VISIBLE'
      >
    | CompilerWarningCode;
  /** Where in the document, as `$.rules[0].expr`. */
  readonly path: string;
  /** The concrete cause, naming the deprecated name and the form to write instead. */
  readonly detail: string;
  /** The catalogue's message key, so a host renders the warning in its own locale. */
  readonly messageKey: string;
  /** The source spellings the warning names as a repair, when one can be offered. */
  readonly suggestions: readonly string[];
  /** The 0-based UTF-16 offset of the call in its expression source. */
  readonly offset?: number;
  /** The offset indexes the expression carried in one slot, not the document bytes. */
  readonly offsetSource?: 'expression';
}
