import { isRecord } from '@azx-pbc/axiom-runtime';

/**
 * Helpers for accepting caller-constructed input objects under `exactOptionalPropertyTypes: true`
 * while keeping canonical serialized shapes free of explicit `undefined` members.
 */

/**
 * Widens every declared optional property on a flat object shape `T` to also admit `| undefined`,
 * leaving index signatures (such as `Readonly<Record<string, WireValue>>`) and required members
 * untouched.
 *
 * Kept intentionally non-recursive so recursive domain shapes (such as `CompiledField`) compose
 * through explicit derived interfaces instead of triggering TypeScript's deep-instantiation limit.
 */
export type AllowUndefinedOptionals<T extends object> = {
  readonly [K in keyof T]: string extends K
    ? T[K]
    : number extends K
      ? T[K]
      : symbol extends K
        ? T[K]
        : Record<never, never> extends Pick<T, K>
          ? T[K] | undefined
          : T[K];
};

/** Distributive form of `AllowUndefinedOptionals` for discriminated unions of object shapes. */
export type AllowUndefinedOptionalsUnion<T> = T extends object ? AllowUndefinedOptionals<T> : T;

/** Whether `value` is a plain JSON-like object rather than a class instance or array. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Copies the first `end` keys of `source` as own enumerable data properties onto a fresh object. */
function copyPrefix(
  source: Record<string, unknown>,
  keys: readonly string[],
  end: number,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let index = 0; index < end; index += 1) {
    const key = keys[index];
    if (key === undefined) continue;
    Object.defineProperty(out, key, {
      value: source[key],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/**
 * Strips own enumerable properties whose value is `undefined` from plain objects and arrays
 * recursively, preserving object identity and allocating nothing when no member is `undefined`.
 *
 * Preserving identity on the clean fast path keeps `WeakMap` caches keyed by declaration objects
 * warm when callers already supply canonical JSON-safe inputs.
 */
export function stripUndefinedMembers(value: unknown, seen: Set<object> = new Set()): unknown {
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    let next: unknown[] | undefined;
    for (let index = 0; index < value.length; index += 1) {
      const item: unknown = value[index];
      const stripped = stripUndefinedMembers(item, seen);
      if (stripped !== item) {
        next ??= value.slice(0, index);
      }
      if (next !== undefined) next.push(stripped);
    }
    seen.delete(value);
    return next ?? value;
  }
  if (!isPlainRecord(value)) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.keys(value);
  let next: Record<string, unknown> | undefined;
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    if (key === undefined) continue;
    const entry = value[key];
    if (entry === undefined) {
      next ??= copyPrefix(value, keys, index);
      continue;
    }
    const stripped = stripUndefinedMembers(entry, seen);
    if (stripped !== entry && next === undefined) {
      next = copyPrefix(value, keys, index);
    }
    if (next !== undefined) {
      Object.defineProperty(next, key, {
        value: stripped,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  seen.delete(value);
  return next ?? value;
}

/**
 * Converts a caller-supplied input shape whose optional members admit `| undefined` into canonical
 * `T` by omitting explicit `undefined` optional members recursively.
 */
export function normalizeInput<T>(value: unknown): T {
  // Removing every own `undefined` optional property from the caller input restores
  // the exact canonical `T` shape; this is the single boundary wrapper for that invariant.
  return stripUndefinedMembers(value) as T;
}
