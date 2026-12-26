/**
 * Primitive shape guards shared by the model and the expression layer.
 *
 * This module imports nothing: it is the lowest layer of the runtime, so a guard used by both a
 * wire-value normaliser and an arithmetic operation cannot create a cycle between them.
 */

/** Whether `value` is a JSON object, as opposed to an array or `null`. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether `value` is a list, leaving each element for the caller to narrow.
 *
 * `Array.isArray` narrows an `unknown` to `any[]`, which lets an unchecked element stand in for
 * a wire value further down. Naming the check keeps the elements `unknown` so a caller walks
 * them with `isRecord` or `isWireValue`, and keeps a caller's own element type when it already
 * holds one.
 */
export function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/**
 * One own data member of an untrusted object or list, or `undefined` when it is absent or an
 * accessor.
 *
 * Read through the own property descriptor so getters and proxy `get` traps are never invoked.
 */
export function ownDataValue(
  value: Readonly<Record<string, unknown>> | readonly unknown[],
  name: string,
): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, name);
  if (descriptor === undefined || descriptor.get !== undefined || descriptor.set !== undefined) {
    return undefined;
  }
  return descriptor.value;
}
