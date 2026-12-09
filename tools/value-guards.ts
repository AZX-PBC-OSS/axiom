/**
 * The shape guard the tools share when they walk a document they did not author.
 *
 * A tool reads bytes — a source map, a metaschema document, a corpus fixture — so the members it
 * walks arrive as `unknown`. `Array.isArray` is the only way to ask whether one is a list, but it
 * narrows to `any[]`, which lets an unchecked element stand in for a member further down. Naming
 * the check keeps every element `unknown`, so the caller narrows each one itself.
 */
export function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}
