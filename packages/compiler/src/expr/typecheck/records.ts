import type { CallNode, ExprNode } from '@azx-pbc/axiom-runtime';
import { boundedDiagnosticLabel } from '../values/code-points.js';
import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import { primitiveType, staticTypeOf, typeName, unify } from './types.js';

/** The record built-ins a closed record admits. */
export type RecordOperator = 'keys' | 'values';

/** The expression a refusal names, in the shape the author wrote. */
function describeExpression(node: ExprNode): string {
  if (node.kind === 'path') return `\`${boundedDiagnosticLabel(node.path)}\``;
  if (node.kind === 'call') return `\`${node.op}(…)\``;
  return `a \`${node.kind}\` expression`;
}

/**
 * `keys(record)` and `values(record)`: the members a closed record declares.
 *
 * A closed record's members are known, so both operations are total and statically typed. A
 * record-typed context root is open (`CTX-1.2.1`): it declares no members, so `keys` would have
 * to invent them from the record that happens to arrive, and `values` would have no element
 * domain to state. Both are refused, and the refusal names the expression that produced the
 * open type rather than the operator alone.
 *
 * `keys` is `list<string>` in declaration order. `values` uses the language's existing common
 * type for its element: every member must unify with every other, so `integer` and `decimal`
 * become `list<decimal>` (the type `EXPR-6.1.6` already gives a list of both), two money
 * spellings must agree, and a record holding text beside an integer is refused because there is
 * no one domain a caller could aggregate or compare. The rule is stated once here and in the
 * reference page; a later member type cannot quietly become a second rule.
 */
export function recordType(
  ctx: CheckContext,
  op: RecordOperator,
  node: CallNode,
  operands: Operands,
): StaticType {
  const base = operands.nodeAt(0);
  const type = ctx.check(base);
  if (type.kind !== 'record') {
    throw ctx.mismatch(
      base,
      `\`${op}\` requires a record, got ${typeName(type)}; a record is a declared \`record\` field, a row, or a lookup result`,
    );
  }
  if (type.open) {
    throw ctx.mismatch(
      base,
      `\`${op}\` requires a record whose members are declared, and ${describeExpression(base)} is an open record (a record-typed context root declares no members); read a declared \`record\` field, an array row, or a lookup result`,
    );
  }
  if (op === 'keys') {
    return { kind: 'list', element: primitiveType('string'), open: false };
  }
  const [first, ...rest] = type.fields;
  if (first === undefined) {
    throw ctx.mismatch(
      base,
      `\`values\` requires a record with at least one declared member, and ${describeExpression(base)} declares none`,
    );
  }
  let agreed = staticTypeOf(first);
  for (const field of rest) {
    const member = staticTypeOf(field);
    const unified = unify(agreed, member);
    if (unified === undefined) {
      throw ctx.mismatch(
        base,
        `\`values\` requires every member of ${describeExpression(base)} to share one type, but \`${first.fieldId}\` is ${typeName(agreed)} and \`${field.fieldId}\` is ${typeName(member)}; read the members by name instead`,
      );
    }
    agreed = unified;
  }
  return { kind: 'list', element: agreed, open: false };
}
