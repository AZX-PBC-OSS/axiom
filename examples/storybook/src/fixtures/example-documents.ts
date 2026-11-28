import { readArtifact, toEvaluationEnv, toEvaluationInput } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { readTables } from '@azx-pbc/example-shared/fixtures';

import accessArtifact from '../../../../spec/corpus/example/access/artifact.json';
import accessVector from '../../../../spec/corpus/example/access/vector.json';
import arrayRecordsArtifact from '../../../../spec/corpus/example/array-records/artifact.json';
import arrayRecordsVector from '../../../../spec/corpus/example/array-records/vector.json';
import branchingArtifact from '../../../../spec/corpus/example/branching/artifact.json';
import branchingVector from '../../../../spec/corpus/example/branching/vector.json';
import computedFieldArtifact from '../../../../spec/corpus/example/computed-field/artifact.json';
import computedFieldVector from '../../../../spec/corpus/example/computed-field/vector.json';
import conditionalFieldArtifact from '../../../../spec/corpus/example/conditional-field/artifact.json';
import conditionalFieldVector from '../../../../spec/corpus/example/conditional-field/vector.json';
import conditionalRequiredArtifact from '../../../../spec/corpus/example/conditional-required/artifact.json';
import conditionalRequiredVector from '../../../../spec/corpus/example/conditional-required/vector.json';
import contextArtifact from '../../../../spec/corpus/example/context/artifact.json';
import contextVector from '../../../../spec/corpus/example/context/vector.json';
import deferredCheckArtifact from '../../../../spec/corpus/example/deferred-check/artifact.json';
import deferredCheckVector from '../../../../spec/corpus/example/deferred-check/vector.json';
import localisationArtifact from '../../../../spec/corpus/example/localisation/artifact.json';
import localisationVector from '../../../../spec/corpus/example/localisation/vector.json';
import taxAndTotalsDataset from '../../../../spec/corpus/example/tax-and-totals/dataset.json';
import taxAndTotalsArtifact from '../../../../spec/corpus/example/tax-and-totals/artifact.json';
import taxAndTotalsVector from '../../../../spec/corpus/example/tax-and-totals/vector.json';

/**
 * The capability documents, read from the committed artifacts the suite proves.
 *
 * A story that carried a second copy of a form would drift from the thing the suite proves.
 * These modules import the committed `artifact.json` and the vector beside it, hand the renderer
 * the same artifact and record `test/examples/*.test.ts` asserts, and read the artifact through
 * the runtime's own admission door so a malformed file fails here rather than painting a broken
 * form.
 *
 * The compiler is deliberately not imported. It is a build-time package (level 1 of the adoption
 * ladder), and this review app is a browser bundle: reaching it would ship the expression parser
 * and the metaschema to a reviewer's tab and would break the example-layer rule that a demo may
 * use the runtime, the bindings and the UI packages but never the compiler.
 */

interface Source {
  readonly name: string;
  readonly artifact: unknown;
  readonly vector: unknown;
  readonly dataset?: unknown;
}

const SOURCES: readonly Source[] = [
  { name: 'branching', artifact: branchingArtifact, vector: branchingVector },
  { name: 'conditional-field', artifact: conditionalFieldArtifact, vector: conditionalFieldVector },
  {
    name: 'conditional-required',
    artifact: conditionalRequiredArtifact,
    vector: conditionalRequiredVector,
  },
  { name: 'array-records', artifact: arrayRecordsArtifact, vector: arrayRecordsVector },
  { name: 'computed-field', artifact: computedFieldArtifact, vector: computedFieldVector },
  { name: 'access', artifact: accessArtifact, vector: accessVector },
  { name: 'deferred-check', artifact: deferredCheckArtifact, vector: deferredCheckVector },
  { name: 'context', artifact: contextArtifact, vector: contextVector },
  { name: 'localisation', artifact: localisationArtifact, vector: localisationVector },
  {
    name: 'tax-and-totals',
    artifact: taxAndTotalsArtifact,
    vector: taxAndTotalsVector,
    dataset: taxAndTotalsDataset,
  },
];

export interface ExampleDocument {
  readonly name: string;
  readonly schema: CompiledSchema;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly tables: readonly LookupTableDocument[];
  readonly store?: MemoryLookupStore;
}

function isVector(value: unknown): value is {
  readonly input: unknown;
  readonly env: unknown;
} {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function loadSource(source: Source): ExampleDocument {
  const tables =
    source.dataset === undefined ? [] : readTables(source.dataset, `${source.name}/dataset.json`);
  const admission = readArtifact(source.artifact);
  if (!admission.ok) {
    throw new Error(
      `${source.name}: the committed artifact is refused at ${admission.refusal.path}: ${admission.refusal.detail}`,
    );
  }
  if (!isVector(source.vector)) throw new Error(`${source.name}: the vector is not an object`);
  const input = toEvaluationInput(source.vector.input);
  const env = toEvaluationEnv(source.vector.env);
  return {
    name: source.name,
    schema: admission.artifact,
    input,
    env,
    tables,
    ...(tables.length === 0 ? {} : { store: new MemoryLookupStore(tables) }),
  };
}

const DOCUMENTS = new Map(SOURCES.map((source) => [source.name, loadSource(source)]));

/** One compiled capability document by its directory name. */
export function exampleDocument(name: string): ExampleDocument {
  const document = DOCUMENTS.get(name);
  if (document === undefined) {
    throw new Error(`no capability document is named ${JSON.stringify(name)}`);
  }
  return document;
}
