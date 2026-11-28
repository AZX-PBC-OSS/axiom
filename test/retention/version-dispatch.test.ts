import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import { describe, expect, it } from 'vitest';
import {
  evaluate,
  parseRestrictedJson,
  readArtifact,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationEnv, EvaluationInput } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { evaluatorFor, readArtifactVersion } from '@azx-pbc/axiom-runtime/testing';
import type { ArtifactEvaluator, EvaluatorTable } from '@azx-pbc/axiom-runtime/testing';

/**
 * The Expr version seam is a keyed lookup, not a reading of the members this build recognises.
 *
 * `EXPR-1.1.4` is only a guarantee if `evaluate` reads `compiled.exprVersion` and chooses by it.
 * These cases prove the three facts the seam rests on:
 *
 * - a v1 artifact is answered by the arm keyed `1`, even when a `2` arm exists beside it;
 * - a version no arm implements is refused by name before a rule runs;
 * - the lookup is by key, so landing v2 cannot silently change what a retained v1 artifact means.
 *
 * The second arm below returns a sentinel and exists only in this test. It is never added to the
 * runtime's table, so there is nothing to remove afterwards: the seam is proved by the function's
 * own contract rather than by a mutation of shipped code.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETAINED = path.join(repoRoot, 'spec/release/retained/v1');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(file: string): unknown {
  return parseRestrictedJson(readFileSync(path.join(RETAINED, file), 'utf8'));
}

function artifact(): CompiledSchema {
  const admission = readArtifact(readJson('artifact.json'));
  if (!admission.ok) throw new Error(admission.refusal.detail);
  return admission.artifact;
}

function input(): { readonly input: EvaluationInput; readonly env: EvaluationEnv } {
  const record = readJson('record.json');
  if (!isRecord(record) || !isRecord(record['input']) || !isRecord(record['env'])) {
    throw new Error('record.json is not { input, env }');
  }
  const installation = compileDatasetInstallation([
    { format: 'json', text: readFileSync(path.join(RETAINED, 'dataset.json'), 'utf8') },
  ]);
  if (!installation.ok) throw new Error('the retained dataset no longer compiles');
  return {
    input: toEvaluationInput(record['input']),
    env: {
      ...toEvaluationEnv(record['env']),
      lookup: new MemoryLookupStore(installation.datasets.map((dataset) => dataset.document)),
    },
  };
}

/** The sentinels the test-only arms return: values no v1 evaluation can produce. */
const V1_SENTINEL = { status: 'V1-SENTINEL' } as unknown as ReturnType<ArtifactEvaluator>;
const V2_SENTINEL = { status: 'V2-SENTINEL' } as unknown as ReturnType<ArtifactEvaluator>;

describe('the Expr version dispatch seam', () => {
  it('reads the version an artifact states, and nothing off a value that is not an object', () => {
    expect(readArtifactVersion(artifact())).toBe(1);
    for (const value of [null, undefined, 1, 'artifact', [], true]) {
      expect(readArtifactVersion(value)).toBeUndefined();
    }
  });

  it('answers a v1 artifact from the arm keyed 1, never from a later arm beside it', () => {
    const v1: ArtifactEvaluator = () => V1_SENTINEL;
    const v2: ArtifactEvaluator = () => V2_SENTINEL;
    const table: EvaluatorTable = { 1: v1, 2: v2 };

    // The lookup is by the artifact's own version, so a v2 arm cannot capture a v1 artifact.
    const chosen = evaluatorFor(table, readArtifactVersion(artifact()));
    expect(chosen).toBe(v1);
    expect(chosen({} as CompiledSchema, {} as EvaluationInput, {} as EvaluationEnv)).toBe(
      V1_SENTINEL,
    );
    expect(evaluatorFor(table, 2)).toBe(v2);
    // The negative is stated too: `2` must not be reachable by "the latest arm wins".
    expect(evaluatorFor({ 1: v1, 2: v2 }, 1)).not.toBe(v2);
  });

  it('refuses a version no arm implements, naming the stated version and this build’s', () => {
    const refusal = (version: unknown): string => {
      try {
        evaluatorFor({ 1: () => V1_SENTINEL }, version);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      throw new Error(`exprVersion ${String(version)} was admitted`);
    };

    expect(refusal(2)).toContain('exprVersion 2');
    expect(refusal(2)).toContain('implements 1');
    expect(refusal(0)).toContain('exprVersion 0');
    expect(refusal('2')).toContain('exprVersion "2"');
    expect(refusal(undefined)).toContain('no exprVersion');
    expect(refusal(1.5)).toContain('exprVersion 1.5');
  });

  it('routes the shipped evaluator through the seam, and a v2 artifact is refused before a rule runs', () => {
    const v1 = artifact();
    const record = input();
    const report = evaluate(v1, record.input, record.env);
    expect(report.exprVersion).toBe(1);
    expect(report.status).toBe('PASS');

    const asV2 = { ...v1, exprVersion: 2 } as unknown as CompiledSchema;
    expect(() => evaluate(asV2, record.input, record.env)).toThrow(
      /exprVersion 2; this runtime implements 1/,
    );
  });
});
