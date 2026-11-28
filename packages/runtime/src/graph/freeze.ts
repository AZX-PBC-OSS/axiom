import type { CompiledSchema } from '../model/schema.js';
import { isRecord } from '../model/values.js';

/**
 * Freezing one artifact in place before its facts are derived from it.
 *
 * A dependency derivation caches its answer against the artifact's identity, and a report handed
 * to a caller is the artifact's own subtrees rather than copies. Both are sound only while the
 * artifact cannot change, so the first derivation freezes the whole tree — every nested object,
 * once per object, which is what makes the walk linear rather than re-freezing a shared subtree.
 *
 * The set of frozen artifacts is what keeps a second derivation from walking the tree again: an
 * artifact the compiler emitted was frozen when its own inspection ran.
 */

const FROZEN_ARTIFACTS: WeakSet<CompiledSchema> = new WeakSet();

/**
 * Freezes everything reachable from one artifact, refusing the node-level shortcut `freezeTree`
 * takes.
 *
 * `freezeTree` returns at any node `Object.isFrozen` reports, which is sound for a tree it froze
 * itself — children are frozen before their parent, so a frozen node is already whole — but not
 * for a tree someone else froze shallowly: the root is skipped, its members are never visited,
 * and the identity-keyed caches below would then answer for a tree that can still change. This
 * guard runs once per artifact, so the unconditional walk costs one pass over the declarations
 * and cannot be short-circuited by a caller's `Object.freeze`.
 */
function freezeWhole(value: unknown, seen: WeakSet<object>): void {
  if (typeof value !== 'object' || value === null) return;
  if (!Array.isArray(value) && !isRecord(value)) return;
  // A cycle is not something an artifact can be canonicalised with, but it must not turn this
  // walk into a stack overflow: the seen set makes the walk total.
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) freezeWhole(item, seen);
  } else {
    for (const member of Object.values(value)) freezeWhole(member, seen);
  }
  Object.freeze(value);
}

/** Freezes `compiled` and everything below it, once per artifact. */
export function freezeArtifact(compiled: CompiledSchema): void {
  if (FROZEN_ARTIFACTS.has(compiled)) return;
  freezeWhole(compiled, new WeakSet());
  FROZEN_ARTIFACTS.add(compiled);
}
