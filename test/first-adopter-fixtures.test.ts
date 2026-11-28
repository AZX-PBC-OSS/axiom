import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compile, compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import { checkReadiness, verifyArtifactHash } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { describe, expect, it } from 'vitest';

/**
 * The three first-adopter fixtures, proved against the same doors the corpus uses.
 *
 * They are written as one journey — request, schedule, assess — and they exist to show what an
 * adopting team actually has to write. Every one is a real authored document: `schema.json`
 * compiles to the committed `artifact.json` byte for byte, `measure-policy.v1.json` compiles to
 * the committed `dataset.json`, `fixture.json` pins both digests, and `vector.json`'s expected
 * report is what the runtime answers for the request it states. There is no hand-edited artifact
 * here, and this suite is the gate that keeps it that way.
 *
 * The two nested-measure probes beside the assessment are evidence for a limitation rather than
 * a fixture: v1 refuses an item-scoped rule on an array declared inside another array, while a
 * record-level rule may read the same nested list. Both halves are asserted, so the finding in
 * `FIRST-ADOPTER-NOTES.md` cannot drift away from the compiler.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const corpusDirectory = path.join(repoRoot, 'spec/corpus/business-process');

/** The three fixture directories, in the order the README lists them. */
const FIXTURES = ['request-assessment', 'book-visit', 'site-visit'] as const;

type FixtureName = (typeof FIXTURES)[number];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be a JSON object`);
  return value;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

function list(value: unknown, at: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value;
}

function readText(file: string): string {
  return readFileSync(file, 'utf8');
}

/**
 * A fixture boundary, not a schema validator: the committed artifact is the compiler's output
 * and `authored-source.test.ts` holds it to that. The guard establishes the members this suite
 * reads, so no `as` crosses the JSON boundary.
 */
function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

/** One fixture's committed pin, refused member by member rather than cast. */
interface FixturePin {
  readonly artifactSha256: string;
  readonly artifactCanonicalSha256: string;
  readonly datasets: readonly { readonly file: string }[];
}

function readPin(name: FixtureName): FixturePin {
  const pin = record(
    parseRestrictedJson(readText(path.join(corpusDirectory, name, 'fixture.json'))),
    `${name}/fixture.json`,
  );
  const datasets = list(pin['datasets'], `${name}/fixture.json $.datasets`).map((entry, index) => ({
    file: text(
      record(entry, `${name}/fixture.json $.datasets[${String(index)}]`)['file'],
      `${name}/fixture.json $.datasets[${String(index)}].file`,
    ),
  }));
  return {
    artifactSha256: text(pin['artifactSha256'], `${name}/fixture.json $.artifactSha256`),
    artifactCanonicalSha256: text(
      pin['artifactCanonicalSha256'],
      `${name}/fixture.json $.artifactCanonicalSha256`,
    ),
    datasets,
  };
}

/** The dataset sources a fixture declares, as the compiler's installation door reads them. */
function datasetSources(name: FixtureName, pin: FixturePin) {
  return pin.datasets.map((entry) => ({
    format: 'json' as const,
    text: readText(path.join(corpusDirectory, name, entry.file)),
  }));
}

/** The table declarations a fixture's JSON dataset sources compile to. */
function datasetDeclarations(
  name: FixtureName,
  pin: FixturePin,
): readonly CompiledDatasetDeclaration[] {
  if (pin.datasets.length === 0) return [];
  const installation = compileDatasetInstallation(datasetSources(name, pin));
  if (!installation.ok) {
    throw new Error(
      `${name}: its dataset sources do not compile:\n${installation.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  return installation.datasets.map((dataset) => dataset.declaration);
}

/** The table documents a fixture's JSON dataset sources compile to, as the store installs them. */
function tableDocuments(name: FixtureName, pin: FixturePin): readonly LookupTableDocument[] {
  if (pin.datasets.length === 0) return [];
  const installation = compileDatasetInstallation(datasetSources(name, pin));
  if (!installation.ok) throw new Error(`${name}: its dataset sources do not compile`);
  return installation.datasets.map((dataset) => dataset.document);
}

/** One vector file, narrowed to the request evaluation reads and the report it pins. */
interface FixtureVector {
  readonly vectorId: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: Readonly<Record<string, unknown>>;
  readonly reportHash: string;
}

function readVector(name: FixtureName): FixtureVector {
  const source = record(
    parseRestrictedJson(readText(path.join(corpusDirectory, name, 'vector.json'))),
    `${name}/vector.json`,
  );
  const expected = record(source['expectedReport'], `${name}/vector.json $.expectedReport`);
  return {
    vectorId: text(source['vectorId'], `${name}/vector.json $.vectorId`),
    input: toEvaluationInput(source['input']),
    env: toEvaluationEnv(source['env']),
    expectedReport: expected,
    reportHash: text(expected['reportHash'], `${name}/vector.json $.expectedReport.reportHash`),
  };
}

