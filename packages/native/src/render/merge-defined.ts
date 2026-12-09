/**
 * Merges two slot maps while preserving outer entries whenever the inner map states `undefined`.
 *
 * Under `exactOptionalPropertyTypes: true`, callers pass `{ date: undefined }` when forwarding
 * optional props; a raw spread would erase the outer provider's slot.
 */
export function mergeDefined<T extends object>(
  outer: T | undefined,
  inner: T | undefined,
): T | undefined {
  if (inner === undefined) return outer;
  if (outer === undefined) return inner;
  const merged: { -readonly [K in keyof T]: T[K] } = { ...outer };
  for (const key in inner) {
    if (!Object.hasOwn(inner, key) || key === '__proto__') continue;
    const value = inner[key];
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}
