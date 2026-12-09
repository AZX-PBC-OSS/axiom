/**
 * A partial override bag whose inner properties admit explicit `undefined` under
 * `exactOptionalPropertyTypes: true`.
 *
 * A caller forwarding optional props (`{ cancel: props.cancel }`) produces `{ cancel: undefined }`
 * rather than omitting the key. Typing override bags with `PartialUndefined<T>` lets those
 * callers typecheck cleanly while `mergeDefined` skips `undefined` entries so defaults are never
 * clobbered.
 */
export type PartialUndefined<T> = {
  readonly [K in keyof T]?: T[K] | undefined;
};

/**
 * Shallow-merges `overrides` onto `defaults`, ignoring any own property whose value is
 * `undefined` so an explicit `{ key: undefined }` preserves the default rather than clobbering it.
 */
export function mergeDefined<T extends object>(
  defaults: T,
  overrides: PartialUndefined<T> | undefined,
): T {
  if (overrides === undefined) return defaults;
  const merged: { -readonly [K in keyof T]: T[K] } = { ...defaults };
  for (const key in overrides) {
    if (!Object.hasOwn(overrides, key) || key === '__proto__') continue;
    const value = overrides[key];
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}
