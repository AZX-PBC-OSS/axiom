/**
 * Descriptor restoration for suites that install a host property.
 *
 * A suite that replaces `URL.createObjectURL` or removes a global owns what it did there until it
 * puts the property back exactly. Restoring the value alone is not enough: defining a fresh
 * descriptor drops the original's `writable` and `enumerable`, and a property that did not exist
 * must be deleted rather than left behind as `undefined`. Either mistake survives per-file
 * isolation, and in a shared worker it reaches the next file the worker runs.
 */

/**
 * Puts `target[key]` back to `descriptor`, or removes the property when it never existed.
 *
 * A caller captures the descriptor with `Object.getOwnPropertyDescriptor` before installing its
 * own and passes the result here on every exit path, so an absent property stays absent.
 */
export function restoreProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(target, key);
    return;
  }
  Object.defineProperty(target, key, descriptor);
}
