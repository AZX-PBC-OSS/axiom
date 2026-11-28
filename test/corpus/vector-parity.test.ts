import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  canonicalHashOwned,
  canonicalizeOwned,
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
  RUNTIME_DIAGNOSTIC_CODES,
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

/**
 * A hang guard for the independent Python oracle, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * The corpus vectors are the reports the runtime must reproduce and the independent Python
 * oracle must derive again from the artifact and the declared input. Every vector found
 * under `spec/corpus` is checked, so a new section or expression becomes covered by adding
 * its files rather than by editing this test.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const corpusRoot = path.join(repoRoot, 'spec/corpus');
const oraclePath = path.join(corpusRoot, 'tools/compute_golden_hash.py');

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

/** Every corpus vector, discovered at any depth, in a stable order. */
function vectorFiles(directory: string = corpusRoot): readonly string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) return vectorFiles(absolute);
      if (entry.name === 'vector.json' || entry.name.endsWith('.vector.json')) return [absolute];
      return [];
    })
    .sort();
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

/** Every manifest entry, as its corpus-relative path and the provenance it states. */
function manifestVectors(): ReadonlyMap<string, string> {
  const manifest = readJson(path.join(corpusRoot, 'manifest.json'));
  if (!isRecord(manifest) || !Array.isArray(manifest['vectors'])) {
    throw new Error('the corpus manifest states no vectors');
  }
  const entries = new Map<string, string>();
  for (const entry of manifest['vectors']) {
    if (!isRecord(entry)) continue;
    const relative = entry['path'];
    const hashSource = entry['hashSource'];
    if (typeof relative === 'string' && typeof hashSource === 'string') {
      entries.set(relative, hashSource);
    }
  }
  return entries;
}

