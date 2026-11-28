import type { CallNode } from '@azx-pbc/axiom-runtime';
import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import { isPrimitive, primitiveType } from './types.js';

/** `digest(fields, version)`: the binding a signature covers. */
export function digestType(ctx: CheckContext, node: CallNode, operands: Operands): StaticType {
  // A covered target is an identity, not a value: the list names the fields whose
  // `(fieldId, rowKey?)` the binding covers, in declared order. Its
  // members are identities of mixed domains, so the list is not one element type.
  const targets = node.args[0];
  if (targets === undefined || targets.kind !== 'list') {
    throw ctx.mismatch(
      node,
      '`digest` requires a list literal of the fields it covers; write the list',
    );
  }
  if (targets.items.length === 0) {
    throw ctx.mismatch(node, '`digest` requires at least one covered field; name one');
  }
  for (let index = 0; index < targets.items.length; index += 1) {
    const target = targets.items[index];
    if (target === undefined || target.kind !== 'path') {
      throw ctx.mismatch(
        target ?? node,
        '`digest` requires a list literal of the fields it covers; name the fields',
      );
    }
    ctx.check(target);
    // Re-read the element because check-time `.length` lowering can rewrite a string/list
    // `.length` path in place to `len(...)`, which is a computed value rather than a field identity.
    const checked = targets.items[index];
    if (checked === undefined || checked.kind !== 'path') {
      throw ctx.mismatch(
        checked ?? node,
        '`digest` requires a list literal of the fields it covers; name the fields',
      );
    }
    // A covered target's identity is the row its scope addresses: `$prev`/`$next`
    // read a neighbour's value and `$i` is a position, so none of them can name the
    // row a binding covers.
    const head = checked.path.split('.')[0];
    if (head === '$prev' || head === '$next' || head === '$i') {
      throw ctx.mismatch(
        checked,
        '`digest` covers the row its scope addresses; a neighbour or index binder cannot name one',
      );
    }
    // A covered target is a `fieldId`, which a context root is not; a signature can
    // never declare one, so binding it would produce a digest nothing can verify.
    const segments = checked.path.split('.');
    if (
      segments[0] === 'context' &&
      (ctx.fields.get('context') === undefined || ctx.contextRoots.has(segments.slice(1).join('.')))
    ) {
      throw ctx.mismatch(checked, '`digest` covers declared fields; a context root is not one');
    }
  }
  operands.requireType(1, (type) => isPrimitive(type, 'integer'), 'an integer schema version');
  return primitiveType('string');
}
