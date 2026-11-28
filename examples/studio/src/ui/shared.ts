/**
 * Joins class names without a dependency. `false` and `null` are the two values a conditional
 * expression naturally produces, so they are accepted rather than filtered at every call site.
 */

export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  return parts
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ');
}
