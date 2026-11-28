/**
 * Re-derives the golden corpus: each authored schema to its compiled artifact, and each
 * vector to the report the runtime answers for the request it states.
 *
 * A corpus vector is authored and then answered. The author owns `schema.json` and the
 * `input`/`env` a `vector.json` states; the artifact and the `expectedReport` are the
 * compiler's and runtime's answer to that request, so hand-editing either is how the corpus
 * stops being evidence. This tool is the only writer: `--write` recompiles every schema that
 * has a sibling artifact and re-evaluates every vector, and `--check` proves the committed
 * files are the ones this build produces.
 *
 * A changed answer is still refused by `tools/expr-lock.ts`, which is the point of keeping the
 * seal separate: regenerating an answer is mechanical, releasing a different answer is a
 * recorded decision (`pnpm expr-lock:seal --rebaseline=<vectorId> --reason="<why>"`).
 */
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  compile,
  compileDatasetInstallation,
  narrowCsvDatasetDeclaration,
} from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration, DatasetSource } from '@azx-pbc/axiom-compiler';
import { evaluate, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import { CORPUS_ROOT } from './corpus-paths.js';

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);
const corpusRoot = path.join(repoRoot, CORPUS_ROOT);

/** One authored vector's stable members, before its answer is derived. */
interface AuthoredVector {
  readonly vectorId: string;
  readonly description: string;
  readonly schema: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  /** Every other member the file states, carried through unchanged. */
  readonly rest: Readonly<Record<string, unknown>>;
}

/** One file this build produces, beside the bytes that are committed. */
interface Derivation {
  readonly file: string;
  readonly bytes: string;
  readonly committed: string;
}

/** Every vector file under the corpus, in a stable order. */
async function vectorFiles(directory: string = corpusRoot): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await vectorFiles(absolute)));
    else if (entry.name === 'vector.json' || entry.name.endsWith('.vector.json')) {
      found.push(absolute);
    }
  }
  return found.sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields']) &&
    (value['rules'] === undefined || Array.isArray(value['rules']))
  );
}

function authoredVector(value: unknown): AuthoredVector {
  if (
    !isRecord(value) ||
    typeof value['vectorId'] !== 'string' ||
    typeof value['description'] !== 'string' ||
    typeof value['schema'] !== 'string' ||
    !isRecord(value['input']) ||
    !isRecord(value['env'])
  ) {
    throw new Error('a corpus vector states vectorId, description, schema, input and env');
  }
  const known = new Set(['vectorId', 'description', 'schema', 'input', 'env', 'expectedReport']);
  const rest: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(value)) {
    if (!known.has(key)) rest[key] = member;
  }
  const input = value['input'];
  const env = value['env'];
  return {
    vectorId: value['vectorId'],
    description: value['description'],
    schema: value['schema'],
    input: input as EvaluationInput,
    env: env as EvaluationEnv,
    rest,
  };
}

/**
 * The authored schema a compiled artifact is written from.
 *
 * `artifact.json` is compiled from `schema.json`, and `artifact.v2.json` from
 * `schema.v2.json`. A vector naming an artifact with no sibling source keeps only its
 * compiled form (a raw AST document), and this tool re-evaluates it without recompiling.
 */
function sourceForArtifact(artifactName: string): string | undefined {
  if (artifactName === 'artifact.json') return 'schema.json';
  const match = /^artifact\.(.+)\.json$/u.exec(artifactName);
  return match === null ? undefined : `schema.${match[1] ?? ''}.json`;
}

function readText(file: string): Promise<string> {
  return readFile(file, 'utf8');
}

/** The table declarations a fixture compiles its dataset sources into, if it declares any. */
async function datasetDeclarations(
  directory: string,
): Promise<readonly CompiledDatasetDeclaration[]> {
  const pinPath = path.join(directory, 'fixture.json');
  if (!existsSync(pinPath)) return [];
  const pin: unknown = parseRestrictedJson(await readText(pinPath));
  if (!isRecord(pin)) return [];
  const declared = pin['datasets'];
  if (!Array.isArray(declared) || declared.length === 0) return [];
  const sources: DatasetSource[] = [];
  for (const entry of declared) {
    if (!isRecord(entry)) continue;
    const file = entry['file'];
    if (typeof file !== 'string') continue;
    const text = await readText(path.join(directory, file));
    const declarationName = entry['declaration'];
    if (typeof declarationName !== 'string') {
      sources.push({ format: 'json', text });
      continue;
    }
    const narrowed = narrowCsvDatasetDeclaration(
      parseRestrictedJson(await readText(path.join(directory, declarationName))),
    );
    if (!narrowed.ok) {
      throw new Error(`${directory}/${declarationName}: ${narrowed.path} ${narrowed.detail}`);
    }
    sources.push({ format: 'csv', text, declaration: narrowed.declaration });
  }
  const installation = compileDatasetInstallation(sources);
  if (!installation.ok) {
    throw new Error(
      `${directory}: its dataset sources do not compile: ${installation.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)
        .join(', ')}`,
    );
  }
  return installation.datasets.map((dataset) => dataset.declaration);
}

/**
 * The tables a fixture publishes, when its directory carries a compiled `dataset.json`.
 *
 * A vector that resolves a host table was answered with the store installed. The corpus
 * cannot carry a store, so the directory's own dataset is the one the report was produced
 * against; a missing table then reports `missing_table`, which is a fact about the request.
 */
async function lookupStore(directory: string): Promise<MemoryLookupStore | undefined> {
  const datasetPath = path.join(directory, 'dataset.json');
  if (!existsSync(datasetPath)) return undefined;
  const dataset: unknown = parseRestrictedJson(await readText(datasetPath));
  if (!isRecord(dataset) || !Array.isArray(dataset['tables'])) return undefined;
  const tables: readonly LookupTableDocument[] = dataset[
    'tables'
  ] as readonly LookupTableDocument[];
  return new MemoryLookupStore(tables);
}

