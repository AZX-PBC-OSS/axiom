import type { StaticType } from '../expr/typecheck.js';
import { booleanOutcomeMismatchDetail, isBooleanOutcome } from '../expr/typecheck/types.js';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';

/**
 * The one rule every condition slot obeys: it must produce a boolean outcome.
 *
 * A condition that compiles but has no outcome is the worst kind of artifact: it validates, it
 * ships, and every evaluation is `UNKNOWN` with an `ENGINE_ERROR`. A gate's `activeWhen` is worse
 * still, because only a definite `false` deactivates a gate — a wrong-typed condition leaves the
 * gate in force and blocks the record its author meant to release.
 *
 * `null` is legitimate: it is the empty value of every domain (`EXPR-5.1.12`) and evaluates to
 * `UNKNOWN`. Every other type is refused here, where the slot is, with the repair that names a
 * comparison rather than leaving the author to infer one.
 */
export function requireBooleanCondition(
  compilation: Compilation,
  slot: { readonly type: StaticType },
  path: string,
  label: string,
): void {
  const type = slot.type;
  if (isBooleanOutcome(type)) return;
  refuse(compilation, 'TYPE_MISMATCH', path, booleanOutcomeMismatchDetail(label, type), {
    expected: 'boolean',
  });
}