/** The committed compiled artifact, read through its own bytes. */
function readArtifact(name: FixtureName): {
  readonly schema: CompiledSchema;
  readonly bytes: Uint8Array;
} {
  const bytes = new Uint8Array(readFileSync(path.join(corpusDirectory, name, 'artifact.json')));
  const parsed = parseRestrictedJson(new TextDecoder().decode(bytes));
  if (!isCompiledSchema(parsed)) throw new Error(`${name}/artifact.json is not a compiled schema`);
  return { schema: parsed, bytes };
}

describe.each(FIXTURES)('%s', (name) => {
  const pin = readPin(name);

  it('recompiles schema.json to the committed artifact byte for byte', () => {
    // The committed artifact is version-independent; measure the same bytes a fixture build does.
    const result = compile(readText(path.join(corpusDirectory, name, 'schema.json')), {
      producerVersion: null,
      datasets: datasetDeclarations(name, pin),
    });
    if (!result.ok) {
      throw new Error(
        `${name}/schema.json no longer compiles:\n${JSON.stringify(result.diagnostics, null, 2)}`,
      );
    }
    expect(`${JSON.stringify(result.schema, null, 2)}\n`).toBe(
      readText(path.join(corpusDirectory, name, 'artifact.json')),
    );
  });

  it('pins the artifact bytes and the canonical artifact the offline client admits', () => {
    const artifact = readArtifact(name);
    expect(verifyArtifactHash({ bytes: artifact.bytes }, pin.artifactSha256)).toBe(true);
    expect(canonicalHash(artifact.schema)).toBe(pin.artifactCanonicalSha256);
  });

  it('compiles its dataset sources to the committed dataset.json', () => {
    if (pin.datasets.length === 0) {
      expect(pin.datasets).toEqual([]);
      return;
    }
    const committed = record(
      parseRestrictedJson(readText(path.join(corpusDirectory, name, 'dataset.json'))),
      `${name}/dataset.json`,
    );
    const emitted = list(committed['tables'], `${name}/dataset.json $.tables`);
    expect(emitted.map((table) => canonicalHash(table)).sort()).toEqual(
      tableDocuments(name, pin)
        .map((table) => canonicalHash(table))
        .sort(),
    );
  });

  it('states the tables its artifact pins, ready at the record date', () => {
    const artifact = readArtifact(name);
    const required = (artifact.schema.datasets ?? []).map((ref) => ({
      artifactId: ref.tableId,
      artifactVersion: ref.tableVersion,
      sha256: ref.sha256,
    }));
    if (required.length === 0) {
      expect(required).toEqual([]);
      return;
    }
    const recordDate = readVector(name).env.recordDate;
    if (recordDate === undefined) throw new Error(`${name}: a table needs a record date`);
    const available = tableDocuments(name, pin).map((table) => ({
      artifactId: table.tableId,
      artifactVersion: table.tableVersion,
      sha256: canonicalHash(table),
      ...(table.binding === undefined ? {} : { binding: table.binding }),
      ...(table.effectiveFrom === undefined ? {} : { effectiveFrom: table.effectiveFrom }),
      ...(table.effectiveTo === undefined ? {} : { effectiveTo: table.effectiveTo }),
    }));
    const readiness = checkReadiness(required, available, { from: recordDate, to: recordDate });
    expect(readiness.missing).toEqual([]);
    expect(readiness.stale).toEqual([]);
  });

  it('answers its vector with the committed report', () => {
    const artifact = readArtifact(name);
    const vector = readVector(name);
    const tables = tableDocuments(name, pin);
    const report = evaluate(
      artifact.schema,
      vector.input,
      tables.length === 0 ? vector.env : { ...vector.env, lookup: new MemoryLookupStore(tables) },
    );
    expect(canonicalizeRestricted(report)).toBe(canonicalizeRestricted(vector.expectedReport));
    expect(report.reportHash).toBe(vector.reportHash);
    expect(report.status).toBe('PASS');
  });
});

describe('the nested-measure limitation', () => {
  const directory = path.join(corpusDirectory, 'site-visit');

  it('refuses an item-scoped rule on an array declared inside another array', () => {
    const result = compile(readText(path.join(directory, 'nested-measures.refused.json')));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'INVALID_RULE_SCOPE',
        path: '$.rules[0].fieldId',
        detail:
          'Item-scoped rules on nested record arrays are not supported in v1; move this array to the top level or remove the item-scoped rule.',
      }),
    );
  });

  it('reads the same nested list from a record-level rule', () => {
    const result = compile(readText(path.join(directory, 'nested-measures.readable.json')));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
    const report = evaluate(
      result.schema,
      {
        values: {
          f_rooms: [
            {
              f_room_name: 'Attic',
              f_measures: [
                { f_measure_label: 'a', f_quantity: 24 },
                { f_measure_label: 'b', f_quantity: 4 },
              ],
            },
            {
              f_room_name: 'Garage',
              f_measures: [{ f_measure_label: 'c', f_quantity: 1 }],
            },
          ],
        },
      },
      { tier: 'client' },
    );
    expect(report.status).toBe('PASS');
    expect(report.rules).toContainEqual(
      expect.objectContaining({ ruleId: 'r_total_quantity', status: 'PASS', value: '29' }),
    );
  });
});