/** The produced artifact bytes for one authored schema, or `undefined` when it has no source. */
async function producedArtifact(
  vectorFile: string,
  authored: AuthoredVector,
): Promise<Derivation | undefined> {
  const directory = path.dirname(vectorFile);
  const artifactName = path.basename(authored.schema);
  const sourceName = sourceForArtifact(artifactName);
  if (sourceName === undefined) return undefined;
  const sourcePath = path.join(directory, sourceName);
  if (!existsSync(sourcePath)) return undefined;
  const result = compile(await readText(sourcePath), {
    producerVersion: null,
    datasets: await datasetDeclarations(directory),
  });
  if (!result.ok) {
    throw new Error(
      `${path.relative(repoRoot, sourcePath)} no longer compiles:\n${JSON.stringify(
        result.diagnostics,
        null,
        2,
      )}`,
    );
  }
  const file = path.join(directory, artifactName);
  return {
    file,
    bytes: `${JSON.stringify(result.schema, null, 2)}\n`,
    committed: existsSync(file) ? await readText(file) : '',
  };
}

/** The produced vector file, from its authored members and the report the runtime answers. */
function producedVector(
  authored: AuthoredVector,
  report: Readonly<Record<string, unknown>>,
): string {
  const ordered: Record<string, unknown> = {
    vectorId: authored.vectorId,
    description: authored.description,
    schema: authored.schema,
    input: authored.input,
    env: authored.env,
  };
  ordered['expectedReport'] = report;
  for (const [key, value] of Object.entries(authored.rest)) ordered[key] = value;
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/**
 * The artifacts no vector names.
 *
 * A directory may publish more than one document from one fixture: `schema.v2.json` compiles
 * to `artifact.v2.json`, and a test reads that artifact directly rather than through a vector.
 * Walking the authored schemas as well as the vectors is what stops such a sibling from
 * drifting while every vector stays green.
 */
async function producedOrphanArtifacts(
  derived: ReadonlySet<string>,
): Promise<readonly Derivation[]> {
  const produced: Derivation[] = [];
  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
        continue;
      }
      const match = /^schema(?:\.(.+))?\.json$/u.exec(entry.name);
      if (match === null) continue;
      const suffix = match[1];
      const artifactName = suffix === undefined ? 'artifact.json' : `artifact.${suffix}.json`;
      const artifactPath = path.join(directory, artifactName);
      if (!existsSync(artifactPath) || derived.has(artifactPath)) continue;
      const sourceName = sourceForArtifact(artifactName);
      if (sourceName === undefined) continue;
      const result = compile(await readText(absolute), {
        producerVersion: null,
        datasets: await datasetDeclarations(directory),
      });
      if (!result.ok) {
        throw new Error(
          `${path.relative(repoRoot, absolute)} no longer compiles:\n${JSON.stringify(
            result.diagnostics,
            null,
            2,
          )}`,
        );
      }
      produced.push({
        file: artifactPath,
        bytes: `${JSON.stringify(result.schema, null, 2)}\n`,
        committed: await readText(artifactPath),
      });
    }
  };
  await walk(corpusRoot);
  return produced;
}

/** Every artifact and vector this build produces, with the bytes that are committed. */
async function deriveAll(): Promise<{
  readonly artifacts: readonly Derivation[];
  readonly vectors: readonly Derivation[];
}> {
  const artifacts: Derivation[] = [];
  const vectors: Derivation[] = [];
  for (const vectorFile of await vectorFiles()) {
    const committed = await readText(vectorFile);
    const authored = authoredVector(parseRestrictedJson(committed));
    const artifact = await producedArtifact(vectorFile, authored);
    if (artifact !== undefined) artifacts.push(artifact);
    const artifactPath = path.join(path.dirname(vectorFile), authored.schema);
    const artifactValue: unknown = parseRestrictedJson(
      artifact === undefined ? await readText(artifactPath) : artifact.bytes,
    );
    if (!isCompiledSchema(artifactValue)) {
      throw new Error(`${path.relative(repoRoot, artifactPath)} is not a compiled schema`);
    }
    const store = await lookupStore(path.dirname(vectorFile));
    const report = evaluate(
      artifactValue,
      authored.input,
      store === undefined ? authored.env : { ...authored.env, lookup: store },
    );
    vectors.push({
      file: vectorFile,
      bytes: producedVector(authored, report as unknown as Record<string, unknown>),
      committed,
    });
  }
  const orphans = await producedOrphanArtifacts(
    new Set(artifacts.map((artifact) => artifact.file)),
  );
  return { artifacts: [...artifacts, ...orphans], vectors };
}

if (isEntryPoint(moduleUrl)) {
  await runTool({
    name: 'corpus-answers',
    root: repoRoot,
    write: async () => {
      const { artifacts, vectors } = await deriveAll();
      for (const artifact of artifacts) await writeFile(artifact.file, artifact.bytes, 'utf8');
      for (const vector of vectors) await writeFile(vector.file, vector.bytes, 'utf8');
      return {
        message: `${String(artifacts.length)} artifacts and ${String(vectors.length)} vectors re-derived`,
      };
    },
    check: async () => {
      const { artifacts, vectors } = await deriveAll();
      const problems = [...artifacts, ...vectors].flatMap((derivation) =>
        derivation.bytes === derivation.committed
          ? []
          : [
              `${path.relative(repoRoot, derivation.file)} is not what this build produces; run \`pnpm corpus:answers\``,
            ],
      );
      return {
        message: `${String(artifacts.length)} artifacts and ${String(vectors.length)} vectors match this build`,
        problems,
      };
    },
  });
}
