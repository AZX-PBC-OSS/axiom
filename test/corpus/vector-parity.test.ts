import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  canonicalHashOwned,
  canonicalizeOwned,
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
  sha256Hex,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { readCorpusManifest } from '../../tools/corpus-manifest.js';

/**
 * A hang guard for the independent Python oracle, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. A shared per-test budget is a machine-speed claim this file does
 * not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * The corpus vectors are the reports the runtime must reproduce and the independent Python
 * oracle must derive again from the artifact and the declared input.
 *
 * The manifest is the registry, so this suite reads its vectors rather than walking the tree:
 * `pnpm corpus:manifest:check` owns what is registered, which provenance each entry claims and
 * which runtime diagnostic codes the corpus records, and the provenance it states is what tells
 * this suite which claim the oracle must make. What remains here is behaviour — the runtime
 * reproduces every committed report, and the oracle derives or replays each one independently.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const corpusRoot = path.join(repoRoot, 'spec/corpus');
const oraclePath = path.join(corpusRoot, 'tools/compute_golden_hash.py');

// Read once for the file, through the tool's own boundary: a manifest the corpus gate would
// refuse fails here too, rather than being half-read by a second parser.
const manifest = await readCorpusManifest(repoRoot);

interface Vector {
  readonly vectorId: string;
  readonly schema: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: EvaluationReport;
}

interface OracleRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A fixture boundary, not a schema validator: the committed artifact is the compiler's
 * output and `pnpm metaschema:check` holds it to the closed contract. The guard establishes
 * the top-level members the runtime reads so no `as` crosses the JSON boundary, and a
 * malformed artifact fails here rather than surfacing as a plausible evaluation.
 */
function isCompiledSchema(value: unknown): value is CompiledSchema {
  if (!isRecord(value)) return false;
  return (
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields']) &&
    (value['rules'] === undefined || Array.isArray(value['rules']))
  );
}

function isVector(value: unknown): value is Vector {
  if (!isRecord(value)) return false;
  return (
    typeof value['vectorId'] === 'string' &&
    typeof value['schema'] === 'string' &&
    isRecord(value['input']) &&
    isRecord(value['env']) &&
    isRecord(value['expectedReport'])
  );
}

function readJson(file: string): unknown {
  return parseRestrictedJson(readFileSync(file, 'utf8'));
}

function loadVector(file: string): Vector {
  const value = readJson(file);
  if (!isVector(value)) throw new Error(`${file} is not a corpus vector`);
  return value;
}

function loadSchema(file: string): CompiledSchema {
  const value = readJson(file);
  if (!isCompiledSchema(value)) throw new Error(`${file} is not a compiled schema`);
  return value;
}

/** A report body without `reportHash`, which the hash is computed over. */
function reportBody(report: EvaluationReport): Record<string, unknown> {
  const body: Record<string, unknown> = { ...report };
  delete body['reportHash'];
  return body;
}

/**
 * The store a vector that resolves a host table was answered with.
 *
 * The corpus cannot carry a store, but the directory carries the dataset it was compiled from.
 * Installing it is what lets the parity case reproduce a table-backed report instead of leaving
 * it to whichever harness happens to hold the same tables.
 */
function lookupStoreFor(vectorFile: string): MemoryLookupStore | undefined {
  const datasetPath = path.join(path.dirname(vectorFile), 'dataset.json');
  if (!existsSync(datasetPath)) return undefined;
  const dataset = readJson(datasetPath);
  if (!isRecord(dataset) || !Array.isArray(dataset['tables'])) return undefined;
  return new MemoryLookupStore(dataset['tables'] as readonly LookupTableDocument[]);
}

