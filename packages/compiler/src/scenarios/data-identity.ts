import { AxiomError } from '@azx-pbc/axiom-runtime';
import { resolveDatasetPins } from '@azx-pbc/axiom-runtime/lookup';
import type {
  BoundDatasetPin,
  MissedDatasetPin,
  ResolvedDatasetPin,
} from '@azx-pbc/axiom-runtime/lookup';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';

/**
 * The artifact's data identity for one run: the table versions it pins and the ones the supplied
 * documents cannot answer.
 *
 * A verification and a suite run both bind their evidence to this answer, so the refusal wording
 * and the miss list are stated here once. What a caller does with a miss differs by contract: a
 * publisher cannot bind evidence to data it does not hold, while a suite may assert the stale
 * data its record was judged under, so the miss is returned rather than refused.
 */

/**
 * The pins the artifact states, misses included, and the single-pass partition into bound pins
 * and misses.
 *
 * Module-local: a caller reads the pins through `DataIdentityRead`, and no consumer outside this
 * module names the shape, so exporting it would be surface nobody can use.
 */
interface DataIdentity {
  readonly pins: readonly ResolvedDatasetPin[];
  readonly bound: readonly BoundDatasetPin[];
  readonly misses: readonly MissedDatasetPin[];
}

/** The identity a run can state, or the reason an uninstallable catalogue has none. */
export type DataIdentityRead =
  | { readonly ok: true; readonly identity: DataIdentity }
  | { readonly ok: false; readonly detail: string };

/** One reading of the artifact's data identity against the documents a caller supplied. */
export function readDataIdentity(
  compiled: CompiledSchema,
  documents: readonly LookupTableDocument[],
): DataIdentityRead {
  try {
    const pins = resolveDatasetPins(compiled, documents);
    // Partition once without casts so callers that require all pins bound receive `BoundDatasetPin[]`
    // directly while suite runs keep the full `ResolvedDatasetPin[]` list including misses.
    const bound: BoundDatasetPin[] = [];
    const misses: MissedDatasetPin[] = [];
    for (const pin of pins) {
      if ('reason' in pin) misses.push(pin);
      else bound.push(pin);
    }
    return { ok: true, identity: { pins, bound, misses } };
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return {
      ok: false,
      detail: `the tables this artifact pins cannot be installed: ${cause.message}`,
    };
  }
}

/** The one sentence naming every pinned version no supplied document answers. */
export function missedPinDetail(misses: readonly MissedDatasetPin[]): string {
  return `no supplied document answers the pinned version of ${misses
    .map((pin) => `\`${pin.tableId}\` (${pin.reason})`)
    .join(', ')}`;
}
