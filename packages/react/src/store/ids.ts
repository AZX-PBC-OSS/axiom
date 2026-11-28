import type { IdFactory } from '@azx-pbc/axiom-runtime';

/**
 * A deterministic factory over one seed, for a server render and the hydration that matches it.
 *
 * The ids are a function of the seed and the ordinal alone, so a server render and the client
 * that hydrates it mint the same ids when each builds its own factory over the same seed.
 * Nothing makes that seed unique: two sessions over records that mean different things must not
 * share one, or their rows collide when the records are merged — the seed is the host's choice
 * of scope, `[IDENT-2.1.2]`.
 *
 * A row id is a wire identifier, not free text: `IDENTIFIER_PATTERN` admits a lower-case letter
 * then lower-case letters, digits and underscores, so a seed like `device-a` cannot pass
 * through. The seed is therefore normalised once: lower-cased, every other character mapped to `_`,
 * prefixed with `p` when it does not begin with a lower-case letter so leading digits survive, and
 * truncated to leave room for the ordinal, which is appended with an underscore. Two distinct
 * seeds that normalise alike would still collide, which is why the seed remains the host's scope
 * decision rather than something this factory invents.
 */
export function seededIdFactory(seed: string): IdFactory {
  const cleaned = seed.toLowerCase().replace(/[^a-z0-9_]/gu, '_');
  const prefixed = /^[a-z]/u.test(cleaned) ? cleaned : `p${cleaned}`;
  const scope = prefixed.slice(0, 48);
  let ordinal = 0;
  return (): string => {
    ordinal += 1;
    return `${scope}_${String(ordinal)}`;
  };
}
