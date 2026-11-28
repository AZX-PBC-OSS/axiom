import { describe, expect, it } from 'vitest';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { FIXTURES, readArtifact, readTables, readVector } from '../fixtures/index.js';

/**
 * A retained successor is admitted at the digest its pin states.
 *
 * The Web example offers a draft's later version when `admitSuccessor` admits it, and that gate
 * refuses an artifact whose canonical text does not hash to `expectedSha256`. A pin restated as a
 * literal in the fixture table drifts from the bytes it ships; the page then offers no version at
 * all, and a journey that adopts one fails on a missing panel rather than on the pin that caused
 * it. This case holds the pin to its own document, for every fixture that retains a successor.
 */
const retained = FIXTURES.filter((source) => source.successor !== undefined);

describe('a fixture that retains a later version', () => {
  it('is offered by at least one fixture, so this case cannot pass vacuously', () => {
    expect(retained.map((source) => source.name)).not.toEqual([]);
  });

  it.each(retained)('$name admits version 2 at the digest its pin states', (source) => {
    const successor = source.successor;
    if (successor === undefined) throw new Error(`${source.name} retains no successor`);
    const vector = readVector(source.vector, `${source.name}/vector.json`);
    const artifact = readArtifact(successor.artifact, `${source.name}/successor/artifact.json`);

    expect(canonicalHash(successor.artifact)).toBe(successor.expectedSha256);
    const admission = admitOfflineArtifact({
      artifact,
      expectedSha256: successor.expectedSha256,
      tables: readTables(source.tables, `${source.name}/dataset.json`),
      recordDate: vector.env.recordDate,
    });
    expect(admission.kind).toBe('admitted');
  });
});
