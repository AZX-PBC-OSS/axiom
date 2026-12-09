/**
 * Evaluation and compilation tiers, `spec/semantics/rules-v1.md` `[RULES-3.1.2]`.
 *
 * Kept in its own leaf module so lightweight entry points such as `./describe` can run the
 * shared artifact receipt without pulling the full diagnostic and operator tables from
 * `model/types.ts` into their bundle.
 */
export const TIERS = ['server', 'client'] as const;

/** The tier a rule is evaluated on, an artifact is built for or a run judges under. */
export type Tier = (typeof TIERS)[number];

/**
 * The tier the local evaluation door runs as when the caller names none.
 *
 * Evaluation holds no server authority, so an omitted tier is the device: a server-tier rule
 * reports `DEFERRED` with `DEFERRED_SERVER_CHECK` rather than being run by a host that never
 * asked to hold that authority. The diagnostic is the signal: a server host that means to
 * decide those rules states `tier: 'server'` explicitly.
 */
export const DEFAULT_EVALUATION_TIER: Tier = 'client';

/**
 * The tier the evidence doors run as when the caller names none.
 *
 * Compilation picks the artifact's target; the vector and scenario readers, the suite runner and
 * publish readiness execute the evidence the artifact declares. That evidence is server-tier
 * unless the target says otherwise (`RULES-3.1.2`). This is not the local evaluation default: the
 * two doors answer two questions, so the two constants have two names.
 */
export const DEFAULT_EVIDENCE_TIER: Tier = 'server';

/** Whether an untrusted value names a tier, so a boundary can refuse one that does not. */
export function isTier(value: unknown): value is Tier {
  return typeof value === 'string' && TIERS.some((tier) => tier === value);
}
