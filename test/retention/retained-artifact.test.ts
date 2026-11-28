import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
  readArtifact,
  sha256HexOfBytes,
  toEvaluationEnv,
  toEvaluationInput,
  utf8BytesOf,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { describe, expect, it } from 'vitest';

/**
 * The frozen Expr v1 artifact, evaluated by today's runtime.
 *
 * `spec/release/retained/v1` holds a real compiled document — a field declaration, a field
 * `compute`, an item `compute` over a row array, a decision-table lookup and a hard gate — with
 * the canonical report bytes it produced when it was frozen. This suite is the compatibility
 * proof a future change must keep green: the artifact is retained, not regenerated, and a diff
 * that moves `expected-report.json` is either a bug or an `exprVersion: 2` change.
 *
 * The suite deliberately does not recompile `schema.json`. A compiler change may legitimately
 * alter an emitted artifact for a new edition; the obligation here is that the runtime still reads
 * the bytes a v1 host admitted, and compares them to the answer that host recorded.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETAINED = path.join(repoRoot, 'spec/release/retained/v1');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

function number(value: unknown, at: string): number {
  if (typeof value !== 'number') throw new Error(`${at} must be a number`);
  return value;
}

function readFile(name: string): string {
  return readFileSync(path.join(RETAINED, name), 'utf8');
}

function readJson(name: string): unknown {
  return parseRestrictedJson(readFile(name));
}

interface FrozenManifest {
  readonly producerVersion: string;
  readonly reportHash: string;
  readonly behaviorHash: string;
  readonly artifactSha256: string;
  readonly artifactCanonicalSha256: string;
  readonly expectedReportSha256: string;
  readonly exprVersion: number;
  readonly schemaVersion: number;
}

function manifest(): FrozenManifest {
  const parsed = readJson('manifest.json');
  if (!isRecord(parsed)) throw new Error('manifest.json is not an object');
  return {
    producerVersion: text(parsed['producerVersion'], 'manifest.producerVersion'),
    reportHash: text(parsed['reportHash'], 'manifest.reportHash'),
    behaviorHash: text(parsed['behaviorHash'], 'manifest.behaviorHash'),
    artifactSha256: text(parsed['artifactSha256'], 'manifest.artifactSha256'),
    artifactCanonicalSha256: text(
      parsed['artifactCanonicalSha256'],
      'manifest.artifactCanonicalSha256',
    ),
    expectedReportSha256: text(parsed['expectedReportSha256'], 'manifest.expectedReportSha256'),
    exprVersion: number(parsed['exprVersion'], 'manifest.exprVersion'),
    schemaVersion: number(parsed['schemaVersion'], 'manifest.schemaVersion'),
  };
}

function expectedReportText(): string {
  return readFile('expected-report.json');
}

function installDatasets() {
  const installation = compileDatasetInstallation([
    { format: 'json', text: readFile('dataset.json') },
  ]);
  if (!installation.ok) {
    throw new Error(
      `the retained dataset no longer compiles: ${JSON.stringify(installation.diagnostics)}`,
    );
  }
  return installation.datasets;
}

describe('the retained Expr v1 artifact', () => {
  it('is still admissible, and still states the version and producer it was frozen with', () => {
    const admission = readArtifact(readJson('artifact.json'));
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    const frozen = manifest();
    expect(admission.artifact.exprVersion).toBe(frozen.exprVersion);
    expect(admission.artifact.schemaVersion).toBe(frozen.schemaVersion);
    expect(admission.artifact.producerVersion).toBe(frozen.producerVersion);
  });

  it('hashes to the artifact digests the manifest records', () => {
    const bytes = readFile('artifact.json');
    const frozen = manifest();
    expect(sha256HexOfBytes(utf8BytesOf(bytes))).toBe(frozen.artifactSha256);
    expect(canonicalHash(readJson('artifact.json'))).toBe(frozen.artifactCanonicalSha256);
  });

  it('still evaluates to the frozen canonical report bytes and reportHash', () => {
    const admission = readArtifact(readJson('artifact.json'));
    if (!admission.ok) throw new Error(admission.refusal.detail);
    const record = readJson('record.json');
    if (!isRecord(record) || !isRecord(record['input']) || !isRecord(record['env'])) {
      throw new Error('record.json is not { input, env }');
    }
    const datasets = installDatasets();
    const report = evaluate(admission.artifact, toEvaluationInput(record['input']), {
      ...toEvaluationEnv(record['env']),
      lookup: new MemoryLookupStore(datasets.map((dataset) => dataset.document)),
    });

    expect(`${canonicalizeRestricted(report)}\n`).toBe(expectedReportText());
    const frozen = manifest();
    expect(report.reportHash).toBe(frozen.reportHash);
    expect(report.behaviorHash).toBe(frozen.behaviorHash);
    expect(sha256HexOfBytes(utf8BytesOf(canonicalizeRestricted(report)))).toBe(
      frozen.expectedReportSha256,
    );
  });

  it('exercises a declaration, a compute, a table lookup, a row array and a gate', () => {
    const admission = readArtifact(readJson('artifact.json'));
    if (!admission.ok) throw new Error(admission.refusal.detail);
    const artifact = admission.artifact;

    // A declaration with options, a row array with a natural key, and a compute target.
    const category = artifact.fields.find((field) => field.fieldId === 'f_category');
    expect(category?.options?.map((option) => option.code)).toEqual(['standard', 'reduced']);
    const rows = artifact.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.rowKey).toEqual({ mode: 'natural', fieldId: 'f_row_label' });

    // A field compute and an item compute: the row array is written row by row.
    expect(artifact.rules?.some((rule) => rule.kind === 'compute' && rule.scope === 'field')).toBe(
      true,
    );
    expect(artifact.rules?.some((rule) => rule.kind === 'compute' && rule.scope === 'item')).toBe(
      true,
    );

    // A hard gate and a pin to the decision table the record resolves.
    const gate = artifact.rules?.find((rule) => rule.kind === 'gate');
    expect(gate?.gate?.hard).toBe(true);
    expect(artifact.primaryGateId).toBe(gate?.ruleId);
    expect(artifact.datasets?.map((dataset) => dataset.tableId)).toEqual(['t_rate']);

    // The report proves the lookup resolved and the gate folded.
    const record = readJson('record.json');
    if (!isRecord(record) || !isRecord(record['input']) || !isRecord(record['env'])) {
      throw new Error('record.json is not { input, env }');
    }
    const datasets = installDatasets();
    const report = evaluate(artifact, toEvaluationInput(record['input']), {
      ...toEvaluationEnv(record['env']),
      lookup: new MemoryLookupStore(datasets.map((dataset) => dataset.document)),
    });
    expect(report.lookups.map((lookup) => lookup.tableId)).toEqual(['t_rate']);
    expect(report.gates?.['r_gate']).toMatchObject({
      items: [
        { itemId: 'g_rows', status: 'PASS' },
        { itemId: 'g_rows_ok', status: 'PASS' },
        { itemId: 'g_total', status: 'PASS' },
      ],
    });
    expect(report.rules.filter((rule) => rule.ruleId === 'r_row_ok')).toHaveLength(2);
    expect(report.status).toBe('PASS');
  });
});
