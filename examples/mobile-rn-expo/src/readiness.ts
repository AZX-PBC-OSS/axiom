import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { canonicalizeRestricted, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput } from '@azx-pbc/axiom-runtime';
import type { OfflineRefusal } from '@azx-pbc/axiom-runtime/cache';
import type { FixtureSource } from './artifacts';
import { readArtifact, readArtifactPin, readTables, readVector } from './schema';
import type { VectorDocument } from './schema';

/**
 * The offline gate: nothing is evaluated until the artifact and the tables are the ones this
 * device was told to hold.
 *
 * A refusal is a state this application renders — the artifact's digest did not match, a table
 * the artifact pins is absent, a held table's bytes are not the digest the artifact pins, or a
 * table's effective window does not cover the record date — and on that path the evaluator is
 * never called. The reason travels with the refusal so the stale screen names what is wrong
 * instead of showing an empty form.
 */
export type AdmittedFixture = {
  readonly kind: 'ready';
  readonly name: string;
  readonly artifact: CompiledSchema;
  readonly store: MemoryLookupStore;
  readonly vector: VectorDocument;
};

export type RefusedFixture = {
  readonly kind: 'refused';
  readonly name: string;
  readonly refusal: OfflineRefusal;
};

export type FixtureAdmission = AdmittedFixture | RefusedFixture;

/** Admits one fixture's committed files, or reports why this device may not evaluate them. */
export function admitFixture(source: FixtureSource): FixtureAdmission {
  const artifact = readArtifact(source.artifact, `${source.name}/artifact.json`);
  const expectedSha256 = readArtifactPin(source.pin, `${source.name}/fixture.json`);
  const vector = readVector(source.vector, `${source.name}/vector.json`);
  const tables = readTables(source.tables, `${source.name}/dataset.json`);
  const admission = admitOfflineArtifact({
    artifact,
    expectedSha256,
    tables,
    recordDate: vector.env.recordDate,
  });
  if (admission.kind === 'refused') {
    return { kind: 'refused', name: source.name, refusal: admission };
  }
  return {
    kind: 'ready',
    name: source.name,
    artifact,
    store: new MemoryLookupStore(tables),
    vector,
  };
}

/**
 * Evaluates one record through an admitted fixture and returns the report's canonical text.
 *
 * The store travels in the environment, so a rule that resolves a table answers from the
 * versions this device verified rather than from a neighbouring document; and the text is the
 * restricted canonical spelling every target compares, not a pretty-printed JSON string.
 */
export function evaluateAdmitted(
  fixture: AdmittedFixture,
  values: Readonly<Record<string, unknown>>,
): string {
  const input: EvaluationInput = { ...fixture.vector.input, values };
  const report = evaluate(fixture.artifact, input, {
    ...fixture.vector.env,
    lookup: fixture.store,
  });
  return canonicalizeRestricted(report);
}
