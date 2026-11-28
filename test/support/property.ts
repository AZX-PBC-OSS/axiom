import type { Parameters } from 'fast-check';

/**
 * The one seed and run policy the property suite reads.
 *
 * A fixed seed is what makes a property run in CI the same property a developer ran locally, and
 * a bounded run count is what keeps a commit's suite small. A soak run raises the count without
 * changing a property: `AXIOM_PROPERTY_SOAK_RUNS=5000 pnpm test test/property` runs the same
 * cases for longer, and `AXIOM_PROPERTY_SEED` replays a different corner of the space.
 */

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/** The seed every property assertion starts from unless the environment names another. */
const PROPERTY_SEED = positiveInteger('AXIOM_PROPERTY_SEED', 20_261_124);

/** The per-commit run count; a soak run raises it through `AXIOM_PROPERTY_SOAK_RUNS`. */
const PROPERTY_RUNS = positiveInteger(
  'AXIOM_PROPERTY_SOAK_RUNS',
  positiveInteger('AXIOM_PROPERTY_RUNS', 80),
);

/** fast-check parameters that pin both the seed and the run count. */
export function propertyOptions(numRuns: number = PROPERTY_RUNS): Parameters<unknown> {
  // A suite with a cheaper default still answers a soak run: an explicit
  // `AXIOM_PROPERTY_SOAK_RUNS` outranks the suite's own bounded count.
  const soak = process.env['AXIOM_PROPERTY_SOAK_RUNS'];
  return { seed: PROPERTY_SEED, numRuns: soak === undefined ? numRuns : PROPERTY_RUNS };
}

/**
 * A copy of a value with every object's members in reverse insertion order, recursively.
 *
 * Two records that differ only in the order a host happened to insert their members are the same
 * record; an evaluation that hashes them differently is a report whose digest follows memory
 * layout rather than the value.
 */
export function reverseMemberOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseMemberOrder);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value as Readonly<Record<string, unknown>>).reverse();
  return Object.fromEntries(entries.map(([key, member]) => [key, reverseMemberOrder(member)]));
}
