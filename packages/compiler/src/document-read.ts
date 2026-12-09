/**
 * Whether `value` is a list, leaving each element for the caller to narrow.
 *
 * `Array.isArray` narrows an `unknown` to `any[]`, which lets an unchecked element stand in for a
 * document or wire value further down. Naming the check keeps the elements `unknown` so a caller
 * walks them with `isRecord` or `textAt`, and keeps a caller's own element type when it already
 * holds one.
 */
export function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/** A member every stage reads from the validated document, without asserting its shape. */
export function listAt(record: Record<string, unknown>, key: string): readonly unknown[] {
  const value = record[key];
  return isUnknownArray(value) ? value : [];
}

export function textAt(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}
