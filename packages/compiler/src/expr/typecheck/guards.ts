import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import { isPrimitive, primitiveType } from './types.js';

/** Presence, relevance, capability and rule-reference predicates. */
export type GuardOperator =
  | 'present'
  | 'absent'
  | 'is_relevant'
  | 'has_cap'
  | 'rule_ok'
  | 'no_blocking'
  | 'rule_ok_in'
  | 'no_blocking_in'
  | 'required_in';

/**
 * A step fold names a declared step. The step id is artifact data, not a value, so it is a
 * literal and the refusal says so; whether the literal names a step the artifact declares is
 * the layout's question, answered by the engine when the gate runs.
 */
function requireLiteralStepId(op: string, operands: Operands): void {
  operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a step id');
  operands.requireLiteral(0, `\`${op}\` requires a quoted step id, such as \`${op}("s_details")\``);
}

export function guardType(op: GuardOperator, operands: Operands): StaticType {
  switch (op) {
    case 'present':
    case 'absent':
    case 'is_relevant':
      operands.requirePath(0);
      return primitiveType('boolean');
    case 'has_cap':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a capability name');
      return primitiveType('boolean');
    case 'rule_ok':
    case 'no_blocking':
      // Both name artifact data, not a value: the runner reads the literal, and a computed
      // operand can only fail at evaluation (`EXPR-15.1.7`, `EXPR-15.1.8`). A literal is
      // therefore the whole admitted form, exactly as the step folds state it.
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a quoted name');
      operands.requireLiteral(
        0,
        op === 'rule_ok'
          ? '`rule_ok` requires a quoted rule id, such as `rule_ok("r_total")`'
          : '`no_blocking` requires a quoted rule kind, such as `no_blocking("validate")`',
      );
      return primitiveType('boolean');
    case 'rule_ok_in':
    case 'no_blocking_in':
    case 'required_in':
      requireLiteralStepId(op, operands);
      return primitiveType('boolean');
  }
}
