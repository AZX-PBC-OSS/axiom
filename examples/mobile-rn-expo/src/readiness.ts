import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import {
  canonicalizeRestricted,
  evaluate,
  resolveSchemaLocale,
  toEvaluationRecord,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, WireValue } from '@azx-pbc/axiom-runtime';
import type { OfflineRefusal } from '@azx-pbc/axiom-runtime/cache';
import type { FixtureSource } from './artifacts';
import { readArtifact, readArtifactPin, readTables, readVector } from './schema';
import type { VectorDocument } from './schema';

/**
 * The offline gate: nothing is evaluated until the artifact and the tables are the ones this
 * device was told to hold.
 *
 * A refusal is a state this application renders, and the reason travels with it so the stale
 * screen names what is wrong instead of showing an empty form. The gate has two refusal arms
 * because a fixture can fail in two places: its committed documents may not have the shape the
 * runtime reads at all (`malformed`), or they may read cleanly and still not be the copy this
 * device was told to hold (`refused`: a moved digest, an absent table, a table whose bytes are
 * not the pinned digest, a table whose window does not cover the record date). Neither arm calls
 * the evaluator.
 */
export type AdmittedFixture = {
  readonly kind: 'ready';
  readonly name: string;
  readonly artifact: CompiledSchema;
  readonly store: MemoryLookupStore;
  readonly vector: VectorDocument;
  /** The starting record, validated against the admitted artifact before the provider mounts. */
  readonly initialValues: Readonly<Record<string, WireValue>>;
};

export type RefusedFixture = {
  readonly kind: 'refused';
  readonly name: string;
  readonly refusal: OfflineRefusal;
  /** The readable artifact's language, used to localize its refusal without opening a session. */
  readonly locale: string | undefined;
};

/**
 * A fixture whose committed documents are not readable as the documents they claim to be.
 *
 * `detail` is the reader's own path and reason, kept for the developer who supplied the fixture
 * (the replay lane names it when it fails); the screen shows the reader the host's localized
 * "could not be read" words instead of an internal path.
 */
export type MalformedFixture = {
  readonly kind: 'malformed';
  readonly name: string;
  readonly detail: string;
  /** The artifact's language when it was readable before another document failed. */
  readonly locale: string | undefined;
};

export type FixtureAdmission = AdmittedFixture | RefusedFixture | MalformedFixture;

function detailOf(error: unknown): string {
  return error instanceof Error ? error.message : 'the fixture documents could not be read';
}

/** The catalogue locale an artifact resolves with no host request, when it carries one. */
export function artifactLocale(artifact: CompiledSchema): string | undefined {
  const resolved = resolveSchemaLocale(artifact);
  return resolved.ok ? resolved.locale : artifact.defaultLocale;
}

/** Admits one fixture's committed files, or reports why this device may not evaluate them. */
export function admitFixture(source: FixtureSource): FixtureAdmission {
  // Every reader and installer below refuses malformed fixture data by throwing. The fixture
  // browser is the composition root above them, so this boundary turns any such throw into the
  // answer its refusal screen renders; no malformed document reaches a provider or evaluator.
  let locale: string | undefined;
  try {
    const artifact = readArtifact(source.artifact, `${source.name}/artifact.json`);
    locale = artifactLocale(artifact);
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
      return {
        kind: 'refused',
        name: source.name,
        refusal: admission,
        locale,
      };
    }
    return {
      kind: 'ready',
      name: source.name,
      artifact,
      store: new MemoryLookupStore(tables),
      vector,
      initialValues: toEvaluationRecord(artifact, vector.input.values),
    };
  } catch (error) {
    return { kind: 'malformed', name: source.name, detail: detailOf(error), locale };
  }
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
