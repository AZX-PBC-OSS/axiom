/**
 * Stable keys for one derived list.
 *
 * The item's own identity is the key, so a reorder moves the existing node rather than painting a
 * different entry into it. Two items identical in identity are interchangeable, so the second gets
 * an occurrence suffix instead of the position: a reorder among distinct items renumbers nothing.
 * The index travels beside the key because a control that removes one entry acts on the position
 * the entry holds now.
 */
export function withKeys<T>(
  items: readonly T[],
  identity: (item: T) => string,
): readonly { readonly item: T; readonly key: string; readonly index: number }[] {
  const seen = new Map<string, number>();
  return items.map((item, index) => {
    const base = identity(item);
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return { item, key: occurrence === 0 ? base : `${base}\u0000${String(occurrence)}`, index };
  });
}
