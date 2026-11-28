/**
 * The four business-process fixtures, read through the pins each one commits to.
 *
 * A fixture is authored once, under `spec/corpus/business-process/<name>/`, and compiled by the
 * `axiom-cli` command line: `schema.json` to `artifact.json`, and the dataset sources to
 * `dataset.json`. Both compiled files are committed, so what this harness evaluates is exactly
 * what the command line emitted rather than something it rebuilt in memory.
 *
 * Reading crosses three boundaries and each answers a different question before evaluation:
 *
 * - `verifyArtifactHash` hashes the artifact's **raw bytes** against the SHA-256 the fixture
 *   pins. A byte is a byte: the file is what the pin says it is.
 * - `canonicalHash` hashes a dataset document's **canonical JSON text**, which is the digest the
 *   store records as `tableSha256` and the report states as provenance. The two domains do not
 *   meet, and `src/__tests__/e2e.test.ts` holds them apart.
 * - `checkReadiness` states whether the tables this device holds are the ones the artifact pins —
 *   the same id and version, and the canonical digest the artifact carries — and whether their
 *   effective windows cover the record date, before any rule reads them.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { compileDatasetInstallation, narrowCsvDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import type { DatasetSource } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  parseRestrictedJson,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  DatasetDeclaration,
  EvaluationEnv,
  EvaluationInput,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import { checkReadiness, verifyArtifactHash } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { MemoryLookupStore as LookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { FixtureDirectoryResolver, FixtureName } from './fixtures.js';
import { FIXTURE_NAMES, fixtureDirectory } from './fixtures.js';
import { loadPin } from './pins.js';
import type { FixturePin } from './pins.js';

export type { FixtureDirectoryResolver, FixtureName } from './fixtures.js';
export { FIXTURE_NAMES, fixtureDirectory } from './fixtures.js';

/** The report a fixture's vector expects, with the digest a peer would compare. */
export interface FixtureVector {
  readonly vectorId: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: Readonly<Record<string, unknown>>;
  readonly expectedReportHash: string;
}

/** One later published artifact a fixture retains, and the bytes its pin covers. */
export interface FixtureSuccessor {
  readonly artifact: CompiledSchema;
  readonly artifactBytes: Uint8Array;
}

/** One fixture, loaded and checked, ready to evaluate. */
export interface Fixture {
  readonly name: FixtureName;
  readonly directory: string;
  readonly artifact: CompiledSchema;
  /** The artifact's bytes, which the pinned digest covers. */
  readonly artifactBytes: Uint8Array;
  /** The dataset declarations the compiler derived, which a standalone guard is typed against. */
  readonly declarations: readonly DatasetDeclaration[];
  readonly tables: readonly LookupTableDocument[];
  readonly store: LookupStore;
  readonly vector: FixtureVector;
  /** A later published version of the same document, when the fixture retains one. */
  readonly successor?: FixtureSuccessor;
}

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

/** The compiled artifact's own shape, as far as a consumer of it can check. */
function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

/** The dataset document's own shape, as the store reads it. */
function isTableDocument(value: unknown): value is LookupTableDocument {
  return (
    isRecord(value) &&
    typeof value['tableId'] === 'string' &&
    typeof value['tableVersion'] === 'number'
  );
}

/** One vector file, read through the restricted-JSON contract that refuses duplicate members. */
function readVector(name: FixtureName, source: unknown): FixtureVector {
  const vector = record(source, `${name}/vector.json`);
  const expectedReport = record(vector['expectedReport'], `${name}/vector.json $.expectedReport`);
  return {
    vectorId: text(vector['vectorId'], `${name}/vector.json $.vectorId`),
    input: toEvaluationInput(vector['input']),
    env: toEvaluationEnv(vector['env']),
    expectedReport,
    expectedReportHash: text(
      expectedReport['reportHash'],
      `${name}/vector.json $.expectedReport.reportHash`,
    ),
  };
}

/** The compiled installation, refused with every diagnostic rather than the first. */
function compileInstallation(name: FixtureName, sources: readonly DatasetSource[]) {
  const installation = compileDatasetInstallation(sources);
  if (!installation.ok) {
    const findings = installation.diagnostics
      .map((diagnostic) => `  ${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
      .join('\n');
    throw new Error(`the ${name} dataset sources did not compile:\n${findings}`);
  }
  return installation.datasets;
}

async function readDatasetSources(
  pin: FixturePin,
  directory: string,
): Promise<readonly DatasetSource[]> {
  const sources: DatasetSource[] = [];
  for (const entry of pin.datasets) {
    const sourceText = await readFile(path.join(directory, entry.file), 'utf8');
    if (entry.declaration === undefined) {
      sources.push({ format: 'json', text: sourceText });
      continue;
    }
    const declared = narrowCsvDatasetDeclaration(
      parseRestrictedJson(await readFile(path.join(directory, entry.declaration), 'utf8')),
    );
    if (!declared.ok) {
      throw new Error(`${pin.name}/${entry.declaration}: ${declared.path} ${declared.detail}`);
    }
    sources.push({ format: 'csv', text: sourceText, declaration: declared.declaration });
  }
  return sources;
}

/** The committed `dataset.json` documents, which the command line emitted from the sources. */
async function readCommittedTables(directory: string): Promise<readonly LookupTableDocument[]> {
  const emitted = record(
    parseRestrictedJson(await readFile(path.join(directory, 'dataset.json'), 'utf8')),
    'dataset.json',
  );
  return list(emitted['tables'], 'dataset.json $.tables').map((table, index) => {
    if (!isTableDocument(table)) {
      throw new Error(`dataset.json $.tables[${String(index)}] is not a table document`);
    }
    return table;
  });
}

/** One compiled artifact, read from bytes its pin covers. */
async function readPinnedArtifact(
  file: string,
  expectedSha256: string,
  at: string,
): Promise<{ readonly artifact: CompiledSchema; readonly bytes: Uint8Array }> {
  const bytes = new Uint8Array(await readFile(file));
  if (!verifyArtifactHash({ bytes }, expectedSha256)) {
    throw new Error(
      `${at} does not hash to the pinned sha256; run \`pnpm --dir examples/engine-node run fixtures\` and review the difference`,
    );
  }
  const artifact = parseRestrictedJson(new TextDecoder().decode(bytes));
  if (!isCompiledSchema(artifact)) throw new Error(`${at} is not a compiled artifact`);
  return { artifact, bytes };
}

