import { AxiomError } from '../../model/errors.js';
import type { ExprNode } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { descendMember } from './binder.js';
import { ABSENT, valueOf } from './value.js';
import type { Evaluated } from './value.js';

/** The evaluator operations a member read of a computed record needs. */
export interface MemberContext {
  evaluate(node: ExprNode): Evaluated;
}

/**
 * `member(record, "name")`, the lowering of `lookup(t, [k]).col`.
 *
 * The base is evaluated first, so a sentinel propagates and a null record lifts to `UNKNOWN`
 * rather than being read as absent. A member the value does not hold is `ABSENT` — the same
 * answer a path gives — so `??` and presence can tell "no such member" from "unreadable".
 */
export function memberCall(context: MemberContext, args: readonly ExprNode[]): Evaluated {
  const [baseNode, nameNode] = args;
  if (args.length !== 2 || baseNode === undefined || nameNode === undefined) {
    throw new AxiomError('ENGINE_ERROR', 'member takes a record and a member name');
  }
  if (nameNode.kind !== 'literal' || typeof nameNode.value !== 'string') {
    throw new AxiomError('ENGINE_ERROR', 'member requires a quoted member name');
  }
  const name = nameNode.value;
  const base = context.evaluate(baseNode);
  if (base.kind === 'absent') return ABSENT;
  if (isUndetermined(base.value)) return base;
  // `null` is the empty value, so the member read is undecided rather than absent
  // (`EXPR-5.1.12`): the record may exist on another device.
  if (base.value === null) return valueOf(UNKNOWN);
  return descendMember(base, [name], name);
}