/** The `hand` derivation one registered vector commits to, when it states one. */
function manifestDerivation(relative: string): string | undefined {
  const manifest = readJson(path.join(corpusRoot, 'manifest.json'));
  if (!isRecord(manifest) || !Array.isArray(manifest['vectors'])) return undefined;
  for (const entry of manifest['vectors']) {
    if (!isRecord(entry) || entry['path'] !== relative) continue;
    const derivation = entry['derivation'];
    return typeof derivation === 'string' ? derivation : undefined;
  }
  return undefined;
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

describe('the diagnostic surface of the corpus', () => {
  it('records every runtime diagnostic code, or names it as uncovered', () => {
    // The runtime's diagnostic vocabulary is part of what a report (or a refusal) can state, so
    // a code no vector records is a surface the oracle is never held to. An `uncovered` entry's
    // `diagnostics` list names the code the manifest offers instead — the rightful outcome for a
    // code a report never carries, such as the projection error `SIGNATURE_COVER_EXCLUDED`. A
    // prose mention in a `reason` does not count, so a code cannot be excused by accident.
    const recorded = new Set<string>();
    for (const file of vectorFiles()) {
      for (const diagnostic of loadVector(file).expectedReport.diagnostics) {
        recorded.add(diagnostic.code);
      }
    }
    const manifest = readJson(path.join(corpusRoot, 'manifest.json'));
    if (!isRecord(manifest)) throw new Error('the manifest is not a JSON object');
    const uncovered = manifest['uncovered'];
    if (!Array.isArray(uncovered)) throw new Error('the manifest states no uncovered list');
    const excused = new Set<string>();
    for (const entry of uncovered) {
      if (!isRecord(entry) || !Array.isArray(entry['diagnostics'])) continue;
      for (const code of entry['diagnostics']) {
        if (typeof code === 'string') excused.add(code);
      }
    }
    const missing = RUNTIME_DIAGNOSTIC_CODES.filter(
      (code) => !recorded.has(code) && !excused.has(code),
    );
    expect(missing).toEqual([]);
  });
});

describe('corpus vector parity', () => {
  const files = vectorFiles();
  const sources = new Map<string, string>(
    [...manifestVectors()].map(([relative, hashSource]) => [relative, hashSource]),
  );
  // One run covers every vector: the oracle discovers them itself, and a second run would
  // only prove the same thing twice.
  const oracle = runOracle();

  it('discovers exactly the vectors the manifest registers', () => {
    const discovered = new Set(
      files.map((file) => path.relative(corpusRoot, file).split(path.sep).join('/')),
    );
    expect(discovered).toEqual(new Set(sources.keys()));
  });

  /**
   * The vectors this suite and the device bundle both leave to the harness that holds a store.
   *
   * Every exclusion is derived from a report's own content rather than declared, so without
   * this pin a vector that grew a lookup would leave two gates at once with nothing failing:
   * the parity case below skips its runtime reproduction and `tools/build-hermes-corpus.ts`
   * skips the bundle. Naming the set makes the next one a red test instead of a silently
   * narrower corpus.
   */
  const HOST_STORE_VECTORS = [
    'business-process/home-inspection/vector.json',
    'business-process/scheduling/vector.json',
    'business-process/site-visit/vector.json',
    'business-process/booking-form/vector.json',
    'business-process/laptop/vector.json',
    'business-process/laptop/texas.vector.json',
    'business-process/laptop/oregon.vector.json',
    'business-process/laptop/unknown-zip.vector.json',
    'business-process/laptop/hawaii.vector.json',
    'business-process/topic-list/vector.json',
    'business-process/rate-table/vector.json',
    'business-process/assessment-record/vector.json',
    'business-process/record-lookups/vector.json',
    'business-process/record-lookups/server.vector.json',
    'business-process/record-lookups/rejected.vector.json',
    'business-process/validation-playground/vector.json',
    'business-process/validation-playground/score-high.vector.json',
    'business-process/validation-playground/code-bad.vector.json',
    'business-process/validation-playground/duplicate-line.vector.json',
    'business-process/validation-playground/date-out.vector.json',
    'example/tax-and-totals/vector.json',
  ];

  it('leaves exactly the pinned vectors to the harness that holds a store', () => {
    const resolving = files
      .filter((file) => (loadVector(file).expectedReport.lookups ?? []).length > 0)
      .map((file) => path.relative(corpusRoot, file).split(path.sep).join('/'))
      .sort();
    expect(resolving).toEqual([...HOST_STORE_VECTORS].sort());
    // Each is a `hand` derivation, so the exclusion costs no independently derived report: the
    // oracle never derived these, and the harness that holds the store reproduces each.
    for (const relative of resolving) expect(sources.get(relative), relative).toBe('hand');
  });

  for (const file of files) {
    const vector = loadVector(file);
    const schemaPath = path.resolve(path.dirname(file), vector.schema);
    const relative = path.relative(corpusRoot, file).split(path.sep).join('/');
    const hashSource = sources.get(relative);
    // A report that resolved a host table needs the store the host installed, which a vector
    // file cannot carry; the harness that holds the store is the one that reproduces it.
    const needsHostStore = (vector.expectedReport.lookups ?? []).length > 0;

    it(`${vector.vectorId} is reproduced by the runtime and the oracle`, () => {
      expect(hashSource, `${relative} is registered in the manifest`).toBeDefined();
      const schema = loadSchema(schemaPath);
      const store = lookupStoreFor(file);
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
      // A vector whose report resolved a table must have had the store; a `missing_table`
      // provenance is a fact about the request, and the pin below states which vectors those are.
      expect(needsHostStore ? store !== undefined : true, relative).toBe(true);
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
        expect(manifestDerivation(relative)).toBeDefined();
        return;
      }
      // An `illustrative` report has no independent derivation at all: the oracle only checks that
      // the committed report is internally consistent with its own digest. It must not carry a
      // `derivation`, because a derivation equal to the report body compares the report with
      // itself. The runtime reproduction above is the evidence, alongside the suites the manifest
      // reason names.
      expect(hashSource).toBe('illustrative');
      expect(manifestDerivation(relative)).toBeUndefined();
    });
  }
});
