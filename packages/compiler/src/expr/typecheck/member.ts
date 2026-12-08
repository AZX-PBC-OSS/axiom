import type { CallNode } from '@azx-pbc/axiom-runtime';
import { withArticle } from '../../article.js';
import { boundedDiagnosticLabel } from '../values/code-points.js';
import type { CheckContext } from './context.js';
import type { StaticType } from './types.js';
import { descendType } from './paths.js';
import { isPrimitive, primitiveType, typeName } from './types.js';

/**
 * `member(record, "name")`: one member of a record an expression produced.
 *
 * The postfix source form is `lookup(t, [k]).col`, which the parser lowers to this call so
 * the closed AST keeps its one record-read shape. A path already reads a declared record's
 * member; this is the form a *computed* record needs, and the type is the member the
 * declaration states, so a misspelt column is a compile error naming the repair.
 *
 * When parsed from postfix `.length` and the receiver is a string or list, the checker rewrites
 * the call in place to `len(base)` so `.length` sugar works on expressions without shadowing a
 * record member genuinely named `length`.
 */
export function memberType(ctx: CheckContext, node: CallNode): StaticType {
  const base = node.args[0];
  const name = node.args[1];
  if (base === undefined || name === undefined) {
    throw ctx.mismatch(node, '`member` requires a record and a member name');
  }
  if (name.kind !== 'literal' || typeof name.value !== 'string') {
    throw ctx.mismatch(
      name,
      '`member` requires a quoted member name, such as `lookup(t, [k]).col`',
    );
  }
  const type = ctx.check(base);
  if (
    name.value === 'length' &&
    ctx.isLengthProperty(node) &&
    (type.kind === 'list' || isPrimitive(type, 'string'))
  ) {
    Object.assign(node, { op: 'len', args: [base] });
    return primitiveType('integer');
  }
  if (type.kind === 'list') {
    throw ctx.mismatch(
      base,
      `\`member\` reads one record, but this expression is ${withArticle(typeName(type))}; read the member inside a comprehension, such as \`max(r in lookup(t, [k]): r.${boundedDiagnosticLabel(name.value)})\``,
    );
  }
  if (type.kind !== 'record') {
    throw ctx.mismatch(
      base,
      `\`member\` requires a record, got ${typeName(type)}; \`${boundedDiagnosticLabel(name.value)}\` is not a member of ${withArticle(typeName(type))}`,
    );
  }
  if (type.open) {
    // An open record (a context root) declares no members, so the read cannot be checked
    // here. Refusing keeps a typo in a declared lookup's column from being admitted as if
    // the record were unknown.
    throw ctx.mismatch(
      base,
      `\`member\` requires a record whose members are declared, and ${withArticle(typeName(type))} declares none`,
    );
  }
  return descendType(type, [name.value], ctx.offsetOf(name));
}
