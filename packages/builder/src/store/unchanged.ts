import { isRecord } from '@azx-pbc/axiom-runtime';

/**
 * Whether two authored values state the same content.
 *
 * Every command builds a new tree and shares every untouched subtree with the document it was
 * handed, so this walk stops at the first identical subtree: an edit that restates one member
 * visits that member's path and no other, and the whole document is never serialised to decide a
 * no-op. A document is plain data by construction (no `Date`, `Map` or class instance survives the
 * restricted JSON profile), so reference identity for subtrees and structural equality for leaves
 * is the whole comparison.
 */
export function unchanged(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!unchanged(left[index], right[index])) return false;
    }
    return true;
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const members = Object.keys(left);
  if (members.length !== Object.keys(right).length) return false;
  for (const member of members) {
    if (!Object.hasOwn(right, member) || !unchanged(left[member], right[member])) return false;
  }
  return true;
}