/** One fixture, loaded from the corpus with every pin checked. */
export async function loadFixture(
  name: FixtureName,
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<Fixture> {
  const directory = directoryOf(name);
  const pin = await loadPin(name, directoryOf);

  const primary = await readPinnedArtifact(
    path.join(directory, 'artifact.json'),
    pin.artifactSha256,
    `${name}/artifact.json`,
  );

  const compiled = compileInstallation(name, await readDatasetSources(pin, directory));
  const tables = compiled.map((dataset) => dataset.document);
  if (tables.length > 0) {
    // The command line's own output and the compiler's must be the same documents, compared at
    // the document's canonical hash because `dataset.json` is what an operator ships and diffs.
    const committed = await readCommittedTables(directory);
    const committedDigests = committed.map(canonicalHash).sort();
    const compiledDigests = tables.map(canonicalHash).sort();
    if (committedDigests.join() !== compiledDigests.join()) {
      throw new Error(
        `${name}/dataset.json is not the compilation of the declared sources; run \`pnpm --dir examples/engine-node run fixtures\``,
      );
    }
  }

  const vector = readVector(
    name,
    parseRestrictedJson(await readFile(path.join(directory, 'vector.json'), 'utf8')),
  );

  // Readiness before evaluation: the tables this device holds are the versions the artifact pins,
  // their canonical bytes are the digests it pins, and their windows cover the record date the
  // vector evaluates at. A republished table or a stale window is a refusal, never a neighbour's
  // answer.
  const required = (primary.artifact.datasets ?? []).map((ref) => ({
    artifactId: ref.tableId,
    artifactVersion: ref.tableVersion,
    sha256: ref.sha256,
  }));
  const available = tables.map((table) => ({
    artifactId: table.tableId,
    artifactVersion: table.tableVersion,
    sha256: canonicalHash(table),
    ...(table.binding === undefined ? {} : { binding: table.binding }),
    ...(table.effectiveFrom === undefined ? {} : { effectiveFrom: table.effectiveFrom }),
    ...(table.effectiveTo === undefined ? {} : { effectiveTo: table.effectiveTo }),
  }));
  if (required.length > 0) {
    const recordDate = vector.env.recordDate;
    if (recordDate === undefined) {
      throw new Error(
        `${vector.vectorId}: a fixture that names tables states the record date it evaluates at`,
      );
    }
    const readiness = checkReadiness(required, available, { from: recordDate, to: recordDate });
    if (readiness.missing.length > 0 || readiness.stale.length > 0) {
      throw new Error(
        `${name}: the tables this device holds cannot answer the artifact — missing ${readiness.missing
          .map((entry) => entry.artifactId)
          .join(', ')}; stale ${readiness.stale.map((entry) => entry.artifactId).join(', ')}`,
      );
    }
  }

  const successorPin = pin.successor;
  const successor: FixtureSuccessor | undefined =
    successorPin === undefined ? undefined : await readSuccessor(successorPin, directory, name);
  return {
    name,
    directory,
    artifact: primary.artifact,
    artifactBytes: primary.bytes,
    declarations: compiled.map((dataset) => dataset.declaration),
    tables,
    store: new MemoryLookupStore(tables),
    vector,
    ...(successor === undefined ? {} : { successor }),
  };
}

/** One later published artifact, read from bytes its own pin covers. */
async function readSuccessor(
  pin: NonNullable<FixturePin['successor']>,
  directory: string,
  name: FixtureName,
): Promise<FixtureSuccessor> {
  const loaded = await readPinnedArtifact(
    path.join(directory, pin.artifact),
    pin.artifactSha256,
    `${name}/${pin.artifact}`,
  );
  return { artifact: loaded.artifact, artifactBytes: loaded.bytes };
}

/** Every fixture, loaded in the order the harness proves them. */
export async function loadFixtures(
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<readonly Fixture[]> {
  const fixtures: Fixture[] = [];
  for (const name of FIXTURE_NAMES) fixtures.push(await loadFixture(name, directoryOf));
  return fixtures;
}