function runOracle(): OracleRun {
  const run = spawnSync('python3', [oraclePath], { encoding: 'utf8' });
  if (run.error !== undefined) throw run.error;
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/**
 * Declaration order is not behaviour. The permuted artifact declares the same rules in the
 * opposite order, so the report it produces must be the same report — including the hash the
 * oracle derives independently. A runtime-only property suite cannot discharge this: it never
 * asks Python.
 */
describe('declaration order', () => {
  it('decides a permuted artifact identically, in both implementations', () => {
    const original = loadVector(path.join(corpusRoot, 'sections/vector.json'));
    const permuted = loadVector(path.join(corpusRoot, 'sections-permuted/vector.json'));
    const originalArtifact = readJson(path.join(corpusRoot, 'sections/artifact.json'));
    const permutedArtifact = readJson(path.join(corpusRoot, 'sections-permuted/artifact.json'));
    if (!isRecord(originalArtifact) || !isRecord(permutedArtifact)) {
      throw new Error('the section artifacts must be JSON objects');
    }
    // The only difference is the order the rules are declared in.
    expect(permutedArtifact['rules']).toEqual(
      [...(originalArtifact['rules'] as unknown[])].reverse(),
    );
    expect(original.expectedReport.reportHash).toBe(permuted.expectedReport.reportHash);
    expect(canonicalizeRestricted(original.expectedReport)).toBe(
      canonicalizeRestricted(permuted.expectedReport),
    );
  });
});

describe('corpus vector parity', () => {
  // One run covers every vector: the oracle discovers them itself, and a second run would
  // only prove the same thing twice.
  const oracle = runOracle();

  it('registers the vectors this suite answers', () => {
    // A manifest that registered nothing would let the loop below pass without a case.
    expect(manifest.vectors.length).toBeGreaterThan(0);
    expect(oracle.status, oracle.stderr).toBe(0);
  });

  for (const { vectorId, path: relative, hashSource } of manifest.vectors) {
    it(`${vectorId} is reproduced by the runtime and the oracle`, () => {
      const file = path.join(corpusRoot, relative);
      const vector = loadVector(file);
      const schema = loadSchema(path.resolve(path.dirname(file), vector.schema));
      const needsHostStore = (vector.expectedReport.lookups ?? []).length > 0;
      const store = lookupStoreFor(file);
      // A report that resolved a host table was answered with the dataset's store; the pinned
      // bytes could not be reproduced without it, so the fixture states which vectors need one.
      if (needsHostStore) expect(store, relative).toBeDefined();
      const report = evaluate(
        schema,
        vector.input,
        store === undefined ? vector.env : { ...vector.env, lookup: store },
      );

      expect(canonicalizeRestricted(report)).toBe(canonicalizeRestricted(vector.expectedReport));
      expect(report.reportHash).toBe(vector.expectedReport.reportHash);
      expect(sha256Hex(canonicalizeRestricted(reportBody(report)))).toBe(report.reportHash);
      // The seal hashes the body through the trusted entry. Its bytes must be the vector's
      // bytes: same canonical text, same digest, computed without the defensive copy.
      const expectedBody = reportBody(vector.expectedReport);
      expect(canonicalizeOwned(expectedBody)).toBe(canonicalizeRestricted(expectedBody));
      expect(canonicalHashOwned(expectedBody)).toBe(vector.expectedReport.reportHash);

      expect(oracle.status, oracle.stderr).toBe(0);
      if (hashSource === 'python') {
        expect(oracle.stdout).toContain(
          `${vector.vectorId} reportHash ${vector.expectedReport.reportHash} reproduced independently`,
        );
        return;
      }
      if (hashSource === 'hand') {
        // A `hand` derivation is replayed rather than derived: the oracle verifies the committed
        // body's canonical text and its digest, and the corpus counts it outside the golden claim.
        // `pnpm corpus:manifest:check` refuses a `hand` entry with no derivation to replay.
        return;
      }
      // An `illustrative` report has no independent derivation at all: the oracle only checks that
      // the committed report is internally consistent with its own digest. The runtime
      // reproduction above is the evidence, alongside the suites the manifest reason names.
      expect(hashSource).toBe('illustrative');
    });
  }
});
