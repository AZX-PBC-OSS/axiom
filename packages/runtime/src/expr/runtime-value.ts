import type { Undetermined, WireValue } from '../model/types.js';

/**
 * A value the evaluator can hold: a canonical wire value or a frozen sentinel.
 *
 * The type lives apart from `builtins.ts` because the ordering and list-fold modules take it as
 * an operand while `builtins.ts` calls them: a type-only edge back to `builtins` would still couple
 * the two modules into a cycle, and a declaration file that names the caller is a cycle even when
 * no byte runs.
 */
export type RuntimeValue = WireValue | Undetermined;
