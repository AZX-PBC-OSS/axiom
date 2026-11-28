import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluate,
  parseRestrictedJson,
  readArtifact,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';

/**
 * The Expr v1 retention obligation, made concrete and checked.
 *
 * `EXPR-1.1.4` says an implementation must retain a v1 evaluator while v1 artifacts remain in
 * retention. This build has one evaluator and no v2 path, so the obligation is recorded in
 * `spec/release/expr-retention.json` and proved here: the recorded evaluator and guard exist, a
 * sealed v1 artifact still evaluates to its golden report, and a v2 artifact is refused with the
 * supported version named rather than silently evaluated as v1.
 *
 * When the v2 path lands, this file gains the v2 entry's own cases and keeps the v1 case below.
 * It is the test that must never be deleted to make a refactor pass.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETENTION_PATH = 'spec/release/expr-retention.json';

interface RetentionVersion {
  readonly exprVersion: number;
  readonly state: string;
  readonly evaluator: string;
  readonly guard: string;
  readonly evidence: string;
  readonly removeOnlyWhen: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function retentionVersions(): readonly RetentionVersion[] {
  const parsed = parseRestrictedJson(readFileSync(path.join(repoRoot, RETENTION_PATH), 'utf8'));
  if (!isRecord(parsed) || !Array.isArray(parsed['versions'])) {
    throw new Error(`${RETENTION_PATH} states no versions list`);
  }
  const versions: RetentionVersion[] = [];
  for (const candidate of parsed['versions']) {
    if (!isRecord(candidate)) throw new Error(`${RETENTION_PATH} carries a non-object version`);
    const exprVersion = candidate['exprVersion'];
    const state = candidate['state'];
    const evaluator = candidate['evaluator'];
    const guard = candidate['guard'];
    const evidence = candidate['evidence'];
    const removeOnlyWhen = candidate['removeOnlyWhen'];
    if (
      typeof exprVersion !== 'number' ||
      typeof state !== 'string' ||
      typeof evaluator !== 'string' ||
      typeof guard !== 'string' ||
      typeof evidence !== 'string' ||
      typeof removeOnlyWhen !== 'string'
    ) {
      throw new Error(`${RETENTION_PATH} carries a version with a missing member`);
    }
    versions.push({ exprVersion, state, evaluator, guard, evidence, removeOnlyWhen });
  }
  return versions;
}

describe('the Expr v1 retention obligation', () => {
  it('records the evaluator, guard and evidence this build retains', () => {
    const parsed = parseRestrictedJson(readFileSync(path.join(repoRoot, RETENTION_PATH), 'utf8'));
    if (!isRecord(parsed)) throw new Error(`${RETENTION_PATH} is not an object`);
    expect(parsed['dispatchOn']).toBe('compiled.exprVersion');
    const versions = retentionVersions();
    expect(versions).toHaveLength(1);
    const [v1] = versions;
    expect(v1?.exprVersion).toBe(1);
    expect(v1?.state).toBe('supported');
    for (const file of [v1?.evaluator, v1?.guard, v1?.evidence]) {
      expect(file, 'the retention ledger names a path').toBeDefined();
      if (file !== undefined) expect(existsSync(path.join(repoRoot, file)), file).toBe(true);
    }
    expect(v1?.removeOnlyWhen).toContain('retention');
  });

  it('still evaluates a sealed v1 artifact to its golden report', () => {
    const vectorSource = readFileSync(
      path.join(repoRoot, 'spec/corpus/expr/expr.days_between/vector.json'),
      'utf8',
    );
    const vector = parseRestrictedJson(vectorSource);
    if (!isRecord(vector) || !isRecord(vector['input']) || !isRecord(vector['expectedReport'])) {
      throw new Error('the v1 fixture is not a corpus vector');
    }
    const expected = vector['expectedReport'];
    const admission = readArtifact(
      parseRestrictedJson(
        readFileSync(
          path.join(repoRoot, 'spec/corpus/expr/expr.days_between/artifact.json'),
          'utf8',
        ),
      ),
    );
    expect(admission.ok, 'the sealed v1 artifact is still admissible').toBe(true);
    if (!admission.ok) return;
    const report = evaluate(
      admission.artifact,
      toEvaluationInput(vector['input']),
      toEvaluationEnv({}),
    );
    expect(report.exprVersion).toBe(1);
    expect(report.reportHash).toBe(expected['reportHash']);
  });

  it('refuses a v2 artifact instead of evaluating it as v1, naming the supported version', () => {
    const artifact = parseRestrictedJson(
      readFileSync(path.join(repoRoot, 'spec/corpus/expr/expr.days_between/artifact.json'), 'utf8'),
    );
    if (!isRecord(artifact)) throw new Error('the v1 fixture is not an artifact object');
    const admission = readArtifact({ ...artifact, exprVersion: 2 });
    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.path).toBe('$.exprVersion');
    expect(admission.refusal.detail).toContain('exprVersion 2');
    expect(admission.refusal.detail).toContain('this runtime implements 1');
  });
});
