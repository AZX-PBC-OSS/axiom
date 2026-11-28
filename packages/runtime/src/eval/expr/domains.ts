import type { LiteralDomain, WireValue } from '../../model/types.js';

/** One evaluated list member, as far as its domain is concerned. */
interface DomainCarrier {
  readonly kind: string;
  readonly domain?: LiteralDomain | undefined;
}

/**
 * The domain of every element a list literal produced, in element order. An absent element
 * states none. The list node attaches this so a list that later becomes a plain wire array
 * (through `if` or `??`) still answers per-element domain questions from its declaration.
 */
export function elementDomainsOf(
  items: readonly DomainCarrier[],
): readonly (LiteralDomain | undefined)[] {
  return items.map((item) => (item.kind === 'absent' ? undefined : item.domain));
}

/**
 * The element domains of a list value: the ones its producer attached, or the declared
 * element domain of the array it was read from, or none for an open list.
 */
export function elementDomainsFor(
  items: readonly WireValue[],
  attached: readonly (LiteralDomain | undefined)[] | undefined,
  declared: LiteralDomain | undefined,
): readonly (LiteralDomain | undefined)[] | undefined {
  if (attached !== undefined) return attached;
  return declared === undefined ? undefined : items.map(() => declared);
}
